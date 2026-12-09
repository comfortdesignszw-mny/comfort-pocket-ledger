/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dual-Mode Cloudflare D1 & Local SQLite Database Engine.
 * - When Cloudflare Env Variables / Secrets are configured:
 *   CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, and either
 *   CLOUDFLARE_D1_DATABASE_ID (or D1_DATABASE_ID) or CLOUDFLARE_D1_DATABASE_NAME (or D1_DATABASE_NAME),
 *   executes parameterized SQL queries directly against the Cloudflare D1 HTTP API.
 * - Otherwise, runs the identical D1 SQL schema on a local SQLite database file
 *   (./data/pocket_ledger_d1.sqlite) via better-sqlite3.
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type SqlParam = string | number | null;

export interface SqlResult<T = Record<string, unknown>> {
  results: T[];
  changes?: number;
}

const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
const cfDatabaseIdEnv =
  process.env.CLOUDFLARE_D1_DATABASE_ID?.trim() ||
  process.env.D1_DATABASE_ID?.trim() ||
  '';
const cfDatabaseName =
  process.env.CLOUDFLARE_D1_DATABASE_NAME?.trim() ||
  process.env.D1_DATABASE_NAME?.trim() ||
  '';
const cfApiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';

export const isCloudflareD1Configured = Boolean(
  cfAccountId && cfApiToken && (cfDatabaseIdEnv || cfDatabaseName)
);

let resolvedDatabaseId: string = cfDatabaseIdEnv;
let localDb: Database.Database | null = null;
let schemaInitialized = false;

export function getD1RuntimeInfo() {
  return {
    engine: isCloudflareD1Configured ? 'cloudflare_d1' : 'sqlite_d1_compatible',
    databaseName: cfDatabaseName || (isCloudflareD1Configured ? 'configured_by_id' : 'local_sqlite'),
    hasDatabaseId: Boolean(resolvedDatabaseId || cfDatabaseIdEnv),
  };
}

function getLocalDb(): Database.Database {
  if (!localDb) {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const dbPath = path.join(dataDir, 'pocket_ledger_d1.sqlite');
    localDb = new Database(dbPath);
    localDb.pragma('journal_mode = WAL');
    localDb.pragma('foreign_keys = ON');
  }
  return localDb;
}

async function resolveD1DatabaseId(): Promise<string> {
  if (resolvedDatabaseId) return resolvedDatabaseId;
  if (!cfAccountId || !cfApiToken || !cfDatabaseName) {
    throw new Error(
      'Missing Cloudflare D1 configuration. Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, and CLOUDFLARE_D1_DATABASE_ID (or CLOUDFLARE_D1_DATABASE_NAME).'
    );
  }

  const listUrl = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/d1/database?name=${encodeURIComponent(
    cfDatabaseName
  )}`;
  const res = await fetch(listUrl, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfApiToken}`,
    },
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to resolve D1 database "${cfDatabaseName}" (${res.status}): ${txt}`);
  }

  const data = (await res.json()) as {
    success: boolean;
    result?: Array<{ uuid: string; name: string }>;
  };

  const match = data.result?.find(
    (d) => d.name.toLowerCase() === cfDatabaseName.toLowerCase()
  ) || data.result?.[0];

  if (!match?.uuid) {
    throw new Error(`Cloudflare D1 database named "${cfDatabaseName}" was not found in account.`);
  }

  resolvedDatabaseId = match.uuid;
  return resolvedDatabaseId;
}

async function d1Fetch<T = Record<string, unknown>>(
  sql: string,
  params: SqlParam[] = []
): Promise<SqlResult<T>> {
  const databaseId = await resolveD1DatabaseId();
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/d1/database/${databaseId}/query`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfApiToken}`,
    },
    body: JSON.stringify({ sql, params }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Cloudflare D1 query error (${response.status}): ${text}`);
  }

  const payload = (await response.json()) as {
    success: boolean;
    errors?: Array<{ message: string }>;
    result?: Array<{ results?: T[]; meta?: { changes?: number } }>;
  };

  if (!payload.success || !payload.result?.[0]) {
    const errMsg = payload.errors?.map((e) => e.message).join('; ') || 'Unknown D1 error';
    throw new Error(`Cloudflare D1 error: ${errMsg}`);
  }

  return {
    results: payload.result[0].results || [],
    changes: payload.result[0].meta?.changes || 0,
  };
}

export async function dbAll<T = Record<string, unknown>>(
  sql: string,
  params: SqlParam[] = []
): Promise<T[]> {
  if (isCloudflareD1Configured) {
    const res = await d1Fetch<T>(sql, params);
    return res.results;
  }
  const db = getLocalDb();
  return db.prepare(sql).all(...params) as T[];
}

export async function dbGet<T = Record<string, unknown>>(
  sql: string,
  params: SqlParam[] = []
): Promise<T | undefined> {
  if (isCloudflareD1Configured) {
    const res = await d1Fetch<T>(sql, params);
    return res.results[0];
  }
  const db = getLocalDb();
  return db.prepare(sql).get(...params) as T | undefined;
}

