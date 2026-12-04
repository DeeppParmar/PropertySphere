import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function signWebhookPayload(body: string): string {
  return crypto.createHmac('sha256', env.webhookSecret).update(body).digest('hex');
}

export function verifyWebhookSignature(body: string, signatureHex: string): boolean {
  if (!signatureHex) return false;
  const expected = Buffer.from(signWebhookPayload(body), 'hex');
  const provided = Buffer.from(signatureHex.replace(/^sha256=/i, ''), 'hex');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

export function createDocumentDownloadToken(documentId: string, userId: string, ttlSeconds = 300): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${documentId}.${userId}.${exp}`;
  const sig = crypto.createHmac('sha256', env.documentSigningSecret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyDocumentDownloadToken(token: string, documentId: string, userId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 4) return false;
  const [tokDoc, tokUser, expStr, sig] = parts;
  if (tokDoc !== documentId || tokUser !== userId) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', env.documentSigningSecret).update(`${tokDoc}.${tokUser}.${expStr}`).digest('hex'),
    'hex'
  );
  const provided = Buffer.from(sig, 'hex');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}
