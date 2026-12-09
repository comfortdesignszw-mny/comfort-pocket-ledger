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
  WorkspaceNotification,
} from '../types';
import { hashPin } from '../utils/formatters';
import { resolveCompanyBrand } from '../utils/pdfLetterhead';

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
let notificationsCache: WorkspaceNotification[] = [];
let auditLogsCache: AuditLogEntry[] = [];
let vendorCache: Vendor | null = null;

let settingsCache: AppSettings = {
  businessName: '',
  ownerName: '',
  address: '',
  city: 'Harare',
  phoneNumber: '',
  email: '',
  logoDataUrl: null,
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

const LOGO_CACHE_PREFIX = 'pocket_ledger_logo_cache_';
const prefetchInFlight = new Set<string>();

function logoCacheKey(tenantId: string): string {
  return `${LOGO_CACHE_PREFIX}${tenantId}`;
}

export function getCachedLogoDataUrl(tenantId?: string | null): string | null {
  if (!tenantId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(logoCacheKey(tenantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: string; dataUrl?: string };
    return typeof parsed?.dataUrl === 'string' && parsed.dataUrl.startsWith('data:image/')
      ? parsed.dataUrl
      : null;
  } catch {
    return null;
  }
}

export function cacheLogoDataUrlLocally(tenantId: string, logoKey: string, dataUrl: string): void {
  if (!tenantId || !logoKey || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(logoCacheKey(tenantId), JSON.stringify({ key: logoKey, dataUrl }));
    if (activeSession?.tenant?.id === tenantId) {
      settingsCache = { ...settingsCache, logoDataUrl: dataUrl };
      localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
    }
  } catch {
    // ignore quota errors
  }
}

export function clearCachedLogo(tenantId?: string | null): void {
  if (!tenantId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(logoCacheKey(tenantId));
  } catch {
    // ignore
  }
}

export async function prefetchTenantLogoForOfflinePdf(tenant?: Tenant | null): Promise<void> {
  if (!tenant?.id || typeof window === 'undefined') return;
  if (!tenant.logoKey || !tenant.logoUrl) {
    if (!tenant.logoDataUrl) {
      clearCachedLogo(tenant.id);
    }
    return;
  }

  try {
    const raw = localStorage.getItem(logoCacheKey(tenant.id));
    if (raw) {
      const parsed = JSON.parse(raw) as { key?: string; dataUrl?: string };
      if (parsed?.key === tenant.logoKey && parsed?.dataUrl) {
        return;
      }
    }
  } catch {
    // proceed with fetch
  }

  const inflightKey = `${tenant.id}:${tenant.logoKey}`;
  if (prefetchInFlight.has(inflightKey)) return;
  prefetchInFlight.add(inflightKey);

  try {
    const res = await fetch(tenant.logoUrl, { credentials: 'same-origin' });
    if (!res.ok) return;
    const blob = await res.blob();
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve(null);
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.readAsDataURL(blob);
    });
    if (dataUrl && dataUrl.startsWith('data:image/')) {
      cacheLogoDataUrlLocally(tenant.id, tenant.logoKey, dataUrl);
      notifySubscribers(false);
    }
  } catch {
    // offline or transient failure; will retry on next pull/boot
  } finally {
    prefetchInFlight.delete(inflightKey);
  }
}

function resolveTenantCachedLogo(tenant: Tenant): string | null {
  if (tenant.logoKey) return getCachedLogoDataUrl(tenant.id);
  return tenant.logoDataUrl || null;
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
    if (user && !staffUsersCache.some((s) => s.id === user.id)) {
      staffUsersCache = [user, ...staffUsersCache];
    }

    const rawNotifs = localStorage.getItem(tenantKey(tid, 'notifications'));
    notificationsCache = rawNotifs ? JSON.parse(rawNotifs) : [];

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
      email: tenant.email || '',
      logoDataUrl: resolveTenantCachedLogo(tenant),
    };
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
    if (tenant.logoKey && tenant.logoUrl) {
      void prefetchTenantLogoForOfflinePdf(tenant);
    }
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
  notificationsCache = [];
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
    if (!staffUsersCache.some((s) => s.id === user.id)) {
      staffUsersCache = [user, ...staffUsersCache];
      persistStaffUsers();
    }
    settingsCache = {
      ...settingsCache,
      businessName: tenant.businessName,
      ownerName: user.displayName,
      address: tenant.address,
      city: tenant.city,
      phoneNumber: tenant.phoneWhatsapp,
      email: tenant.email || '',
      logoDataUrl: resolveTenantCachedLogo(tenant),
    };
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
    if (tenant.logoKey && tenant.logoUrl) {
      void prefetchTenantLogoForOfflinePdf(tenant);
    } else if (!tenant.logoKey && !tenant.logoDataUrl) {
      clearCachedLogo(tenant.id);
    }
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
    email: tenant.email || '',
    logoDataUrl: resolveTenantCachedLogo(tenant),
  };
  localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
  if (tenant.logoKey && tenant.logoUrl) {
    void prefetchTenantLogoForOfflinePdf(tenant);
  } else if (!tenant.logoKey && !tenant.logoDataUrl) {
    clearCachedLogo(tenant.id);
  }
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