export async function dbRun(
  sql: string,
  params: SqlParam[] = []
): Promise<{ changes: number }> {
  if (isCloudflareD1Configured) {
    const res = await d1Fetch(sql, params);
    return { changes: res.changes || 0 };
  }
  const db = getLocalDb();
  const info = db.prepare(sql).run(...params);
  return { changes: info.changes };
}

async function ensureUniqueInvoiceIndex(): Promise<void> {
  try {
    await dbRun(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_tenant_doc_number ON invoices_quotes(tenant_id, doc_number)'
    );
  } catch {
    // Pre-existing duplicate doc_number rows exist in same tenant; deduplicate safely without losing records
    const rows = await dbAll<{ id: string; tenant_id: string; doc_number: string }>(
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
        await dbRun('UPDATE invoices_quotes SET doc_number = ? WHERE id = ?', [candidate, r.id]);
        key = `${r.tenant_id}::${candidate}`;
      }
      seen.add(key);
    }
    await dbRun(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_tenant_doc_number ON invoices_quotes(tenant_id, doc_number)'
    );
  }
}

export async function initD1Schema(): Promise<void> {
  if (schemaInitialized) return;

  const schemaPath = path.resolve(process.cwd(), 'd1', 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');

  if (isCloudflareD1Configured) {
    const cleanedSql = schemaSql
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

    const statements = cleanedSql
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.toUpperCase().startsWith('PRAGMA'));

    for (const stmt of statements) {
      try {
        await d1Fetch(stmt);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (!msg.includes('unique')) {
          throw err;
        }
      }
    }

    try {
      const cols = await d1Fetch<{ name: string }>('PRAGMA table_info(tenants)');
      const names = new Set(cols.results.map((c) => c.name));
      if (!names.has('email')) {
        await d1Fetch("ALTER TABLE tenants ADD COLUMN email TEXT NOT NULL DEFAULT ''");
      }
      if (!names.has('logo_data_url')) {
        await d1Fetch('ALTER TABLE tenants ADD COLUMN logo_data_url TEXT');
      }
      const debCols = await d1Fetch<{ name: string }>('PRAGMA table_info(debtors)');
      const debNames = new Set(debCols.results.map((c) => c.name));
      if (!debNames.has('expected_repayment_date')) {
        await d1Fetch('ALTER TABLE debtors ADD COLUMN expected_repayment_date INTEGER');
      }
      if (!debNames.has('notes')) {
        await d1Fetch('ALTER TABLE debtors ADD COLUMN notes TEXT');
      }
      const invCols = await d1Fetch<{ name: string }>('PRAGMA table_info(invoices_quotes)');
      const invNames = new Set(invCols.results.map((c) => c.name));
      if (!invNames.has('reminder_sent_at')) {
        await d1Fetch('ALTER TABLE invoices_quotes ADD COLUMN reminder_sent_at INTEGER');
      }
      await d1Fetch('CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at)');
      await d1Fetch('CREATE INDEX IF NOT EXISTS idx_notif_created_at ON workspace_notifications(created_at)');
    } catch {
      // ignore if already present
    }
    await ensureUniqueInvoiceIndex();
  } else {
    const db = getLocalDb();
    // Run DDL statements safely so pre-existing duplicate invoice rows get deduplicated before unique index creation
    const cleanedSql = schemaSql
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    const statements = cleanedSql
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.toUpperCase().startsWith('PRAGMA'));

    for (const stmt of statements) {
      if (stmt.toLowerCase().includes('idx_invoices_tenant_doc_number')) continue;
      db.exec(stmt);
    }

    const cols = db.prepare('PRAGMA table_info(tenants)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('email')) {
      db.exec("ALTER TABLE tenants ADD COLUMN email TEXT NOT NULL DEFAULT ''");
    }
    if (!names.has('logo_data_url')) {
      db.exec('ALTER TABLE tenants ADD COLUMN logo_data_url TEXT');
    }
    const debCols = db.prepare('PRAGMA table_info(debtors)').all() as Array<{ name: string }>;
    const debNames = new Set(debCols.map((c) => c.name));
    if (!debNames.has('expected_repayment_date')) {
      db.exec('ALTER TABLE debtors ADD COLUMN expected_repayment_date INTEGER');
    }
    if (!debNames.has('notes')) {
      db.exec('ALTER TABLE debtors ADD COLUMN notes TEXT');
    }
    const invCols = db.prepare('PRAGMA table_info(invoices_quotes)').all() as Array<{ name: string }>;
    const invNames = new Set(invCols.map((c) => c.name));
    if (!invNames.has('reminder_sent_at')) {
      db.exec('ALTER TABLE invoices_quotes ADD COLUMN reminder_sent_at INTEGER');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notif_created_at ON workspace_notifications(created_at)');
    await ensureUniqueInvoiceIndex();
  }

  schemaInitialized = true;
}
