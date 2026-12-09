/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R2 Object Storage Driver for Node.js Express Server
 * - Uses Cloudflare R2 REST API when CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN + CLOUDFLARE_R2_BUCKET_NAME are set.
 * - Falls back to local disk R2-mirror storage (./data/r2_objects) with strict path confinement in dev/preview.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
const cfApiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';
const cfR2Bucket =
  process.env.CLOUDFLARE_R2_BUCKET_NAME?.trim() ||
  process.env.R2_BUCKET_NAME?.trim() ||
  '';

export const isCloudflareR2RestConfigured = Boolean(cfAccountId && cfApiToken && cfR2Bucket);

const LOCAL_R2_DIR = path.resolve(process.cwd(), 'data', 'r2_objects');

const LOGO_KEY_REGEX = /^logos\/[a-zA-Z0-9_-]+\/logo_\d+_[a-f0-9]+\.(png|jpg|webp)$/;
const ARCHIVE_KEY_REGEX = /^archives\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+\.json$/;

export function isValidR2Key(key: string): boolean {
  return LOGO_KEY_REGEX.test(key) || ARCHIVE_KEY_REGEX.test(key);
}

export function isValidLogoKey(key: string): boolean {
  return LOGO_KEY_REGEX.test(key);
}

export function buildLogoObjectKey(tenantId: string, ext: 'png' | 'jpg' | 'webp'): string {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '');
  const rand = crypto.randomBytes(4).toString('hex');
  return `logos/${safeTenantId}/logo_${Date.now()}_${rand}.${ext}`;
}

export function buildArchiveObjectKey(tenantId: string, kind: 'notifications' | 'audit_logs'): string {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dateStr = new Date().toISOString().split('T')[0];
  const rand = crypto.randomBytes(4).toString('hex');
  return `archives/${safeTenantId}/${kind}_${dateStr}_${rand}.json`;
}

export function parseValidatedLogoDataUrl(raw: unknown):
  | { ok: true; value: { bytes: Buffer; contentType: string; ext: 'png' | 'jpg' | 'webp' } | null }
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
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0 || bytes.length > 290_000) {
    return { ok: false, error: 'Company logo binary size exceeds limit (max 280KB)' };
  }
  return { ok: true, value: { bytes, contentType, ext } };
}

function resolveConfinedLocalPath(key: string): string {
  if (!isValidR2Key(key)) {
    throw new Error('Invalid object key format');
  }
  const resolved = path.resolve(LOCAL_R2_DIR, key);
  if (!resolved.startsWith(LOCAL_R2_DIR + path.sep)) {
    throw new Error('Object key escapes R2 storage directory');
  }
  return resolved;
}

function getContentTypeFromKey(key: string): string {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  if (key.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'image/jpeg';
}

export async function r2PutObject(
  key: string,
  body: Buffer | Uint8Array | string,
  contentType: string
): Promise<void> {
  if (!isValidR2Key(key)) {
    throw new Error('Refusing to write invalid R2 object key');
  }

  if (isCloudflareR2RestConfigured) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/r2/buckets/${encodeURIComponent(
      cfR2Bucket
    )}/objects/${key}`;
    const res = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfApiToken}`,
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

  const filePath = resolveConfinedLocalPath(key);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body);
}

export async function r2GetObject(
  key: string
): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!isValidR2Key(key)) return null;

  if (isCloudflareR2RestConfigured) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/r2/buckets/${encodeURIComponent(
      cfR2Bucket
    )}/objects/${key}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfApiToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Cloudflare R2 GET failed (${res.status}): ${txt}`);
    }
    const arr = await res.arrayBuffer();
    return {
      bytes: Buffer.from(arr),
      contentType: res.headers.get('content-type') || getContentTypeFromKey(key),
    };
  }

  const filePath = resolveConfinedLocalPath(key);
  if (!fs.existsSync(filePath)) return null;
  return {
    bytes: fs.readFileSync(filePath),
    contentType: getContentTypeFromKey(key),
  };
}

export async function r2DeleteObject(key: string | null | undefined): Promise<void> {
  if (!key || !isValidR2Key(key)) return;

  if (isCloudflareR2RestConfigured) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/r2/buckets/${encodeURIComponent(
      cfR2Bucket
    )}/objects/${key}`;
    await fetch(endpoint, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfApiToken}` },
    }).catch(() => {});
    return;
  }

  try {
    const filePath = resolveConfinedLocalPath(key);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failure
  }
}
