/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tenant-Isolated Offline-First Local Database + Sync Queue Layer
 *
 * Architectural Guarantees:
 * 1. Multi-Tenant Isolation: Every tenant workspace is stored under its own
 *    namespaced storage keys (`pocket_ledger_t_<tenantId>_*`), preventing any
 *    cross-business data leakage on shared devices.
 * 2. Offline-First & Bidirectional Sync Ready: Records track `syncStatus: 'pending' | 'synced'`
 *    and sync automatically with Cloudflare D1 / SQLite when online.
 * 3. Integer Cents Precision & Computed Balances: Debtor balances sum only
 *    active (non-reversed) credit sales minus repayments.
 * 4. Role-Based Visibility & Exports: Sales Reps see/export only their own records;
 *    Supervisors & Admins oversee all tenant records & compile multi-staff reports.
 * 5. Fresh Devices Start Empty: Zero fake/demo auto-seeding on boot.
 */

import {
  Transaction,
  Debtor,
  DebtorPayment,
  StockItem,
  Vendor,
  AppSettings,
  DebtorWithBalance,
  ExpenseCategory,
  Tenant,
  StaffUser,
  OfflineSessionRecord,
  InvoiceQuote,
  TransactionEditRequest,
  AuditLogEntry,
  TransactionLineItem,
  PaymentMethod,
} from '../types';
import { hashPin } from '../utils/formatters';

const SESSION_KEY = 'pocket_ledger_active_session_v2';
const OFFLINE_CREDS_KEY = 'pocket_ledger_offline_creds_v2';
const LAST_WORKSPACE_HINT_KEY = 'pocket_ledger_last_workspace_v2';
const GLOBAL_SETTINGS_KEY = 'pocket_ledger_settings_v1';

function tenantKey(tenantId: string, suffix: string): string {
  return `pocket_ledger_t_${tenantId}_${suffix}`;
}

// Event listener subscribers for reactive state updates
type StateChangeCallback = () => void;
const subscribers: Set<StateChangeCallback> = new Set();
let dbVersion = 0;

export function getDatabaseVersion(): number {
  return dbVersion;
}

export function subscribeToDatabase(callback: StateChangeCallback): () => void {
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
  };
}

function notifySubscribers(triggerSync = false) {
  dbVersion++;
  subscribers.forEach((cb) => {
    try {
      cb();
    } catch (e) {
      console.error('Error notifying database subscriber:', e);
    }
  });
  if (triggerSync && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pocket-ledger:local-mutation'));
  }
}

// -------------------------------------------------------------
// IN-MEMORY CACHES (TENANT-SCOPED)
// -------------------------------------------------------------

let activeSession: OfflineSessionRecord | null = null;
let loadedTenantId: string | null = null;

let transactionsCache: Transaction[] = [];
let debtorsCache: Debtor[] = [];
let debtorPaymentsCache: DebtorPayment[] = [];
let stockItemsCache: StockItem[] = [];
let invoicesQuotesCache: InvoiceQuote[] = [];
let editRequestsCache: TransactionEditRequest[] = [];
let staffUsersCache: StaffUser[] = [];
let auditLogsCache: AuditLogEntry[] = [];
let vendorCache: Vendor | null = null;

let settingsCache: AppSettings = {
  businessName: '',
  ownerName: '',
  address: '',
  city: 'Harare',
  phoneNumber: '',
  language: 'en',
  pinHash: null,
  isPinEnabled: false,
  currencySymbol: '$',
  themeMode: 'light',
};

let isInitialized = false;

function loadGlobalSettings(): void {
  try {
    const rawSettings = localStorage.getItem(GLOBAL_SETTINGS_KEY);
    if (rawSettings) {
      settingsCache = { ...settingsCache, ...JSON.parse(rawSettings) };
    }
  } catch (e) {
    console.error('Failed to read global settings:', e);
  }
}

function loadTenantDataIntoCache(tenant: Tenant, user?: StaffUser | null): void {
  const tid = tenant.id;
  loadedTenantId = tid;

  try {
    const rawTx = localStorage.getItem(tenantKey(tid, 'transactions'));
    transactionsCache = rawTx ? JSON.parse(rawTx) : [];

    const rawDebtors = localStorage.getItem(tenantKey(tid, 'debtors'));
    debtorsCache = rawDebtors ? JSON.parse(rawDebtors) : [];

    const rawPayments = localStorage.getItem(tenantKey(tid, 'debtor_payments'));
    debtorPaymentsCache = rawPayments ? JSON.parse(rawPayments) : [];

    const rawStock = localStorage.getItem(tenantKey(tid, 'stock_items'));
    stockItemsCache = rawStock ? JSON.parse(rawStock) : [];

    const rawInvoices = localStorage.getItem(tenantKey(tid, 'invoices_quotes'));
    invoicesQuotesCache = rawInvoices ? JSON.parse(rawInvoices) : [];

    const rawEditReqs = localStorage.getItem(tenantKey(tid, 'edit_requests'));
    editRequestsCache = rawEditReqs ? JSON.parse(rawEditReqs) : [];

    const rawStaff = localStorage.getItem(tenantKey(tid, 'staff_users'));
    staffUsersCache = rawStaff ? JSON.parse(rawStaff) : [];

    vendorCache = {
      id: tenant.id,
      businessName: tenant.businessName,
      ownerName: user?.displayName || '',
      address: tenant.address,
      city: tenant.city,
      phoneNumber: tenant.phoneWhatsapp,
      createdAt: tenant.createdAt,
    };

    settingsCache = {
      ...settingsCache,
      businessName: tenant.businessName,
      ownerName: user?.displayName || settingsCache.ownerName,
      address: tenant.address,
      city: tenant.city,
      phoneNumber: tenant.phoneWhatsapp,
    };
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
  } catch (err) {
    console.error('Failed loading tenant caches:', err);
  }
}

function clearCachesOnly(): void {
  loadedTenantId = null;
  transactionsCache = [];
  debtorsCache = [];
  debtorPaymentsCache = [];
  stockItemsCache = [];
  invoicesQuotesCache = [];
  editRequestsCache = [];
  staffUsersCache = [];
  auditLogsCache = [];
  vendorCache = null;
}

export function initDatabase(): void {
  if (isInitialized) return;
  loadGlobalSettings();

  try {
    const rawSession = localStorage.getItem(SESSION_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession) as OfflineSessionRecord;
      if (parsed?.tenant?.id && parsed?.user?.id) {
        activeSession = parsed;
        loadTenantDataIntoCache(parsed.tenant, parsed.user);
      }
    }
  } catch (err) {
    console.error('Failed to restore active session:', err);
  }

  isInitialized = true;
}

// -------------------------------------------------------------
// SESSION & OFFLINE CREDENTIALS MANAGEMENT
// -------------------------------------------------------------