export function wipeTenantLocalData(tenantId: string): void {
  initDatabase();
  try {
    const keysToRemove: string[] = [];
    const prefix = `pocket_ledger_t_${tenantId}_`;
    const notifPrefix = `pocket_ledger_alerted_notifs_${tenantId}_`;
    const remPrefix = `pocket_ledger_reminders_${tenantId}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(prefix) || k.startsWith(notifPrefix) || k.startsWith(remPrefix))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
    clearCachedLogo(tenantId);

    // Remove saved offline PIN credentials belonging to this deleted tenant
    const rawOffline = localStorage.getItem(OFFLINE_CREDS_KEY);
    if (rawOffline) {
      const parsed: OfflineSessionRecord[] = JSON.parse(rawOffline);
      const remaining = parsed.filter((rec) => rec.tenant?.id !== tenantId);
      localStorage.setItem(OFFLINE_CREDS_KEY, JSON.stringify(remaining));
    }

    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(LAST_WORKSPACE_HINT_KEY);
    localStorage.removeItem(GLOBAL_SETTINGS_KEY);
  } catch (e) {
    console.error('Failed to wipe tenant local data:', e);
  }

  activeSession = null;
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

function persistNotifications() {
  try {
    localStorage.setItem(
      tenantKey(currentTid(), 'notifications'),
      JSON.stringify(notificationsCache.slice(0, 80))
    );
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

export function createDebtor(
  name: string,
  phoneNumber?: string | null,
  expectedRepaymentDate?: number | null,
  notes?: string | null
): Debtor {
  initDatabase();
  const newDebtor: Debtor = {
    id: `debtor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tenantId: activeSession?.tenant?.id,
    createdByUserId: activeSession?.user?.id,
    name: name.trim(),
    phoneNumber: phoneNumber?.trim() || null,
    expectedRepaymentDate: expectedRepaymentDate ?? null,
    notes: notes?.trim() || null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };

  debtorsCache.unshift(newDebtor);
  persistDebtors();
  notifySubscribers(true);
  return newDebtor;
}

