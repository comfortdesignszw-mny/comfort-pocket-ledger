/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Client API service for Comfort Pocket Ledger D1 Backend.
 * Security rule: Session Bearer token is held STRICTLY in JS memory
 * (never stored in localStorage or sessionStorage).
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

export function setAuthToken(token: string | null): void {
  inMemoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryBearerToken;
}

export function clearAuthToken(): void {
  inMemoryBearerToken = null;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (inMemoryBearerToken) {
    headers['Authorization'] = `Bearer ${inMemoryBearerToken}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    const fallback = res.statusText ? `Request failed (${res.status} ${res.statusText})` : `Request failed (${res.status})`;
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

export async function apiChangePin(payload: {
  currentPin: string;
  newPin: string;
}): Promise<{ user: StaffUser }> {
  return apiFetch('/api/auth/change-pin', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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
