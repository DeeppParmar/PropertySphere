import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { hashPassword, newId, sha256Hex, verifyPassword } from '../lib/crypto.js';
import { getRequestId, sendError, sendOk } from '../lib/errors.js';
import { requireAuth, signAccessToken, type UserRole } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  phone: z.string().max(40).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
}

function issueRefreshToken(userId: string, tokenId: string): string {
  return jwt.sign({ sub: userId, jti: tokenId, kind: 'refresh' }, env.jwtRefreshSecret, {
    expiresIn: `${env.refreshTokenTtlDays}d`,
  });
}

router.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid registration input', parsed.error.flatten());
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rowCount > 0) {
      sendError(req, res, 409, 'EMAIL_EXISTS', 'An account with this email already exists');
      return;
    }

    const userId = newId('usr');
    const tokenId = newId('rt');
    const refreshToken = issueRefreshToken(userId, tokenId);
    const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 86400 * 1000).toISOString();

    await withTransaction(async (tx) => {
      // Public registration always creates prospective_tenant to prevent privilege escalation.
      await tx.query(
        `INSERT INTO users (id, email, password_hash, full_name, phone, role)
         VALUES ($1, $2, $3, $4, $5, 'prospective_tenant')`,
        [userId, email, hashPassword(parsed.data.password), parsed.data.fullName.trim(), parsed.data.phone ?? null]
      );
      await tx.query(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
        [tokenId, userId, sha256Hex(refreshToken), expiresAt]
      );
      await recordAudit(
        {
          actorId: userId,
          actorRole: 'prospective_tenant',
          action: 'user.registered',
          resourceType: 'user',
          resourceId: userId,
          requestId: getRequestId(req),
        },
        tx
      );
    });

    const user = { id: userId, email, fullName: parsed.data.fullName.trim(), role: 'prospective_tenant' as UserRole };
    sendOk(req, res, { user, accessToken: signAccessToken(user), refreshToken }, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Email and password are required');
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const resUser = await query<UserRow>(
      'SELECT id, email, password_hash, full_name, phone, role, is_active FROM users WHERE email = $1',
      [email]
    );
    const row = resUser.rows[0];
    if (!row || !row.is_active || !verifyPassword(parsed.data.password, row.password_hash)) {
      sendError(req, res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      return;
    }

    const tokenId = newId('rt');
    const refreshToken = issueRefreshToken(row.id, tokenId);
    const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 86400 * 1000).toISOString();

    await query(
      'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)',
      [tokenId, row.id, sha256Hex(refreshToken), expiresAt]
    );

    const user = { id: row.id, email: row.email, fullName: row.full_name, role: row.role };
    sendOk(req, res, { user, accessToken: signAccessToken(user), refreshToken });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const token = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
    if (!token) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'refreshToken is required');
      return;
    }
    let decoded: jwt.JwtPayload;
    try {
      decoded = jwt.verify(token, env.jwtRefreshSecret) as jwt.JwtPayload;
    } catch {
      sendError(req, res, 401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
      return;
    }

    const tokenHash = sha256Hex(token);
    const existing = await query<{ id: string; user_id: string; revoked_at: string | null; expires_at: string }>(
      'SELECT id, user_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash = $1',
      [tokenHash]
    );
    const rtRow = existing.rows[0];
    if (!rtRow || rtRow.revoked_at || new Date(rtRow.expires_at).getTime() < Date.now()) {
      if (rtRow?.revoked_at && decoded.sub) {
        // Reuse of rotated token revokes all sessions for the user.
        await query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [
          rtRow.user_id,
        ]);
      }
      sendError(req, res, 401, 'REFRESH_REVOKED', 'Refresh token has been revoked or expired');
      return;
    }

    const userRes = await query<UserRow>(
      'SELECT id, email, full_name, role, is_active FROM users WHERE id = $1',
      [rtRow.user_id]
    );
    const userRow = userRes.rows[0];
    if (!userRow || !userRow.is_active) {
      sendError(req, res, 401, 'USER_INACTIVE', 'Account is disabled');
      return;
    }

    const nextId = newId('rt');
    const nextRefresh = issueRefreshToken(userRow.id, nextId);
    const nextExpires = new Date(Date.now() + env.refreshTokenTtlDays * 86400 * 1000).toISOString();

    await withTransaction(async (tx) => {
      await tx.query('UPDATE refresh_tokens SET revoked_at = NOW(), replaced_by = $1 WHERE id = $2', [
        nextId,
        rtRow.id,
      ]);
      await tx.query('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [
        nextId,
        userRow.id,
        sha256Hex(nextRefresh),
        nextExpires,
      ]);
    });

    const user = { id: userRow.id, email: userRow.email, fullName: userRow.full_name, role: userRow.role };
    sendOk(req, res, { user, accessToken: signAccessToken(user), refreshToken: nextRefresh });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const token = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
    if (token) {
      await query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND user_id = $2', [
        sha256Hex(token),
        req.user!.id,
      ]);
    } else {
      await query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [
        req.user!.id,
      ]);
    }
    sendOk(req, res, { loggedOut: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const userRes = await query<{ id: string; email: string; full_name: string; phone: string | null; role: UserRole }>(
      'SELECT id, email, full_name, phone, role FROM users WHERE id = $1',
      [req.user!.id]
    );
    const row = userRes.rows[0];
    if (!row) {
      sendError(req, res, 404, 'USER_NOT_FOUND', 'User not found');
      return;
    }
    sendOk(req, res, {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      phone: row.phone,
      role: row.role,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
