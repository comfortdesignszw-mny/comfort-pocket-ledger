/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Cloudflare Workers & Pages Catch-All API Handler (`/api/*`)
 * Pure Web Standards (zero Node.js built-ins) for native Cloudflare runtime compatibility.
 *
 * Bindings & Secrets supported:
 * - D1: env.MY_DATABASE_BINDING / env.DB, or REST via CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN + D1_DATABASE_ID/NAME
 * - R2: env.LOGOS_BUCKET / env.R2_BUCKET / env.MY_R2_BUCKET, or REST via CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN + CLOUDFLARE_R2_BUCKET_NAME
 * - Auth: SESSION_SECRET (or AUTH_TOKEN_SECRET)
 * - Retention: NOTIFICATION_RETENTION_DAYS (90-180, default 90), AUDIT_LOG_RETENTION_DAYS (90-365, default 180)
 */

type SqlParam = string | number | null;
type UserRole = 'admin' | 'supervisor' | 'sales_rep';

interface D1PreparedStatementLike {
  bind(...values: SqlParam[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

interface R2ObjectBodyLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface CloudflareEnv {
  MY_DATABASE_BINDING?: D1DatabaseLike;
  DB?: D1DatabaseLike;
  LOGOS_BUCKET?: R2BucketLike;
  R2_BUCKET?: R2BucketLike;
  MY_R2_BUCKET?: R2BucketLike;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_D1_DATABASE_ID?: string;
  D1_DATABASE_ID?: string;
  CLOUDFLARE_D1_DATABASE_NAME?: string;
  D1_DATABASE_NAME?: string;
  CLOUDFLARE_R2_BUCKET_NAME?: string;
  R2_BUCKET_NAME?: string;
  CLOUDFLARE_API_TOKEN?: string;
  SESSION_SECRET?: string;
  AUTH_TOKEN_SECRET?: string;
  NOTIFICATION_RETENTION_DAYS?: string;
  AUDIT_LOG_RETENTION_DAYS?: string;
}

export interface PagesContext {
  request: Request;
  env: CloudflareEnv;
}

interface AuthUser {
  userId: string;
  tenantId: string;
  username: string;
  displayName: string;
  role: UserRole;
  mustChangePin: boolean;
}

interface TenantRow {
  id: string;
  workspace_code: string;
  business_name: string;
  address: string;
  phone_whatsapp: string;
  email?: string;
  city: string;
  logo_key?: string | null;
  created_at: number;
  updated_at: number;
}

const TENANT_SELECT_COLS =
  'id, workspace_code, business_name, address, phone_whatsapp, email, city, logo_key, created_at, updated_at';

interface UserRow {
  id: string;
  tenant_id: string;
  username: string;
  display_name: string;
  role: UserRole;
  pin_hash: string;
  must_change_pin: number;
  is_active: number;
  created_at: number;
  updated_at: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const resolvedDbIdCache = new Map<string, string>();

const SESSION_COOKIE_NAME = 'cpl_session';

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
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

function isRequestHttps(request: Request): boolean {
  const xfProto = (request.headers.get('x-forwarded-proto') || '').toLowerCase();
  return request.url.startsWith('https://') || xfProto.includes('https');
}

function buildSessionCookieHeader(token: string | null, request: Request): string {
  const secAttrs = isRequestHttps(request) ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax';
  if (!token) {
    return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/api; Max-Age=0${secAttrs}`;
  }
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/api; Max-Age=604800${secAttrs}`;
}

function isCookieCsrfSafe(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (origin && host) {
    try {
      if (new URL(origin).host.toLowerCase() !== host) return false;
      return true;
    } catch {
      return false;
    }
  }
  const customHeader = request.headers.get('x-requested-with');
  return Boolean(customHeader && customHeader.trim().length > 0);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function generateId(prefix: string): string {
  const rnd = new Uint8Array(4);
  crypto.getRandomValues(rnd);
  return `${prefix}_${Date.now()}_${bytesToHex(rnd)}`;
}

function generateWorkspaceCode(): string {
  const rnd = new Uint8Array(4);
  crypto.getRandomValues(rnd);
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const c1 = letters[rnd[0] % letters.length];
  const c2 = letters[rnd[1] % letters.length];
  const num = 1000 + (((rnd[2] << 8) | rnd[3]) % 9000);
  return `${c1}${c2}-${num}`;
}

async function hashPinPbkdf2(pin: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = bytesToHex(saltBytes);
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(saltHex), iterations: 100_000, hash: 'SHA-256' },
    key,
    256
  );
  return `pbkdf2$${saltHex}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPinPbkdf2(pin: string, storedHash: string): Promise<boolean> {
  if (!storedHash.startsWith('pbkdf2$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, saltHex, expectedHex] = parts;
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(saltHex), iterations: 100_000, hash: 'SHA-256' },
    key,
    256
  );
  return constantTimeEqual(new Uint8Array(bits), hexToBytes(expectedHex));
}

function getSessionSecret(env: CloudflareEnv): string {
  const secret = env.SESSION_SECRET?.trim() || env.AUTH_TOKEN_SECRET?.trim() || '';
  if (!secret) {
    throw new Error(
      'SESSION_SECRET is missing. Add SESSION_SECRET in Cloudflare Dashboard -> Settings -> Variables and Secrets.'
    );
  }
  return secret;
}

async function issueBearerToken(
  env: CloudflareEnv,
  user: { id: string; tenant_id: string; username: string; display_name: string; role: UserRole }
): Promise<string> {
  const secret = getSessionSecret(env);
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    uid: user.id,
    tid: user.tenant_id,
    un: user.username,
    dn: user.display_name,
    role: user.role,
    iat: now,
    exp: now + 60 * 60 * 24 * 7,
  };
  const payloadB64 = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyBearerToken(
  env: CloudflareEnv,
  token: string
): Promise<{ uid: string; tid: string; exp: number } | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const secret = getSessionSecret(env);
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64)));
  const providedSig = fromBase64Url(sigB64);
  if (!constantTimeEqual(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(dec.decode(fromBase64Url(payloadB64))) as {
      uid?: string;
      tid?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.tid || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return { uid: parsed.uid, tid: parsed.tid, exp: parsed.exp };
  } catch {
    return null;
  }
}

async function resolveDatabaseIdFromEnv(env: CloudflareEnv): Promise<{
  accountId: string;
  apiToken: string;
  databaseId: string;
  databaseName: string;
}> {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() || '';
  const explicitId = env.CLOUDFLARE_D1_DATABASE_ID?.trim() || env.D1_DATABASE_ID?.trim() || '';
  const dbName = env.CLOUDFLARE_D1_DATABASE_NAME?.trim() || env.D1_DATABASE_NAME?.trim() || '';

  if (explicitId && accountId && apiToken) {
    return { accountId, apiToken, databaseId: explicitId, databaseName: dbName || 'configured_by_id' };
  }

  if (accountId && apiToken && dbName) {
    const cacheKey = `${accountId}:${dbName.toLowerCase()}`;
    const cached = resolvedDbIdCache.get(cacheKey);
    if (cached) {
      return { accountId, apiToken, databaseId: cached, databaseName: dbName };
    }

    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database?name=${encodeURIComponent(dbName)}`,
      { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}` } }
    );
    if (!res.ok) {
      throw new Error(`Failed to look up D1 database "${dbName}" (${res.status})`);
    }
    const payload = (await res.json()) as { result?: Array<{ uuid: string; name: string }> };
    const found =
      payload.result?.find((d) => d.name.toLowerCase() === dbName.toLowerCase()) || payload.result?.[0];
    if (!found?.uuid) {
      throw new Error(`D1 database "${dbName}" not found in Cloudflare account.`);
    }
    resolvedDbIdCache.set(cacheKey, found.uuid);
    return { accountId, apiToken, databaseId: found.uuid, databaseName: dbName };
  }

  throw new Error(
    'Cloudflare D1 is not configured. Bind DB or set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_D1_DATABASE_NAME, and CLOUDFLARE_D1_DATABASE_ID in Cloudflare Dashboard -> Settings -> Variables and Secrets.'
  );
}

function getD1Binding(env: CloudflareEnv): D1DatabaseLike | undefined {
  return env.MY_DATABASE_BINDING || env.DB;
}

function createDbClient(env: CloudflareEnv) {
  const d1 = getD1Binding(env);

  async function query<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<{ results: T[]; changes: number }> {
    if (d1) {
      const stmt = d1.prepare(sql).bind(...params);
      if (sql.trim().toUpperCase().startsWith('SELECT')) {
        const res = await stmt.all<T>();
        return { results: res.results || [], changes: 0 };
      }
      const res = await stmt.run();
      return { results: [], changes: res.meta?.changes || 0 };
    }

    const cfg = await resolveDatabaseIdFromEnv(env);
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/d1/database/${cfg.databaseId}/query`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiToken}`,
        },
        body: JSON.stringify({ sql, params }),
      }
    );
    if (!response.ok) {
      const errTxt = await response.text();
      throw new Error(`Cloudflare D1 query error (${response.status}): ${errTxt}`);
    }
    const payload = (await response.json()) as {
      success: boolean;
      errors?: Array<{ message: string }>;
      result?: Array<{ results?: T[]; meta?: { changes?: number } }>;
    };
    if (!payload.success || !payload.result?.[0]) {
      throw new Error(payload.errors?.map((e) => e.message).join('; ') || 'D1 query failed');
    }
    return {
      results: payload.result[0].results || [],
      changes: payload.result[0].meta?.changes || 0,
    };
  }

  return {
    all: async <T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> => {
      const res = await query<T>(sql, params);
      return res.results;
    },
    get: async <T = Record<string, unknown>>(
      sql: string,
      params: SqlParam[] = []
    ): Promise<T | undefined> => {
      const res = await query<T>(sql, params);
      return res.results[0];
    },
    run: async (sql: string, params: SqlParam[] = []): Promise<{ changes: number }> => {
      const res = await query(sql, params);
      return { changes: res.changes };
    },
  };
}

const LOGO_KEY_REGEX = /^logos\/[a-zA-Z0-9_-]+\/logo_\d+_[a-f0-9]+\.(png|jpg|webp)$/;
const ARCHIVE_KEY_REGEX = /^archives\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+\.json$/;

function isValidLogoKey(key: string | null | undefined): key is string {
  return typeof key === 'string' && LOGO_KEY_REGEX.test(key);
}

function isValidR2Key(key: string | null | undefined): key is string {
  return typeof key === 'string' && (LOGO_KEY_REGEX.test(key) || ARCHIVE_KEY_REGEX.test(key));
}

function buildLogoObjectKey(tenantId: string, ext: 'png' | 'jpg' | 'webp'): string {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '');
  const rnd = new Uint8Array(4);
  crypto.getRandomValues(rnd);
  return `logos/${safeTenantId}/logo_${Date.now()}_${bytesToHex(rnd)}.${ext}`;
}

function buildArchiveObjectKey(tenantId: string, kind: 'notifications' | 'audit_logs'): string {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dateStr = new Date().toISOString().split('T')[0];
  const rnd = new Uint8Array(4);
  crypto.getRandomValues(rnd);
  return `archives/${safeTenantId}/${kind}_${dateStr}_${bytesToHex(rnd)}.json`;
}

function getR2Binding(env: CloudflareEnv): R2BucketLike | undefined {
  return env.LOGOS_BUCKET || env.R2_BUCKET || env.MY_R2_BUCKET;
}

function getR2RestConfig(env: CloudflareEnv): { accountId: string; apiToken: string; bucket: string } | null {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() || '';
  const bucket = env.CLOUDFLARE_R2_BUCKET_NAME?.trim() || env.R2_BUCKET_NAME?.trim() || '';
  if (accountId && apiToken && bucket) {
    return { accountId, apiToken, bucket };
  }
  return null;
}

function hasR2Available(env: CloudflareEnv): boolean {
  return Boolean(getR2Binding(env) || getR2RestConfig(env));
}

function getContentTypeFromKey(key: string): string {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  if (key.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'image/jpeg';
}

function parseValidatedLogoDataUrl(raw: unknown):
  | { ok: true; value: { bytes: Uint8Array; contentType: string; ext: 'png' | 'jpg' | 'webp' } | null }
  | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Logo must be a valid image' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 380_000) {
    return { ok: false, error: 'Company logo image is too large (max ~280KB)' };
  }
  const match = trimmed.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { ok: false, error: 'Logo must be a PNG, JPEG, or WebP image' };
  }
  const rawFmt = match[1].toLowerCase();
  const ext: 'png' | 'jpg' | 'webp' =
    rawFmt === 'webp' ? 'webp' : rawFmt === 'png' ? 'png' : 'jpg';
  const contentType =
    ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';

  let bin: string;
  try {
    bin = atob(match[2]);
  } catch {
    return { ok: false, error: 'Invalid base64 image payload' };
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  if (bytes.length === 0 || bytes.length > 290_000) {
    return { ok: false, error: 'Company logo binary size exceeds limit (max 280KB)' };
  }
  return { ok: true, value: { bytes, contentType, ext } };
}

async function r2PutObject(
  env: CloudflareEnv,
  key: string,
  body: Uint8Array | string,
  contentType: string
): Promise<void> {
  if (!isValidR2Key(key)) {
    throw new Error('Invalid R2 object key');
  }
  const bucket = getR2Binding(env);
  if (bucket) {
    await bucket.put(key, body, { httpMetadata: { contentType } });
    return;
  }
  const rest = getR2RestConfig(env);
  if (rest) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${rest.accountId}/r2/buckets/${encodeURIComponent(
      rest.bucket
    )}/objects/${key}`;
    const res = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${rest.apiToken}`,
        'Content-Type': contentType,
      },
      body: typeof body === 'string' ? body : new Uint8Array(body),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Cloudflare R2 PUT failed (${res.status}): ${txt}`);
    }
    return;
  }
  throw new Error(
    'Cloudflare R2 bucket is not configured. Bind LOGOS_BUCKET in wrangler.jsonc or set CLOUDFLARE_R2_BUCKET_NAME.'
  );
}

