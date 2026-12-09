/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Full-Stack Express Server for Comfort Pocket Ledger
 * - Multi-Tenant Cloudflare D1 / SQLite SQL Backend
 * - Role-Based Access Control (Admin, Supervisor, Sales Rep)
 * - Offline-First Bidirectional Sync API
 * - Supervisor Edit Approval Workflow & Audit Trail
 */

import 'dotenv/config';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  dbAll,
  dbGet,
  dbRun,
  getD1RuntimeInfo,
  initD1Schema,
  isCloudflareD1Configured,
} from './server/db.ts';
import {
  buildArchiveObjectKey,
  buildLogoObjectKey,
  isCloudflareR2RestConfigured,
  isValidLogoKey,
  parseValidatedLogoDataUrl,
  r2DeleteObject,
  r2GetObject,
  r2PutObject,
} from './server/r2.ts';
import {
  hashServerPin,
  verifyServerPin,
  issueBearerToken,
  verifyBearerToken,
  requireAuth,
  requirePinUpdated,
  requireRole,
  SESSION_COOKIE_NAME,
  parseCookies,
  isRequestHttps,
  buildSessionCookieHeader,
  isCookieCsrfSafe,
} from './server/auth.ts';
import type { AuthenticatedRequest, UserRole } from './server/auth.ts';

const PORT = Number(process.env.PORT || 3000);

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function generateWorkspaceCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const c1 = letters[Math.floor(Math.random() * letters.length)];
  const c2 = letters[Math.floor(Math.random() * letters.length)];
  return `${c1}${c2}-${num}`;
}

async function writeAuditLog(params: {
  tenantId: string;
  actorUserId: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: string;
}): Promise<void> {
  await dbRun(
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
}): Promise<void> {
  await dbRun(
    `INSERT INTO workspace_notifications (
       id, tenant_id, tx_id, event_type, title, message,
       actor_user_id, actor_name, amount_usd, payment_method, details_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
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
    ]
  );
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

async function migrateLegacyLogosToR2(tenantId?: string): Promise<number> {
  let migrated = 0;
  try {
    const rows = tenantId
      ? await dbAll<{ id: string; logo_key: string | null; logo_data_url: string | null }>(
          `SELECT id, logo_key, logo_data_url FROM tenants
           WHERE id = ? AND logo_key IS NULL AND logo_data_url IS NOT NULL AND logo_data_url != ''`,
          [tenantId]
        )
      : await dbAll<{ id: string; logo_key: string | null; logo_data_url: string | null }>(
          `SELECT id, logo_key, logo_data_url FROM tenants
           WHERE logo_key IS NULL AND logo_data_url IS NOT NULL AND logo_data_url != ''`
        );

    for (const row of rows) {
      const parsed = parseValidatedLogoDataUrl(row.logo_data_url);
      if (!parsed.ok || !parsed.value) {
        await dbRun('UPDATE tenants SET logo_data_url = NULL WHERE id = ?', [row.id]);
        continue;
      }
      const key = buildLogoObjectKey(row.id, parsed.value.ext);
      await r2PutObject(key, parsed.value.bytes, parsed.value.contentType);
      await dbRun(
        'UPDATE tenants SET logo_key = ?, logo_data_url = NULL, updated_at = ? WHERE id = ?',
        [key, Date.now(), row.id]
      );
      migrated++;
    }
  } catch {
    // Legacy logo_data_url column is absent on fresh schemas
  }
  return migrated;
}

export async function runRetentionMaintenance(opts?: {
  tenantId?: string;
  notificationDays?: number;
  auditDays?: number;
}) {
  const rawNotifDays =
    opts?.notificationDays ?? Number(process.env.NOTIFICATION_RETENTION_DAYS || 90);
  const notificationRetentionDays = Math.min(
    180,
    Math.max(90, Number.isFinite(rawNotifDays) ? Math.round(rawNotifDays) : 90)
  );

  const rawAuditDays =
    opts?.auditDays ?? Number(process.env.AUDIT_LOG_RETENTION_DAYS || 180);
  const auditLogRetentionDays = Math.min(
    365,
    Math.max(90, Number.isFinite(rawAuditDays) ? Math.round(rawAuditDays) : 180)
  );

  const now = Date.now();
  const notifCutoff = now - notificationRetentionDays * 86_400_000;
  const auditCutoff = now - auditLogRetentionDays * 86_400_000;

  const migratedLogos = await migrateLegacyLogosToR2(opts?.tenantId);

  let archivedNotifications = 0;
  let deletedNotifications = 0;
  let deletedNotificationReads = 0;
  let archivedAuditLogs = 0;
  let deletedAuditLogs = 0;
  const archiveKeys: string[] = [];

  const batchLimit = 500;
  for (let round = 0; round < 20; round++) {
    const expiredNotifs = opts?.tenantId
      ? await dbAll<Record<string, unknown>>(
          `SELECT * FROM workspace_notifications
           WHERE tenant_id = ? AND created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [opts.tenantId, notifCutoff, batchLimit]
        )
      : await dbAll<Record<string, unknown>>(
          `SELECT * FROM workspace_notifications
           WHERE created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [notifCutoff, batchLimit]
        );
    if (expiredNotifs.length === 0) break;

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
        key,
        JSON.stringify({ archivedAt: now, retentionDays: notificationRetentionDays, count: rows.length, rows }),
        'application/json; charset=utf-8'
      );
      archiveKeys.push(key);
      archivedNotifications += rows.length;
    }

    for (const row of expiredNotifs) {
      const nid = String(row.id);
      const readsRes = await dbRun('DELETE FROM notification_reads WHERE notification_id = ?', [nid]);
      deletedNotificationReads += readsRes.changes;
      const delRes = await dbRun('DELETE FROM workspace_notifications WHERE id = ?', [nid]);
      deletedNotifications += delRes.changes;
    }

    if (expiredNotifs.length < batchLimit) break;
  }

  for (let round = 0; round < 20; round++) {
    const expiredAudits = opts?.tenantId
      ? await dbAll<Record<string, unknown>>(
          `SELECT * FROM audit_logs
           WHERE tenant_id = ? AND created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [opts.tenantId, auditCutoff, batchLimit]
        )
      : await dbAll<Record<string, unknown>>(
          `SELECT * FROM audit_logs
           WHERE created_at < ?
           ORDER BY created_at ASC LIMIT ?`,
          [auditCutoff, batchLimit]
        );
    if (expiredAudits.length === 0) break;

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
        key,
        JSON.stringify({ archivedAt: now, retentionDays: auditLogRetentionDays, count: rows.length, rows }),
        'application/json; charset=utf-8'
      );
      archiveKeys.push(key);
      archivedAuditLogs += rows.length;
    }

    for (const row of expiredAudits) {
      const delRes = await dbRun('DELETE FROM audit_logs WHERE id = ?', [String(row.id)]);
      deletedAuditLogs += delRes.changes;
    }

    if (expiredAudits.length < batchLimit) break;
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

