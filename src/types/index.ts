/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Domain models for Comfort Pocket Ledger
 * Multi-tenant, RBAC, Offline-First Bookkeeping with Cloudflare D1 Sync
 */

export type UserRole = 'admin' | 'supervisor' | 'sales_rep';

export interface Tenant {
  id: string;
  workspaceCode: string;
  businessName: string;
  address: string;
  phoneWhatsapp: string;
  email?: string;
  city: string;
  logoKey?: string | null;
  logoUrl?: string | null;
  logoDataUrl?: string | null;
  createdAt: number;
  updatedAt?: number;
}

export interface StaffUser {
  id: string;
  tenantId: string;
  username: string;
  displayName: string;
  role: UserRole;
  mustChangePin: boolean;
  isActive: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface OfflineSessionRecord {
  tenant: Tenant;
  user: StaffUser;
  offlinePinSalt?: string;
  offlinePinHash?: string;
  lastSyncedAt?: number;
}

export type TransactionType = 'sale' | 'expense';

export type PaymentMethod = 'cash' | 'ecocash' | 'credit';

export type SyncStatus = 'pending' | 'synced';

export type ExpenseCategory =
  | 'Stock/Restock'
  | 'Transport'
  | 'Rent/Stall fee'
  | 'Airtime/Data'
  | 'Food'
  | 'Other';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Stock/Restock',
  'Transport',
  'Rent/Stall fee',
  'Airtime/Data',
  'Food',
  'Other',
];

export interface Vendor {
  id: string;
  businessName: string | null;
  ownerName: string | null;
  address?: string | null;
  city?: string | null;
  phoneNumber?: string | null;
  createdAt: number;
}

export interface TransactionLineItem {
  id: string;
  stockItemId?: string | null;
  name: string;
  quantity: number;
  unitPriceUsd: number; // in integer USD cents
  totalUsd: number; // in integer USD cents (quantity * unitPriceUsd)
  unit?: string;
  barcode?: string | null;
}

export interface Transaction {
  id: string;
  tenantId?: string;
  createdByUserId?: string;
  createdByName?: string;
  type: TransactionType;
  /** Amount in integer USD cents (e.g. $4.50 is 450) */
  amountUsd: number;
  description?: string | null;
  category?: ExpenseCategory | string | null;
  paymentMethod: PaymentMethod;
  /** Foreign key to Debtors table. Only present if paymentMethod === 'credit' */
  debtorId?: string | null;
  stockItemId?: string | null;
  quantitySold?: number | null;
  unitPriceUsd?: number | null;
  /** Itemized list of products in this sale / receipt */
  items?: TransactionLineItem[];
  createdAt: number; // Unix timestamp ms
  updatedAt?: number;
  notes?: string | null;
  isReversed?: boolean;
  reversedByUserId?: string | null;
  reversedByName?: string | null;
  reversedReason?: string | null;
  reversedAt?: number | null;
  syncStatus?: SyncStatus;
}

export interface TransactionEditRequest {
  id: string;
  tenantId: string;
  transactionId: string;
  requestedByUserId: string;
  requestedByName: string;
  reason: string;
  proposedAmountUsd: number;
  proposedDescription?: string | null;
  proposedPaymentMethod: PaymentMethod;
  proposedNotes?: string | null;
  proposedItems?: TransactionLineItem[];
  status: 'pending' | 'approved' | 'rejected';
  reviewedByUserId?: string | null;
  reviewedByName?: string | null;
  reviewNotes?: string | null;
  createdAt: number;
  reviewedAt?: number | null;
}

export interface Debtor {
  id: string;
  tenantId?: string;
  createdByUserId?: string;
  name: string;
  phoneNumber?: string | null;
  expectedRepaymentDate?: number | null;
  notes?: string | null;
  createdAt: number;
  updatedAt?: number;
  syncStatus?: SyncStatus;
}

export interface DebtorPayment {
  id: string;
  tenantId?: string;
  debtorId: string;
  createdByUserId?: string;
  createdByName?: string;
  /** Amount in integer USD cents */
  amountUsd: number;
  createdAt: number;
  updatedAt?: number;
  notes?: string | null;
  syncStatus?: SyncStatus;
}

export interface StockItem {
  id: string;
  tenantId?: string;
  name: string;
  barcode?: string | null;
  unit: string;
  costPriceUsd?: number | null;
  sellingPriceUsd?: number | null;
  quantityOnHand?: number | null;
  lowStockThreshold?: number | null;
  lastRestockedAt?: number | null;
  category?: string | null;
  updatedAt?: number;
  syncStatus?: SyncStatus;
}

export interface DebtorWithBalance extends Debtor {
  /** Computed as: sum(active credit sales) - sum(payments) in cents */
  balanceCents: number;
  totalCreditCents: number;
  totalPaidCents: number;
  lastActivityAt: number;
}

export type InvoiceDocType = 'invoice' | 'quotation';
export type InvoiceDocStatus = 'draft' | 'sent' | 'accepted' | 'paid' | 'overdue' | 'converted';

export interface InvoiceQuote {
  id: string;
  tenantId?: string;
  docType: InvoiceDocType;
  docNumber: string;
  createdByUserId?: string;
  createdByName?: string;
  customerId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  customerAddress?: string | null;
  items: TransactionLineItem[];
  subtotalUsd: number;
  discountUsd: number;
  totalUsd: number;
  status: InvoiceDocStatus;
  dueOrValidUntil?: number | null;
  reminderSentAt?: number | null;
  notes?: string | null;
  convertedTxId?: string | null;
  createdAt: number;
  updatedAt?: number;
  syncStatus?: SyncStatus;
}

export interface AuditLogEntry {
  id: string;
  tenant_id: string;
  actor_user_id: string;
  actor_name: string;
  action: string;
  target_type: string;
  target_id: string;
  details: string | null;
  created_at: number;
}

export type NotificationEventType =
  | 'sale'
  | 'expense'
  | 'credit_sale'
  | 'debt_repayment'
  | 'reversal'
  | 'edit_request'
  | 'eod_report_reminder'
  | 'monthly_report_reminder'
  | 'customer_credit_due'
  | 'invoice_due';

export interface WorkspaceNotificationDetails {
  txId?: string;
  editRequestId?: string;
  type?: string;
  amountUsd?: number;
  paymentMethod?: string | null;
  category?: string | null;
  description?: string | null;
  debtorId?: string | null;
  debtorName?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  expectedRepaymentDate?: number | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  dueOrValidUntil?: number | null;
  reminderSentAt?: number | null;
  cycleKey?: string;
  isOverdue?: boolean;
  reminderMessage?: string;
  whatsappHref?: string | null;
  smsHref?: string | null;
  items?: TransactionLineItem[];
  notes?: string | null;
  reason?: string | null;
  actorUserId?: string;
  actorName?: string;
  createdAt?: number;
}

export interface WorkspaceNotification {
  id: string;
  tenantId: string;
  txId: string;
  eventType: NotificationEventType;
  title: string;
  message: string;
  actorUserId: string;
  actorName: string;
  amountUsd: number;
  paymentMethod?: string | null;
  details: WorkspaceNotificationDetails;
  isRead: boolean;
  isLocalReminder?: boolean;
  createdAt: number;
}

export type SupportedLanguage = 'en' | 'sn' | 'nd';

export interface AppSettings {
  businessName: string;
  ownerName: string;
  address?: string;
  city?: string;
  phoneNumber?: string;
  email?: string;
  logoDataUrl?: string | null;
  language: SupportedLanguage;
  pinHash: string | null;
  isPinEnabled: boolean;
  currencySymbol: string;
  themeMode: 'light' | 'dark';
}