export function getActiveSession(): OfflineSessionRecord | null {
  initDatabase();
  return activeSession;
}

export function getActiveTenant(): Tenant | null {
  initDatabase();
  return activeSession?.tenant || null;
}

export function getActiveUser(): StaffUser | null {
  initDatabase();
  return activeSession?.user || null;
}

export function getLastWorkspaceHint(): string {
  try {
    return localStorage.getItem(LAST_WORKSPACE_HINT_KEY) || '';
  } catch {
    return '';
  }
}

async function saveOfflinePinCredential(
  tenant: Tenant,
  user: StaffUser,
  plainPin: string
): Promise<void> {
  try {
    const salt = `${tenant.id}:${user.username.toLowerCase()}`;
    const pinHash = await hashPin(`${salt}:${plainPin}`);
    const raw = localStorage.getItem(OFFLINE_CREDS_KEY);
    const list: OfflineSessionRecord[] = raw ? JSON.parse(raw) : [];
    const filtered = list.filter(
      (item) => !(item.tenant.id === tenant.id && item.user.id === user.id)
    );
    filtered.unshift({
      tenant,
      user,
      offlinePinSalt: salt,
      offlinePinHash: pinHash,
    });
    localStorage.setItem(OFFLINE_CREDS_KEY, JSON.stringify(filtered.slice(0, 20)));
  } catch (e) {
    console.error('Offline credential store error:', e);
  }
}