async function startServer() {
  await initD1Schema();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // -------------------------------------------------------------
  // HEALTH, R2 LOGO SERVING & ENGINE INFO
  // -------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    const info = getD1RuntimeInfo();
    res.json({
      ok: true,
      databaseEngine: info.engine,
      databaseName: info.databaseName,
      r2StorageMode: isCloudflareR2RestConfigured ? 'cloudflare_r2_rest' : 'local_r2_mirror',
      timestamp: Date.now(),
    });
  });

  app.get('/api/logos/:tenantId/:fileName', async (req, res) => {
    try {
      const key = `logos/${req.params.tenantId}/${req.params.fileName}`;
      if (!isValidLogoKey(key)) {
        res.status(400).json({ error: 'Invalid logo path' });
        return;
      }
      const obj = await r2GetObject(key);
      if (!obj) {
        res.status(404).json({ error: 'Logo not found' });
        return;
      }
      res.setHeader('Content-Type', obj.contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(obj.bytes);
    } catch (err) {
      console.error('Serve logo error:', err);
      res.status(500).json({ error: 'Failed to load company logo' });
    }
  });

  // -------------------------------------------------------------
  // AUTH & TENANT SIGNUP ROUTES
  // -------------------------------------------------------------

  // 1. Admin Signup / Create Organization Tenant Workspace
  app.post('/api/auth/signup-tenant', async (req, res) => {
    try {
      const {
        businessName,
        address,
        phoneWhatsapp,
        email,
        city,
        logoDataUrl,
        adminUsername,
        adminDisplayName,
        pin,
      } = req.body as Record<string, unknown>;

      if (typeof businessName !== 'string' || !businessName.trim()) {
        res.status(400).json({ error: 'Business Name is required' });
        return;
      }
      if (typeof address !== 'string' || !address.trim()) {
        res.status(400).json({ error: 'Business Address is required' });
        return;
      }
      if (typeof phoneWhatsapp !== 'string' || !phoneWhatsapp.trim()) {
        res.status(400).json({ error: 'Phone / WhatsApp number is required' });
        return;
      }
      if (typeof adminUsername !== 'string' || adminUsername.trim().length < 2) {
        res.status(400).json({ error: 'Admin username must be at least 2 characters' });
        return;
      }
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        res.status(400).json({ error: 'PIN must be exactly 4 numeric digits' });
        return;
      }
      const logoCheck = parseValidatedLogoDataUrl(logoDataUrl);
      if (logoCheck.ok === false) {
        res.status(400).json({ error: logoCheck.error });
        return;
      }

      const cleanBizName = businessName.trim();
      const existingBiz = await dbGet<{ id: string }>(
        'SELECT id FROM tenants WHERE LOWER(business_name) = LOWER(?)',
        [cleanBizName]
      );
      if (existingBiz) {
        res.status(409).json({
          error: 'A business workspace with that name already exists. Please use a unique business name or sign in.',
        });
        return;
      }

      let workspaceCode = generateWorkspaceCode();
      for (let i = 0; i < 5; i++) {
        const dup = await dbGet<{ id: string }>(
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
      const cleanEmail = typeof email === 'string' ? email.trim().slice(0, 160) : '';

      let uploadedLogoKey: string | null = null;
      if (logoCheck.value) {
        uploadedLogoKey = buildLogoObjectKey(tenantId, logoCheck.value.ext);
        await r2PutObject(uploadedLogoKey, logoCheck.value.bytes, logoCheck.value.contentType);
      }

      try {
        await dbRun(
          `INSERT INTO tenants (id, workspace_code, business_name, address, phone_whatsapp, email, city, logo_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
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
          ]
        );
      } catch (insertErr) {
        if (uploadedLogoKey) await r2DeleteObject(uploadedLogoKey);
        throw insertErr;
      }

      const pinHash = hashServerPin(pin);
      await dbRun(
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

      const tenantRow = await dbGet<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [tenantId]
      );
      const userRow = await dbGet<UserRow>('SELECT * FROM users WHERE id = ?', [userId]);

      if (!tenantRow || !userRow) {
        res.status(500).json({ error: 'Failed to retrieve created workspace' });
        return;
      }

      const token = issueBearerToken(userRow);
      res.setHeader('Set-Cookie', buildSessionCookieHeader(token, isRequestHttps(req)));
      res.status(201).json({
        token,
        tenant: serializeTenant(tenantRow),
        user: serializeUser(userRow),
      });
    } catch (err) {
      console.error('Signup tenant error:', err);
      res.status(500).json({ error: 'Failed to create organization workspace' });
    }
  });

  // 2. User Login (Workspace Code or Business Name + Username + 4-Digit PIN)
  app.post('/api/auth/login', async (req, res) => {
    try {
      const { workspaceIdentifier, username, pin } = req.body as Record<string, unknown>;

      if (typeof workspaceIdentifier !== 'string' || !workspaceIdentifier.trim()) {
        res.status(400).json({ error: 'Workspace Code or Business Name is required' });
        return;
      }
      if (typeof username !== 'string' || !username.trim()) {
        res.status(400).json({ error: 'Username is required' });
        return;
      }
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        res.status(400).json({ error: 'PIN must be 4 numeric digits' });
        return;
      }

      const cleanWorkspace = workspaceIdentifier.trim();
      let tenantRow = await dbGet<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants
         WHERE UPPER(workspace_code) = UPPER(?)
            OR LOWER(business_name) = LOWER(?)
            OR id = ?`,
        [cleanWorkspace, cleanWorkspace, cleanWorkspace]
      );

      if (!tenantRow) {
        res.status(401).json({ error: 'Business workspace not found. Check your Workspace Code or Business Name.' });
        return;
      }

      const cleanUsername = username.trim().toLowerCase().replace(/\s+/g, '');
      const userRow = await dbGet<UserRow>(
        'SELECT * FROM users WHERE tenant_id = ? AND username = ?',
        [tenantRow.id, cleanUsername]
      );

      if (!userRow || userRow.is_active !== 1 || !verifyServerPin(pin, userRow.pin_hash)) {
        res.status(401).json({ error: 'Invalid username or 4-digit PIN' });
        return;
      }

      if (!tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await dbGet<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }

      const token = issueBearerToken(userRow);
      res.setHeader('Set-Cookie', buildSessionCookieHeader(token, isRequestHttps(req)));
      res.json({
        token,
        tenant: serializeTenant(tenantRow),
        user: serializeUser(userRow),
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Login failed' });
    }
  });

  // 3. Mandatory First-Login / Self-Service Secret PIN Change
  app.post('/api/auth/change-pin', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const { currentPin, newPin } = req.body as Record<string, unknown>;

      if (typeof currentPin !== 'string' || !/^\d{4}$/.test(currentPin)) {
        res.status(400).json({ error: 'Current 4-digit PIN is required' });
        return;
      }
      if (typeof newPin !== 'string' || !/^\d{4}$/.test(newPin)) {
        res.status(400).json({ error: 'New PIN must be exactly 4 numeric digits' });
        return;
      }

      const userRow = await dbGet<UserRow>(
        'SELECT * FROM users WHERE id = ? AND tenant_id = ?',
        [authUser.userId, authUser.tenantId]
      );

      if (!userRow || !verifyServerPin(currentPin, userRow.pin_hash)) {
        res.status(401).json({ error: 'Current PIN is incorrect' });
        return;
      }

      if (authUser.mustChangePin && currentPin === newPin) {
        res.status(400).json({
          error: 'Please choose a new personal secret PIN different from the temporary PIN assigned by your Admin.',
        });
        return;
      }

      const newHash = hashServerPin(newPin);
      const now = Date.now();
      await dbRun(
        'UPDATE users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ? AND tenant_id = ?',
        [newHash, now, authUser.userId, authUser.tenantId]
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

      const updatedUser = await dbGet<UserRow>('SELECT * FROM users WHERE id = ?', [authUser.userId]);
      const refreshedToken = issueBearerToken(updatedUser!);
      res.setHeader('Set-Cookie', buildSessionCookieHeader(refreshedToken, isRequestHttps(req)));
      res.json({ token: refreshedToken, user: serializeUser(updatedUser!) });
    } catch (err) {
      console.error('Change PIN error:', err);
      res.status(500).json({ error: 'Failed to update PIN' });
    }
  });

  // 4. Current Authenticated Session Context
  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    let tenantRow = await dbGet<TenantRow>(
      `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
      [authUser.tenantId]
    );
    const userRow = await dbGet<UserRow>('SELECT * FROM users WHERE id = ?', [authUser.userId]);
    if (!tenantRow || !userRow) {
      res.status(404).json({ error: 'Workspace or user not found' });
      return;
    }
    if (!tenantRow.logo_key) {
      const migrated = await migrateLegacyLogosToR2(tenantRow.id);
      if (migrated > 0) {
        tenantRow =
          (await dbGet<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
            tenantRow.id,
          ])) || tenantRow;
      }
    }
    res.json({
      tenant: serializeTenant(tenantRow),
      user: serializeUser(userRow),
    });
  });

  // 5. Silent Session Refresh via HttpOnly Cookie (restores in-memory Bearer token on reload / reconnect)
  app.post('/api/auth/session-refresh', async (req, res) => {
    try {
      if (!isCookieCsrfSafe(req)) {
        res.status(403).json({ error: 'Cross-origin request verification failed' });
        return;
      }
      const authHeader = req.headers.authorization;
      const cookies = parseCookies(req.headers.cookie);
      const token =
        (authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
        cookies[SESSION_COOKIE_NAME] ||
        '';
      if (!token) {
        res.status(401).json({ error: 'No active session cookie' });
        return;
      }
      const decoded = verifyBearerToken(token);
      if (!decoded) {
        res.setHeader('Set-Cookie', buildSessionCookieHeader(null, isRequestHttps(req)));
        res.status(401).json({ error: 'Session expired' });
        return;
      }
      let tenantRow = await dbGet<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [decoded.tid]
      );
      const userRow = await dbGet<UserRow>(
        'SELECT * FROM users WHERE id = ? AND tenant_id = ?',
        [decoded.uid, decoded.tid]
      );
      if (!tenantRow || !userRow || userRow.is_active !== 1) {
        res.setHeader('Set-Cookie', buildSessionCookieHeader(null, isRequestHttps(req)));
        res.status(401).json({ error: 'Account inactive or not found' });
        return;
      }
      if (!tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await dbGet<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }
      const refreshedToken = issueBearerToken(userRow);
      res.setHeader('Set-Cookie', buildSessionCookieHeader(refreshedToken, isRequestHttps(req)));
      res.json({
        token: refreshedToken,
        tenant: serializeTenant(tenantRow),
        user: serializeUser(userRow),
      });
    } catch (err) {
      console.error('Session refresh error:', err);
      res.status(500).json({ error: 'Failed to refresh session' });
    }
  });

  // 6. Logout (clears HttpOnly session cookie)
  app.post('/api/auth/logout', (req, res) => {
    if (!isCookieCsrfSafe(req)) {
      res.status(403).json({ error: 'Cross-origin request verification failed' });
      return;
    }
    res.setHeader('Set-Cookie', buildSessionCookieHeader(null, isRequestHttps(req)));
    res.json({ ok: true });
  });

  // -------------------------------------------------------------
  // TENANT / ORGANIZATION MANAGEMENT (Admin Only for Mutations)
  // -------------------------------------------------------------
  app.put(
    '/api/tenant',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const { businessName, address, phoneWhatsapp, email, city, logoDataUrl } = req.body as Record<
          string,
          unknown
        >;

        if (typeof businessName !== 'string' || !businessName.trim()) {
          res.status(400).json({ error: 'Business Name is required' });
          return;
        }

        const logoCheck = logoDataUrl !== undefined ? parseValidatedLogoDataUrl(logoDataUrl) : null;
        if (logoCheck && logoCheck.ok === false) {
          res.status(400).json({ error: logoCheck.error });
          return;
        }

        const currentTenant = await dbGet<TenantRow>(
          `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
          [authUser.tenantId]
        );
        const prevLogoKey = currentTenant?.logo_key ?? null;
        let nextLogoKey = prevLogoKey;

        if (logoDataUrl !== undefined) {
          if (logoCheck && logoCheck.ok && logoCheck.value) {
            nextLogoKey = buildLogoObjectKey(authUser.tenantId, logoCheck.value.ext);
            await r2PutObject(nextLogoKey, logoCheck.value.bytes, logoCheck.value.contentType);
          } else {
            nextLogoKey = null;
          }
        }

        const nextEmail =
          typeof email === 'string' ? email.trim().slice(0, 160) : (currentTenant?.email ?? '');

        const now = Date.now();
        try {
          await dbRun(
            `UPDATE tenants
             SET business_name = ?, address = ?, phone_whatsapp = ?, email = ?, city = ?, logo_key = ?, updated_at = ?
             WHERE id = ?`,
            [
              businessName.trim(),
              typeof address === 'string' ? address.trim() : '',
              typeof phoneWhatsapp === 'string' ? phoneWhatsapp.trim() : '',
              nextEmail,
              typeof city === 'string' && city.trim() ? city.trim() : 'Harare',
              nextLogoKey,
              now,
              authUser.tenantId,
            ]
          );
        } catch (dbErr) {
          if (nextLogoKey && nextLogoKey !== prevLogoKey) {
            await r2DeleteObject(nextLogoKey);
          }
          throw dbErr;
        }

        if (logoDataUrl !== undefined && prevLogoKey && prevLogoKey !== nextLogoKey) {
          await r2DeleteObject(prevLogoKey);
        }
        if (logoDataUrl !== undefined) {
          try {
            await dbRun('UPDATE tenants SET logo_data_url = NULL WHERE id = ?', [authUser.tenantId]);
          } catch {
            // ignore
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

        const updated = await dbGet<TenantRow>(
          `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
          [authUser.tenantId]
        );
        res.json({ tenant: serializeTenant(updated!) });
      } catch (err) {
        console.error('Update tenant error:', err);
        res.status(500).json({ error: 'Failed to update business settings' });
      }
    }
  );

  app.post(
    '/api/tenant/logo',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const { logoDataUrl } = req.body as { logoDataUrl?: unknown };
        const parsed = parseValidatedLogoDataUrl(logoDataUrl);
        if (parsed.ok === false) {
          res.status(400).json({ error: parsed.error });
          return;
        }

        const currentTenant = await dbGet<TenantRow>(
          `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
          [authUser.tenantId]
        );
        if (!currentTenant) {
          res.status(404).json({ error: 'Workspace not found' });
          return;
        }
        const prevLogoKey = currentTenant.logo_key || null;

        let nextLogoKey: string | null = null;
        if (parsed.value) {
          nextLogoKey = buildLogoObjectKey(authUser.tenantId, parsed.value.ext);
          await r2PutObject(nextLogoKey, parsed.value.bytes, parsed.value.contentType);
        }

        try {
          await dbRun('UPDATE tenants SET logo_key = ?, updated_at = ? WHERE id = ?', [
            nextLogoKey,
            Date.now(),
            authUser.tenantId,
          ]);
        } catch (dbErr) {
          if (nextLogoKey) await r2DeleteObject(nextLogoKey);
          throw dbErr;
        }

        if (prevLogoKey && prevLogoKey !== nextLogoKey) {
          await r2DeleteObject(prevLogoKey);
        }
        try {
          await dbRun('UPDATE tenants SET logo_data_url = NULL WHERE id = ?', [authUser.tenantId]);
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

        const updated = await dbGet<TenantRow>(
          `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
          [authUser.tenantId]
        );
        res.json({ tenant: serializeTenant(updated!) });
      } catch (err) {
        console.error('Upload logo error:', err);
        res.status(500).json({ error: 'Failed to update company logo' });
      }
    }
  );

  // Permanent Admin-Only Company Workspace Deletion (deletes all tenant data & staff)
  app.delete(
    '/api/tenant',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const tenantId = authUser.tenantId;

        const existingTenant = await dbGet<{ id: string; logo_key: string | null }>(
          'SELECT id, logo_key FROM tenants WHERE id = ?',
          [tenantId]
        );
        if (!existingTenant) {
          res.status(404).json({ error: 'Workspace not found' });
          return;
        }

        // Child-to-parent scoped deletion across all tenant tables
        await dbRun('DELETE FROM notification_reads WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM workspace_notifications WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM audit_logs WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM invoices_quotes WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM debtor_payments WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM transaction_edit_requests WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM transactions WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM debtors WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM stock_items WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM users WHERE tenant_id = ?', [tenantId]);
        await dbRun('DELETE FROM tenants WHERE id = ?', [tenantId]);

        if (existingTenant.logo_key) {
          await r2DeleteObject(existingTenant.logo_key);
        }

        res.setHeader('Set-Cookie', buildSessionCookieHeader(null, isRequestHttps(req)));
        res.json({ ok: true, deletedTenantId: tenantId });
      } catch (err) {
        console.error('Delete tenant error:', err);
        res.status(500).json({ error: 'Failed to delete workspace and associated records' });
      }
    }
  );

  // -------------------------------------------------------------
  // STAFF & USER MANAGEMENT (RBAC)
  // -------------------------------------------------------------
  app.get(
    '/api/users',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const rows = await dbAll<Omit<UserRow, 'pin_hash'>>(
        `SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at
         FROM users WHERE tenant_id = ? ORDER BY created_at ASC`,
        [authUser.tenantId]
      );
      res.json({ users: rows.map(serializeUser) });
    }
  );

  // Admin creates Sales Rep or Supervisor credentials
  app.post(
    '/api/users',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const { username, displayName, role, pin } = req.body as Record<string, unknown>;

        if (typeof username !== 'string' || username.trim().length < 2) {
          res.status(400).json({ error: 'Username must be at least 2 characters' });
          return;
        }
        if (role !== 'sales_rep' && role !== 'supervisor' && role !== 'admin') {
          res.status(400).json({ error: 'Role must be sales_rep, supervisor, or admin' });
          return;
        }
        if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
          res.status(400).json({ error: 'Initial PIN must be exactly 4 numeric digits' });
          return;
        }

        const cleanUsername = username.trim().toLowerCase().replace(/\s+/g, '');
        const cleanDisplayName =
          typeof displayName === 'string' && displayName.trim() ? displayName.trim() : username.trim();

        const existing = await dbGet<{ id: string }>(
          'SELECT id FROM users WHERE tenant_id = ? AND username = ?',
          [authUser.tenantId, cleanUsername]
        );
        if (existing) {
          res.status(409).json({ error: `Username "${cleanUsername}" already exists in this business.` });
          return;
        }

        const userId = generateId('usr');
        const now = Date.now();
        const pinHash = hashServerPin(pin);

        await dbRun(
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
          details: `Created ${role} account for @${cleanUsername} (${cleanDisplayName})`,
        });

        const created = await dbGet<Omit<UserRow, 'pin_hash'>>(
          'SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at FROM users WHERE id = ?',
          [userId]
        );
        res.status(201).json({ user: serializeUser(created!) });
      } catch (err) {
        console.error('Create user error:', err);
        res.status(500).json({ error: 'Failed to create staff user' });
      }
    }
  );

  // Admin promotes/demotes role, toggles active status, or resets PIN
  app.patch(
    '/api/users/:id',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const targetId = req.params.id;
        const { role, isActive, resetPin, displayName } = req.body as Record<string, unknown>;

        const targetUser = await dbGet<UserRow>(
          'SELECT * FROM users WHERE id = ? AND tenant_id = ?',
          [targetId, authUser.tenantId]
        );
        if (!targetUser) {
          res.status(404).json({ error: 'User not found in your organization' });
          return;
        }

        // Prevent removing the last active admin
        if (targetUser.role === 'admin' && ((role && role !== 'admin') || isActive === false)) {
          const activeAdmins = await dbAll<{ id: string }>(
            "SELECT id FROM users WHERE tenant_id = ? AND role = 'admin' AND is_active = 1",
            [authUser.tenantId]
          );
          if (activeAdmins.length <= 1) {
            res.status(400).json({ error: 'Cannot demote or deactivate the sole active Admin of the business.' });
            return;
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
          if (!/^\d{4}$/.test(resetPin)) {
            res.status(400).json({ error: 'Reset PIN must be exactly 4 numeric digits' });
            return;
          }
          nextPinHash = hashServerPin(resetPin);
          nextMustChange = 1;
        }

        const now = Date.now();
        await dbRun(
          `UPDATE users SET role = ?, is_active = ?, display_name = ?, pin_hash = ?, must_change_pin = ?, updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
          [nextRole, nextActive, nextDisplayName, nextPinHash, nextMustChange, now, targetId, authUser.tenantId]
        );

        const changes: string[] = [];
        if (nextRole !== targetUser.role) changes.push(`role: ${targetUser.role} -> ${nextRole}`);
        if (nextActive !== targetUser.is_active) changes.push(`active: ${nextActive === 1}`);
        if (typeof resetPin === 'string') changes.push('PIN reset (must change on login)');

        await writeAuditLog({
          tenantId: authUser.tenantId,
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          action: 'USER_UPDATED',
          targetType: 'user',
          targetId,
          details: `Updated @${targetUser.username}: ${changes.join(', ') || 'profile'}`,
        });

        const updated = await dbGet<Omit<UserRow, 'pin_hash'>>(
          'SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at FROM users WHERE id = ?',
          [targetId]
        );
        res.json({ user: serializeUser(updated!) });
      } catch (err) {
        console.error('Update user error:', err);
        res.status(500).json({ error: 'Failed to update staff user' });
      }
    }
  );

  // -------------------------------------------------------------
  // OFFLINE-FIRST BIDIRECTIONAL SYNC ENGINE (TENANT + RBAC SCOPED)
  // -------------------------------------------------------------

  app.post('/api/sync/push', requireAuth, requirePinUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const body = req.body as {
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

      // 1. Customers / Debtors
      for (const d of body.debtors || []) {
        const id = String(d.id || '');
        if (!id || typeof d.name !== 'string' || !d.name.trim()) continue;
        const existing = await dbGet<{ id: string; tenant_id: string }>(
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

        if (!existing) {
          await dbRun(
            `INSERT INTO debtors (id, tenant_id, created_by_user_id, name, phone_number, expected_repayment_date, notes, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              id,
              authUser.tenantId,
              authUser.userId,
              d.name.trim(),
              typeof d.phoneNumber === 'string' ? d.phoneNumber : null,
              expectedRepaymentDate,
              notes,
              typeof d.createdAt === 'number' ? d.createdAt : now,
              now,
              deletedAt,
            ]
          );
        } else {
          await dbRun(
            `UPDATE debtors
             SET name = ?, phone_number = ?, expected_repayment_date = ?, notes = ?, updated_at = ?, deleted_at = COALESCE(?, deleted_at)
             WHERE id = ? AND tenant_id = ?`,
            [
              d.name.trim(),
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
        const existing = await dbGet<{ id: string; tenant_id: string }>(
          'SELECT id, tenant_id FROM stock_items WHERE id = ?',
          [id]
        );
        if (existing && existing.tenant_id !== authUser.tenantId) continue;

        const canDeleteStock = authUser.role === 'admin' || authUser.role === 'supervisor';
        const deletedAt = canDeleteStock && typeof s.deletedAt === 'number' ? s.deletedAt : null;

        if (!existing) {
          await dbRun(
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
          await dbRun(
            `UPDATE stock_items
             SET name = ?, barcode = ?, unit = ?, cost_price_usd = ?, selling_price_usd = ?,
                 quantity_on_hand = ?, low_stock_threshold = ?, last_restocked_at = ?, category = ?,
                 updated_at = ?, deleted_at = COALESCE(?, deleted_at)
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

      // 3. Transactions (Strict RBAC: sales_rep can ONLY insert new immutable transactions; cannot edit/delete)
      for (const tx of body.transactions || []) {
        const id = String(tx.id || '');
        if (!id) continue;
        const txType = tx.type === 'expense' ? 'expense' : 'sale';
        const payMethod =
          tx.paymentMethod === 'ecocash' || tx.paymentMethod === 'credit' ? tx.paymentMethod : 'cash';
        const amountUsd = typeof tx.amountUsd === 'number' ? Math.round(tx.amountUsd) : 0;
        if (amountUsd <= 0) continue;

        const existing = await dbGet<{
          id: string;
          tenant_id: string;
          created_by_user_id: string;
        }>('SELECT id, tenant_id, created_by_user_id FROM transactions WHERE id = ?', [id]);

        if (existing) {
          if (existing.tenant_id !== authUser.tenantId) {
            rejectedReasons.push({ entity: 'transaction', id, reason: 'Cross-tenant access denied' });
            continue;
          }
          // Only Admin can directly overwrite an existing transaction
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

          await dbRun(
            `UPDATE transactions
             SET type = ?, amount_usd = ?, description = ?, category = ?, payment_method = ?,
                 debtor_id = ?, stock_item_id = ?, quantity_sold = ?, unit_price_usd = ?,
                 items_json = ?, notes = ?, updated_at = ?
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
          acceptedIds.transactions.push(id);
        } else {
          const txCreatedAt = typeof tx.createdAt === 'number' ? tx.createdAt : now;
          const debtorIdVal = typeof tx.debtorId === 'string' ? tx.debtorId : null;
          const descVal = typeof tx.description === 'string' ? tx.description : null;
          const catVal = typeof tx.category === 'string' ? tx.category : null;
          const notesVal = typeof tx.notes === 'string' ? tx.notes : null;
          const itemsArr = Array.isArray(tx.items) ? tx.items : null;

          await dbRun(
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

          // Atomically decrement sold stock quantities on new sales (especially important for Sales Reps)
          if (txType === 'sale') {
            if (itemsArr && itemsArr.length > 0) {
              for (const li of itemsArr as Array<{ stockItemId?: string; quantity?: number }>) {
                if (li.stockItemId && typeof li.quantity === 'number' && li.quantity > 0) {
                  await dbRun(
                    'UPDATE stock_items SET quantity_on_hand = MAX(0, quantity_on_hand - ?), updated_at = ? WHERE id = ? AND tenant_id = ?',
                    [li.quantity, now, li.stockItemId, authUser.tenantId]
                  );
                }
              }
            } else if (typeof tx.stockItemId === 'string' && typeof tx.quantitySold === 'number' && tx.quantitySold > 0) {
              await dbRun(
                'UPDATE stock_items SET quantity_on_hand = MAX(0, quantity_on_hand - ?), updated_at = ? WHERE id = ? AND tenant_id = ?',
                [tx.quantitySold, now, tx.stockItemId, authUser.tenantId]
              );
            }
          }

          // Create Workspace Notification for Admins & Supervisors
          let debtorName: string | null = null;
          if (debtorIdVal) {
            const deb = await dbGet<{ name: string }>(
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

          acceptedIds.transactions.push(id);
        }
      }

      // 4. Debtor Payments
      for (const p of body.debtorPayments || []) {
        const id = String(p.id || '');
        const debtorId = String(p.debtorId || '');
        const amountUsd = typeof p.amountUsd === 'number' ? Math.round(p.amountUsd) : 0;
        if (!id || !debtorId || amountUsd <= 0) continue;

        const existing = await dbGet<{ id: string; tenant_id: string }>(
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

        await dbRun(
          `INSERT INTO debtor_payments (id, tenant_id, debtor_id, created_by_user_id, created_by_name, amount_usd, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            authUser.tenantId,
            debtorId,
            authUser.userId,
            authUser.displayName,
            amountUsd,
            payNotes,
            payCreatedAt,
            now,
          ]
        );

        const deb = await dbGet<{ name: string }>(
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

      // 5. Invoices & Quotations
      for (const inv of body.invoicesQuotes || []) {
        const id = String(inv.id || '');
        if (!id || typeof inv.customerName !== 'string' || !inv.customerName.trim()) continue;
        const docType = inv.docType === 'quotation' ? 'quotation' : 'invoice';
        const status =
          typeof inv.status === 'string' &&
          ['draft', 'sent', 'accepted', 'paid', 'overdue', 'converted'].includes(inv.status)
            ? inv.status
            : 'draft';

        const existing = await dbGet<{ id: string; tenant_id: string; created_by_user_id: string }>(
          'SELECT id, tenant_id, created_by_user_id FROM invoices_quotes WHERE id = ?',
          [id]
        );

        if (existing) {
          if (existing.tenant_id !== authUser.tenantId) continue;
          if (authUser.role === 'sales_rep' && existing.created_by_user_id !== authUser.userId) {
            continue;
          }
          await dbRun(
            `UPDATE invoices_quotes
             SET doc_type = ?, customer_id = ?, customer_name = ?, customer_phone = ?, customer_address = ?,
                 items_json = ?, subtotal_usd = ?, discount_usd = ?, total_usd = ?, status = ?,
                 due_or_valid_until = ?, reminder_sent_at = ?, notes = ?, converted_tx_id = ?, updated_at = ?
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
          const dup = await dbGet<{ id: string }>(
            'SELECT id FROM invoices_quotes WHERE tenant_id = ? AND doc_number = ?',
            [authUser.tenantId, candidateDocNumber]
          );
          if (dup && dup.id !== id) {
            const prefixMatch = requestedDocNumber.match(/^([A-Za-z]+-)(\d+)$/);
            if (prefixMatch) {
              const prefix = prefixMatch[1];
              const existingNums = await dbAll<{ doc_number: string }>(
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
            await dbRun(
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
              await insertInvoice(`${candidateDocNumber}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`);
            } else {
              throw err;
            }
          }
        }
        acceptedIds.invoicesQuotes.push(id);
      }

      res.json({
        ok: true,
        syncedAt: now,
        acceptedIds,
        rejectedReasons,
      });
    } catch (err) {
      console.error('Sync push error:', err);
      res.status(500).json({ error: 'Sync push failed' });
    }
  });

  // Role-Scoped Pull Sync
  app.get('/api/sync/pull', requireAuth, requirePinUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      let tenantRow = await dbGet<TenantRow>(
        `SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`,
        [authUser.tenantId]
      );
      if (tenantRow && !tenantRow.logo_key) {
        const migrated = await migrateLegacyLogosToR2(tenantRow.id);
        if (migrated > 0) {
          tenantRow =
            (await dbGet<TenantRow>(`SELECT ${TENANT_SELECT_COLS} FROM tenants WHERE id = ?`, [
              tenantRow.id,
            ])) || tenantRow;
        }
      }

      // Role-level row filtering on transactions!
      const txRows =
        authUser.role === 'sales_rep'
          ? await dbAll<Record<string, unknown>>(
              `SELECT * FROM transactions
               WHERE tenant_id = ? AND created_by_user_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC`,
              [authUser.tenantId, authUser.userId]
            )
          : await dbAll<Record<string, unknown>>(
              `SELECT * FROM transactions
               WHERE tenant_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC`,
              [authUser.tenantId]
            );

      const debtorRows = await dbAll<Record<string, unknown>>(
        'SELECT * FROM debtors WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC',
        [authUser.tenantId]
      );

      const paymentRows =
        authUser.role === 'sales_rep'
          ? await dbAll<Record<string, unknown>>(
              `SELECT * FROM debtor_payments
               WHERE tenant_id = ? AND created_by_user_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC`,
              [authUser.tenantId, authUser.userId]
            )
          : await dbAll<Record<string, unknown>>(
              `SELECT * FROM debtor_payments
               WHERE tenant_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC`,
              [authUser.tenantId]
            );

      const stockRows = await dbAll<Record<string, unknown>>(
        'SELECT * FROM stock_items WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY name ASC',
        [authUser.tenantId]
      );

      const invoiceRows =
        authUser.role === 'sales_rep'
          ? await dbAll<Record<string, unknown>>(
              `SELECT * FROM invoices_quotes
               WHERE tenant_id = ? AND created_by_user_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC`,
              [authUser.tenantId, authUser.userId]
            )
          : await dbAll<Record<string, unknown>>(
              `SELECT * FROM invoices_quotes
               WHERE tenant_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC`,
              [authUser.tenantId]
            );

      const editRequests =
        authUser.role === 'sales_rep'
          ? []
          : await dbAll<Record<string, unknown>>(
              'SELECT * FROM transaction_edit_requests WHERE tenant_id = ? ORDER BY created_at DESC',
              [authUser.tenantId]
            );

      const staffUsers =
        authUser.role === 'sales_rep'
          ? []
          : await dbAll<Omit<UserRow, 'pin_hash'>>(
              `SELECT id, tenant_id, username, display_name, role, must_change_pin, is_active, created_at, updated_at
               FROM users WHERE tenant_id = ? ORDER BY created_at ASC`,
              [authUser.tenantId]
            );

      const notifRows =
        authUser.role === 'sales_rep'
          ? []
          : await dbAll<Record<string, unknown>>(
              `SELECT n.*, CASE WHEN r.notification_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
               FROM workspace_notifications n
               LEFT JOIN notification_reads r
                 ON r.notification_id = n.id AND r.user_id = ?
               WHERE n.tenant_id = ?
               ORDER BY n.created_at DESC
               LIMIT 60`,
              [authUser.userId, authUser.tenantId]
            );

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

      res.json({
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
    } catch (err) {
      console.error('Sync pull error:', err);
      res.status(500).json({ error: 'Sync pull failed' });
    }
  });

  // -------------------------------------------------------------
  // STOCK DELETE (Admin & Supervisor only) + WORKSPACE NOTIFICATIONS
  // -------------------------------------------------------------
  app.delete(
    '/api/stock/:id',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const stockId = req.params.id;
        const now = Date.now();
        const result = await dbRun(
          'UPDATE stock_items SET deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
          [now, now, stockId, authUser.tenantId]
        );
        if (result.changes === 0) {
          res.status(404).json({ error: 'Stock item not found' });
          return;
        }
        await writeAuditLog({
          tenantId: authUser.tenantId,
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          action: 'STOCK_DELETED',
          targetType: 'stock_item',
          targetId: stockId,
          details: `Stock item removed by ${authUser.role}`,
        });
        res.json({ ok: true });
      } catch (err) {
        console.error('Delete stock error:', err);
        res.status(500).json({ error: 'Failed to delete stock item' });
      }
    }
  );

  app.get(
    '/api/notifications',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const rows = await dbAll<Record<string, unknown>>(
          `SELECT n.*, CASE WHEN r.notification_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
           FROM workspace_notifications n
           LEFT JOIN notification_reads r
             ON r.notification_id = n.id AND r.user_id = ?
           WHERE n.tenant_id = ?
           ORDER BY n.created_at DESC
           LIMIT 60`,
          [authUser.userId, authUser.tenantId]
        );
        const notifications = rows.map((n) => ({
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
        res.json({ notifications });
      } catch (err) {
        console.error('Get notifications error:', err);
        res.status(500).json({ error: 'Failed to load notifications' });
      }
    }
  );

  app.post(
    '/api/notifications/read-all',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const now = Date.now();
        const rows = await dbAll<{ id: string }>(
          'SELECT id FROM workspace_notifications WHERE tenant_id = ?',
          [authUser.tenantId]
        );
        for (const r of rows) {
          await dbRun(
            `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, tenant_id, read_at)
             VALUES (?, ?, ?, ?)`,
            [r.id, authUser.userId, authUser.tenantId, now]
          );
        }
        res.json({ ok: true });
      } catch (err) {
        console.error('Read all notifications error:', err);
        res.status(500).json({ error: 'Failed to mark notifications read' });
      }
    }
  );

  app.post(
    '/api/notifications/:id/read',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const notifId = req.params.id;
        await dbRun(
          `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, tenant_id, read_at)
           VALUES (?, ?, ?, ?)`,
          [notifId, authUser.userId, authUser.tenantId, Date.now()]
        );
        res.json({ ok: true });
      } catch (err) {
        console.error('Read notification error:', err);
        res.status(500).json({ error: 'Failed to mark notification read' });
      }
    }
  );

  // -------------------------------------------------------------
  // TRANSACTION REVERSALS, DELETIONS & SUPERVISOR EDIT APPROVALS
  // -------------------------------------------------------------

  // Supervisor or Admin reverses a sale (with audit trail & stock restoration)
  app.post(
    '/api/transactions/:id/reverse',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const txId = req.params.id;
        const { reason } = req.body as { reason?: string };

        const tx = await dbGet<{
          id: string;
          tenant_id: string;
          type: string;
          amount_usd: number;
          is_reversed: number;
          items_json: string | null;
          stock_item_id: string | null;
          quantity_sold: number | null;
        }>(
          'SELECT id, tenant_id, type, amount_usd, is_reversed, items_json, stock_item_id, quantity_sold FROM transactions WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
          [txId, authUser.tenantId]
        );

        if (!tx) {
          res.status(404).json({ error: 'Transaction not found in your workspace' });
          return;
        }
        if (tx.is_reversed === 1) {
          res.status(400).json({ error: 'Transaction is already reversed' });
          return;
        }

        const now = Date.now();
        const cleanReason =
          typeof reason === 'string' && reason.trim() ? reason.trim() : 'Reversed by ' + authUser.role;

        await dbRun(
          `UPDATE transactions
           SET is_reversed = 1, reversed_by_user_id = ?, reversed_by_name = ?, reversed_reason = ?, reversed_at = ?, updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
          [authUser.userId, authUser.displayName, cleanReason, now, now, txId, authUser.tenantId]
        );

        // Restore stock items if applicable
        if (tx.type === 'sale') {
          if (tx.items_json) {
            try {
              const items = JSON.parse(tx.items_json) as Array<{ stockItemId?: string; quantity?: number }>;
              for (const item of items) {
                if (item.stockItemId && item.quantity && item.quantity > 0) {
                  await dbRun(
                    'UPDATE stock_items SET quantity_on_hand = quantity_on_hand + ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
                    [item.quantity, now, item.stockItemId, authUser.tenantId]
                  );
                }
              }
            } catch {
              // ignore malformed JSON
            }
          } else if (tx.stock_item_id && tx.quantity_sold && tx.quantity_sold > 0) {
            await dbRun(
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

        res.json({ ok: true, reversedAt: now });
      } catch (err) {
        console.error('Reverse tx error:', err);
        res.status(500).json({ error: 'Failed to reverse transaction' });
      }
    }
  );

  // Admin-only soft delete transaction
  app.delete(
    '/api/transactions/:id',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const txId = req.params.id;
        const now = Date.now();

        const result = await dbRun(
          'UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
          [now, now, txId, authUser.tenantId]
        );
        if (result.changes === 0) {
          res.status(404).json({ error: 'Transaction not found' });
          return;
        }

        await writeAuditLog({
          tenantId: authUser.tenantId,
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          action: 'TRANSACTION_DELETED',
          targetType: 'transaction',
          targetId: txId,
          details: 'Transaction deleted by Admin',
        });

        res.json({ ok: true });
      } catch (err) {
        console.error('Delete tx error:', err);
        res.status(500).json({ error: 'Failed to delete transaction' });
      }
    }
  );

  // Supervisor submits Edit Request (takes effect ONLY after Admin Approval)
  app.post(
    '/api/edit-requests',
    requireAuth,
    requirePinUpdated,
    requireRole('supervisor', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const {
          transactionId,
          reason,
          proposedAmountUsd,
          proposedDescription,
          proposedPaymentMethod,
          proposedNotes,
          proposedItems,
        } = req.body as Record<string, unknown>;

        if (typeof transactionId !== 'string' || !transactionId) {
          res.status(400).json({ error: 'transactionId is required' });
          return;
        }
        if (typeof reason !== 'string' || !reason.trim()) {
          res.status(400).json({ error: 'A reason for editing this sale is required' });
          return;
        }
        if (typeof proposedAmountUsd !== 'number' || proposedAmountUsd <= 0) {
          res.status(400).json({ error: 'Valid proposed amount is required' });
          return;
        }

        const tx = await dbGet<{ id: string }>(
          'SELECT id FROM transactions WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
          [transactionId, authUser.tenantId]
        );
        if (!tx) {
          res.status(404).json({ error: 'Target transaction not found' });
          return;
        }

        const payMethod =
          proposedPaymentMethod === 'ecocash' || proposedPaymentMethod === 'credit'
            ? proposedPaymentMethod
            : 'cash';
        const reqId = generateId('edreq');
        const now = Date.now();

        await dbRun(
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

        res.status(201).json({ ok: true, id: reqId });
      } catch (err) {
        console.error('Create edit request error:', err);
        res.status(500).json({ error: 'Failed to submit edit request' });
      }
    }
  );

  // Admin approves Supervisor Edit Request -> atomically updates transaction
  app.post(
    '/api/edit-requests/:id/approve',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const reqId = req.params.id;
        const { reviewNotes } = req.body as { reviewNotes?: string };

        const editReq = await dbGet<{
          id: string;
          tenant_id: string;
          transaction_id: string;
          proposed_amount_usd: number;
          proposed_description: string | null;
          proposed_payment_method: string;
          proposed_notes: string | null;
          proposed_items_json: string | null;
          status: string;
        }>(
          'SELECT * FROM transaction_edit_requests WHERE id = ? AND tenant_id = ?',
          [reqId, authUser.tenantId]
        );

        if (!editReq) {
          res.status(404).json({ error: 'Edit request not found' });
          return;
        }
        if (editReq.status !== 'pending') {
          res.status(400).json({ error: `Edit request already ${editReq.status}` });
          return;
        }

        const now = Date.now();
        await dbRun(
          `UPDATE transactions
           SET amount_usd = ?, description = ?, payment_method = ?, notes = ?,
               items_json = COALESCE(?, items_json), updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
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

        await dbRun(
          `UPDATE transaction_edit_requests
           SET status = 'approved', reviewed_by_user_id = ?, reviewed_by_name = ?, review_notes = ?, reviewed_at = ?
           WHERE id = ? AND tenant_id = ?`,
          [
            authUser.userId,
            authUser.displayName,
            typeof reviewNotes === 'string' ? reviewNotes.trim() : 'Approved by Admin',
            now,
            reqId,
            authUser.tenantId,
          ]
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

        res.json({ ok: true });
      } catch (err) {
        console.error('Approve edit request error:', err);
        res.status(500).json({ error: 'Failed to approve edit request' });
      }
    }
  );

  // Admin rejects Supervisor Edit Request
  app.post(
    '/api/edit-requests/:id/reject',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const reqId = req.params.id;
        const { reviewNotes } = req.body as { reviewNotes?: string };
        const now = Date.now();

        const result = await dbRun(
          `UPDATE transaction_edit_requests
           SET status = 'rejected', reviewed_by_user_id = ?, reviewed_by_name = ?, review_notes = ?, reviewed_at = ?
           WHERE id = ? AND tenant_id = ? AND status = 'pending'`,
          [
            authUser.userId,
            authUser.displayName,
            typeof reviewNotes === 'string' && reviewNotes.trim() ? reviewNotes.trim() : 'Rejected by Admin',
            now,
            reqId,
            authUser.tenantId,
          ]
        );

        if (result.changes === 0) {
          res.status(404).json({ error: 'Pending edit request not found' });
          return;
        }

        await writeAuditLog({
          tenantId: authUser.tenantId,
          actorUserId: authUser.userId,
          actorName: authUser.displayName,
          action: 'EDIT_REQUEST_REJECTED',
          targetType: 'edit_request',
          targetId: reqId,
          details: `Rejected edit request: ${reviewNotes || 'No reason provided'}`,
        });

        res.json({ ok: true });
      } catch (err) {
        console.error('Reject edit request error:', err);
        res.status(500).json({ error: 'Failed to reject edit request' });
      }
    }
  );

  // Audit logs (Admin & Supervisor)
  app.get(
    '/api/audit-logs',
    requireAuth,
    requirePinUpdated,
    requireRole('admin', 'supervisor'),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const rows = await dbAll<Record<string, unknown>>(
        'SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100',
        [authUser.tenantId]
      );
      res.json({ logs: rows });
    }
  );

  // Admin-triggered Data Retention & R2 Archive Job (scoped to workspace)
  app.post(
    '/api/admin/retention',
    requireAuth,
    requirePinUpdated,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const body = (req.body || {}) as Record<string, unknown>;
        const notificationDays =
          typeof body.notificationDays === 'number' ? body.notificationDays : undefined;
        const auditDays = typeof body.auditDays === 'number' ? body.auditDays : undefined;

        const report = await runRetentionMaintenance({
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

        res.json(report);
      } catch (err) {
        console.error('Retention run error:', err);
        res.status(500).json({ error: 'Failed to execute retention maintenance' });
      }
    }
  );

  // -------------------------------------------------------------
  // VITE / STATIC SERVING
  // -------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Comfort Pocket Ledger Server running on http://0.0.0.0:${PORT} [DB: ${
        isCloudflareD1Configured ? 'Cloudflare D1' : 'Local SQLite D1-Compatible'
      }]`
    );
  });

  // Background retention & legacy logo sweep (15s after start, then every 12 hours)
  setTimeout(() => {
    runRetentionMaintenance().catch((err) => console.error('Startup retention sweep error:', err));
  }, 15_000).unref();

  setInterval(() => {
    runRetentionMaintenance().catch((err) => console.error('Periodic retention sweep error:', err));
  }, 12 * 60 * 60 * 1000).unref();
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
