-- ============================================================================
-- Comfort Pocket Ledger — Cloudflare D1 Multi-Tenant & RBAC Schema
-- Safe to paste directly into Cloudflare Dashboard -> D1 -> Console
-- Or run via CLI: npx wrangler d1 execute MY_DATABASE_BINDING --remote --file=./d1/schema.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  workspace_code TEXT UNIQUE NOT NULL,
  business_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone_whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Harare',
  logo_data_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'supervisor', 'sales_rep')),
  pin_hash TEXT NOT NULL,
  must_change_pin INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  UNIQUE(tenant_id, username)
);

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('sale', 'expense')),
  amount_usd INTEGER NOT NULL,
  description TEXT,
  category TEXT,
  payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'ecocash', 'credit')),
  debtor_id TEXT,
  stock_item_id TEXT,
  quantity_sold INTEGER,
  unit_price_usd INTEGER,
  items_json TEXT,
  notes TEXT,
  is_reversed INTEGER NOT NULL DEFAULT 0,
  reversed_by_user_id TEXT,
  reversed_by_name TEXT,
  reversed_reason TEXT,
  reversed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tx_tenant_created ON transactions(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tx_tenant_user ON transactions(tenant_id, created_by_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS transaction_edit_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  requested_by_user_id TEXT NOT NULL,
  requested_by_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  proposed_amount_usd INTEGER NOT NULL,
  proposed_description TEXT,
  proposed_payment_method TEXT NOT NULL CHECK(proposed_payment_method IN ('cash', 'ecocash', 'credit')),
  proposed_notes TEXT,
  proposed_items_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
  reviewed_by_user_id TEXT,
  reviewed_by_name TEXT,
  review_notes TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_edit_req_tenant_status ON transaction_edit_requests(tenant_id, status);

CREATE TABLE IF NOT EXISTS debtors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_by_user_id TEXT,
  name TEXT NOT NULL,
  phone_number TEXT,
  expected_repayment_date INTEGER,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_debtors_tenant ON debtors(tenant_id);

CREATE TABLE IF NOT EXISTS debtor_payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  debtor_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  amount_usd INTEGER NOT NULL,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  FOREIGN KEY (debtor_id) REFERENCES debtors(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_debtor_payments_tenant ON debtor_payments(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stock_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  barcode TEXT,
  unit TEXT NOT NULL DEFAULT 'units',
  cost_price_usd INTEGER,
  selling_price_usd INTEGER,
  quantity_on_hand INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  last_restocked_at INTEGER,
  category TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_stock_tenant ON stock_items(tenant_id);

CREATE TABLE IF NOT EXISTS invoices_quotes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK(doc_type IN ('invoice', 'quotation')),
  doc_number TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_address TEXT,
  items_json TEXT NOT NULL,
  subtotal_usd INTEGER NOT NULL,
  discount_usd INTEGER NOT NULL DEFAULT 0,
  total_usd INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'sent', 'accepted', 'paid', 'overdue', 'converted')),
  due_or_valid_until INTEGER,
  reminder_sent_at INTEGER,
  notes TEXT,
  converted_tx_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_invoices_tenant ON invoices_quotes(tenant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_tenant_doc_number ON invoices_quotes(tenant_id, doc_number);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS workspace_notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  tx_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('sale', 'expense', 'credit_sale', 'debt_repayment', 'reversal', 'edit_request')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  amount_usd INTEGER NOT NULL,
  payment_method TEXT,
  details_json TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notif_tenant ON workspace_notifications(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notif_created_at ON workspace_notifications(created_at);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (notification_id, user_id),
  FOREIGN KEY (notification_id) REFERENCES workspace_notifications(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notif_reads_user ON notification_reads(tenant_id, user_id);