export function updateDebtor(
  id: string,
  name: string,
  phoneNumber?: string | null,
  expectedRepaymentDate?: number | null,
  notes?: string | null
): boolean {
  initDatabase();
  const debtor = debtorsCache.find((d) => d.id === id);
  if (debtor) {
    debtor.name = name.trim();
    debtor.phoneNumber = phoneNumber?.trim() || null;
    if (expectedRepaymentDate !== undefined) {
      debtor.expectedRepaymentDate = expectedRepaymentDate;
    }
    if (notes !== undefined) {
      debtor.notes = notes?.trim() || null;
    }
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

  // Sales Reps have view-only inventory CRUD; backend atomically decrements stock when their sale syncs
  const isSalesRep = activeSession?.user?.role === 'sales_rep';
  const currentQty = item.quantityOnHand || 0;
  const updatedItem: StockItem = {
    ...item,
    quantityOnHand: Math.max(0, currentQty - quantitySold),
    updatedAt: Date.now(),
    syncStatus: isSalesRep ? item.syncStatus : 'pending',
  };

  const idx = stockItemsCache.findIndex((s) => s.id === id);
  stockItemsCache[idx] = updatedItem;
  persistStock();
  notifySubscribers(!isSalesRep);
  return updatedItem;
}

export function decrementStockForItems(
  items: Array<{ stockItemId?: string | null; quantity: number }>
): void {
  initDatabase();
  const isSalesRep = activeSession?.user?.role === 'sales_rep';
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
          syncStatus: isSalesRep ? stockItemsCache[idx].syncStatus : 'pending',
        };
        hasChanges = true;
      }
    }
  });
  if (hasChanges) {
    persistStock();
    notifySubscribers(!isSalesRep);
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

  const existingIdx = invoicesQuotesCache.findIndex((d) => d.id === id);
  const existing = existingIdx >= 0 ? invoicesQuotesCache[existingIdx] : null;

  let docNumber = doc.docNumber || existing?.docNumber;
  if (!docNumber) {
    const usedNumbers = new Set(invoicesQuotesCache.map((d) => d.docNumber));
    let maxSeq = 0;
    for (const d of invoicesQuotesCache) {
      const m = d.docNumber?.match(new RegExp(`^${prefix}-(\\d+)$`));
      if (m) {
        const n = Number(m[1]);
        if (n > maxSeq) maxSeq = n;
      }
    }
    let nextSeq = maxSeq + 1;
    docNumber = `${prefix}-${String(nextSeq).padStart(4, '0')}`;
    while (usedNumbers.has(docNumber)) {
      nextSeq++;
      docNumber = `${prefix}-${String(nextSeq).padStart(4, '0')}`;
    }
  }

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

export function markInvoiceReminderSent(invoiceId: string): InvoiceQuote | null {
  initDatabase();
  const idx = invoicesQuotesCache.findIndex((d) => d.id === invoiceId);
  if (idx < 0) return null;
  const updated: InvoiceQuote = {
    ...invoicesQuotesCache[idx],
    reminderSentAt: Date.now(),
    updatedAt: Date.now(),
    syncStatus: 'pending',
  };
  invoicesQuotesCache[idx] = updated;
  persistInvoicesQuotes();
  notifySubscribers(true);
  return updated;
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
  if (staffUsersCache.length === 0 && activeSession?.user) {
    return [activeSession.user];
  }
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
// WORKSPACE NOTIFICATIONS & SOUND / PUSH PREFERENCES
// -------------------------------------------------------------

export function getWorkspaceNotifications(): WorkspaceNotification[] {
  initDatabase();
  if (activeSession?.user?.role === 'sales_rep') return [];
  return [...notificationsCache].sort((a, b) => b.createdAt - a.createdAt);
}

export function getUnreadNotificationsCount(): number {
  return getWorkspaceNotifications().filter((n) => !n.isRead).length;
}

export function setWorkspaceNotificationsLocal(serverList: WorkspaceNotification[]): void {
  initDatabase();
  if (activeSession?.user?.role === 'sales_rep') return;
  notificationsCache = [...serverList].sort((a, b) => b.createdAt - a.createdAt);
  persistNotifications();
  notifySubscribers(false);
}

export function markNotificationReadLocal(id: string): void {
  initDatabase();
  notificationsCache = notificationsCache.map((n) =>
    n.id === id ? { ...n, isRead: true } : n
  );
  persistNotifications();
  notifySubscribers(false);
}

export function markAllNotificationsReadLocal(): void {
  initDatabase();
  notificationsCache = notificationsCache.map((n) => ({ ...n, isRead: true }));
  persistNotifications();
  notifySubscribers(false);
}

export function isNotificationSoundEnabled(): boolean {
  try {
    return localStorage.getItem('pocket_ledger_notif_sound_v1') !== 'false';
  } catch {
    return true;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem('pocket_ledger_notif_sound_v1', enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

/**
 * Tracks which notification IDs have already played sound/push alerts for the current user.
 * Returns only newly arrived unread notifications since last check (skips alerting historical backlog on very first load, while keeping their unread badges!).
 */
export function claimNewlyArrivedUnreadNotifications(): WorkspaceNotification[] {
  initDatabase();
  const user = activeSession?.user;
  const tenant = activeSession?.tenant;
  if (!user || !tenant || user.role === 'sales_rep') return [];

  const storageKey = `pocket_ledger_alerted_notifs_${tenant.id}_${user.id}`;
  let knownIds: string[] = [];
  let isFirstBaseline = false;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      isFirstBaseline = true;
    } else {
      knownIds = JSON.parse(raw);
    }
  } catch {
    isFirstBaseline = true;
  }

  const allUnread = notificationsCache.filter((n) => !n.isRead);
  const knownSet = new Set(knownIds);

  if (isFirstBaseline) {
    // Record existing backlog quietly; only alert on any notifications created in the last 2 minutes
    const recentCutoff = Date.now() - 120_000;
    const brandNew = allUnread.filter(
      (n) => n.createdAt >= recentCutoff && n.actorUserId !== user.id
    );
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(notificationsCache.slice(0, 120).map((n) => n.id))
      );
    } catch {
      // ignore
    }
    return brandNew;
  }

  const newlyArrived = allUnread.filter((n) => !knownSet.has(n.id));
  if (newlyArrived.length > 0) {
    const merged = Array.from(
      new Set([...newlyArrived.map((n) => n.id), ...knownIds])
    ).slice(0, 200);
    try {
      localStorage.setItem(storageKey, JSON.stringify(merged));
    } catch {
      // ignore
    }
  }
  return newlyArrived;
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
  notifications?: WorkspaceNotification[];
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
      email: payload.tenant.email || '',
      logoDataUrl: resolveTenantCachedLogo(payload.tenant),
    };
    localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
    if (payload.tenant.logoKey && payload.tenant.logoUrl) {
      void prefetchTenantLogoForOfflinePdf(payload.tenant);
    } else if (!payload.tenant.logoKey && !payload.tenant.logoDataUrl) {
      clearCachedLogo(payload.tenant.id);
    }
  }

  // Merge keeping any unsynced local pending mutations that haven't pushed yet
  const pendingTx = transactionsCache.filter((t) => t.syncStatus === 'pending');
  const serverTxMap = new Map(payload.transactions.map((t) => [t.id, t]));
  pendingTx.forEach((p) => {
    const srv = serverTxMap.get(p.id);
    if (!srv || (p.updatedAt || p.createdAt) >= (srv.updatedAt || srv.createdAt)) {
      serverTxMap.set(p.id, p);
    }
  });
  transactionsCache = Array.from(serverTxMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  const pendingDebtors = debtorsCache.filter((d) => d.syncStatus === 'pending');
  const serverDebMap = new Map(payload.debtors.map((d) => [d.id, d]));
  pendingDebtors.forEach((p) => {
    const srv = serverDebMap.get(p.id);
    if (!srv || (p.updatedAt || p.createdAt) >= (srv.updatedAt || srv.createdAt)) {
      serverDebMap.set(p.id, p);
    }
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
    const srv = serverStockMap.get(p.id);
    if (!srv || (p.updatedAt || 0) >= (srv.updatedAt || 0)) {
      serverStockMap.set(p.id, p);
    }
  });
  stockItemsCache = Array.from(serverStockMap.values());

  const pendingInv = invoicesQuotesCache.filter((i) => i.syncStatus === 'pending');
  const serverInvMap = new Map(payload.invoicesQuotes.map((i) => [i.id, i]));
  pendingInv.forEach((p) => {
    const srv = serverInvMap.get(p.id);
    if (!srv || (p.updatedAt || p.createdAt) >= (srv.updatedAt || srv.createdAt)) {
      serverInvMap.set(p.id, p);
    }
  });
  invoicesQuotesCache = Array.from(serverInvMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  editRequestsCache = payload.editRequests || [];
  staffUsersCache =
    payload.staffUsers && payload.staffUsers.length > 0
      ? payload.staffUsers
      : activeSession?.user
      ? [activeSession.user]
      : [];
  if (payload.notifications && activeSession?.user?.role !== 'sales_rep') {
    notificationsCache = [...payload.notifications].sort((a, b) => b.createdAt - a.createdAt);
    persistNotifications();
  }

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

function csvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r\n|\r|\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportDataAsCsv(): void {
  initDatabase();
  const transactions = getAllTransactions();
  const debtors = getAllDebtors();
  const debtorMap = new Map(debtors.map((d) => [d.id, d.name]));
  const activeUser = activeSession?.user;
  const tenant = activeSession?.tenant;
  const brand = resolveCompanyBrand(tenant, settingsCache);

  const lines: string[] = [];
  lines.push(csvCell(`${brand.businessName.toUpperCase()} - FULL LEDGER EXPORT`));
  lines.push(`Business,${csvCell(`${brand.businessName}${brand.workspaceCode ? ` (${brand.workspaceCode})` : ''}`)}`);
  if (brand.phone) lines.push(`Phone / WhatsApp,${csvCell(brand.phone)}`);
  if (brand.email) lines.push(`Email,${csvCell(brand.email)}`);
  if (brand.address || brand.city) {
    lines.push(`Address,${csvCell([brand.address, brand.city].filter(Boolean).join(', '))}`);
  }
  if (activeUser) {
    lines.push(`Exported By,${csvCell(`${activeUser.displayName} (${activeUser.role.toUpperCase()})`)}`);
  }
  lines.push('');

  lines.push('Date,Time,Staff Member,Type,Status,Amount (USD),Category/Payment Method,Customer,Description,Notes');

  transactions.forEach((tx) => {
    const d = new Date(tx.createdAt);
    const dateStr = d.toISOString().split('T')[0];
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const staffName = tx.createdByName || activeUser?.displayName || 'Staff';
    const debtorName = tx.debtorId ? debtorMap.get(tx.debtorId) || 'Unknown' : '';
    const catOrMethod =
      tx.type === 'expense' ? tx.category || 'Expense' : tx.paymentMethod.toUpperCase();
    const status = tx.isReversed ? 'REVERSED' : 'ACTIVE';

    lines.push(
      [
        csvCell(dateStr),
        csvCell(timeStr),
        csvCell(staffName),
        csvCell(tx.type.toUpperCase()),
        csvCell(status),
        csvCell((tx.amountUsd / 100).toFixed(2)),
        csvCell(catOrMethod),
        csvCell(debtorName),
        csvCell(tx.description || ''),
        csvCell(tx.notes || ''),
      ].join(',')
    );
  });

  if (!activeUser || activeUser.role !== 'sales_rep') {
    lines.push('');
    lines.push('');
    lines.push('--- CUSTOMERS & CREDIT LEDGER ---');
    lines.push('Customer Name,Phone Number,Expected Repayment Date,Total Credit Taken (USD),Total Repaid (USD),Current Balance Owed (USD)');
    debtors.forEach((d) => {
      const dueStr = d.expectedRepaymentDate
        ? new Date(d.expectedRepaymentDate).toISOString().split('T')[0]
        : '';
      lines.push(
        [
          csvCell(d.name),
          csvCell(d.phoneNumber || ''),
          csvCell(dueStr),
          csvCell((d.totalCreditCents / 100).toFixed(2)),
          csvCell((d.totalPaidCents / 100).toFixed(2)),
          csvCell((d.balanceCents / 100).toFixed(2)),
        ].join(',')
      );
    });
  }

  const csvContent = '\uFEFF' + lines.join('\n') + '\n';
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(
    blob,
    `pocket_ledger_${activeUser?.role || 'backup'}_${new Date().toISOString().split('T')[0]}.csv`
  );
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

  const brand = resolveCompanyBrand(tenant, settingsCache);
  const companyTitle = brand.businessName.toUpperCase();
  const lines: string[] = [];
  lines.push(csvCell(`${companyTitle} - DAILY SALES LOG FOR ${dateIso}`));
  lines.push(`Business,${csvCell(brand.businessName)}`);
  lines.push(`Workspace Code,${csvCell(brand.workspaceCode || 'LOCAL')}`);
  if (brand.phone) lines.push(`Phone / WhatsApp,${csvCell(brand.phone)}`);
  if (brand.email) lines.push(`Email,${csvCell(brand.email)}`);
  if (brand.address || brand.city) {
    lines.push(`Address,${csvCell([brand.address, brand.city].filter(Boolean).join(', '))}`);
  }
  lines.push(
    `Prepared By,${csvCell(
      `${activeUser?.displayName || settingsCache.ownerName || 'Staff'} (${
        activeUser?.role?.toUpperCase() || 'USER'
      })`
    )}`
  );
  lines.push(`Generated,${csvCell(new Date().toLocaleString())}`);
  lines.push('');
  lines.push('Time,Staff Member,Type,Status,Amount (USD),Payment/Category,Customer,Description,Notes');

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
    lines.push(
      [
        csvCell(entry.timeStr),
        csvCell(entry.staffName),
        csvCell(entry.type),
        csvCell(entry.status),
        csvCell((entry.amountUsd / 100).toFixed(2)),
        csvCell(entry.paymentOrCategory),
        csvCell(entry.debtorName),
        csvCell(entry.description),
        csvCell(entry.notes),
      ].join(',')
    );
  });

  const totalCollectedDailySalesCents =
    cashSalesCents + ecocashSalesCents + debtorRepaymentsCents;
  const netProfitCents = totalCollectedDailySalesCents - totalExpensesCents;

  lines.push('');
  lines.push('--- DAILY RECONCILIATION SUMMARY ---');
  lines.push(`Collected Daily Sales (USD),${csvCell((totalCollectedDailySalesCents / 100).toFixed(2))}`);
  lines.push(`Cash Sales (USD),${csvCell((cashSalesCents / 100).toFixed(2))}`);
  lines.push(`EcoCash Sales (USD),${csvCell((ecocashSalesCents / 100).toFixed(2))}`);
  lines.push(`Debt Repayments Collected (USD),${csvCell((debtorRepaymentsCents / 100).toFixed(2))}`);
  lines.push(`Total Expenses (USD),${csvCell((totalExpensesCents / 100).toFixed(2))}`);
  lines.push(`Net Profit/Loss (USD),${csvCell((netProfitCents / 100).toFixed(2))}`);
  lines.push(`Credit Sales Recorded (Debtors A/C) (USD),${csvCell((creditSalesCents / 100).toFixed(2))}`);

  if (!activeUser || activeUser.role !== 'sales_rep') {
    lines.push('');
    lines.push('--- PER-STAFF SALES BREAKDOWN ---');
    lines.push('Staff Member,Sales Count,Collected Sales (USD),Credit Issued (USD)');
    staffTotals.forEach((s) => {
      lines.push(
        [
          csvCell(s.name),
          csvCell(s.txCount),
          csvCell((s.collectedCents / 100).toFixed(2)),
          csvCell((s.creditCents / 100).toFixed(2)),
        ].join(',')
      );
    });
  }

  const csvContent = '\uFEFF' + lines.join('\n') + '\n';
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const suffix = activeUser?.role === 'sales_rep' ? `_${activeUser.username}` : '_all_staff';
  triggerBlobDownload(blob, `daily_sales_log_${dateIso}${suffix}.csv`);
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
  triggerBlobDownload(blob, `daily_sales_log_${dateIso}.json`);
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
  triggerBlobDownload(
    blob,
    `pocket_ledger_database_${new Date().toISOString().split('T')[0]}.json`
  );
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

export type ReportIntervalType = 'daily' | 'weekly' | 'monthly' | 'custom';
export type ReportTypeFilter = 'all' | 'sale' | 'expense' | 'credit';

export interface PeriodReportEntry {
  id: string;
  createdAt: number;
  staffUserId: string;
  staffName: string;
  entryType: 'SALE' | 'CREDIT SALE' | 'EXPENSE' | 'DEBT REPAYMENT';
  status: 'ACTIVE' | 'REVERSED';
  amountUsd: number;
  paymentOrCategory: string;
  customerName: string;
  description: string;
  notes: string;
}

export interface PeriodReportData {
  startMs: number;
  endMs: number;
  collectedSalesCents: number;
  cashSalesCents: number;
  ecocashSalesCents: number;
  debtRepaymentsCents: number;
  creditSalesCents: number;
  totalExpensesCents: number;
  netProfitCents: number;
  activeCount: number;
  reversedCount: number;
  staffBreakdown: Array<{
    userId: string;
    name: string;
    collectedCents: number;
    creditCents: number;
    expenseCents: number;
    txCount: number;
  }>;
  intervalBuckets: Array<{
    label: string;
    collectedCents: number;
    creditCents: number;
    expenseCents: number;
    netCents: number;
    txCount: number;
  }>;
  expenseByCategory: Array<{ category: string; amountCents: number }>;
  entries: PeriodReportEntry[];
}

function getBucketKey(ts: number, interval: ReportIntervalType): { key: string; label: string } {
  const d = new Date(ts);
  if (interval === 'monthly') {
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    return { key: ym, label };
  }
  if (interval === 'weekly') {
    const startOfWeek = new Date(d);
    const day = startOfWeek.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    startOfWeek.setDate(startOfWeek.getDate() + diff);
    startOfWeek.setHours(0, 0, 0, 0);
    const iso = startOfWeek.toISOString().split('T')[0];
    return {
      key: iso,
      label: `Wk of ${startOfWeek.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
    };
  }
  const iso = d.toISOString().split('T')[0];
  return {
    key: iso,
    label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
  };
}

export function computePeriodReportData(params: {
  startMs: number;
  endMs: number;
  interval: ReportIntervalType;
  staffUserId?: string;
  typeFilter?: ReportTypeFilter;
}): PeriodReportData {
  initDatabase();
  const activeUser = activeSession?.user;
  const { startMs, endMs, interval, staffUserId, typeFilter = 'all' } = params;

  let txs = getAllTransactions()
    .filter((tx) => tx.createdAt >= startMs && tx.createdAt <= endMs)
    .sort((a, b) => a.createdAt - b.createdAt);

  let payments = getAllDebtorPayments()
    .filter((p) => p.createdAt >= startMs && p.createdAt <= endMs)
    .sort((a, b) => a.createdAt - b.createdAt);

  if (staffUserId && staffUserId !== 'all' && activeUser?.role !== 'sales_rep') {
    txs = txs.filter((t) => t.createdByUserId === staffUserId);
    payments = payments.filter((p) => p.createdByUserId === staffUserId);
  }

  if (typeFilter === 'sale') {
    txs = txs.filter((t) => t.type === 'sale' && t.paymentMethod !== 'credit');
  } else if (typeFilter === 'expense') {
    txs = txs.filter((t) => t.type === 'expense');
    payments = [];
  } else if (typeFilter === 'credit') {
    txs = txs.filter((t) => t.paymentMethod === 'credit');
  }

  const debtorMap = new Map(getAllDebtors().map((d) => [d.id, d.name]));

  let cashSalesCents = 0;
  let ecocashSalesCents = 0;
  let creditSalesCents = 0;
  let debtRepaymentsCents = 0;
  let totalExpensesCents = 0;
  let activeCount = 0;
  let reversedCount = 0;

  const staffMap = new Map<
    string,
    { userId: string; name: string; collectedCents: number; creditCents: number; expenseCents: number; txCount: number }
  >();
  const bucketMap = new Map<
    string,
    { label: string; collectedCents: number; creditCents: number; expenseCents: number; txCount: number }
  >();
  const expCatMap = new Map<string, number>();

  const entries: PeriodReportEntry[] = [];

  const ensureStaff = (uid: string, name: string) => {
    let curr = staffMap.get(uid);
    if (!curr) {
      curr = { userId: uid, name, collectedCents: 0, creditCents: 0, expenseCents: 0, txCount: 0 };
      staffMap.set(uid, curr);
    }
    return curr;
  };

  const ensureBucket = (ts: number) => {
    const { key, label } = getBucketKey(ts, interval);
    let curr = bucketMap.get(key);
    if (!curr) {
      curr = { label, collectedCents: 0, creditCents: 0, expenseCents: 0, txCount: 0 };
      bucketMap.set(key, curr);
    }
    return curr;
  };

  txs.forEach((tx) => {
    const staffUid = tx.createdByUserId || tx.createdByName || 'staff';
    const staffName = tx.createdByName || activeUser?.displayName || 'Staff';
    const debtorName = tx.debtorId ? debtorMap.get(tx.debtorId) || 'Credit Customer' : '';

    if (tx.isReversed) {
      reversedCount += 1;
    } else {
      activeCount += 1;
      const st = ensureStaff(staffUid, staffName);
      const bk = ensureBucket(tx.createdAt);
      st.txCount += 1;
      bk.txCount += 1;

      if (tx.type === 'sale') {
        if (tx.paymentMethod === 'cash') {
          cashSalesCents += tx.amountUsd;
          st.collectedCents += tx.amountUsd;
          bk.collectedCents += tx.amountUsd;
        } else if (tx.paymentMethod === 'ecocash') {
          ecocashSalesCents += tx.amountUsd;
          st.collectedCents += tx.amountUsd;
          bk.collectedCents += tx.amountUsd;
        } else {
          creditSalesCents += tx.amountUsd;
          st.creditCents += tx.amountUsd;
          bk.creditCents += tx.amountUsd;
        }
      } else {
        totalExpensesCents += tx.amountUsd;
        st.expenseCents += tx.amountUsd;
        bk.expenseCents += tx.amountUsd;
        const cat = tx.category || 'Other';
        expCatMap.set(cat, (expCatMap.get(cat) || 0) + tx.amountUsd);
      }
    }

    entries.push({
      id: tx.id,
      createdAt: tx.createdAt,
      staffUserId: staffUid,
      staffName,
      entryType:
        tx.type === 'expense'
          ? 'EXPENSE'
          : tx.paymentMethod === 'credit'
          ? 'CREDIT SALE'
          : 'SALE',
      status: tx.isReversed ? 'REVERSED' : 'ACTIVE',
      amountUsd: tx.isReversed ? 0 : tx.amountUsd,
      paymentOrCategory: tx.type === 'expense' ? tx.category || 'Expense' : tx.paymentMethod.toUpperCase(),
      customerName: debtorName,
      description: tx.isReversed
        ? `[REVERSED: ${tx.reversedReason || 'Cancelled'}] ${tx.description || ''}`
        : tx.description || '',
      notes: tx.notes || '',
    });
  });

  payments.forEach((p) => {
    const staffUid = p.createdByUserId || p.createdByName || 'staff';
    const staffName = p.createdByName || activeUser?.displayName || 'Staff';
    const debtorName = debtorMap.get(p.debtorId) || 'Customer';

    activeCount += 1;
    debtRepaymentsCents += p.amountUsd;
    const st = ensureStaff(staffUid, staffName);
    const bk = ensureBucket(p.createdAt);
    st.collectedCents += p.amountUsd;
    st.txCount += 1;
    bk.collectedCents += p.amountUsd;
    bk.txCount += 1;

    entries.push({
      id: p.id,
      createdAt: p.createdAt,
      staffUserId: staffUid,
      staffName,
      entryType: 'DEBT REPAYMENT',
      status: 'ACTIVE',
      amountUsd: p.amountUsd,
      paymentOrCategory: 'CASH (REPAID)',
      customerName: debtorName,
      description: `Debt Repayment from ${debtorName}`,
      notes: p.notes || '',
    });
  });

  entries.sort((a, b) => a.createdAt - b.createdAt);

  const collectedSalesCents = cashSalesCents + ecocashSalesCents + debtRepaymentsCents;
  const netProfitCents = collectedSalesCents - totalExpensesCents;

  const intervalBuckets = Array.from(bucketMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => ({
      ...v,
      netCents: v.collectedCents - v.expenseCents,
    }));

  const staffBreakdown = Array.from(staffMap.values()).sort(
    (a, b) => b.collectedCents - a.collectedCents
  );

  const expenseByCategory = Array.from(expCatMap.entries())
    .map(([category, amountCents]) => ({ category, amountCents }))
    .sort((a, b) => b.amountCents - a.amountCents);

  return {
    startMs,
    endMs,
    collectedSalesCents,
    cashSalesCents,
    ecocashSalesCents,
    debtRepaymentsCents,
    creditSalesCents,
    totalExpensesCents,
    netProfitCents,
    activeCount,
    reversedCount,
    staffBreakdown,
    intervalBuckets,
    expenseByCategory,
    entries,
  };
}

export function exportPeriodReportCsv(params: {
  reportTitle: string;
  interval: ReportIntervalType;
  startMs: number;
  endMs: number;
  staffUserId?: string;
  typeFilter?: ReportTypeFilter;
}): void {
  initDatabase();
  const tenant = activeSession?.tenant;
  const activeUser = activeSession?.user;
  const report = computePeriodReportData(params);

  const brand = resolveCompanyBrand(tenant, settingsCache);
  const startStr = new Date(params.startMs).toISOString().split('T')[0];
  const endStr = new Date(params.endMs).toISOString().split('T')[0];
  const companyTitle = brand.businessName.toUpperCase();

  const lines: string[] = [];
  lines.push(csvCell(`${companyTitle} - ${params.reportTitle.toUpperCase()}`));
  lines.push(`Company Name,${csvCell(brand.businessName)}`);
  if (brand.workspaceCode) lines.push(`Workspace Code,${csvCell(brand.workspaceCode)}`);
  if (brand.phone) lines.push(`Phone / WhatsApp,${csvCell(brand.phone)}`);
  if (brand.email) lines.push(`Email,${csvCell(brand.email)}`);
  if (brand.address || brand.city) {
    lines.push(`Address,${csvCell([brand.address, brand.city].filter(Boolean).join(', '))}`);
  }
  lines.push(`Interval,${csvCell(`${params.interval.toUpperCase()} (${startStr} to ${endStr})`)}`);
  lines.push(
    `Compiled By,${csvCell(
      `${activeUser?.displayName || 'Manager'} (${activeUser?.role?.toUpperCase() || 'STAFF'})`
    )}`
  );
  lines.push(`Generated At,${csvCell(new Date().toLocaleString())}`);
  lines.push('');

  lines.push('--- FINANCIAL SUMMARY ---');
  lines.push(`Collected Sales Total (USD),${csvCell((report.collectedSalesCents / 100).toFixed(2))}`);
  lines.push(`Cash Sales (USD),${csvCell((report.cashSalesCents / 100).toFixed(2))}`);
  lines.push(`EcoCash Sales (USD),${csvCell((report.ecocashSalesCents / 100).toFixed(2))}`);
  lines.push(`Debt Repayments Collected (USD),${csvCell((report.debtRepaymentsCents / 100).toFixed(2))}`);
  lines.push(`Credit Sales Issued (Debtors A/C) (USD),${csvCell((report.creditSalesCents / 100).toFixed(2))}`);
  lines.push(`Total Expenses (USD),${csvCell((report.totalExpensesCents / 100).toFixed(2))}`);
  lines.push(`Net Profit / Loss (USD),${csvCell((report.netProfitCents / 100).toFixed(2))}`);
  lines.push('');

  if (report.intervalBuckets.length > 0) {
    lines.push('--- INTERVAL BREAKDOWN ---');
    lines.push('Period,Transactions,Collected Sales (USD),Credit Issued (USD),Expenses (USD),Net (USD)');
    report.intervalBuckets.forEach((b) => {
      lines.push(
        [
          csvCell(b.label),
          csvCell(b.txCount),
          csvCell((b.collectedCents / 100).toFixed(2)),
          csvCell((b.creditCents / 100).toFixed(2)),
          csvCell((b.expenseCents / 100).toFixed(2)),
          csvCell((b.netCents / 100).toFixed(2)),
        ].join(',')
      );
    });
    lines.push('');
  }

  if (report.staffBreakdown.length > 0 && activeUser?.role !== 'sales_rep') {
    lines.push('--- STAFF PERFORMANCE BREAKDOWN ---');
    lines.push('Staff Member,Records Count,Collected Sales (USD),Credit Issued (USD),Expenses (USD)');
    report.staffBreakdown.forEach((s) => {
      lines.push(
        [
          csvCell(s.name),
          csvCell(s.txCount),
          csvCell((s.collectedCents / 100).toFixed(2)),
          csvCell((s.creditCents / 100).toFixed(2)),
          csvCell((s.expenseCents / 100).toFixed(2)),
        ].join(',')
      );
    });
    lines.push('');
  }

  lines.push('--- ITEMIZED TRANSACTIONS ---');
  lines.push('Date & Time,Staff Member,Type,Status,Amount (USD),Payment/Category,Customer,Description,Notes');
  report.entries.forEach((e) => {
    lines.push(
      [
        csvCell(new Date(e.createdAt).toLocaleString()),
        csvCell(e.staffName),
        csvCell(e.entryType),
        csvCell(e.status),
        csvCell((e.amountUsd / 100).toFixed(2)),
        csvCell(e.paymentOrCategory),
        csvCell(e.customerName),
        csvCell(e.description),
        csvCell(e.notes),
      ].join(',')
    );
  });

  const slug = (tenant?.businessName || 'workspace').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const csv = '\uFEFF' + lines.join('\n') + '\n';
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `${slug}_${params.interval}_report_${startStr}_to_${endStr}.csv`);
}
