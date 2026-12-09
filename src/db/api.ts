/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Client API service for Comfort Pocket Ledger D1 Backend.
 * Security rule: Session Bearer token is held STRICTLY in JS memory
 * (never stored in localStorage or sessionStorage).
 * Cross-reload persistence uses an HttpOnly session cookie refreshed via
 * POST /api/auth/session-refresh with same-origin + X-Requested-With checks.
 */

import type {
  Tenant,
  StaffUser,
  UserRole,
  Transaction,
  Debtor,
  DebtorPayment,
  StockItem,
  InvoiceQuote,
  TransactionEditRequest,
  AuditLogEntry,
  PaymentMethod,
  TransactionLineItem,
  WorkspaceNotification,
} from '../types';

let inMemoryBearerToken: string | null = null;
let sessionRefreshInFlight: Promise<{
  ok: boolean;
  data: AuthResponse | null;
  networkError: boolean;
}> | null = null;

function emitAuthTokenChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pocket-ledger:auth-changed'));
  }
}

export function setAuthToken(token: string | null): void {
  const changed = inMemoryBearerToken !== token;
  inMemoryBearerToken = token;
  if (changed) emitAuthTokenChanged();
}

export function getAuthToken(): string | null {
  return inMemoryBearerToken;
}

export function clearAuthToken(): void {
  const changed = inMemoryBearerToken !== null;
  inMemoryBearerToken = null;
  if (changed) emitAuthTokenChanged();
}

export function isNetworkOrGatewayError(err: unknown): boolean {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    // Distinguish genuine HTTP 4xx server errors from offline/transport drops
    const maybeStatus = (err as { status?: number }).status;
    if (typeof maybeStatus === 'number' && maybeStatus >= 400 && maybeStatus < 500) {
      return false;
    }
    return true;
  }
  if (err instanceof TypeError) return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  const status = (err as { status?: number }).status;
  if (typeof status === 'number' && (status === 0 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 529))) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed') ||
    msg.includes('timed out')
  );
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      credentials: 'same-origin',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

const PUBLIC_OR_AUTH_PATHS = new Set([
  '/api/health',
  '/api/auth/login',
  '/api/auth/signup-tenant',
  '/api/auth/session-refresh',
  '/api/auth/logout',
]);

function isProtectedApiPath(url: string): boolean {
  const pathOnly = url.split('?')[0];
  return !PUBLIC_OR_AUTH_PATHS.has(pathOnly);
}

/**
 * Attempts to restore the in-memory Bearer token silently using the server's
 * HttpOnly session cookie. Deduplicated across concurrent callers.
 */
export async function tryRestoreSession(): Promise<{
  ok: boolean;
  data: AuthResponse | null;
  networkError: boolean;
}> {
  if (sessionRefreshInFlight) {
    return sessionRefreshInFlight;
  }

  sessionRefreshInFlight = (async () => {
    try {
      const res = await fetchWithTimeout(
        '/api/auth/session-refresh',
        {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'ComfortPocketLedger',
            ...(inMemoryBearerToken ? { Authorization: `Bearer ${inMemoryBearerToken}` } : {}),
          },
        },
        8000
      );

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          clearAuthToken();
          return { ok: false, data: null, networkError: false };
        }
        return {
          ok: false,
          data: null,
          networkError: res.status >= 502 && res.status <= 529,
        };
      }

      const data = (await res.json()) as AuthResponse;
      if (data?.token) {
        setAuthToken(data.token);
        return { ok: true, data, networkError: false };
      }
      return { ok: false, data: null, networkError: false };
    } catch (err) {
      return { ok: false, data: null, networkError: isNetworkOrGatewayError(err) || true };
    } finally {
      sessionRefreshInFlight = null;
    }
  })();

  return sessionRefreshInFlight;
}

/**
 * Lightweight active-connection reachability check against `/api/health`.
 * Works reliably even on captive portals or when `navigator.onLine` lags.
 */
export async function apiProbeConnection(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `/api/health?t=${Date.now()}`,
      {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'ComfortPocketLedger' },
      },
      4500
    );
    if (!res.ok) return false;
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}, _retried = false): Promise<T> {
  const needsAuth = isProtectedApiPath(url);

  // Automatically restore in-memory Bearer token from HttpOnly session cookie if missing
  if (needsAuth && !inMemoryBearerToken && !_retried) {
    await tryRestoreSession();
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ComfortPocketLedger',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (inMemoryBearerToken) {
    headers['Authorization'] = `Bearer ${inMemoryBearerToken}`;
  }

  const res = await fetchWithTimeout(url, {
    ...options,
    headers,
  });

  if (res.status === 401 && needsAuth && !_retried) {
    const refreshed = await tryRestoreSession();
    if (refreshed.ok) {
      return apiFetch<T>(url, options, true);
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    const fallback = res.statusText
      ? `Request failed (${res.status} ${res.statusText})`
      : `Request failed (${res.status})`;
    const err = new Error(data.error || fallback) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = data.code;
    throw err;
  }

  return data;
}

export interface AuthResponse {
  token: string;
  tenant: Tenant;
  user: StaffUser;
}

export interface SyncPullResponse {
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
}

export interface SyncPushPayload {
  transactions?: Transaction[];
  debtors?: Debtor[];
  debtorPayments?: DebtorPayment[];
  stockItems?: StockItem[];
  invoicesQuotes?: InvoiceQuote[];
}

export interface SyncPushResponse {
  ok: boolean;
  syncedAt: number;
  acceptedIds: {
    transactions: string[];
    debtors: string[];
    debtorPayments: string[];
    stockItems: string[];
    invoicesQuotes: string[];
  };
  rejectedReasons: Array<{ entity: string; id: string; reason: string }>;
}

export async function apiHealthCheck(): Promise<{ ok: boolean; databaseEngine: string }> {
  return apiFetch('/api/health');
}

export async function apiSignupTenant(payload: {
  businessName: string;
  address: string;
  phoneWhatsapp: string;
  email?: string;
  city: string;
  logoDataUrl?: string | null;
  adminUsername: string;
  adminDisplayName: string;
  pin: string;
}): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>('/api/auth/signup-tenant', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(data.token);
  return data;
}

export async function apiLogin(payload: {
  workspaceIdentifier: string;
  username: string;
  pin: string;
}): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(data.token);
  return data;
}