async function r2GetObject(
  env: CloudflareEnv,
  key: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!isValidR2Key(key)) return null;
  const bucket = getR2Binding(env);
  if (bucket) {
    const obj = await bucket.get(key);
    if (!obj) return null;
    const arr = await obj.arrayBuffer();
    return {
      bytes: new Uint8Array(arr),
      contentType: obj.httpMetadata?.contentType || getContentTypeFromKey(key),
    };
  }
  const rest = getR2RestConfig(env);
  if (rest) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${rest.accountId}/r2/buckets/${encodeURIComponent(
      rest.bucket
    )}/objects/${key}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${rest.apiToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Cloudflare R2 GET failed (${res.status}): ${txt}`);
    }
    const arr = await res.arrayBuffer();
    return {
      bytes: new Uint8Array(arr),
      contentType: res.headers.get('content-type') || getContentTypeFromKey(key),
    };
  }
  return null;
}

async function r2DeleteObject(env: CloudflareEnv, key: string | null | undefined): Promise<void> {
  if (!isValidR2Key(key)) return;
  const bucket = getR2Binding(env);
  if (bucket) {
    await bucket.delete(key).catch(() => {});
    return;
  }
  const rest = getR2RestConfig(env);
  if (rest) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${rest.accountId}/r2/buckets/${encodeURIComponent(
      rest.bucket
    )}/objects/${key}`;
    await fetch(endpoint, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${rest.apiToken}` },
    }).catch(() => {});
  }
}

function serializeTenant(row: TenantRow) {
  const validKey = isValidLogoKey(row.logo_key) ? row.logo_key : null;
  return {
    id: row.id,
    workspaceCode: row.workspace_code,
    businessName: row.business_name,
    address: row.address,
    phoneWhatsapp: row.phone_whatsapp,
    email: row.email || '',
    city: row.city,
    logoKey: validKey,
    logoUrl: validKey ? `/api/logos/${validKey.slice('logos/'.length)}` : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeUser(row: Omit<UserRow, 'pin_hash'>) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    mustChangePin: row.must_change_pin === 1,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type DbClient = ReturnType<typeof createDbClient>;

async function ensureUniqueInvoiceIndexForDb(db: DbClient): Promise<void> {
  try {
    await db.run(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_tenant_doc_number ON invoices_quotes(tenant_id, doc_number)'
    );
  } catch {
    try {
      const rows = await db.all<{ id: string; tenant_id: string; doc_number: string }>(
        'SELECT id, tenant_id, doc_number FROM invoices_quotes ORDER BY created_at ASC, id ASC'
      );
      const seen = new Set<string>();
      let bump = 1;
      for (const r of rows) {
        let key = `${r.tenant_id}::${r.doc_number}`;
        if (seen.has(key)) {
          let candidate = `${r.doc_number}-DUP-${bump++}`;
          while (seen.has(`${r.tenant_id}::${candidate}`)) {
            candidate = `${r.doc_number}-DUP-${bump++}`;
          }
          await db.run('UPDATE invoices_quotes SET doc_number = ? WHERE id = ?', [candidate, r.id]);
          key = `${r.tenant_id}::${candidate}`;
        }
        seen.add(key);
      }
      await db.run(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_tenant_doc_number ON invoices_quotes(tenant_id, doc_number)'
      );
    } catch {
      // Ignore if invoices_quotes table does not exist yet
    }
  }
}

async function ensureSchemaEvolutionForDb(db: DbClient): Promise<void> {
  const safeExec = async (sql: string) => {
    try {
      await db.run(sql);
    } catch {
      // Ignore if column/table/index already exists
    }
  };
  await safeExec(`ALTER TABLE tenants ADD COLUMN email TEXT NOT NULL DEFAULT ''`);
  await safeExec(`ALTER TABLE tenants ADD COLUMN logo_key TEXT`);
  await safeExec(`ALTER TABLE debtors ADD COLUMN expected_repayment_date INTEGER`);
  await safeExec(`ALTER TABLE debtors ADD COLUMN notes TEXT`);
  await safeExec(`ALTER TABLE invoices_quotes ADD COLUMN reminder_sent_at INTEGER`);
  await safeExec(`CREATE TABLE IF NOT EXISTS workspace_notifications (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    tx_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    amount_usd INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT,
    details_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`);
  await safeExec(`CREATE INDEX IF NOT EXISTS idx_notifications_tenant ON workspace_notifications(tenant_id, created_at DESC)`);
  await safeExec(`CREATE INDEX IF NOT EXISTS idx_notif_created_at ON workspace_notifications(created_at)`);
  await safeExec(`CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at)`);
  await safeExec(`CREATE TABLE IF NOT EXISTS notification_reads (
    notification_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (notification_id, user_id)
  )`);
  await safeExec(`CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id, tenant_id)`);
  await ensureUniqueInvoiceIndexForDb(db);
}

async function migrateLegacyLogosToR2(
  db: DbClient,
  env: CloudflareEnv,
  tenantId?: string
): Promise<number> {
  if (!hasR2Available(env)) return 0;
  let migrated = 0;
  try {
    const rows = tenantId
      ? await db.all<{ id: string; logo_key: string | null; logo_data_url: string | null }>(
          `SELECT id, logo_key, logo_data_url FROM tenants
           WHERE id = ? AND logo_key IS NULL AND logo_data_url IS NOT NULL AND logo_data_url != ''`,
          [tenantId]
        )
      : await db.all<{ id: string; logo_key: string | null; logo_data_url: string | null }>(
          `SELECT id, logo_key, logo_data_url FROM tenants
           WHERE logo_key IS NULL AND logo_data_url IS NOT NULL AND logo_data_url != ''`
        );

    for (const row of rows) {
      const parsed = parseValidatedLogoDataUrl(row.logo_data_url);
      if (!parsed.ok || !parsed.value) {
        await db.run('UPDATE tenants SET logo_data_url = NULL WHERE id = ?', [row.id]);
        continue;
      }
      const key = buildLogoObjectKey(row.id, parsed.value.ext);
      await r2PutObject(env, key, parsed.value.bytes, parsed.value.contentType);
      await db.run(
        'UPDATE tenants SET logo_key = ?, logo_data_url = NULL, updated_at = ? WHERE id = ?',
        [key, Date.now(), row.id]
      );
      migrated++;
    }
  } catch {
    // Legacy logo_data_url column may not exist on fresh schemas — ignore cleanly
  }
  return migrated;
}

export interface RetentionReport {
  ok: boolean;
  notificationRetentionDays: number;
  auditLogRetentionDays: number;
  migratedLogos: number;
  archivedNotifications: number;
  deletedNotifications: number;
  deletedNotificationReads: number;
  archivedAuditLogs: number;
  deletedAuditLogs: number;
  archiveKeys: string[];
  ranAt: number;
}

export async function runRetentionMaintenance(
  env: CloudflareEnv,
  opts?: { tenantId?: string; notificationDays?: number; auditDays?: number }
): Promise<RetentionReport> {
  const db = createDbClient(env);
  await ensureSchemaEvolutionForDb(db);

  const rawNotifDays =
    opts?.notificationDays ?? Number(env.NOTIFICATION_RETENTION_DAYS || 90);
  const notificationRetentionDays = Math.min(
    180,
    Math.max(90, Number.isFinite(rawNotifDays) ? Math.round(rawNotifDays) : 90)
  );

  const rawAuditDays =
    opts?.auditDays ?? Number(env.AUDIT_LOG_RETENTION_DAYS || 180);
  const auditLogRetentionDays = Math.min(
    365,
    Math.max(90, Number.isFinite(rawAuditDays) ? Math.round(rawAuditDays) : 180)
  );

  const now = Date.now();
  const notifCutoff = now - notificationRetentionDays * 86_400_000;
  const auditCutoff = now - auditLogRetentionDays * 86_400_000;
  const r2Ready = hasR2Available(env);

  const migratedLogos = await migrateLegacyLogosToR2(db, env, opts?.tenantId);

  let archivedNotifications = 0;
  let deletedNotifications = 0;
  let deletedNotificationReads = 0;
  let archivedAuditLogs = 0;
  let deletedAuditLogs = 0;
  const archiveKeys: string[] = [];

  // 1. Archive & Delete workspace_notifications (and child notification_reads) older than 90-180 days
  const notifBatchLimit = 500;
  for (let round = 0; round < 20; round++) {
    const expiredNotifs = opts?.tenantId
      ? await db.all<Record<string, unknown>>(
          `SELECT * FROM workspace_notifications
           WHERE tenant_id = ? AND created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [opts.tenantId, notifCutoff, notifBatchLimit]
        )
      : await db.all<Record<string, unknown>>(
          `SELECT * FROM workspace_notifications
           WHERE created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [notifCutoff, notifBatchLimit]
        );

    if (expiredNotifs.length === 0) break;

    if (r2Ready) {
      const byTenant = new Map<string, Array<Record<string, unknown>>>();
      for (const row of expiredNotifs) {
        const tid = String(row.tenant_id || '');
        if (!tid) continue;
        const arr = byTenant.get(tid) || [];
        arr.push(row);
        byTenant.set(tid, arr);
      }
      for (const [tid, rows] of byTenant.entries()) {
        const key = buildArchiveObjectKey(tid, 'notifications');
        await r2PutObject(
          env,
          key,
          JSON.stringify({ archivedAt: now, retentionDays: notificationRetentionDays, count: rows.length, rows }),
          'application/json; charset=utf-8'
        );
        archiveKeys.push(key);
        archivedNotifications += rows.length;
      }
    }

    for (const row of expiredNotifs) {
      const nid = String(row.id);
      const readsRes = await db.run('DELETE FROM notification_reads WHERE notification_id = ?', [nid]);
      deletedNotificationReads += readsRes.changes;
      const delRes = await db.run('DELETE FROM workspace_notifications WHERE id = ?', [nid]);
      deletedNotifications += delRes.changes;
    }

    if (expiredNotifs.length < notifBatchLimit) break;
  }

  // 2. Archive to R2 & Delete audit_logs older than retention cutoff (default 180 days)
  const auditBatchLimit = 500;
  for (let round = 0; round < 20; round++) {
    const expiredAudits = opts?.tenantId
      ? await db.all<Record<string, unknown>>(
          `SELECT * FROM audit_logs
           WHERE tenant_id = ? AND created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [opts.tenantId, auditCutoff, auditBatchLimit]
        )
      : await db.all<Record<string, unknown>>(
          `SELECT * FROM audit_logs
           WHERE created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [auditCutoff, auditBatchLimit]
        );

    if (expiredAudits.length === 0) break;

    if (r2Ready) {
      const byTenant = new Map<string, Array<Record<string, unknown>>>();
      for (const row of expiredAudits) {
        const tid = String(row.tenant_id || '');
        if (!tid) continue;
        const arr = byTenant.get(tid) || [];
        arr.push(row);
        byTenant.set(tid, arr);
      }
      for (const [tid, rows] of byTenant.entries()) {
        const key = buildArchiveObjectKey(tid, 'audit_logs');
        await r2PutObject(
          env,
          key,
          JSON.stringify({ archivedAt: now, retentionDays: auditLogRetentionDays, count: rows.length, rows }),
          'application/json; charset=utf-8'
        );
        archiveKeys.push(key);
        archivedAuditLogs += rows.length;
      }
    }

    for (const row of expiredAudits) {
      const delRes = await db.run('DELETE FROM audit_logs WHERE id = ?', [String(row.id)]);
      deletedAuditLogs += delRes.changes;
    }

    if (expiredAudits.length < auditBatchLimit) break;
  }

  return {
    ok: true,
    notificationRetentionDays,
    auditLogRetentionDays,
    migratedLogos,
    archivedNotifications,
    deletedNotifications,
    deletedNotificationReads,
    archivedAuditLogs,
    deletedAuditLogs,
    archiveKeys,
    ranAt: now,
  };
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const db = createDbClient(env);

  async function ensureSchemaEvolution(): Promise<void> {
    await ensureSchemaEvolutionForDb(db);
  }

  async function writeWorkspaceNotification(params: {
    tenantId: string;
    txId: string;
    eventType: 'sale' | 'expense' | 'credit_sale' | 'debt_repayment' | 'reversal' | 'edit_request';
    title: string;
    message: string;
    actorUserId: string;
    actorName: string;
    amountUsd: number;
    paymentMethod?: string | null;
    details: Record<string, unknown>;
    createdAt?: number;
  }) {
    const insertSql = `INSERT INTO workspace_notifications (
      id, tenant_id, tx_id, event_type, title, message,
      actor_user_id, actor_name, amount_usd, payment_method, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const values: SqlParam[] = [
      generateId('ntf'),
      params.tenantId,
      params.txId,
      params.eventType,
      params.title,
      params.message,
      params.actorUserId,
      params.actorName,
      Math.round(params.amountUsd),
      params.paymentMethod || null,
      JSON.stringify(params.details),
      params.createdAt || Date.now(),
    ];
    try {
      await db.run(insertSql, values);
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('no such table') || msg.includes('no such column') || msg.includes('has no column')) {
        await ensureSchemaEvolution();
        await db.run(insertSql, values);
      } else {
        throw err;
      }
    }
  }

  async function writeAuditLog(params: {
    tenantId: string;
    actorUserId: string;
    actorName: string;
    action: string;
    targetType: string;
    targetId: string;
    details?: string;
  }) {
    await db.run(
      `INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generateId('aud'),
        params.tenantId,
        params.actorUserId,
        params.actorName,
        params.action,
        params.targetType,
        params.targetId,
        params.details || null,
        Date.now(),
      ]
    );
  }

  async function authenticate(): Promise<{ user?: AuthUser; error?: Response }> {
    const authHeader = request.headers.get('Authorization');
    let token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      const cookies = parseCookies(request.headers.get('Cookie'));
      const cookieToken = cookies[SESSION_COOKIE_NAME];
      if (cookieToken) {
        const isReadMethod = method === 'GET' || method === 'HEAD';
        if (!isReadMethod && !isCookieCsrfSafe(request)) {
          return { error: json({ error: 'Cross-origin request verification failed' }, 403) };
        }
        token = cookieToken;
      }
    }

    if (!token) {
      return { error: json({ error: 'Authentication required' }, 401) };
    }
    const decoded = await verifyBearerToken(env, token);
    if (!decoded) {
      return { error: json({ error: 'Invalid or expired session token' }, 401) };
    }
    const dbUser = await db.get<{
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
      return { error: json({ error: 'Account inactive or not found' }, 401) };
    }
    return {
      user: {
        userId: dbUser.id,
        tenantId: dbUser.tenant_id,
        username: dbUser.username,
        displayName: dbUser.display_name,
        role: dbUser.role,
        mustChangePin: dbUser.must_change_pin === 1,
      },
    };
  }

  try {
    // 1. Health Check
    if (method === 'GET' && path === '/api/health') {
      const boundDb = getD1Binding(env);
      const hasBinding = Boolean(boundDb);
      const bindingName = env.MY_DATABASE_BINDING ? 'MY_DATABASE_BINDING' : env.DB ? 'DB' : null;
      const hasSecretCfg = Boolean(
        env.CLOUDFLARE_ACCOUNT_ID &&
          env.CLOUDFLARE_API_TOKEN &&
          (env.CLOUDFLARE_D1_DATABASE_ID ||
            env.D1_DATABASE_ID ||
            env.CLOUDFLARE_D1_DATABASE_NAME ||
            env.D1_DATABASE_NAME)
      );
      return json({
        ok: true,
        runtime: 'cloudflare_worker',
        databaseEngine: hasBinding ? 'cloudflare_d1_binding' : hasSecretCfg ? 'cloudflare_d1_rest' : 'unconfigured',
        databaseName: env.CLOUDFLARE_D1_DATABASE_NAME || env.D1_DATABASE_NAME || bindingName,
        r2StorageConfigured: hasR2Available(env),
        timestamp: Date.now(),
      });
    }

    // 1b. Public R2 Tenant Logo Streaming (strictly validated key + immutable cache)
    const logoMatch = path.match(/^\/api\/logos\/([a-zA-Z0-9_-]+)\/(logo_\d+_[a-f0-9]+\.(?:png|jpg|webp))$/);
    if ((method === 'GET' || method === 'HEAD') && logoMatch) {
      const key = `logos/${logoMatch[1]}/${logoMatch[2]}`;
      if (!isValidLogoKey(key)) {
        return json({ error: 'Invalid logo path' }, 400);
      }
      const obj = await r2GetObject(env, key);
      if (!obj) {
        return json({ error: 'Logo not found' }, 404);
      }
      return new Response(method === 'HEAD' ? null : new Uint8Array(obj.bytes), {
        status: 200,
        headers: {
          'Content-Type': obj.contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    // 2. Admin Tenant Signup
    if (method === 'POST' && path === '/api/auth/signup-tenant') {
      const body = (await request.json()) as Record<string, unknown>;
      const { businessName, address, phoneWhatsapp, email, city, logoDataUrl, adminUsername, adminDisplayName, pin } = body;

      if (typeof businessName !== 'string' || !businessName.trim()) {
        return json({ error: 'Business Name is required' }, 400);
      }
      if (typeof address !== 'string' || !address.trim()) {
        return json({ error: 'Business Address is required' }, 400);
      }
      if (typeof phoneWhatsapp !== 'string' || !phoneWhatsapp.trim()) {
        return json({ error: 'Phone / WhatsApp number is required' }, 400);
      }
      if (typeof adminUsername !== 'string' || adminUsername.trim().length < 2) {
        return json({ error: 'Admin username must be at least 2 characters' }, 400);
      }
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        return json({ error: 'PIN must be exactly 4 numeric digits' }, 400);
      }
      const logoCheck = parseValidatedLogoDataUrl(logoDataUrl);
      if (logoCheck.ok === false) {
        return json({ error: logoCheck.error }, 400);
      }

      const cleanBizName = businessName.trim();
      const existingBiz = await db.get<{ id: string }>(
        'SELECT id FROM tenants WHERE LOWER(business_name) = LOWER(?)',
        [cleanBizName]
      );
      if (existingBiz) {
        return json({ error: 'A business workspace with that name already exists.' }, 409);
      }

      let workspaceCode = generateWorkspaceCode();
      for (let i = 0; i < 5; i++) {
        const dup = await db.get<{ id: string }>(
          'SELECT id FROM tenants WHERE workspace_code = ?',
          [workspaceCode]
        );
        if (!dup) break;
        workspaceCode = generateWorkspaceCode();
      }

      const now = Date.now();
      const tenantId = generateId('ten');
      const userId = generateId('usr');
      const cleanUsername = adminUsername.trim().toLowerCase().replace(/\s+/g, '');
      const cleanDisplayName =
        typeof adminDisplayName === 'string' && adminDisplayName.trim()
          ? adminDisplayName.trim()
          : adminUsername.trim();
      const cleanEmail = typeof email === 'string' ? email.trim() : '';

      let uploadedLogoKey: string | null = null;
      if (logoCheck.value) {
        uploadedLogoKey = buildLogoObjectKey(tenantId, logoCheck.value.ext);
        await r2PutObject(env, uploadedLogoKey, logoCheck.value.bytes, logoCheck.value.contentType);
      }

      const insertTenantSql = `INSERT INTO tenants (id, workspace_code, business_name, address, phone_whatsapp, email, city, logo_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
      const insertTenantParams: SqlParam[] = [
        tenantId,
        workspaceCode,
        cleanBizName,
        address.trim(),
        phoneWhatsapp.trim(),
        cleanEmail,
        typeof city === 'string' && city.trim() ? city.trim() : 'Harare',
        uploadedLogoKey,
        now,
        now,
      ];
      try {
        await db.run(insertTenantSql, insertTenantParams);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('no such column') || msg.includes('has no column')) {
          await ensureSchemaEvolution();
          await db.run(insertTenantSql, insertTenantParams);
        } else {
          if (uploadedLogoKey) await r2DeleteObject(env, uploadedLogoKey);
          throw err;
        }
      }

      const pinHash = await hashPinPbkdf2(pin);
      await db.run(
        `INSERT INTO users (id, tenant_id, username, display_name, role, pin_hash, must_change_pin, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'admin', ?, 0, 1, ?, ?)`,
        [userId, tenantId, cleanUsername, cleanDisplayName, pinHash, now, now]
      );

      await writeAuditLog({
        tenantId,
        actorUserId: userId,
        actorName: cleanDisplayName,
        action: 'TENANT_CREATED',
        targetType: 'tenant',
        targetId: tenantId,
        details: `Created business workspace ${cleanBizName} (${workspaceCode})`,
      });

      const tenantRow = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [tenantId]
      );
      const userRow = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [userId]);
      if (!tenantRow || !userRow) return json({ error: 'Failed to retrieve workspace' }, 500);

      const token = await issueBearerToken(env, userRow);
      return json(
        { token, tenant: serializeTenant(tenantRow), user: serializeUser(userRow) },
        201,
        { 'Set-Cookie': buildSessionCookieHeader(token, request) }
      );
    }

    // 3. Login
    if (method === 'POST' && path === '/api/auth/login') {
      const { workspaceIdentifier, username, pin } = (await request.json()) as Record<string, unknown>;
      if (typeof workspaceIdentifier !== 'string' || !workspaceIdentifier.trim()) {
        return json({ error: 'Workspace Code or Business Name is required' }, 400);
      }
      if (typeof username !== 'string' || !username.trim()) {
        return json({ error: 'Username is required' }, 400);
      }
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        return json({ error: 'PIN must be 4 numeric digits' }, 400);
      }

      const cleanWs = workspaceIdentifier.trim();
      let tenantRow: TenantRow | undefined;
      try {
        tenantRow = await db.get<TenantRow>(
          `SELECT ${TENANT_SELECT_COLS} FROM tenants
           WHERE UPPER(workspace_code) = UPPER(?) OR LOWER(business_name) = LOWER(?) OR id = ?`,
          [cleanWs, cleanWs, cleanWs]
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('no such column')) {
          await ensureSchemaEvolution();
          tenantRow = await db.get<TenantRow>(
            `SELECT ${TENANT_SELECT_COLS} FROM tenants
             WHERE UPPER(workspace_code) = UPPER(?) OR LOWER(business_name) = LOWER(?) OR id = ?`,
            [cleanWs, cleanWs, cleanWs]
          );
        } else {
          throw err;
        }
      }
      if (!tenantRow) {
        return json({ error: 'Business workspace not found. Check Workspace Code or Business Name.' }, 401);
      }

      const cleanUser = username.trim().toLowerCase().replace(/\s+/g, '');
      const userRow = await db.get<UserRow>(
        'SELECT * FROM users WHERE tenant_id = ? AND username = ?',
        [tenantRow.id, cleanUser]
      );
      if (!userRow || userRow.is_active !== 1 || !(await verifyPinPbkdf2(pin, userRow.pin_hash))) {
        return json({ error: 'Invalid username or 4-digit PIN' }, 401);
      }

      if (!tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(db, env, tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await db.get<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }

      const token = await issueBearerToken(env, userRow);
      return json(
        { token, tenant: serializeTenant(tenantRow), user: serializeUser(userRow) },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(token, request) }
      );
    }

    // 3b. Silent Session Refresh via HttpOnly Cookie
    if (method === 'POST' && path === '/api/auth/session-refresh') {
      if (!isCookieCsrfSafe(request)) {
        return json({ error: 'Cross-origin request verification failed' }, 403);
      }
      const authHeader = request.headers.get('Authorization');
      const cookies = parseCookies(request.headers.get('Cookie'));
      const rawToken =
        (authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
        cookies[SESSION_COOKIE_NAME] ||
        '';
      if (!rawToken) {
        return json({ error: 'No active session cookie' }, 401);
      }
      const decoded = await verifyBearerToken(env, rawToken);
      if (!decoded) {
        return json({ error: 'Session expired' }, 401, {
          'Set-Cookie': buildSessionCookieHeader(null, request),
        });
      }
      let tenantRow = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [decoded.tid]
      );
      const userRow = await db.get<UserRow>(
        'SELECT * FROM users WHERE id = ? AND tenant_id = ?',
        [decoded.uid, decoded.tid]
      );
      if (!tenantRow || !userRow || userRow.is_active !== 1) {
        return json({ error: 'Account inactive or not found' }, 401, {
          'Set-Cookie': buildSessionCookieHeader(null, request),
        });
      }
      if (!tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(db, env, tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await db.get<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }
      const refreshedToken = await issueBearerToken(env, userRow);
      return json(
        { token: refreshedToken, tenant: serializeTenant(tenantRow), user: serializeUser(userRow) },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(refreshedToken, request) }
      );
    }

    // 3c. Logout (clears HttpOnly session cookie)
    if (method === 'POST' && path === '/api/auth/logout') {
      if (!isCookieCsrfSafe(request)) {
        return json({ error: 'Cross-origin request verification failed' }, 403);
      }
      return json({ ok: true }, 200, { 'Set-Cookie': buildSessionCookieHeader(null, request) });
    }

    // Protected routes below
    const auth = await authenticate();
    if (auth.error || !auth.user) return auth.error!;
    const authUser = auth.user;

    if (method === 'POST' && path === '/api/auth/change-pin') {
      const { currentPin, newPin } = (await request.json()) as Record<string, unknown>;
      if (typeof currentPin !== 'string' || !/^\d{4}$/.test(currentPin)) {
        return json({ error: 'Current 4-digit PIN is required' }, 400);
      }
      if (typeof newPin !== 'string' || !/^\d{4}$/.test(newPin)) {
        return json({ error: 'New PIN must be exactly 4 numeric digits' }, 400);
      }
      const userRow = await db.get<UserRow>(
        'SELECT * FROM users WHERE id = ? AND tenant_id = ?',
        [authUser.userId, authUser.tenantId]
      );
      if (!userRow || !(await verifyPinPbkdf2(currentPin, userRow.pin_hash))) {
        return json({ error: 'Current PIN is incorrect' }, 401);
      }
      if (authUser.mustChangePin && currentPin === newPin) {
        return json({ error: 'Please choose a new secret PIN different from your temporary PIN.' }, 400);
      }
      const newHash = await hashPinPbkdf2(newPin);
      await db.run(
        'UPDATE users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ? AND tenant_id = ?',
        [newHash, Date.now(), authUser.userId, authUser.tenantId]
      );
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'PIN_CHANGED',
        targetType: 'user',
        targetId: authUser.userId,
        details: 'User updated secret 4-digit PIN',
      });
      const updatedUser = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [authUser.userId]);
      const refreshedToken = await issueBearerToken(env, updatedUser!);
      return json(
        { token: refreshedToken, user: serializeUser(updatedUser!) },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(refreshedToken, request) }
      );
    }

    if (method === 'GET' && path === '/api/auth/me') {
      let tenantRow = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      const userRow = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [authUser.userId]);
      if (!tenantRow || !userRow) return json({ error: 'Workspace or user not found' }, 404);
      if (!tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(db, env, tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await db.get<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }
      return json({ tenant: serializeTenant(tenantRow), user: serializeUser(userRow) });
    }

    // All remaining routes require mandatory first PIN update to be completed
    if (authUser.mustChangePin) {
      return json(
        {
          error: 'You must change your temporary PIN to your personal secret 4-digit PIN first.',
          code: 'MUST_CHANGE_PIN',
        },
        403
      );
    }

    if (method === 'PUT' && path === '/api/tenant') {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const { businessName, address, phoneWhatsapp, email, city, logoDataUrl } = (await request.json()) as Record<string, unknown>;
      if (typeof businessName !== 'string' || !businessName.trim()) {
        return json({ error: 'Business Name is required' }, 400);
      }
      const logoCheck = logoDataUrl !== undefined ? parseValidatedLogoDataUrl(logoDataUrl) : null;
      if (logoCheck && logoCheck.ok === false) {
        return json({ error: logoCheck.error }, 400);
      }

      const currentTenant = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      const prevLogoKey = currentTenant?.logo_key || null;
      let nextLogoKey = prevLogoKey;

      if (logoDataUrl !== undefined) {
        if (logoCheck && logoCheck.ok && logoCheck.value) {
          nextLogoKey = buildLogoObjectKey(authUser.tenantId, logoCheck.value.ext);
          await r2PutObject(env, nextLogoKey, logoCheck.value.bytes, logoCheck.value.contentType);
        } else {
          nextLogoKey = null;
        }
      }

      const updateParams: SqlParam[] = [
        businessName.trim(),
        typeof address === 'string' ? address.trim() : '',
        typeof phoneWhatsapp === 'string' ? phoneWhatsapp.trim() : '',
        typeof email === 'string' ? email.trim() : '',
        typeof city === 'string' && city.trim() ? city.trim() : 'Harare',
      ];
      let updateSql = `UPDATE tenants SET business_name = ?, address = ?, phone_whatsapp = ?, email = ?, city = ?, updated_at = ? WHERE id = ?`;
      if (logoDataUrl !== undefined) {
        updateSql = `UPDATE tenants SET business_name = ?, address = ?, phone_whatsapp = ?, email = ?, city = ?, logo_key = ?, updated_at = ? WHERE id = ?`;
        updateParams.push(nextLogoKey);
      }
      updateParams.push(Date.now(), authUser.tenantId);

      try {
        await db.run(updateSql, updateParams);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('no such column') || msg.includes('has no column')) {
          await ensureSchemaEvolution();
          await db.run(updateSql, updateParams);
        } else {
          if (nextLogoKey && nextLogoKey !== prevLogoKey) {
            await r2DeleteObject(env, nextLogoKey);
          }
          throw err;
        }
      }

      if (logoDataUrl !== undefined && prevLogoKey && prevLogoKey !== nextLogoKey) {
        await r2DeleteObject(env, prevLogoKey);
      }
      if (logoDataUrl !== undefined) {
        try {
          await db.run('UPDATE tenants SET logo_data_url = NULL WHERE id = ?', [authUser.tenantId]);
        } catch {
          // ignore if legacy column does not exist
        }
      }

      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'TENANT_UPDATED',
        targetType: 'tenant',
        targetId: authUser.tenantId,
        details: `Updated business profile: ${businessName.trim()}`,
      });
      const updated = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      return json({ tenant: serializeTenant(updated!) });
    }

    if (method === 'POST' && path === '/api/tenant/logo') {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const { logoDataUrl } = (await request.json()) as { logoDataUrl?: unknown };
      const parsed = parseValidatedLogoDataUrl(logoDataUrl);
      if (parsed.ok === false) {
        return json({ error: parsed.error }, 400);
      }

      const currentTenant = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      if (!currentTenant) return json({ error: 'Workspace not found' }, 404);
      const prevLogoKey = currentTenant.logo_key || null;

      let nextLogoKey: string | null = null;
      if (parsed.value) {
        nextLogoKey = buildLogoObjectKey(authUser.tenantId, parsed.value.ext);
        await r2PutObject(env, nextLogoKey, parsed.value.bytes, parsed.value.contentType);
      }

      try {
        await db.run('UPDATE tenants SET logo_key = ?, updated_at = ? WHERE id = ?', [
          nextLogoKey,
          Date.now(),
          authUser.tenantId,
        ]);
      } catch (err) {
        if (nextLogoKey) await r2DeleteObject(env, nextLogoKey);
        throw err;
      }

      if (prevLogoKey && prevLogoKey !== nextLogoKey) {
        await r2DeleteObject(env, prevLogoKey);
      }
      try {
        await db.run('UPDATE tenants SET logo_data_url = NULL WHERE id = ?', [authUser.tenantId]);
      } catch {
        // ignore
      }

      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: nextLogoKey ? 'TENANT_LOGO_UPDATED' : 'TENANT_LOGO_REMOVED',
        targetType: 'tenant',
        targetId: authUser.tenantId,
        details: nextLogoKey ? `Uploaded logo to R2 (${nextLogoKey})` : 'Removed company logo',
      });
      const updated = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      return json({ tenant: serializeTenant(updated!) });
    }

    if (method === 'DELETE' && path === '/api/tenant') {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const tenantId = authUser.tenantId;
      const existingTenant = await db.get<{ id: string; logo_key: string | null }>(
        'SELECT id, logo_key FROM tenants WHERE id = ?',
        [tenantId]
      );
      if (!existingTenant) {
        return json({ error: 'Workspace not found' }, 404);
      }

      await db.run('DELETE FROM notification_reads WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM workspace_notifications WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM audit_logs WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM invoices_quotes WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM debtor_payments WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM transaction_edit_requests WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM transactions WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM debtors WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM stock_items WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM users WHERE tenant_id = ?', [tenantId]);
      await db.run('DELETE FROM tenants WHERE id = ?', [tenantId]);

      if (existingTenant.logo_key) {
        await r2DeleteObject(env, existingTenant.logo_key);
      }

      return json(
        { ok: true, deletedTenantId: tenantId },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(null, request) }
      );
    }

    if (method === 'GET' && path === '/api/users') {
      if (authUser.role === 'sales_rep') return json({ error: 'Permission denied' }, 403);
      const rows = await db.all<Omit<UserRow, 'pin_hash'>>(
        `SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at
         FROM users WHERE tenant_id = ? ORDER BY created_at ASC`,
        [authUser.tenantId]
      );
      return json({ users: rows.map(serializeUser) });
    }

    if (method === 'POST' && path === '/api/users') {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const { username, displayName, role, pin } = (await request.json()) as Record<string, unknown>;
      if (typeof username !== 'string' || username.trim().length < 2) {
        return json({ error: 'Username must be at least 2 characters' }, 400);
      }
      if (role !== 'sales_rep' && role !== 'supervisor' && role !== 'admin') {
        return json({ error: 'Role must be sales_rep, supervisor, or admin' }, 400);
      }
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        return json({ error: 'Initial PIN must be 4 digits' }, 400);
      }
      const cleanUsername = username.trim().toLowerCase().replace(/\s+/g, '');
      const cleanDisplayName =
        typeof displayName === 'string' && displayName.trim() ? displayName.trim() : username.trim();
      const existing = await db.get<{ id: string }>(
        'SELECT id FROM users WHERE tenant_id = ? AND username = ?',
        [authUser.tenantId, cleanUsername]
      );
      if (existing) return json({ error: `Username "${cleanUsername}" already exists.` }, 409);

      const userId = generateId('usr');
      const now = Date.now();
      const pinHash = await hashPinPbkdf2(pin);
      await db.run(
        `INSERT INTO users (id, tenant_id, username, display_name, role, pin_hash, must_change_pin, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
        [userId, authUser.tenantId, cleanUsername, cleanDisplayName, role, pinHash, now, now]
      );
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'USER_CREATED',
        targetType: 'user',
        targetId: userId,
        details: `Created ${role} account @${cleanUsername}`,
      });
      const created = await db.get<Omit<UserRow, 'pin_hash'>>(
        'SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at FROM users WHERE id = ?',
        [userId]
      );
      return json({ user: serializeUser(created!) }, 201);
    }

    const userPatchMatch = path.match(/^\/api\/users\/([^/]+)$/);
    if (method === 'PATCH' && userPatchMatch) {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const targetId = decodeURIComponent(userPatchMatch[1]);
      const { role, isActive, resetPin, displayName } = (await request.json()) as Record<string, unknown>;
      const targetUser = await db.get<UserRow>(
        'SELECT * FROM users WHERE id = ? AND tenant_id = ?',
        [targetId, authUser.tenantId]
      );
      if (!targetUser) return json({ error: 'User not found' }, 404);
      if (targetUser.role === 'admin' && ((role && role !== 'admin') || isActive === false)) {
        const activeAdmins = await db.all<{ id: string }>(
          "SELECT id FROM users WHERE tenant_id = ? AND role = 'admin' AND is_active = 1",
          [authUser.tenantId]
        );
        if (activeAdmins.length <= 1) {
          return json({ error: 'Cannot demote or deactivate the sole active Admin.' }, 400);
        }
      }
      const nextRole: UserRole =
        role === 'admin' || role === 'supervisor' || role === 'sales_rep' ? role : targetUser.role;
      const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : targetUser.is_active;
      const nextDisplayName =
        typeof displayName === 'string' && displayName.trim() ? displayName.trim() : targetUser.display_name;
      let nextPinHash = targetUser.pin_hash;
      let nextMustChange = targetUser.must_change_pin;
      if (typeof resetPin === 'string') {
        if (!/^\d{4}$/.test(resetPin)) return json({ error: 'Reset PIN must be 4 digits' }, 400);
        nextPinHash = await hashPinPbkdf2(resetPin);
        nextMustChange = 1;
      }
      await db.run(
        `UPDATE users SET role = ?, is_active = ?, display_name = ?, pin_hash = ?, must_change_pin = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [nextRole, nextActive, nextDisplayName, nextPinHash, nextMustChange, Date.now(), targetId, authUser.tenantId]
      );
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'USER_UPDATED',
        targetType: 'user',
        targetId,
        details: `Updated @${targetUser.username} (role: ${nextRole}, active: ${nextActive === 1})`,
      });
      const updated = await db.get<Omit<UserRow, 'pin_hash'>>(
        'SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at FROM users WHERE id = ?',
        [targetId]
      );
      return json({ user: serializeUser(updated!) });
    }

    if (method === 'POST' && path === '/api/sync/push') {
      const body = (await request.json()) as {
        transactions?: Array<Record<string, unknown>>;
        debtors?: Array<Record<string, unknown>>;
        debtorPayments?: Array<Record<string, unknown>>;
        stockItems?: Array<Record<string, unknown>>;
        invoicesQuotes?: Array<Record<string, unknown>>;
      };
      const now = Date.now();
      const acceptedIds: Record<string, string[]> = {
        transactions: [],
        debtors: [],
        debtorPayments: [],
        stockItems: [],
        invoicesQuotes: [],
      };
      const rejectedReasons: Array<{ entity: string; id: string; reason: string }> = [];

      for (const d of body.debtors || []) {
        const id = String(d.id || '');
        if (!id || typeof d.name !== 'string' || !d.name.trim()) continue;
        const cleanName = d.name.trim();
        const existing = await db.get<{ id: string; tenant_id: string }>(
          'SELECT id, tenant_id FROM debtors WHERE id = ?',
          [id]
        );
        if (existing && existing.tenant_id !== authUser.tenantId) continue;

        const deletedAt =
          authUser.role === 'admin' && typeof d.deletedAt === 'number' ? d.deletedAt : null;
        const expectedRepaymentDate =
          typeof d.expectedRepaymentDate === 'number' && Number.isFinite(d.expectedRepaymentDate)
            ? d.expectedRepaymentDate
            : null;
        const notes = typeof d.notes === 'string' && d.notes.trim() ? d.notes.trim() : null;

        const writeDebtor = async () => {
          if (!existing) {
            await db.run(
              `INSERT INTO debtors (id, tenant_id, created_by_user_id, name, phone_number, expected_repayment_date, notes, created_at, updated_at, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                id,
                authUser.tenantId,
                authUser.userId,
                cleanName,
                typeof d.phoneNumber === 'string' ? d.phoneNumber : null,
                expectedRepaymentDate,
                notes,
                typeof d.createdAt === 'number' ? d.createdAt : now,
                now,
                deletedAt,
              ]
            );
          } else {
            await db.run(
              `UPDATE debtors
               SET name = ?, phone_number = ?, expected_repayment_date = ?, notes = ?, updated_at = ?, deleted_at = COALESCE(?, deleted_at)
               WHERE id = ? AND tenant_id = ?`,
              [
                cleanName,
                typeof d.phoneNumber === 'string' ? d.phoneNumber : null,
                expectedRepaymentDate,
                notes,
                now,
                deletedAt,
                id,
                authUser.tenantId,
              ]
            );
          }
        };

        try {
          await writeDebtor();
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          if (msg.includes('no such column') || msg.includes('has no column')) {
            await ensureSchemaEvolution();
            await writeDebtor();
          } else {
            throw err;
          }
        }
        acceptedIds.debtors.push(id);
      }

      // 2. Stock Items (RBAC: Only Admin and Supervisor have full CRUD; Sales Reps are read-only)
      for (const s of body.stockItems || []) {
        const id = String(s.id || '');
        if (!id || typeof s.name !== 'string' || !s.name.trim()) continue;
        if (authUser.role === 'sales_rep') {
          rejectedReasons.push({
            entity: 'stock_item',
            id,
            reason: 'Sales Reps have view-only inventory permissions.',
          });
          continue;
        }
        const existing = await db.get<{ id: string; tenant_id: string }>(
          'SELECT id, tenant_id FROM stock_items WHERE id = ?',
          [id]
        );
        if (existing && existing.tenant_id !== authUser.tenantId) continue;

        const canDeleteStock = authUser.role === 'admin' || authUser.role === 'supervisor';
        const deletedAt = canDeleteStock && typeof s.deletedAt === 'number' ? s.deletedAt : null;

        if (!existing) {
          await db.run(
            `INSERT INTO stock_items (id, tenant_id, name, barcode, unit, cost_price_usd, selling_price_usd, quantity_on_hand, low_stock_threshold, last_restocked_at, category, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              id,
              authUser.tenantId,
              s.name.trim(),
              typeof s.barcode === 'string' ? s.barcode : null,
              typeof s.unit === 'string' && s.unit.trim() ? s.unit.trim() : 'units',
              typeof s.costPriceUsd === 'number' ? s.costPriceUsd : null,
              typeof s.sellingPriceUsd === 'number' ? s.sellingPriceUsd : null,
              typeof s.quantityOnHand === 'number' ? s.quantityOnHand : 0,
              typeof s.lowStockThreshold === 'number' ? s.lowStockThreshold : 5,
              typeof s.lastRestockedAt === 'number' ? s.lastRestockedAt : now,
              typeof s.category === 'string' ? s.category : null,
              now,
              deletedAt,
            ]
          );
        } else {
          await db.run(
            `UPDATE stock_items SET name = ?, barcode = ?, unit = ?, cost_price_usd = ?, selling_price_usd = ?,
             quantity_on_hand = ?, low_stock_threshold = ?, last_restocked_at = ?, category = ?, updated_at = ?, deleted_at = COALESCE(?, deleted_at)
             WHERE id = ? AND tenant_id = ?`,
            [
              s.name.trim(),
              typeof s.barcode === 'string' ? s.barcode : null,
              typeof s.unit === 'string' && s.unit.trim() ? s.unit.trim() : 'units',
              typeof s.costPriceUsd === 'number' ? s.costPriceUsd : null,
              typeof s.sellingPriceUsd === 'number' ? s.sellingPriceUsd : null,
              typeof s.quantityOnHand === 'number' ? s.quantityOnHand : 0,
              typeof s.lowStockThreshold === 'number' ? s.lowStockThreshold : 5,
              typeof s.lastRestockedAt === 'number' ? s.lastRestockedAt : now,
              typeof s.category === 'string' ? s.category : null,
              now,
              deletedAt,
              id,
              authUser.tenantId,
            ]
          );
        }
        acceptedIds.stockItems.push(id);
      }

      for (const tx of body.transactions || []) {
        const id = String(tx.id || '');
        if (!id) continue;
        const txType = tx.type === 'expense' ? 'expense' : 'sale';
        const payMethod = tx.paymentMethod === 'ecocash' || tx.paymentMethod === 'credit' ? tx.paymentMethod : 'cash';
        const amountUsd = typeof tx.amountUsd === 'number' ? Math.round(tx.amountUsd) : 0;
        if (amountUsd <= 0) continue;

        const existing = await db.get<{ id: string; tenant_id: string }>(
          'SELECT id, tenant_id FROM transactions WHERE id = ?',
          [id]
        );
        if (existing) {
          if (existing.tenant_id !== authUser.tenantId) {
            rejectedReasons.push({ entity: 'transaction', id, reason: 'Cross-tenant access denied' });
            continue;
          }
          if (authUser.role !== 'admin') {
            rejectedReasons.push({
              entity: 'transaction',
              id,
              reason:
                authUser.role === 'sales_rep'
                  ? 'Sales Rep transactions are immutable once recorded.'
                  : 'Supervisors must submit an Edit Request for Admin approval.',
            });
            continue;
          }
          await db.run(
            `UPDATE transactions SET type = ?, amount_usd = ?, description = ?, category = ?, payment_method = ?,
             debtor_id = ?, stock_item_id = ?, quantity_sold = ?, unit_price_usd = ?, items_json = ?, notes = ?, updated_at = ?
             WHERE id = ? AND tenant_id = ?`,
            [
              txType,
              amountUsd,
              typeof tx.description === 'string' ? tx.description : null,
              typeof tx.category === 'string' ? tx.category : null,
              payMethod,
              typeof tx.debtorId === 'string' ? tx.debtorId : null,
              typeof tx.stockItemId === 'string' ? tx.stockItemId : null,
              typeof tx.quantitySold === 'number' ? tx.quantitySold : null,
              typeof tx.unitPriceUsd === 'number' ? tx.unitPriceUsd : null,
              Array.isArray(tx.items) ? JSON.stringify(tx.items) : null,
              typeof tx.notes === 'string' ? tx.notes : null,
              now,
              id,
              authUser.tenantId,
            ]
          );
        } else {
          const txCreatedAt = typeof tx.createdAt === 'number' ? tx.createdAt : now;
          const debtorIdVal = typeof tx.debtorId === 'string' ? tx.debtorId : null;
          const descVal = typeof tx.description === 'string' ? tx.description : null;
          const catVal = typeof tx.category === 'string' ? tx.category : null;
          const notesVal = typeof tx.notes === 'string' ? tx.notes : null;
          const itemsArr = Array.isArray(tx.items) ? tx.items : null;

          await db.run(
            `INSERT INTO transactions (
               id, tenant_id, created_by_user_id, created_by_name, type, amount_usd,
               description, category, payment_method, debtor_id, stock_item_id,
               quantity_sold, unit_price_usd, items_json, notes, is_reversed, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            [
              id,
              authUser.tenantId,
              authUser.userId,
              authUser.displayName,
              txType,
              amountUsd,
              descVal,
              catVal,
              payMethod,
              debtorIdVal,
              typeof tx.stockItemId === 'string' ? tx.stockItemId : null,
              typeof tx.quantitySold === 'number' ? tx.quantitySold : null,
              typeof tx.unitPriceUsd === 'number' ? tx.unitPriceUsd : null,
              itemsArr ? JSON.stringify(itemsArr) : null,
              notesVal,
              txCreatedAt,
              now,
            ]
          );

          // Atomically decrement sold stock quantities on new sales (especially for Sales Reps)
          if (txType === 'sale') {
            if (itemsArr && itemsArr.length > 0) {
              for (const li of itemsArr as Array<{ stockItemId?: string; quantity?: number }>) {
                if (li.stockItemId && typeof li.quantity === 'number' && li.quantity > 0) {
                  await db.run(
                    'UPDATE stock_items SET quantity_on_hand = MAX(0, quantity_on_hand - ?), updated_at = ? WHERE id = ? AND tenant_id = ?',
                    [li.quantity, now, li.stockItemId, authUser.tenantId]
                  );
                }
              }
            } else if (typeof tx.stockItemId === 'string' && typeof tx.quantitySold === 'number' && tx.quantitySold > 0) {
              await db.run(
                'UPDATE stock_items SET quantity_on_hand = MAX(0, quantity_on_hand - ?), updated_at = ? WHERE id = ? AND tenant_id = ?',
                [tx.quantitySold, now, tx.stockItemId, authUser.tenantId]
              );
            }
          }

          let debtorName: string | null = null;
          if (debtorIdVal) {
            const deb = await db.get<{ name: string }>(
              'SELECT name FROM debtors WHERE id = ? AND tenant_id = ?',
              [debtorIdVal, authUser.tenantId]
            );
            debtorName = deb?.name || null;
          }
          const amtText = `$${(amountUsd / 100).toFixed(2)}`;
          const eventType =
            txType === 'expense' ? 'expense' : payMethod === 'credit' ? 'credit_sale' : 'sale';
          const title =
            eventType === 'expense'
              ? `Expense by ${authUser.displayName} (${amtText})`
              : eventType === 'credit_sale'
              ? `Credit Sale by ${authUser.displayName} (${amtText})`
              : `New Sale by ${authUser.displayName} (${amtText})`;
          const itemSummary =
            itemsArr && itemsArr.length > 0
              ? (itemsArr as Array<{ name?: string; quantity?: number }>)
                  .map((i) => `${i.quantity || 1}x ${i.name || 'Item'}`)
                  .join(', ')
              : descVal || catVal || 'Transaction';
          const message =
            eventType === 'expense'
              ? `${authUser.displayName} recorded an expense of ${amtText} (${catVal || 'Expense'}): ${itemSummary}`
              : eventType === 'credit_sale'
              ? `${authUser.displayName} recorded a CREDIT sale of ${amtText}${debtorName ? ` for ${debtorName}` : ''}: ${itemSummary}`
              : `${authUser.displayName} recorded a ${payMethod.toUpperCase()} sale of ${amtText}: ${itemSummary}`;

          await writeWorkspaceNotification({
            tenantId: authUser.tenantId,
            txId: id,
            eventType,
            title,
            message,
            actorUserId: authUser.userId,
            actorName: authUser.displayName,
            amountUsd,
            paymentMethod: payMethod,
            createdAt: txCreatedAt,
            details: {
              txId: id,
              type: txType,
              amountUsd,
              paymentMethod: payMethod,
              category: catVal,
              description: descVal,
              debtorId: debtorIdVal,
              debtorName,
              items: itemsArr || undefined,
              notes: notesVal,
              actorUserId: authUser.userId,
              actorName: authUser.displayName,
              createdAt: txCreatedAt,
            },
          });
        }
        acceptedIds.transactions.push(id);
      }

      for (const p of body.debtorPayments || []) {
        const id = String(p.id || '');
        const debtorId = String(p.debtorId || '');
        const amountUsd = typeof p.amountUsd === 'number' ? Math.round(p.amountUsd) : 0;
        if (!id || !debtorId || amountUsd <= 0) continue;
        const existing = await db.get<{ id: string; tenant_id: string }>(
          'SELECT id, tenant_id FROM debtor_payments WHERE id = ?',
          [id]
        );
        if (existing) {
          if (existing.tenant_id !== authUser.tenantId) continue;
          acceptedIds.debtorPayments.push(id);
          continue;
        }
        const payCreatedAt = typeof p.createdAt === 'number' ? p.createdAt : now;
        const payNotes = typeof p.notes === 'string' ? p.notes : null;
        await db.run(
          `INSERT INTO debtor_payments (id, tenant_id, debtor_id, created_by_user_id, created_by_name, amount_usd, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, authUser.tenantId, debtorId, authUser.userId, authUser.displayName, amountUsd, payNotes, payCreatedAt, now]
        );
        const deb = await db.get<{ name: string }>(
          'SELECT name FROM debtors WHERE id = ? AND tenant_id = ?',
          [debtorId, authUser.tenantId]
        );
        const debtorName = deb?.name || 'Credit Customer';
        const amtText = `$${(amountUsd / 100).toFixed(2)}`;
        await writeWorkspaceNotification({
          tenantId: authUser.tenantId,
          txId: id,
          eventType: 'debt_repayment',
          title: `Credit Repayment by ${authUser.displayName} (${amtText})`,
          message: `${authUser.displayName} collected ${amtText} credit repayment from ${debtorName}`,
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          amountUsd,
          paymentMethod: 'cash',
          createdAt: payCreatedAt,
          details: {
            txId: id,
            type: 'debt_repayment',
            amountUsd,
            paymentMethod: 'cash',
            debtorId,
            debtorName,
            description: `Debt Repayment from ${debtorName}`,
            notes: payNotes,
            actorUserId: authUser.userId,
            actorName: authUser.displayName,
            createdAt: payCreatedAt,
          },
        });
        acceptedIds.debtorPayments.push(id);
      }

      for (const inv of body.invoicesQuotes || []) {
        const id = String(inv.id || '');
        if (!id || typeof inv.customerName !== 'string' || !inv.customerName.trim()) continue;
        const docType = inv.docType === 'quotation' ? 'quotation' : 'invoice';
        const status =
          typeof inv.status === 'string' &&
          ['draft', 'sent', 'accepted', 'paid', 'overdue', 'converted'].includes(inv.status)
            ? inv.status
            : 'draft';
        const existing = await db.get<{ id: string; tenant_id: string; created_by_user_id: string }>(
          'SELECT id, tenant_id, created_by_user_id FROM invoices_quotes WHERE id = ?',
          [id]
        );
        if (existing) {
          if (existing.tenant_id !== authUser.tenantId) continue;
          if (authUser.role === 'sales_rep' && existing.created_by_user_id !== authUser.userId) continue;
          await db.run(
            `UPDATE invoices_quotes SET doc_type = ?, customer_id = ?, customer_name = ?, customer_phone = ?, customer_address = ?,
             items_json = ?, subtotal_usd = ?, discount_usd = ?, total_usd = ?, status = ?, due_or_valid_until = ?, reminder_sent_at = ?, notes = ?, converted_tx_id = ?, updated_at = ?
             WHERE id = ? AND tenant_id = ?`,
            [
              docType,
              typeof inv.customerId === 'string' ? inv.customerId : null,
              inv.customerName.trim(),
              typeof inv.customerPhone === 'string' ? inv.customerPhone : null,
              typeof inv.customerAddress === 'string' ? inv.customerAddress : null,
              JSON.stringify(Array.isArray(inv.items) ? inv.items : []),
              typeof inv.subtotalUsd === 'number' ? inv.subtotalUsd : 0,
              typeof inv.discountUsd === 'number' ? inv.discountUsd : 0,
              typeof inv.totalUsd === 'number' ? inv.totalUsd : 0,
              status,
              typeof inv.dueOrValidUntil === 'number' ? inv.dueOrValidUntil : null,
              typeof inv.reminderSentAt === 'number' ? inv.reminderSentAt : null,
              typeof inv.notes === 'string' ? inv.notes : null,
              typeof inv.convertedTxId === 'string' ? inv.convertedTxId : null,
              now,
              id,
              authUser.tenantId,
            ]
          );
        } else {
          const requestedDocNumber =
            typeof inv.docNumber === 'string' && inv.docNumber.trim()
              ? inv.docNumber.trim()
              : `${docType === 'invoice' ? 'INV' : 'QUO'}-${Date.now().toString().slice(-4)}`;

          let candidateDocNumber = requestedDocNumber;
          const dup = await db.get<{ id: string }>(
            'SELECT id FROM invoices_quotes WHERE tenant_id = ? AND doc_number = ?',
            [authUser.tenantId, candidateDocNumber]
          );
          if (dup && dup.id !== id) {
            const prefixMatch = requestedDocNumber.match(/^([A-Za-z]+-)(\d+)$/);
            if (prefixMatch) {
              const prefix = prefixMatch[1];
              const existingNums = await db.all<{ doc_number: string }>(
                'SELECT doc_number FROM invoices_quotes WHERE tenant_id = ? AND doc_number LIKE ?',
                [authUser.tenantId, `${prefix}%`]
              );
              let maxSeq = Number(prefixMatch[2]) || 0;
              const usedSet = new Set(existingNums.map((r) => r.doc_number));
              for (const r of existingNums) {
                const m = r.doc_number.match(/^([A-Za-z]+-)(\d+)$/);
                if (m && m[1] === prefix) {
                  const n = Number(m[2]);
                  if (n > maxSeq) maxSeq = n;
                }
              }
              let nextSeq = maxSeq + 1;
              candidateDocNumber = `${prefix}${String(nextSeq).padStart(prefixMatch[2].length, '0')}`;
              while (usedSet.has(candidateDocNumber)) {
                nextSeq++;
                candidateDocNumber = `${prefix}${String(nextSeq).padStart(prefixMatch[2].length, '0')}`;
              }
            } else {
              candidateDocNumber = `${requestedDocNumber}-${id.slice(-4).toUpperCase()}`;
            }
          }

          const insertInvoice = async (docNum: string) => {
            await db.run(
              `INSERT INTO invoices_quotes (
                 id, tenant_id, doc_type, doc_number, created_by_user_id, created_by_name,
                 customer_id, customer_name, customer_phone, customer_address, items_json,
                 subtotal_usd, discount_usd, total_usd, status, due_or_valid_until, reminder_sent_at,
                 notes, converted_tx_id, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                id,
                authUser.tenantId,
                docType,
                docNum,
                authUser.userId,
                authUser.displayName,
                typeof inv.customerId === 'string' ? inv.customerId : null,
                String(inv.customerName || '').trim(),
                typeof inv.customerPhone === 'string' ? inv.customerPhone : null,
                typeof inv.customerAddress === 'string' ? inv.customerAddress : null,
                JSON.stringify(Array.isArray(inv.items) ? inv.items : []),
                typeof inv.subtotalUsd === 'number' ? inv.subtotalUsd : 0,
                typeof inv.discountUsd === 'number' ? inv.discountUsd : 0,
                typeof inv.totalUsd === 'number' ? inv.totalUsd : 0,
                status,
                typeof inv.dueOrValidUntil === 'number' ? inv.dueOrValidUntil : null,
                typeof inv.reminderSentAt === 'number' ? inv.reminderSentAt : null,
                typeof inv.notes === 'string' ? inv.notes : null,
                typeof inv.convertedTxId === 'string' ? inv.convertedTxId : null,
                typeof inv.createdAt === 'number' ? inv.createdAt : now,
                now,
              ]
            );
          };

          try {
            await insertInvoice(candidateDocNumber);
          } catch (err) {
            const msg = err instanceof Error ? err.message.toLowerCase() : '';
            if (msg.includes('unique')) {
              const rnd = new Uint8Array(2);
              crypto.getRandomValues(rnd);
              await insertInvoice(`${candidateDocNumber}-${bytesToHex(rnd).toUpperCase()}`);
            } else {
              throw err;
            }
          }
        }
        acceptedIds.invoicesQuotes.push(id);
      }

      return json({ ok: true, syncedAt: now, acceptedIds, rejectedReasons });
    }

    if (method === 'GET' && path === '/api/sync/pull') {
      let tenantRow = await db.get<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      if (tenantRow && !tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(db, env, tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await db.get<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }
      const txRows =
        authUser.role === 'sales_rep'
          ? await db.all<Record<string, unknown>>(
              `SELECT * FROM transactions WHERE tenant_id = ? AND created_by_user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`,
              [authUser.tenantId, authUser.userId]
            )
          : await db.all<Record<string, unknown>>(
              `SELECT * FROM transactions WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`,
              [authUser.tenantId]
            );
      const debtorRows = await db.all<Record<string, unknown>>(
        'SELECT * FROM debtors WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC',
        [authUser.tenantId]
      );
      const paymentRows =
        authUser.role === 'sales_rep'
          ? await db.all<Record<string, unknown>>(
              `SELECT * FROM debtor_payments WHERE tenant_id = ? AND created_by_user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`,
              [authUser.tenantId, authUser.userId]
            )
          : await db.all<Record<string, unknown>>(
              `SELECT * FROM debtor_payments WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`,
              [authUser.tenantId]
            );
      const stockRows = await db.all<Record<string, unknown>>(
        'SELECT * FROM stock_items WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY name ASC',
        [authUser.tenantId]
      );
      const invoiceRows =
        authUser.role === 'sales_rep'
          ? await db.all<Record<string, unknown>>(
              `SELECT * FROM invoices_quotes WHERE tenant_id = ? AND created_by_user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`,
              [authUser.tenantId, authUser.userId]
            )
          : await db.all<Record<string, unknown>>(
              `SELECT * FROM invoices_quotes WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`,
              [authUser.tenantId]
            );
      const editRequests =
        authUser.role === 'sales_rep'
          ? []
          : await db.all<Record<string, unknown>>(
              'SELECT * FROM transaction_edit_requests WHERE tenant_id = ? ORDER BY created_at DESC',
              [authUser.tenantId]
            );
      const staffUsers =
        authUser.role === 'sales_rep'
          ? []
          : await db.all<Omit<UserRow, 'pin_hash'>>(
              `SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at
               FROM users WHERE tenant_id = ? ORDER BY created_at ASC`,
              [authUser.tenantId]
            );

      let notifRows: Array<Record<string, unknown>> = [];
      if (authUser.role !== 'sales_rep') {
        const notifSql = `SELECT n.*, CASE WHEN r.notification_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
           FROM workspace_notifications n
           LEFT JOIN notification_reads r
             ON r.notification_id = n.id AND r.user_id = ?
           WHERE n.tenant_id = ?
           ORDER BY n.created_at DESC
           LIMIT 60`;
        try {
          notifRows = await db.all<Record<string, unknown>>(notifSql, [authUser.userId, authUser.tenantId]);
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          if (msg.includes('no such table')) {
            await ensureSchemaEvolution();
            notifRows = await db.all<Record<string, unknown>>(notifSql, [authUser.userId, authUser.tenantId]);
          } else {
            throw err;
          }
        }
      }

      const notifications = notifRows.map((n) => ({
        id: n.id,
        tenantId: n.tenant_id,
        txId: n.tx_id,
        eventType: n.event_type,
        title: n.title,
        message: n.message,
        actorUserId: n.actor_user_id,
        actorName: n.actor_name,
        amountUsd: n.amount_usd,
        paymentMethod: n.payment_method,
        details: n.details_json ? JSON.parse(String(n.details_json)) : {},
        isRead: n.is_read === 1,
        createdAt: n.created_at,
      }));

      return json({
        syncedAt: Date.now(),
        tenant: tenantRow ? serializeTenant(tenantRow) : null,
        transactions: txRows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          createdByUserId: r.created_by_user_id,
          createdByName: r.created_by_name,
          type: r.type,
          amountUsd: r.amount_usd,
          description: r.description,
          category: r.category,
          paymentMethod: r.payment_method,
          debtorId: r.debtor_id,
          stockItemId: r.stock_item_id,
          quantitySold: r.quantity_sold,
          unitPriceUsd: r.unit_price_usd,
          items: r.items_json ? JSON.parse(String(r.items_json)) : undefined,
          notes: r.notes,
          isReversed: r.is_reversed === 1,
          reversedByUserId: r.reversed_by_user_id,
          reversedByName: r.reversed_by_name,
          reversedReason: r.reversed_reason,
          reversedAt: r.reversed_at,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          syncStatus: 'synced',
        })),
        debtors: debtorRows.map((d) => ({
          id: d.id,
          tenantId: d.tenant_id,
          createdByUserId: d.created_by_user_id,
          name: d.name,
          phoneNumber: d.phone_number,
          expectedRepaymentDate: d.expected_repayment_date ?? null,
          notes: d.notes ?? null,
          createdAt: d.created_at,
          updatedAt: d.updated_at,
          syncStatus: 'synced',
        })),
        debtorPayments: paymentRows.map((p) => ({
          id: p.id,
          tenantId: p.tenant_id,
          debtorId: p.debtor_id,
          createdByUserId: p.created_by_user_id,
          createdByName: p.created_by_name,
          amountUsd: p.amount_usd,
          notes: p.notes,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
          syncStatus: 'synced',
        })),
        stockItems: stockRows.map((s) => ({
          id: s.id,
          tenantId: s.tenant_id,
          name: s.name,
          barcode: s.barcode,
          unit: s.unit,
          costPriceUsd: s.cost_price_usd,
          sellingPriceUsd: s.selling_price_usd,
          quantityOnHand: s.quantity_on_hand,
          lowStockThreshold: s.low_stock_threshold,
          lastRestockedAt: s.last_restocked_at,
          category: s.category,
          updatedAt: s.updated_at,
          syncStatus: 'synced',
        })),
        invoicesQuotes: invoiceRows.map((inv) => ({
          id: inv.id,
          tenantId: inv.tenant_id,
          docType: inv.doc_type,
          docNumber: inv.doc_number,
          createdByUserId: inv.created_by_user_id,
          createdByName: inv.created_by_name,
          customerId: inv.customer_id,
          customerName: inv.customer_name,
          customerPhone: inv.customer_phone,
          customerAddress: inv.customer_address,
          items: inv.items_json ? JSON.parse(String(inv.items_json)) : [],
          subtotalUsd: inv.subtotal_usd,
          discountUsd: inv.discount_usd,
          totalUsd: inv.total_usd,
          status: inv.status,
          dueOrValidUntil: inv.due_or_valid_until,
          reminderSentAt: inv.reminder_sent_at ?? null,
          notes: inv.notes,
          convertedTxId: inv.converted_tx_id,
          createdAt: inv.created_at,
          updatedAt: inv.updated_at,
          syncStatus: 'synced',
        })),
        editRequests: editRequests.map((er) => ({
          id: er.id,
          tenantId: er.tenant_id,
          transactionId: er.transaction_id,
          requestedByUserId: er.requested_by_user_id,
          requestedByName: er.requested_by_name,
          reason: er.reason,
          proposedAmountUsd: er.proposed_amount_usd,
          proposedDescription: er.proposed_description,
          proposedPaymentMethod: er.proposed_payment_method,
          proposedNotes: er.proposed_notes,
          proposedItems: er.proposed_items_json ? JSON.parse(String(er.proposed_items_json)) : undefined,
          status: er.status,
          reviewedByUserId: er.reviewed_by_user_id,
          reviewedByName: er.reviewed_by_name,
          reviewNotes: er.review_notes,
          createdAt: er.created_at,
          reviewedAt: er.reviewed_at,
        })),
        staffUsers: staffUsers.map(serializeUser),
        notifications,
      });
    }

    const delStockMatch = path.match(/^\/api\/stock\/([^/]+)$/);
    if (method === 'DELETE' && delStockMatch) {
      if (authUser.role !== 'admin' && authUser.role !== 'supervisor') {
        return json({ error: 'Supervisor or Admin permission required' }, 403);
      }
      const stockId = decodeURIComponent(delStockMatch[1]);
      const now = Date.now();
      const res = await db.run(
        'UPDATE stock_items SET deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        [now, now, stockId, authUser.tenantId]
      );
      if (res.changes === 0) return json({ error: 'Stock item not found' }, 404);
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'STOCK_DELETED',
        targetType: 'stock_item',
        targetId: stockId,
        details: `Stock item removed by ${authUser.role}`,
      });
      return json({ ok: true });
    }

    if (method === 'GET' && path === '/api/notifications') {
      if (authUser.role !== 'admin' && authUser.role !== 'supervisor') {
        return json({ error: 'Permission denied' }, 403);
      }
      const notifSql = `SELECT n.*, CASE WHEN r.notification_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
         FROM workspace_notifications n
         LEFT JOIN notification_reads r
           ON r.notification_id = n.id AND r.user_id = ?
         WHERE n.tenant_id = ?
         ORDER BY n.created_at DESC
         LIMIT 60`;
      let rows: Array<Record<string, unknown>> = [];
      try {
        rows = await db.all<Record<string, unknown>>(notifSql, [authUser.userId, authUser.tenantId]);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('no such table')) {
          await ensureSchemaEvolution();
          rows = await db.all<Record<string, unknown>>(notifSql, [authUser.userId, authUser.tenantId]);
        } else {
          throw err;
        }
      }
      return json({
        notifications: rows.map((n) => ({
          id: n.id,
          tenantId: n.tenant_id,
          txId: n.tx_id,
          eventType: n.event_type,
          title: n.title,
          message: n.message,
          actorUserId: n.actor_user_id,
          actorName: n.actor_name,
          amountUsd: n.amount_usd,
          paymentMethod: n.payment_method,
          details: n.details_json ? JSON.parse(String(n.details_json)) : {},
          isRead: n.is_read === 1,
          createdAt: n.created_at,
        })),
      });
    }

    if (method === 'POST' && path === '/api/notifications/read-all') {
      if (authUser.role !== 'admin' && authUser.role !== 'supervisor') {
        return json({ error: 'Permission denied' }, 403);
      }
      const now = Date.now();
      let rows: Array<{ id: string }> = [];
      try {
        rows = await db.all<{ id: string }>(
          'SELECT id FROM workspace_notifications WHERE tenant_id = ?',
          [authUser.tenantId]
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('no such table')) {
          await ensureSchemaEvolution();
          rows = [];
        } else {
          throw err;
        }
      }
      for (const r of rows) {
        await db.run(
          `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, tenant_id, read_at)
           VALUES (?, ?, ?, ?)`,
          [r.id, authUser.userId, authUser.tenantId, now]
        );
      }
      return json({ ok: true });
    }

    const readNotifMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (method === 'POST' && readNotifMatch) {
      if (authUser.role !== 'admin' && authUser.role !== 'supervisor') {
        return json({ error: 'Permission denied' }, 403);
      }
      const notifId = decodeURIComponent(readNotifMatch[1]);
      try {
        await db.run(
          `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, tenant_id, read_at)
           VALUES (?, ?, ?, ?)`,
          [notifId, authUser.userId, authUser.tenantId, Date.now()]
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('no such table')) {
          await ensureSchemaEvolution();
          await db.run(
            `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, tenant_id, read_at)
             VALUES (?, ?, ?, ?)`,
            [notifId, authUser.userId, authUser.tenantId, Date.now()]
          );
        } else {
          throw err;
        }
      }
      return json({ ok: true });
    }

    const revMatch = path.match(/^\/api\/transactions\/([^/]+)\/reverse$/);
    if (method === 'POST' && revMatch) {
      if (authUser.role !== 'admin' && authUser.role !== 'supervisor') {
        return json({ error: 'Supervisor or Admin permission required' }, 403);
      }
      const txId = decodeURIComponent(revMatch[1]);
      const { reason } = (await request.json()) as { reason?: string };
      const tx = await db.get<{
        id: string;
        type: string;
        amount_usd: number;
        is_reversed: number;
        items_json: string | null;
        stock_item_id: string | null;
        quantity_sold: number | null;
      }>(
        'SELECT id, type, amount_usd, is_reversed, items_json, stock_item_id, quantity_sold FROM transactions WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
        [txId, authUser.tenantId]
      );
      if (!tx) return json({ error: 'Transaction not found' }, 404);
      if (tx.is_reversed === 1) return json({ error: 'Transaction already reversed' }, 400);

      const now = Date.now();
      const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim() : `Reversed by ${authUser.role}`;
      await db.run(
        `UPDATE transactions SET is_reversed = 1, reversed_by_user_id = ?, reversed_by_name = ?, reversed_reason = ?, reversed_at = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [authUser.userId, authUser.displayName, cleanReason, now, now, txId, authUser.tenantId]
      );

      if (tx.type === 'sale') {
        if (tx.items_json) {
          try {
            const items = JSON.parse(tx.items_json) as Array<{ stockItemId?: string; quantity?: number }>;
            for (const item of items) {
              if (item.stockItemId && item.quantity && item.quantity > 0) {
                await db.run(
                  'UPDATE stock_items SET quantity_on_hand = quantity_on_hand + ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
                  [item.quantity, now, item.stockItemId, authUser.tenantId]
                );
              }
            }
          } catch {
            // ignore
          }
        } else if (tx.stock_item_id && tx.quantity_sold && tx.quantity_sold > 0) {
          await db.run(
            'UPDATE stock_items SET quantity_on_hand = quantity_on_hand + ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
            [tx.quantity_sold, now, tx.stock_item_id, authUser.tenantId]
          );
        }
      }

      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'TRANSACTION_REVERSED',
        targetType: 'transaction',
        targetId: txId,
        details: `Reversed $${(tx.amount_usd / 100).toFixed(2)}: ${cleanReason}`,
      });
      await writeWorkspaceNotification({
        tenantId: authUser.tenantId,
        txId,
        eventType: 'reversal',
        title: `Sale Reversed by ${authUser.displayName} ($${(tx.amount_usd / 100).toFixed(2)})`,
        message: `${authUser.displayName} reversed a ${tx.type} of $${(tx.amount_usd / 100).toFixed(2)}. Reason: ${cleanReason}`,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        amountUsd: tx.amount_usd,
        paymentMethod: null,
        createdAt: now,
        details: {
          txId,
          type: tx.type,
          amountUsd: tx.amount_usd,
          reason: cleanReason,
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          createdAt: now,
        },
      });
      return json({ ok: true, reversedAt: now });
    }

    const delTxMatch = path.match(/^\/api\/transactions\/([^/]+)$/);
    if (method === 'DELETE' && delTxMatch) {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const txId = decodeURIComponent(delTxMatch[1]);
      const res = await db.run(
        'UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        [Date.now(), Date.now(), txId, authUser.tenantId]
      );
      if (res.changes === 0) return json({ error: 'Transaction not found' }, 404);
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'TRANSACTION_DELETED',
        targetType: 'transaction',
        targetId: txId,
        details: 'Transaction deleted by Admin',
      });
      return json({ ok: true });
    }

    if (method === 'POST' && path === '/api/edit-requests') {
      if (authUser.role !== 'supervisor' && authUser.role !== 'admin') {
        return json({ error: 'Supervisor or Admin permission required' }, 403);
      }
      const {
        transactionId,
        reason,
        proposedAmountUsd,
        proposedDescription,
        proposedPaymentMethod,
        proposedNotes,
        proposedItems,
      } = (await request.json()) as Record<string, unknown>;
      if (typeof transactionId !== 'string' || !transactionId) return json({ error: 'transactionId required' }, 400);
      if (typeof reason !== 'string' || !reason.trim()) return json({ error: 'Reason required' }, 400);
      if (typeof proposedAmountUsd !== 'number' || proposedAmountUsd <= 0) return json({ error: 'Valid amount required' }, 400);

      const tx = await db.get<{ id: string }>(
        'SELECT id FROM transactions WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
        [transactionId, authUser.tenantId]
      );
      if (!tx) return json({ error: 'Target transaction not found' }, 404);

      const payMethod =
        proposedPaymentMethod === 'ecocash' || proposedPaymentMethod === 'credit' ? proposedPaymentMethod : 'cash';
      const reqId = generateId('edreq');
      const now = Date.now();
      await db.run(
        `INSERT INTO transaction_edit_requests (
           id, tenant_id, transaction_id, requested_by_user_id, requested_by_name,
           reason, proposed_amount_usd, proposed_description, proposed_payment_method,
           proposed_notes, proposed_items_json, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        [
          reqId,
          authUser.tenantId,
          transactionId,
          authUser.userId,
          authUser.displayName,
          reason.trim(),
          Math.round(proposedAmountUsd),
          typeof proposedDescription === 'string' ? proposedDescription : null,
          payMethod,
          typeof proposedNotes === 'string' ? proposedNotes : null,
          Array.isArray(proposedItems) ? JSON.stringify(proposedItems) : null,
          now,
        ]
      );
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'EDIT_REQUEST_SUBMITTED',
        targetType: 'transaction',
        targetId: transactionId,
        details: `Requested edit to $${(Math.round(proposedAmountUsd) / 100).toFixed(2)}: ${reason.trim()}`,
      });
      await writeWorkspaceNotification({
        tenantId: authUser.tenantId,
        txId: transactionId,
        eventType: 'edit_request',
        title: `Edit Request from ${authUser.displayName} ($${(Math.round(proposedAmountUsd) / 100).toFixed(2)})`,
        message: `${authUser.displayName} requested Admin approval to edit a transaction to $${(Math.round(proposedAmountUsd) / 100).toFixed(2)}. Reason: ${reason.trim()}`,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        amountUsd: Math.round(proposedAmountUsd),
        paymentMethod: payMethod,
        createdAt: now,
        details: {
          txId: transactionId,
          editRequestId: reqId,
          amountUsd: Math.round(proposedAmountUsd),
          paymentMethod: payMethod,
          description: typeof proposedDescription === 'string' ? proposedDescription : null,
          reason: reason.trim(),
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          createdAt: now,
        },
      });
      return json({ ok: true, id: reqId }, 201);
    }

    const appMatch = path.match(/^\/api\/edit-requests\/([^/]+)\/approve$/);
    if (method === 'POST' && appMatch) {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const reqId = decodeURIComponent(appMatch[1]);
      const { reviewNotes } = (await request.json()) as { reviewNotes?: string };
      const editReq = await db.get<{
        id: string;
        transaction_id: string;
        proposed_amount_usd: number;
        proposed_description: string | null;
        proposed_payment_method: string;
        proposed_notes: string | null;
        proposed_items_json: string | null;
        status: string;
      }>('SELECT * FROM transaction_edit_requests WHERE id = ? AND tenant_id = ?', [reqId, authUser.tenantId]);
      if (!editReq) return json({ error: 'Edit request not found' }, 404);
      if (editReq.status !== 'pending') return json({ error: `Already ${editReq.status}` }, 400);

      const now = Date.now();
      await db.run(
        `UPDATE transactions SET amount_usd = ?, description = ?, payment_method = ?, notes = ?,
         items_json = COALESCE(?, items_json), updated_at = ? WHERE id = ? AND tenant_id = ?`,
        [
          editReq.proposed_amount_usd,
          editReq.proposed_description,
          editReq.proposed_payment_method,
          editReq.proposed_notes,
          editReq.proposed_items_json,
          now,
          editReq.transaction_id,
          authUser.tenantId,
        ]
      );
      await db.run(
        `UPDATE transaction_edit_requests SET status = 'approved', reviewed_by_user_id = ?, reviewed_by_name = ?, review_notes = ?, reviewed_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [authUser.userId, authUser.displayName, typeof reviewNotes === 'string' ? reviewNotes.trim() : 'Approved by Admin', now, reqId, authUser.tenantId]
      );
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'EDIT_REQUEST_APPROVED',
        targetType: 'transaction',
        targetId: editReq.transaction_id,
        details: `Approved supervisor edit request ${reqId}`,
      });
      return json({ ok: true });
    }

    const rejMatch = path.match(/^\/api\/edit-requests\/([^/]+)\/reject$/);
    if (method === 'POST' && rejMatch) {
      if (authUser.role !== 'admin') return json({ error: 'Admin permission required' }, 403);
      const reqId = decodeURIComponent(rejMatch[1]);
      const { reviewNotes } = (await request.json()) as { reviewNotes?: string };
      const res = await db.run(
        `UPDATE transaction_edit_requests SET status = 'rejected', reviewed_by_user_id = ?, reviewed_by_name = ?, review_notes = ?, reviewed_at = ?
         WHERE id = ? AND tenant_id = ? AND status = 'pending'`,
        [authUser.userId, authUser.displayName, typeof reviewNotes === 'string' && reviewNotes.trim() ? reviewNotes.trim() : 'Rejected by Admin', Date.now(), reqId, authUser.tenantId]
      );
      if (res.changes === 0) return json({ error: 'Pending edit request not found' }, 404);
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'EDIT_REQUEST_REJECTED',
        targetType: 'edit_request',
        targetId: reqId,
        details: `Rejected edit request: ${reviewNotes || 'No reason provided'}`,
      });
      return json({ ok: true });
    }

    if (method === 'GET' && path === '/api/audit-logs') {
      if (authUser.role !== 'admin' && authUser.role !== 'supervisor') {
        return json({ error: 'Permission denied' }, 403);
      }
      const rows = await db.all<Record<string, unknown>>(
        'SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100',
        [authUser.tenantId]
      );
      return json({ logs: rows });
    }

    if (method === 'POST' && path === '/api/admin/retention') {
      if (authUser.role !== 'admin') {
        return json({ error: 'Admin permission required' }, 403);
      }
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        // Optional body
      }
      const notificationDays =
        typeof body.notificationDays === 'number' ? body.notificationDays : undefined;
      const auditDays = typeof body.auditDays === 'number' ? body.auditDays : undefined;
      const report = await runRetentionMaintenance(env, {
        tenantId: authUser.tenantId,
        notificationDays,
        auditDays,
      });
      await writeAuditLog({
        tenantId: authUser.tenantId,
        actorUserId: authUser.userId,
        actorName: authUser.displayName,
        action: 'RETENTION_RUN',
        targetType: 'tenant',
        targetId: authUser.tenantId,
        details: `Pruned ${report.deletedNotifications} notifications (>${report.notificationRetentionDays}d) & ${report.deletedAuditLogs} audit logs (>${report.auditLogRetentionDays}d), archived ${report.archiveKeys.length} batch(es)`,
      });
      return json(report);
    }

    return json({ error: 'API route not found' }, 404);
  } catch (err) {
    console.error('Cloudflare API error:', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    if (msg.toLowerCase().includes('no such table')) {
      return json(
        {
          error:
            'D1 database tables have not been created yet. Open Cloudflare Dashboard -> D1 -> Console and execute the SQL schema.',
        },
        500
      );
    }
    return json({ error: msg }, 500);
  }
}
