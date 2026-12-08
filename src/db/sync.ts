/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Bidirectional Offline-First Sync Engine for Comfort Pocket Ledger.
 * Pushes local offline mutations to Cloudflare D1 / SQLite backend and
 * pulls role-scoped tenant data whenever connectivity & auth token are available.
 */

import { apiSyncPush, apiSyncPull, getAuthToken } from './api';
import {
  getActiveSession,
  collectPendingSyncPayload,
  markSyncedIds,
  hydrateFromSyncPull,
  getPendingSyncCount,
} from './storage';

export type SyncLifecycleStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncState {
  status: SyncLifecycleStatus;
  lastSyncedAt: number | null;
  pendingCount: number;
  lastError: string | null;
}

let currentSyncState: SyncState = {
  status: typeof navigator !== 'undefined' && navigator.onLine ? 'idle' : 'offline',
  lastSyncedAt: null,
  pendingCount: 0,
  lastError: null,
};

const syncListeners = new Set<(state: SyncState) => void>();
let isSyncInProgress = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;

export function getSyncState(): SyncState {
  return { ...currentSyncState, pendingCount: getPendingSyncCount() };
}

export function subscribeToSyncState(cb: (state: SyncState) => void): () => void {
  syncListeners.add(cb);
  cb(getSyncState());
  return () => {
    syncListeners.delete(cb);
  };
}

function emitSyncState(partial: Partial<SyncState>) {
  currentSyncState = {
    ...currentSyncState,
    ...partial,
    pendingCount: getPendingSyncCount(),
  };
  syncListeners.forEach((cb) => {
    try {
      cb(currentSyncState);
    } catch {
      // ignore listener errors
    }
  });
}

export async function syncWithServer(): Promise<boolean> {
  const session = getActiveSession();
  const token = getAuthToken();

  if (!session || !token || session.user.mustChangePin) {
    emitSyncState({
      status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
    });
    return false;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emitSyncState({ status: 'offline', lastError: null });
    return false;
  }

  if (isSyncInProgress) return false;
  isSyncInProgress = true;
  emitSyncState({ status: 'syncing', lastError: null });

  try {
    // 1. Push any local offline mutations
    const pending = collectPendingSyncPayload();
    const hasPending =
      pending.transactions.length > 0 ||
      pending.debtors.length > 0 ||
      pending.debtorPayments.length > 0 ||
      pending.stockItems.length > 0 ||
      pending.invoicesQuotes.length > 0;

    if (hasPending) {
      const pushResult = await apiSyncPush(pending);
      markSyncedIds(pushResult.acceptedIds);
    }

    // 2. Pull tenant + role-scoped truth from D1 server
    const pullResult = await apiSyncPull();
    hydrateFromSyncPull(pullResult);

    if (typeof window !== 'undefined' && pullResult.notifications) {
      window.dispatchEvent(new CustomEvent('pocket-ledger:notifications-updated'));
    }

    emitSyncState({
      status: 'synced',
      lastSyncedAt: pullResult.syncedAt,
      lastError: null,
    });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed';
    const isOfflineErr = typeof navigator !== 'undefined' && !navigator.onLine;
    emitSyncState({
      status: isOfflineErr ? 'offline' : 'error',
      lastError: isOfflineErr ? null : message,
    });
    return false;
  } finally {
    isSyncInProgress = false;
  }
}

export function scheduleBackgroundSync(delayMs = 700): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void syncWithServer();
  }, delayMs);
}

let listenersAttached = false;
export function initSyncListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  window.addEventListener('online', () => {
    emitSyncState({ status: 'idle' });
    void syncWithServer();
  });

  window.addEventListener('offline', () => {
    emitSyncState({ status: 'offline' });
  });

  window.addEventListener('pocket-ledger:local-mutation', () => {
    emitSyncState({});
    scheduleBackgroundSync(800);
  });
}
