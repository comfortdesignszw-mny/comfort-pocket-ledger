/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side Authentication, Cross-Runtime PBKDF2/scrypt PIN hashing,
 * HMAC-SHA256 Bearer Tokens, and Role-Based Access Control (RBAC) middleware.
 */

import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { dbGet } from './db.ts';

export type UserRole = 'admin' | 'supervisor' | 'sales_rep';

export interface AuthUser {
  userId: string;
  tenantId: string;
  username: string;
  displayName: string;
  role: UserRole;
  mustChangePin: boolean;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

// Ephemeral secure fallback for local dev if SESSION_SECRET is unset
const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    process.env.AUTH_TOKEN_SECRET?.trim() ||
    FALLBACK_SECRET
  );
}

/**
 * Hashes a 4-digit PIN using PBKDF2-SHA256 (100k iterations) so hashes are
 * 100% compatible between Node.js Express and Cloudflare Workers / Pages Functions.
 */
export function hashServerPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(pin, salt, 100_000, 32, 'sha256').toString('hex');
  return `pbkdf2$${salt}$${derived}`;
}

/**
 * Constant-time PIN verification supporting both PBKDF2 (pbkdf2$salt$hash)
 * and legacy scrypt (salt:hash) hashes.
 */
export function verifyServerPin(pin: string, storedHash: string): boolean {
  if (storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, keyHex] = parts;
    const keyBuffer = Buffer.from(keyHex, 'hex');
    const derivedBuffer = crypto.pbkdf2Sync(pin, salt, 100_000, 32, 'sha256');
    if (keyBuffer.length !== derivedBuffer.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derivedBuffer);
  }

  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derivedBuffer = crypto.scryptSync(pin, salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedBuffer);
}

interface TokenPayload {
  uid: string;
  tid: string;
  un: string;
  dn: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export function issueBearerToken(user: {
  id: string;
  tenant_id: string;
  username: string;
  display_name: string;
  role: UserRole;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    uid: user.id,
    tid: user.tenant_id,
    un: user.username,
    dn: user.display_name,
    role: user.role,
    iat: now,
    exp: now + 60 * 60 * 24 * 7, // 7 days
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');

  return `${payloadB64}.${signature}`;
}

export function verifyBearerToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as TokenPayload;
    if (!payload.uid || !payload.tid || !payload.exp) return null;
    if (Math.floor(Date.now() / 1000) > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE_NAME = 'cpl_session';

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isRequestHttps(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || xfProto.includes('https');
}

export function buildSessionCookieHeader(token: string | null, isHttps: boolean): string {
  const secAttrs = isHttps ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax';
  if (!token) {
    return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/api; Max-Age=0${secAttrs}`;
  }
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/api; Max-Age=604800${secAttrs}`;
}

export function isCookieCsrfSafe(req: Request): boolean {
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host) return false;
      return true;
    } catch {
      return false;
    }
  }
  const customHeader = req.headers['x-requested-with'];
  return typeof customHeader === 'string' && customHeader.trim().length > 0;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  let token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (cookieToken) {
      const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
      if (!isReadMethod && !isCookieCsrfSafe(req)) {
        res.status(403).json({ error: 'Cross-origin request verification failed' });
        return;
      }
      token = cookieToken;
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const decoded = verifyBearerToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }

  // Verify user is still active in the database and get latest role / must_change_pin state
  const dbUser = await dbGet<{
    id: string;
    tenant_id: string;
    username: string;
    display_name: string;
    role: UserRole;
    must_change_pin: number;
    is_active: number;
  }>(
    'SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active FROM users WHERE id = ? AND tenant_id = ?',
    [decoded.uid, decoded.tid]
  );

  if (!dbUser || dbUser.is_active !== 1) {
    res.status(401).json({ error: 'Account inactive or not found' });
    return;
  }

  req.authUser = {
    userId: dbUser.id,
    tenantId: dbUser.tenant_id,
    username: dbUser.username,
    displayName: dbUser.display_name,
    role: dbUser.role,
    mustChangePin: dbUser.must_change_pin === 1,
  };

  next();
}

export function requirePinUpdated(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.authUser.mustChangePin) {
    res.status(403).json({
      error: 'You must change your temporary PIN to your personal secret 4-digit PIN first.',
      code: 'MUST_CHANGE_PIN',
    });
    return;
  }
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Permission denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
