import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { sendError } from '../lib/errors.js';

export type UserRole =
  | 'prospective_tenant'
  | 'active_tenant'
  | 'owner'
  | 'broker'
  | 'facility_manager'
  | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signAccessToken(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, fullName: user.fullName, role: user.role },
    env.jwtSecret,
    { expiresIn: env.accessTokenTtl }
  );
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

function decodeAccessToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, env.jwtSecret) as jwt.JwtPayload;
    if (!payload.sub || !payload.role || !payload.email) return null;
    return {
      id: String(payload.sub),
      email: String(payload.email),
      fullName: String(payload.fullName ?? ''),
      role: payload.role as UserRole,
    };
  } catch {
    return null;
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (token) {
    const user = decodeAccessToken(token);
    if (user) req.user = user;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    sendError(req, res, 401, 'UNAUTHORIZED', 'Authentication token is required');
    return;
  }
  const user = decodeAccessToken(token);
  if (!user) {
    sendError(req, res, 401, 'INVALID_TOKEN', 'Access token is invalid or expired');
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendError(req, res, 401, 'UNAUTHORIZED', 'Authentication token is required');
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      sendError(
        req,
        res,
        403,
        'FORBIDDEN',
        `Role '${req.user.role}' is not permitted to perform this action`
      );
      return;
    }
    next();
  };
}