export async function apiLogout(): Promise<void> {
  clearAuthToken();
  try {
    await fetchWithTimeout(
      '/api/auth/logout',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ComfortPocketLedger',
        },
      },
      4000
    );
  } catch {
    // offline safe
  }
}

export async function apiChangePin(payload: {
  currentPin: string;
  newPin: string;
}): Promise<{ token?: string; user: StaffUser }> {
  const res = await apiFetch<{ token?: string; user: StaffUser }>('/api/auth/change-pin', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res.token) setAuthToken(res.token);
  return res;
}

export async function apiGetMe(): Promise<{ tenant: Tenant; user: StaffUser }> {
  return apiFetch('/api/auth/me');
}

export async function apiUpdateTenant(payload: {
  businessName: string;
  address: string;
  phoneWhatsapp: string;
  email?: string;
  city: string;
  logoDataUrl?: string | null;
}): Promise<{ tenant: Tenant }> {
  return apiFetch('/api/tenant', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function apiUploadTenantLogo(logoDataUrl: string | null): Promise<{ tenant: Tenant }> {
  return apiFetch('/api/tenant/logo', {
    method: 'POST',
    body: JSON.stringify({ logoDataUrl }),
  });
}

export async function apiDeleteTenant(): Promise<{ ok: boolean; deletedTenantId: string }> {
  const res = await apiFetch<{ ok: boolean; deletedTenantId: string }>('/api/tenant', {
    method: 'DELETE',
  });
  clearAuthToken();
  return res;
}

export async function apiListUsers(): Promise<{ users: StaffUser[] }> {
  return apiFetch('/api/users');
}

export async function apiCreateUser(payload: {
  username: string;
  displayName: string;
  role: UserRole;
  pin: string;
}): Promise<{ user: StaffUser }> {
  return apiFetch('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function apiUpdateUser(
  userId: string,
  payload: {
    role?: UserRole;
    isActive?: boolean;
    resetPin?: string;
    displayName?: string;
  }
): Promise<{ user: StaffUser }> {
  return apiFetch(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function apiSyncPush(payload: SyncPushPayload): Promise<SyncPushResponse> {
  return apiFetch('/api/sync/push', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function apiSyncPull(): Promise<SyncPullResponse> {
  return apiFetch('/api/sync/pull');
}

export async function apiReverseTransaction(
  transactionId: string,
  reason: string
): Promise<{ ok: boolean; reversedAt: number }> {
  return apiFetch(`/api/transactions/${encodeURIComponent(transactionId)}/reverse`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function apiDeleteTransaction(transactionId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/transactions/${encodeURIComponent(transactionId)}`, {
    method: 'DELETE',
  });
}

export async function apiSubmitEditRequest(payload: {
  transactionId: string;
  reason: string;
  proposedAmountUsd: number;
  proposedDescription?: string | null;
  proposedPaymentMethod: PaymentMethod;
  proposedNotes?: string | null;
  proposedItems?: TransactionLineItem[];
}): Promise<{ ok: boolean; id: string }> {
  return apiFetch('/api/edit-requests', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function apiApproveEditRequest(
  requestId: string,
  reviewNotes?: string
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/edit-requests/${encodeURIComponent(requestId)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ reviewNotes }),
  });
}

export async function apiRejectEditRequest(
  requestId: string,
  reviewNotes?: string
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/edit-requests/${encodeURIComponent(requestId)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reviewNotes }),
  });
}

export async function apiGetAuditLogs(): Promise<{ logs: AuditLogEntry[] }> {
  return apiFetch('/api/audit-logs');
}

export async function apiDeleteStockItem(stockId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/stock/${encodeURIComponent(stockId)}`, {
    method: 'DELETE',
  });
}

export async function apiGetNotifications(): Promise<{ notifications: WorkspaceNotification[] }> {
  return apiFetch('/api/notifications');
}

export async function apiMarkNotificationRead(notificationId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'POST',
  });
}

export async function apiMarkAllNotificationsRead(): Promise<{ ok: boolean }> {
  return apiFetch('/api/notifications/read-all', {
    method: 'POST',
  });
}

export interface RetentionRunReport {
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

export async function apiRunRetentionMaintenance(opts?: {
  notificationDays?: number;
  auditDays?: number;
}): Promise<RetentionRunReport> {
  return apiFetch('/api/admin/retention', {
    method: 'POST',
    body: JSON.stringify(opts || {}),
  });
}