export async function verifyOfflineLogin(
  workspaceIdentifier: string,
  username: string,
  pin: string
): Promise<OfflineSessionRecord | null> {
  try {
    const raw = localStorage.getItem(OFFLINE_CREDS_KEY);
    if (!raw) return null;
    const list: OfflineSessionRecord[] = JSON.parse(raw);
    const cleanWs = workspaceIdentifier.trim().toLowerCase();
    const cleanUser = username.trim().toLowerCase().replace(/\s+/g, '');

    for (const rec of list) {
      const wsMatches =
        rec.tenant.workspaceCode.toLowerCase() === cleanWs ||
        rec.tenant.businessName.toLowerCase() === cleanWs ||
        rec.tenant.id.toLowerCase() === cleanWs;
      if (!wsMatches) continue;
      if (rec.user.username.toLowerCase() !== cleanUser) continue;
      if (!rec.user.isActive || rec.user.mustChangePin) continue;

      const salt = rec.offlinePinSalt || `${rec.tenant.id}:${cleanUser}`;
      const computed = await hashPin(`${salt}:${pin}`);
      if (computed === rec.offlinePinHash) {
        return rec;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function setActiveSession(
  tenant: Tenant,
  user: StaffUser,
  plainPinForOffline?: string
): Promise<void> {
  initDatabase();
  const prevTenantId = activeSession?.tenant?.id;
  activeSession = {
    tenant,
    user,
    lastSyncedAt: activeSession?.lastSyncedAt,
  };

  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(activeSession));
    localStorage.setItem(LAST_WORKSPACE_HINT_KEY, tenant.workspaceCode);
  } catch (e) {
    console.error('Persist session error:', e);
  }

  if (plainPinForOffline && !user.mustChangePin) {
    await saveOfflinePinCredential(tenant, user, plainPinForOffline);
  }

  if (prevTenantId !== tenant.id || loadedTenantId !== tenant.id) {
    clearCachesOnly();
    loadTenantDataIntoCache(tenant, user);
  } else {
    settingsCache = {
      ...settingsCache,
      businessName: tenant.businessName,
      ownerName: user.displayName,
      address: tenant.address,
      city: tenant.city,
      phoneNumber: tenant.phoneWhatsapp,
    };
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
  }

  notifySubscribers(false);
}

export function updateActiveTenantLocal(tenant: Tenant): void {
  initDatabase();
  if (!activeSession) return;
  activeSession = { ...activeSession, tenant };
  localStorage.setItem(SESSION_KEY, JSON.stringify(activeSession));
  settingsCache = {
    ...settingsCache,
    businessName: tenant.businessName,
    address: tenant.address,
    city: tenant.city,
    phoneNumber: tenant.phoneWhatsapp,
  };
  localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
  if (vendorCache) {
    vendorCache = {
      ...vendorCache,
      businessName: tenant.businessName,
      address: tenant.address,
      city: tenant.city,
      phoneNumber: tenant.phoneWhatsapp,
    };
  }
  notifySubscribers(false);
}

export function clearActiveSession(): void {
  initDatabase();
  activeSession = null;
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
  clearCachesOnly();
  notifySubscribers(false);
}

// -------------------------------------------------------------
// PERSISTENCE HELPERS (STRICTLY SCOPED TO TENANT ID)
// -------------------------------------------------------------

function currentTid(): string {
  return activeSession?.tenant?.id || 'local_default';
}

function persistTransactions() {
  try {
    localStorage.setItem(tenantKey(currentTid(), 'transactions'), JSON.stringify(transactionsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistDebtors() {
  try {
    localStorage.setItem(tenantKey(currentTid(), 'debtors'), JSON.stringify(debtorsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistDebtorPayments() {
  try {
    localStorage.setItem(
      tenantKey(currentTid(), 'debtor_payments'),
      JSON.stringify(debtorPaymentsCache)
    );
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistStock() {
  try {
    localStorage.setItem(tenantKey(currentTid(), 'stock_items'), JSON.stringify(stockItemsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistInvoicesQuotes() {
  try {
    localStorage.setItem(
      tenantKey(currentTid(), 'invoices_quotes'),
      JSON.stringify(invoicesQuotesCache)
    );
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistEditRequests() {
  try {
    localStorage.setItem(tenantKey(currentTid(), 'edit_requests'), JSON.stringify(editRequestsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistStaffUsers() {
  try {
    localStorage.setItem(tenantKey(currentTid(), 'staff_users'), JSON.stringify(staffUsersCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

// -------------------------------------------------------------
// TRANSACTIONS DAO (RBAC + IMMUTABLE SALES REPS)
// -------------------------------------------------------------

export function getAllTransactions(): Transaction[] {
  initDatabase();
  const user = activeSession?.user;
  const rows =
    user && user.role === 'sales_rep'
      ? transactionsCache.filter(
          (t) => !t.createdByUserId || t.createdByUserId === user.id
        )
      : transactionsCache;

  return [...rows].sort((a, b) => b.createdAt - a.createdAt);
}

export function getTransactionsBetween(startMs: number, endMs: number): Transaction[] {
  return getAllTransactions().filter((t) => t.createdAt >= startMs && t.createdAt <= endMs);
}

export function getTransactionById(id: string): Transaction | undefined {
  return getAllTransactions().find((t) => t.id === id);
}

export function saveTransaction(
  tx: Omit<Transaction, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
): Transaction {
  initDatabase();
  const user = activeSession?.user;
  const tenant = activeSession?.tenant;
  const id = tx.id || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = tx.createdAt || Date.now();

  const existingIndex = transactionsCache.findIndex((t) => t.id === id);
  const existing = existingIndex >= 0 ? transactionsCache[existingIndex] : null;

  const newTx: Transaction = {
    ...tx,
    id,
    tenantId: tx.tenantId || existing?.tenantId || tenant?.id,
    createdByUserId: tx.createdByUserId || existing?.createdByUserId || user?.id,
    createdByName: tx.createdByName || existing?.createdByName || user?.displayName,
    createdAt,
    updatedAt: Date.now(),
    isReversed: tx.isReversed ?? existing?.isReversed ?? false,
    syncStatus: 'pending',
  };

  if (existingIndex >= 0) {
    transactionsCache[existingIndex] = newTx;
  } else {
    transactionsCache.unshift(newTx);
  }

  persistTransactions();
  notifySubscribers(true);
  return newTx;
}

export function markTransactionReversedLocal(
  id: string,
  reversedByName: string,
  reason: string
): boolean {
  initDatabase();
  const idx = transactionsCache.findIndex((t) => t.id === id);
  if (idx < 0) return false;
  const tx = transactionsCache[idx];
  transactionsCache[idx] = {
    ...tx,
    isReversed: true,
    reversedByUserId: activeSession?.user?.id || null,
    reversedByName,
    reversedReason: reason,
    reversedAt: Date.now(),
    updatedAt: Date.now(),
  };

  // Restore local stock quantities immediately for responsive UI
  if (tx.type === 'sale') {
    if (tx.items && tx.items.length > 0) {
      tx.items.forEach((item) => {
        if (item.stockItemId && item.quantity > 0) {
          const sIdx = stockItemsCache.findIndex((s) => s.id === item.stockItemId);
          if (sIdx >= 0) {
            stockItemsCache[sIdx] = {
              ...stockItemsCache[sIdx],
              quantityOnHand: (stockItemsCache[sIdx].quantityOnHand || 0) + item.quantity,
            };
          }
        }
      });
      persistStock();
    } else if (tx.stockItemId && tx.quantitySold && tx.quantitySold > 0) {
      const sIdx = stockItemsCache.findIndex((s) => s.id === tx.stockItemId);
      if (sIdx >= 0) {
        stockItemsCache[sIdx] = {
          ...stockItemsCache[sIdx],
          quantityOnHand: (stockItemsCache[sIdx].quantityOnHand || 0) + tx.quantitySold,
        };
        persistStock();
      }
    }
  }

  persistTransactions();
  notifySubscribers(false);
  return true;
}

export function deleteTransaction(id: string): boolean {
  initDatabase();
  const initialLength = transactionsCache.length;
  transactionsCache = transactionsCache.filter((t) => t.id !== id);
  if (transactionsCache.length !== initialLength) {
    persistTransactions();
    notifySubscribers(false);
    return true;
  }
  return false;
}

// -------------------------------------------------------------
// DEBTORS & PAYMENTS DAO
// -------------------------------------------------------------

export function getAllDebtors(): DebtorWithBalance[] {
  initDatabase();

  return debtorsCache
    .map((debtor) => {
      // Only active (non-reversed) credit sales accrue to debtor balance
      const creditSales = transactionsCache.filter(
        (t) => !t.isReversed && t.paymentMethod === 'credit' && t.debtorId === debtor.id
      );
      const totalCreditCents = creditSales.reduce((acc, t) => acc + t.amountUsd, 0);

      const payments = debtorPaymentsCache.filter((p) => p.debtorId === debtor.id);
      const totalPaidCents = payments.reduce((acc, p) => acc + p.amountUsd, 0);

      const balanceCents = totalCreditCents - totalPaidCents;

      let lastActivityAt = debtor.createdAt;
      creditSales.forEach((s) => {
        if (s.createdAt > lastActivityAt) lastActivityAt = s.createdAt;
      });
      payments.forEach((p) => {
        if (p.createdAt > lastActivityAt) lastActivityAt = p.createdAt;
      });

      return {
        ...debtor,
        balanceCents,
        totalCreditCents,
        totalPaidCents,
        lastActivityAt,
      };
    })
    .sort((a, b) => b.balanceCents - a.balanceCents);
}

export function getDebtorById(id: string): DebtorWithBalance | undefined {
  return getAllDebtors().find((d) => d.id === id);
}

export function createDebtor(name: string, phoneNumber?: string | null): Debtor {
  initDatabase();
  const newDebtor: Debtor = {
    id: `debtor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tenantId: activeSession?.tenant?.id,
    createdByUserId: activeSession?.user?.id,
    name: name.trim(),
    phoneNumber: phoneNumber?.trim() || null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };

  debtorsCache.unshift(newDebtor);
  persistDebtors();
  notifySubscribers(true);
  return newDebtor;
}

export function updateDebtor(id: string, name: string, phoneNumber?: string | null): boolean {
  initDatabase();
  const debtor = debtorsCache.find((d) => d.id === id);
  if (debtor) {
    debtor.name = name.trim();
    debtor.phoneNumber = phoneNumber?.trim() || null;
    debtor.updatedAt = Date.now();
    debtor.syncStatus = 'pending';
    persistDebtors();
    notifySubscribers(true);
    return true;
  }
  return false;
}

export function deleteDebtor(id: string): boolean {
  initDatabase();
  debtorsCache = debtorsCache.filter((d) => d.id !== id);
  debtorPaymentsCache = debtorPaymentsCache.filter((p) => p.debtorId !== id);
  transactionsCache = transactionsCache.map((t) =>
    t.debtorId === id ? { ...t, debtorId: null } : t
  );

  persistDebtors();
  persistDebtorPayments();
  persistTransactions();
  notifySubscribers(false);
  return true;
}

export function getDebtorHistory(debtorId: string): {
  creditSales: Transaction[];
  payments: DebtorPayment[];
  combinedHistory: Array<{
    id: string;
    type: 'credit_sale' | 'payment';
    amountUsd: number;
    createdAt: number;
    description?: string | null;
    notes?: string | null;
  }>;
} {
  initDatabase();
  const creditSales = transactionsCache.filter(
    (t) => !t.isReversed && t.paymentMethod === 'credit' && t.debtorId === debtorId
  );
  const payments = debtorPaymentsCache.filter((p) => p.debtorId === debtorId);

  const combinedHistory = [
    ...creditSales.map((s) => ({
      id: s.id,
      type: 'credit_sale' as const,
      amountUsd: s.amountUsd,
      createdAt: s.createdAt,
      description: s.description || 'Credit Sale',
      notes: s.notes,
    })),
    ...payments.map((p) => ({
      id: p.id,
      type: 'payment' as const,
      amountUsd: p.amountUsd,
      createdAt: p.createdAt,
      description: 'Debt Repayment',
      notes: p.notes,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt);

  return { creditSales, payments, combinedHistory };
}

export function recordDebtorPayment(
  debtorId: string,
  amountCents: number,
  notes?: string | null,
  createdAt?: number
): DebtorPayment {
  initDatabase();
  const payment: DebtorPayment = {
    id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tenantId: activeSession?.tenant?.id,
    debtorId,
    createdByUserId: activeSession?.user?.id,
    createdByName: activeSession?.user?.displayName,
    amountUsd: amountCents,
    createdAt: createdAt || Date.now(),
    updatedAt: Date.now(),
    notes: notes?.trim() || null,
    syncStatus: 'pending',
  };

  debtorPaymentsCache.unshift(payment);
  persistDebtorPayments();
  notifySubscribers(true);
  return payment;
}

export function deleteDebtorPayment(paymentId: string): boolean {
  initDatabase();
  debtorPaymentsCache = debtorPaymentsCache.filter((p) => p.id !== paymentId);
  persistDebtorPayments();
  notifySubscribers(false);
  return true;
}

export function getAllDebtorPayments(): DebtorPayment[] {
  initDatabase();
  const user = activeSession?.user;
  const rows =
    user && user.role === 'sales_rep'
      ? debtorPaymentsCache.filter(
          (p) => !p.createdByUserId || p.createdByUserId === user.id
        )
      : debtorPaymentsCache;
  return [...rows].sort((a, b) => b.createdAt - a.createdAt);
}

// -------------------------------------------------------------
// STOCK ITEMS DAO
// -------------------------------------------------------------

export function getAllStockItems(): StockItem[] {
  initDatabase();
  return [...stockItemsCache];
}

export function findStockItemByBarcode(barcode: string): StockItem | undefined {
  if (!barcode) return undefined;
  initDatabase();
  const clean = barcode.trim();
  return stockItemsCache.find((s) => s.barcode && s.barcode.trim() === clean);
}

export function findStockItemById(id: string): StockItem | undefined {
  if (!id) return undefined;
  initDatabase();
  return stockItemsCache.find((s) => s.id === id);
}

export function saveStockItem(item: Omit<StockItem, 'id'> & { id?: string }): StockItem {
  initDatabase();
  const id = item.id || `stock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const newItem: StockItem = {
    ...item,
    id,
    tenantId: item.tenantId || activeSession?.tenant?.id,
    barcode: item.barcode?.trim() || null,
    costPriceUsd: item.costPriceUsd !== undefined ? item.costPriceUsd : null,
    sellingPriceUsd: item.sellingPriceUsd !== undefined ? item.sellingPriceUsd : null,
    lowStockThreshold: item.lowStockThreshold !== undefined ? item.lowStockThreshold : 5,
    category: item.category || null,
    lastRestockedAt: item.lastRestockedAt || Date.now(),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };

  const existingIdx = stockItemsCache.findIndex((s) => s.id === id);
  if (existingIdx >= 0) {
    stockItemsCache[existingIdx] = newItem;
  } else {
    stockItemsCache.push(newItem);
  }

  persistStock();
  notifySubscribers(true);
  return newItem;
}

export function restockStockItem(
  id: string,
  quantityToAdd: number,
  costPriceUsd?: number | null,
  sellingPriceUsd?: number | null
): StockItem | undefined {
  initDatabase();
  const item = stockItemsCache.find((s) => s.id === id);
  if (!item) return undefined;

  const currentQty = item.quantityOnHand || 0;
  const updatedItem: StockItem = {
    ...item,
    quantityOnHand: Math.max(0, currentQty + quantityToAdd),
    costPriceUsd: costPriceUsd !== undefined ? costPriceUsd : item.costPriceUsd,
    sellingPriceUsd: sellingPriceUsd !== undefined ? sellingPriceUsd : item.sellingPriceUsd,
    lastRestockedAt: Date.now(),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };

  const idx = stockItemsCache.findIndex((s) => s.id === id);
  stockItemsCache[idx] = updatedItem;
  persistStock();
  notifySubscribers(true);
  return updatedItem;
}

export function decrementStockQuantity(id: string, quantitySold: number): StockItem | undefined {
  initDatabase();
  const item = stockItemsCache.find((s) => s.id === id);
  if (!item) return undefined;

  const currentQty = item.quantityOnHand || 0;
  const updatedItem: StockItem = {
    ...item,
    quantityOnHand: Math.max(0, currentQty - quantitySold),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };

  const idx = stockItemsCache.findIndex((s) => s.id === id);
  stockItemsCache[idx] = updatedItem;
  persistStock();
  notifySubscribers(true);
  return updatedItem;
}

export function decrementStockForItems(
  items: Array<{ stockItemId?: string | null; quantity: number }>
): void {
  initDatabase();
  let hasChanges = false;
  items.forEach(({ stockItemId, quantity }) => {
    if (stockItemId && quantity > 0) {
      const idx = stockItemsCache.findIndex((s) => s.id === stockItemId);
      if (idx >= 0) {
        const currentQty = stockItemsCache[idx].quantityOnHand || 0;
        stockItemsCache[idx] = {
          ...stockItemsCache[idx],
          quantityOnHand: Math.max(0, currentQty - quantity),
          updatedAt: Date.now(),
          syncStatus: 'pending',
        };
        hasChanges = true;
      }
    }
  });
  if (hasChanges) {
    persistStock();
    notifySubscribers(true);
  }
}

export function deleteStockItem(id: string): boolean {
  initDatabase();
  stockItemsCache = stockItemsCache.filter((s) => s.id !== id);
  persistStock();
  notifySubscribers(false);
  return true;
}

// -------------------------------------------------------------
// INVOICES & QUOTATIONS DAO
// -------------------------------------------------------------

export function getAllInvoicesQuotes(): InvoiceQuote[] {
  initDatabase();
  const user = activeSession?.user;
  const rows =
    user && user.role === 'sales_rep'
      ? invoicesQuotesCache.filter(
          (doc) => !doc.createdByUserId || doc.createdByUserId === user.id
        )
      : invoicesQuotesCache;
  return [...rows].sort((a, b) => b.createdAt - a.createdAt);
}

export function saveInvoiceQuote(
  doc: Omit<InvoiceQuote, 'id' | 'createdAt' | 'docNumber'> & {
    id?: string;
    createdAt?: number;
    docNumber?: string;
  }
): InvoiceQuote {
  initDatabase();
  const user = activeSession?.user;
  const tenant = activeSession?.tenant;
  const id = doc.id || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const prefix = doc.docType === 'quotation' ? 'QUO' : 'INV';
  const count = invoicesQuotesCache.filter((d) => d.docType === doc.docType).length + 1;
  const docNumber =
    doc.docNumber || `${prefix}-${String(count).padStart(4, '0')}`;

  const existingIdx = invoicesQuotesCache.findIndex((d) => d.id === id);
  const existing = existingIdx >= 0 ? invoicesQuotesCache[existingIdx] : null;

  const saved: InvoiceQuote = {
    ...doc,
    id,
    docNumber,
    tenantId: doc.tenantId || existing?.tenantId || tenant?.id,
    createdByUserId: doc.createdByUserId || existing?.createdByUserId || user?.id,
    createdByName: doc.createdByName || existing?.createdByName || user?.displayName,
    createdAt: doc.createdAt || existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };

  if (existingIdx >= 0) {
    invoicesQuotesCache[existingIdx] = saved;
  } else {
    invoicesQuotesCache.unshift(saved);
  }

  persistInvoicesQuotes();
  notifySubscribers(true);
  return saved;
}

export function convertQuoteToInvoice(quoteId: string): InvoiceQuote | null {
  initDatabase();
  const quote = invoicesQuotesCache.find((d) => d.id === quoteId);
  if (!quote || quote.docType !== 'quotation') return null;

  // Mark quote as converted
  quote.status = 'converted';
  quote.updatedAt = Date.now();
  quote.syncStatus = 'pending';

  // Create fresh invoice inheriting items
  const invoice = saveInvoiceQuote({
    docType: 'invoice',
    customerId: quote.customerId,
    customerName: quote.customerName,
    customerPhone: quote.customerPhone,
    customerAddress: quote.customerAddress,
    items: quote.items,
    subtotalUsd: quote.subtotalUsd,
    discountUsd: quote.discountUsd,
    totalUsd: quote.totalUsd,
    status: 'sent',
    dueOrValidUntil: Date.now() + 7 * 24 * 60 * 60 * 1000,
    notes: quote.notes ? `${quote.notes} (From ${quote.docNumber})` : `Converted from ${quote.docNumber}`,
  });

  persistInvoicesQuotes();
  notifySubscribers(true);
  return invoice;
}

export function convertInvoiceToSale(
  invoiceId: string,
  paymentMethod: PaymentMethod = 'cash',
  debtorId?: string | null
): { invoice: InvoiceQuote; transaction: Transaction } | null {
  initDatabase();
  const idx = invoicesQuotesCache.findIndex((d) => d.id === invoiceId);
  if (idx < 0) return null;
  const inv = invoicesQuotesCache[idx];
  if (inv.status === 'paid' && inv.convertedTxId) return null;

  const lineItems: TransactionLineItem[] = inv.items || [];
  const tx = saveTransaction({
    type: 'sale',
    amountUsd: inv.totalUsd,
    description: `${inv.docNumber}: ${inv.customerName} (${lineItems.map((i) => i.name).join(', ')})`,
    paymentMethod,
    debtorId: paymentMethod === 'credit' ? debtorId || inv.customerId || null : null,
    items: lineItems,
    quantitySold: lineItems.reduce((acc, i) => acc + i.quantity, 0),
    notes: `Paid from Invoice ${inv.docNumber}`,
  });

  if (lineItems.length > 0) {
    decrementStockForItems(lineItems);
  }

  inv.status = 'paid';
  inv.convertedTxId = tx.id;
  inv.updatedAt = Date.now();
  inv.syncStatus = 'pending';
  invoicesQuotesCache[idx] = inv;

  persistInvoicesQuotes();
  notifySubscribers(true);
  return { invoice: inv, transaction: tx };
}

export function deleteInvoiceQuote(id: string): boolean {
  initDatabase();
  const len = invoicesQuotesCache.length;
  invoicesQuotesCache = invoicesQuotesCache.filter((d) => d.id !== id);
  if (invoicesQuotesCache.length !== len) {
    persistInvoicesQuotes();
    notifySubscribers(false);
    return true;
  }
  return false;
}

// -------------------------------------------------------------
// SUPERVISOR EDIT REQUESTS & TEAM CACHE
// -------------------------------------------------------------

export function getAllEditRequests(): TransactionEditRequest[] {
  initDatabase();
  return [...editRequestsCache].sort((a, b) => b.createdAt - a.createdAt);
}

export function getStaffUsers(): StaffUser[] {
  initDatabase();
  return [...staffUsersCache];
}

export function setStaffUsersLocal(users: StaffUser[]): void {
  initDatabase();
  staffUsersCache = users;
  persistStaffUsers();
  notifySubscribers(false);
}

export function getAuditLogsLocal(): AuditLogEntry[] {
  initDatabase();
  return [...auditLogsCache];
}

export function setAuditLogsLocal(logs: AuditLogEntry[]): void {
  initDatabase();
  auditLogsCache = logs;
  notifySubscribers(false);
}

// -------------------------------------------------------------
// BIDIRECTIONAL SYNC HELPERS
// -------------------------------------------------------------

export function collectPendingSyncPayload(): {
  transactions: Transaction[];
  debtors: Debtor[];
  debtorPayments: DebtorPayment[];
  stockItems: StockItem[];
  invoicesQuotes: InvoiceQuote[];
} {
  initDatabase();
  const user = activeSession?.user;
  return {
    transactions: transactionsCache.filter((t) => {
      if (t.syncStatus !== 'pending') return false;
      // Sales Reps only push new/pending items they created
      if (user?.role === 'sales_rep' && t.createdByUserId && t.createdByUserId !== user.id) {
        return false;
      }
      return true;
    }),
    debtors: debtorsCache.filter((d) => d.syncStatus === 'pending'),
    debtorPayments: debtorPaymentsCache.filter((p) => p.syncStatus === 'pending'),
    stockItems: stockItemsCache.filter((s) => s.syncStatus === 'pending'),
    invoicesQuotes: invoicesQuotesCache.filter((i) => i.syncStatus === 'pending'),
  };
}

export function markSyncedIds(acceptedIds: {
  transactions: string[];
  debtors: string[];
  debtorPayments: string[];
  stockItems: string[];
  invoicesQuotes: string[];
}): void {
  initDatabase();
  const txSet = new Set(acceptedIds.transactions);
  const debSet = new Set(acceptedIds.debtors);
  const paySet = new Set(acceptedIds.debtorPayments);
  const stockSet = new Set(acceptedIds.stockItems);
  const invSet = new Set(acceptedIds.invoicesQuotes);

  transactionsCache = transactionsCache.map((t) =>
    txSet.has(t.id) ? { ...t, syncStatus: 'synced' } : t
  );
  debtorsCache = debtorsCache.map((d) =>
    debSet.has(d.id) ? { ...d, syncStatus: 'synced' } : d
  );
  debtorPaymentsCache = debtorPaymentsCache.map((p) =>
    paySet.has(p.id) ? { ...p, syncStatus: 'synced' } : p
  );
  stockItemsCache = stockItemsCache.map((s) =>
    stockSet.has(s.id) ? { ...s, syncStatus: 'synced' } : s
  );
  invoicesQuotesCache = invoicesQuotesCache.map((i) =>
    invSet.has(i.id) ? { ...i, syncStatus: 'synced' } : i
  );

  persistTransactions();
  persistDebtors();
  persistDebtorPayments();
  persistStock();
  persistInvoicesQuotes();
}

export function hydrateFromSyncPull(payload: {
  syncedAt: number;
  tenant: Tenant | null;
  transactions: Transaction[];
  debtors: Debtor[];
  debtorPayments: DebtorPayment[];
  stockItems: StockItem[];
  invoicesQuotes: InvoiceQuote[];
  editRequests: TransactionEditRequest[];
  staffUsers: StaffUser[];
}): void {
  initDatabase();
  if (!activeSession) return;

  if (payload.tenant && payload.tenant.id === activeSession.tenant.id) {
    activeSession = {
      ...activeSession,
      tenant: payload.tenant,
      lastSyncedAt: payload.syncedAt,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(activeSession));
    settingsCache = {
      ...settingsCache,
      businessName: payload.tenant.businessName,
      address: payload.tenant.address,
      city: payload.tenant.city,
      phoneNumber: payload.tenant.phoneWhatsapp,
    };
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
  }

  // Merge keeping any unsynced local pending mutations that haven't pushed yet
  const pendingTx = transactionsCache.filter((t) => t.syncStatus === 'pending');
  const serverTxMap = new Map(payload.transactions.map((t) => [t.id, t]));
  pendingTx.forEach((p) => {
    if (!serverTxMap.has(p.id)) serverTxMap.set(p.id, p);
  });
  transactionsCache = Array.from(serverTxMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  const pendingDebtors = debtorsCache.filter((d) => d.syncStatus === 'pending');
  const serverDebMap = new Map(payload.debtors.map((d) => [d.id, d]));
  pendingDebtors.forEach((p) => {
    if (!serverDebMap.has(p.id)) serverDebMap.set(p.id, p);
  });
  debtorsCache = Array.from(serverDebMap.values());

  const pendingPays = debtorPaymentsCache.filter((p) => p.syncStatus === 'pending');
  const serverPayMap = new Map(payload.debtorPayments.map((p) => [p.id, p]));
  pendingPays.forEach((p) => {
    if (!serverPayMap.has(p.id)) serverPayMap.set(p.id, p);
  });
  debtorPaymentsCache = Array.from(serverPayMap.values());

  const pendingStock = stockItemsCache.filter((s) => s.syncStatus === 'pending');
  const serverStockMap = new Map(payload.stockItems.map((s) => [s.id, s]));
  pendingStock.forEach((p) => {
    if (!serverStockMap.has(p.id)) serverStockMap.set(p.id, p);
  });
  stockItemsCache = Array.from(serverStockMap.values());

  const pendingInv = invoicesQuotesCache.filter((i) => i.syncStatus === 'pending');
  const serverInvMap = new Map(payload.invoicesQuotes.map((i) => [i.id, i]));
  pendingInv.forEach((p) => {
    if (!serverInvMap.has(p.id)) serverInvMap.set(p.id, p);
  });
  invoicesQuotesCache = Array.from(serverInvMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  editRequestsCache = payload.editRequests || [];
  staffUsersCache = payload.staffUsers || [];

  persistTransactions();
  persistDebtors();
  persistDebtorPayments();
  persistStock();
  persistInvoicesQuotes();
  persistEditRequests();
  persistStaffUsers();

  notifySubscribers(false);
}

export function getPendingSyncCount(): number {
  initDatabase();
  return (
    transactionsCache.filter((t) => t.syncStatus === 'pending').length +
    debtorsCache.filter((d) => d.syncStatus === 'pending').length +
    debtorPaymentsCache.filter((p) => p.syncStatus === 'pending').length +
    stockItemsCache.filter((s) => s.syncStatus === 'pending').length +
    invoicesQuotesCache.filter((i) => i.syncStatus === 'pending').length
  );
}

// -------------------------------------------------------------
// SETTINGS & VENDOR DAO
// -------------------------------------------------------------

export function getAppSettings(): AppSettings {
  initDatabase();
  return { ...settingsCache };
}

export function updateAppSettings(partial: Partial<AppSettings>): AppSettings {
  initDatabase();
  settingsCache = { ...settingsCache, ...partial };
  try {
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
  } catch (e) {
    console.error('Settings persist error:', e);
  }
  notifySubscribers(false);
  return settingsCache;
}

export function getVendor(): Vendor | null {
  initDatabase();
  return vendorCache;
}

export function updateVendor(
  businessName: string,
  ownerName: string,
  address?: string,
  city?: string,
  phoneNumber?: string
): Vendor {
  initDatabase();
  vendorCache = {
    id: vendorCache?.id || currentTid(),
    businessName: businessName.trim(),
    ownerName: ownerName.trim(),
    address: address !== undefined ? address.trim() : vendorCache?.address,
    city: city !== undefined ? city.trim() : vendorCache?.city,
    phoneNumber: phoneNumber !== undefined ? phoneNumber.trim() : vendorCache?.phoneNumber,
    createdAt: vendorCache?.createdAt || Date.now(),
  };
  updateAppSettings({
    businessName: vendorCache.businessName || '',
    ownerName: vendorCache.ownerName || '',
    address: vendorCache.address || '',
    city: vendorCache.city || '',
    phoneNumber: vendorCache.phoneNumber || '',
  });
  return vendorCache;
}

// -------------------------------------------------------------
// ROLE-SCOPED EXPORT & MULTI-STAFF DAILY REPORTING ENGINE
// -------------------------------------------------------------

export function exportDataAsCsv(): void {
  initDatabase();
  const transactions = getAllTransactions();
  const debtors = getAllDebtors();
  const debtorMap = new Map(debtors.map((d) => [d.id, d.name]));
  const activeUser = activeSession?.user;
  const tenant = activeSession?.tenant;

  let csvContent = `COMFORT POCKET LEDGER - FULL EXPORT\n`;
  if (tenant) {
    csvContent += `Business:,"${tenant.businessName} (${tenant.workspaceCode})"\n`;
  }
  if (activeUser) {
    csvContent += `Exported By:,"${activeUser.displayName} (${activeUser.role.toUpperCase()})"\n\n`;
  }

  csvContent += 'Date,Time,Staff Member,Type,Status,Amount (USD),Category/Payment Method,Customer (Debtor),Description,Notes\n';

  transactions.forEach((tx) => {
    const d = new Date(tx.createdAt);
    const dateStr = d.toISOString().split('T')[0];
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const staffName = (tx.createdByName || activeUser?.displayName || 'Staff').replace(/"/g, '""');
    const debtorName = tx.debtorId ? debtorMap.get(tx.debtorId) || 'Unknown' : '';
    const catOrMethod =
      tx.type === 'expense' ? tx.category || 'Expense' : tx.paymentMethod.toUpperCase();
    const status = tx.isReversed ? 'REVERSED' : 'ACTIVE';
    const cleanDesc = (tx.description || '').replace(/"/g, '""');
    const cleanNotes = (tx.notes || '').replace(/"/g, '""');

    csvContent += `"${dateStr}","${timeStr}","${staffName}","${tx.type.toUpperCase()}","${status}","${(
      tx.amountUsd / 100
    ).toFixed(2)}","${catOrMethod}","${debtorName}","${cleanDesc}","${cleanNotes}"\n`;
  });

  if (!activeUser || activeUser.role !== 'sales_rep') {
    csvContent += '\n\n--- OUTSTANDING CREDIT / DEBTORS ---\n';
    csvContent += 'Customer Name,Phone Number,Total Credit Taken (USD),Total Repaid (USD),Current Balance Owed (USD)\n';
    debtors.forEach((d) => {
      csvContent += `"${d.name}","${d.phoneNumber || ''}","${(d.totalCreditCents / 100).toFixed(
        2
      )}","${(d.totalPaidCents / 100).toFixed(2)}","${(d.balanceCents / 100).toFixed(2)}"\n`;
    });
  }

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute(
    'download',
    `pocket_ledger_${activeUser?.role || 'backup'}_${new Date().toISOString().split('T')[0]}.csv`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportDailyTransactionsCsv(targetTimestamp?: number, filterUserId?: string): void {
  initDatabase();
  const activeUser = activeSession?.user;
  const tenant = activeSession?.tenant;

  const targetDate = targetTimestamp ? new Date(targetTimestamp) : new Date();
  targetDate.setHours(0, 0, 0, 0);
  const dayStart = targetDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
  const dateIso = targetDate.toISOString().split('T')[0];

  // Role scoping: Sales Reps ONLY see/export their own transactions
  let dailyTx = getAllTransactions()
    .filter((tx) => tx.createdAt >= dayStart && tx.createdAt <= dayEnd)
    .sort((a, b) => a.createdAt - b.createdAt);

  let dailyPayments = getAllDebtorPayments()
    .filter((p) => p.createdAt >= dayStart && p.createdAt <= dayEnd)
    .sort((a, b) => a.createdAt - b.createdAt);

  if (filterUserId && activeUser?.role !== 'sales_rep') {
    dailyTx = dailyTx.filter((t) => t.createdByUserId === filterUserId);
    dailyPayments = dailyPayments.filter((p) => p.createdByUserId === filterUserId);
  }

  const debtors = getAllDebtors();
  const debtorMap = new Map(debtors.map((d) => [d.id, d.name]));

  let cashSalesCents = 0;
  let ecocashSalesCents = 0;
  let creditSalesCents = 0;
  let debtorRepaymentsCents = 0;
  let totalExpensesCents = 0;

  const staffTotals = new Map<
    string,
    { name: string; collectedCents: number; creditCents: number; txCount: number }
  >();

  let csvContent = `COMFORT POCKET LEDGER - DAILY SALES LOG FOR ${dateIso}\n`;
  csvContent += `Business:,"${tenant?.businessName || settingsCache.businessName || 'Pocket Ledger'}"\n`;
  csvContent += `Workspace Code:,"${tenant?.workspaceCode || 'LOCAL'}"\n`;
  csvContent += `Prepared By:,"${activeUser?.displayName || settingsCache.ownerName || 'Staff'} (${
    activeUser?.role?.toUpperCase() || 'USER'
  })"\n`;
  csvContent += `Generated:,"${new Date().toLocaleString()}"\n\n`;

  csvContent += 'Time,Staff Member,Type,Status,Amount (USD),Payment/Category,Customer (Debtor),Description,Notes\n';

  const combinedEntries: Array<{
    createdAt: number;
    timeStr: string;
    staffName: string;
    type: string;
    status: string;
    amountUsd: number;
    paymentOrCategory: string;
    debtorName: string;
    description: string;
    notes: string;
  }> = [];

  dailyTx.forEach((tx) => {
    const d = new Date(tx.createdAt);
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const staffName = tx.createdByName || activeUser?.displayName || 'Staff';
    const debtorName = tx.debtorId ? debtorMap.get(tx.debtorId) || 'Customer' : '';
    const catOrMethod =
      tx.type === 'expense' ? tx.category || 'Expense' : tx.paymentMethod.toUpperCase();

    if (!tx.isReversed) {
      if (tx.type === 'sale') {
        if (tx.paymentMethod === 'cash') cashSalesCents += tx.amountUsd;
        else if (tx.paymentMethod === 'ecocash') ecocashSalesCents += tx.amountUsd;
        else if (tx.paymentMethod === 'credit') creditSalesCents += tx.amountUsd;

        const key = tx.createdByUserId || staffName;
        const curr = staffTotals.get(key) || {
          name: staffName,
          collectedCents: 0,
          creditCents: 0,
          txCount: 0,
        };
        if (tx.paymentMethod === 'credit') {
          curr.creditCents += tx.amountUsd;
        } else {
          curr.collectedCents += tx.amountUsd;
        }
        curr.txCount += 1;
        staffTotals.set(key, curr);
      } else {
        totalExpensesCents += tx.amountUsd;
      }
    }

    combinedEntries.push({
      createdAt: tx.createdAt,
      timeStr,
      staffName,
      type: tx.type.toUpperCase(),
      status: tx.isReversed ? 'REVERSED' : 'ACTIVE',
      amountUsd: tx.isReversed ? 0 : tx.amountUsd,
      paymentOrCategory: catOrMethod,
      debtorName,
      description: tx.isReversed
        ? `[REVERSED: ${tx.reversedReason || 'Cancelled'}] ${tx.description || ''}`
        : tx.description || '',
      notes: tx.notes || '',
    });
  });

  dailyPayments.forEach((p) => {
    const d = new Date(p.createdAt);
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const debtorName = debtorMap.get(p.debtorId) || 'Customer';
    const staffName = p.createdByName || activeUser?.displayName || 'Staff';
    debtorRepaymentsCents += p.amountUsd;

    const key = p.createdByUserId || staffName;
    const curr = staffTotals.get(key) || {
      name: staffName,
      collectedCents: 0,
      creditCents: 0,
      txCount: 0,
    };
    curr.collectedCents += p.amountUsd;
    curr.txCount += 1;
    staffTotals.set(key, curr);

    combinedEntries.push({
      createdAt: p.createdAt,
      timeStr,
      staffName,
      type: 'DEBT_REPAYMENT',
      status: 'ACTIVE',
      amountUsd: p.amountUsd,
      paymentOrCategory: 'CASH (REPAID)',
      debtorName,
      description: `Debt Repayment received from ${debtorName}`,
      notes: p.notes || '',
    });
  });

  combinedEntries.sort((a, b) => a.createdAt - b.createdAt);

  combinedEntries.forEach((entry) => {
    const cleanDesc = entry.description.replace(/"/g, '""');
    const cleanNotes = entry.notes.replace(/"/g, '""');
    const cleanStaff = entry.staffName.replace(/"/g, '""');
    csvContent += `"${entry.timeStr}","${cleanStaff}","${entry.type}","${entry.status}","${(
      entry.amountUsd / 100
    ).toFixed(2)}","${entry.paymentOrCategory}","${entry.debtorName}","${cleanDesc}","${cleanNotes}"\n`;
  });

  const totalCollectedDailySalesCents =
    cashSalesCents + ecocashSalesCents + debtorRepaymentsCents;
  const netProfitCents = totalCollectedDailySalesCents - totalExpensesCents;

  csvContent += '\n--- DAILY RECONCILIATION SUMMARY ---\n';
  csvContent += `Collected Daily Sales (USD),${(totalCollectedDailySalesCents / 100).toFixed(2)}\n`;
  csvContent += `Cash Sales (USD),${(cashSalesCents / 100).toFixed(2)}\n`;
  csvContent += `EcoCash Sales (USD),${(ecocashSalesCents / 100).toFixed(2)}\n`;
  csvContent += `Debt Repayments Collected (USD),${(debtorRepaymentsCents / 100).toFixed(2)}\n`;
  csvContent += `Total Expenses (USD),${(totalExpensesCents / 100).toFixed(2)}\n`;
  csvContent += `Net Profit/Loss (USD),${(netProfitCents / 100).toFixed(2)}\n`;
  csvContent += `Credit Sales Recorded (Debtors A/C) (USD),${(creditSalesCents / 100).toFixed(2)}\n`;

  if (!activeUser || activeUser.role !== 'sales_rep') {
    csvContent += '\n--- PER-STAFF SALES BREAKDOWN ---\n';
    csvContent += 'Staff Member,Sales Count,Collected Sales (USD),Credit Issued (USD)\n';
    staffTotals.forEach((s) => {
      csvContent += `"${s.name}",${s.txCount},"${(s.collectedCents / 100).toFixed(2)}","${(
        s.creditCents / 100
      ).toFixed(2)}"\n`;
    });
  }

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  const suffix = activeUser?.role === 'sales_rep' ? `_${activeUser.username}` : '_all_staff';
  link.setAttribute('download', `daily_sales_log_${dateIso}${suffix}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportDailyTransactionsJson(targetTimestamp?: number, filterUserId?: string): void {
  initDatabase();
  const activeUser = activeSession?.user;
  const tenant = activeSession?.tenant;

  const targetDate = targetTimestamp ? new Date(targetTimestamp) : new Date();
  targetDate.setHours(0, 0, 0, 0);
  const dayStart = targetDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
  const dateIso = targetDate.toISOString().split('T')[0];

  let dailyTx = getAllTransactions()
    .filter((tx) => tx.createdAt >= dayStart && tx.createdAt <= dayEnd)
    .sort((a, b) => a.createdAt - b.createdAt);

  let dailyPayments = getAllDebtorPayments()
    .filter((p) => p.createdAt >= dayStart && p.createdAt <= dayEnd)
    .sort((a, b) => a.createdAt - b.createdAt);

  if (filterUserId && activeUser?.role !== 'sales_rep') {
    dailyTx = dailyTx.filter((t) => t.createdByUserId === filterUserId);
    dailyPayments = dailyPayments.filter((p) => p.createdByUserId === filterUserId);
  }

  let cashSalesCents = 0;
  let ecocashSalesCents = 0;
  let creditSalesCents = 0;
  let debtorRepaymentsCents = 0;
  let totalExpensesCents = 0;

  dailyTx.forEach((tx) => {
    if (tx.isReversed) return;
    if (tx.type === 'sale') {
      if (tx.paymentMethod === 'cash') cashSalesCents += tx.amountUsd;
      else if (tx.paymentMethod === 'ecocash') ecocashSalesCents += tx.amountUsd;
      else if (tx.paymentMethod === 'credit') creditSalesCents += tx.amountUsd;
    } else {
      totalExpensesCents += tx.amountUsd;
    }
  });

  dailyPayments.forEach((p) => {
    debtorRepaymentsCents += p.amountUsd;
  });

  const totalCollectedDailySalesCents =
    cashSalesCents + ecocashSalesCents + debtorRepaymentsCents;
  const netProfitCents = totalCollectedDailySalesCents - totalExpensesCents;

  const dailyExport = {
    logType: 'Daily Sales & Expense Log',
    date: dateIso,
    exportedAt: new Date().toISOString(),
    tenant: tenant || vendorCache,
    exportedBy: activeUser
      ? { id: activeUser.id, username: activeUser.username, role: activeUser.role }
      : null,
    summary: {
      collectedDailySalesUsd: totalCollectedDailySalesCents / 100,
      cashSalesUsd: cashSalesCents / 100,
      ecocashSalesUsd: ecocashSalesCents / 100,
      debtRepaymentsCollectedUsd: debtorRepaymentsCents / 100,
      creditSalesRecordedUsd: creditSalesCents / 100,
      totalExpensesUsd: totalExpensesCents / 100,
      netProfitUsd: netProfitCents / 100,
      totalTransactionsCount: dailyTx.length,
      totalRepaymentsCount: dailyPayments.length,
    },
    transactions: dailyTx,
    debtorRepayments: dailyPayments,
  };

  const jsonString = JSON.stringify(dailyExport, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `daily_sales_log_${dateIso}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportFullJsonBackup(): void {
  initDatabase();
  const fullBackup = {
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    tenant: activeSession?.tenant || vendorCache,
    settings: settingsCache,
    transactions: getAllTransactions(),
    debtors: debtorsCache,
    debtorPayments: getAllDebtorPayments(),
    stockItems: stockItemsCache,
    invoicesQuotes: getAllInvoicesQuotes(),
  };

  const jsonString = JSON.stringify(fullBackup, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute(
    'download',
    `pocket_ledger_database_${new Date().toISOString().split('T')[0]}.json`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function clearEntireDatabase(): void {
  transactionsCache = [];
  debtorsCache = [];
  debtorPaymentsCache = [];
  stockItemsCache = [];
  invoicesQuotesCache = [];
  editRequestsCache = [];
  const tid = currentTid();
  localStorage.removeItem(tenantKey(tid, 'transactions'));
  localStorage.removeItem(tenantKey(tid, 'debtors'));
  localStorage.removeItem(tenantKey(tid, 'debtor_payments'));
  localStorage.removeItem(tenantKey(tid, 'stock_items'));
  localStorage.removeItem(tenantKey(tid, 'invoices_quotes'));
  localStorage.removeItem(tenantKey(tid, 'edit_requests'));
  notifySubscribers(false);
}

// Keep backwards-compatible empty export if anything references it (production never auto-seeds)
export function seedMarketData(): void {
  // Production rule: No fake sample data seeding
}
