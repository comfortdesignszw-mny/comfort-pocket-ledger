/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Resilient Bidirectional Offline-First Sync & Connection Monitor for Comfort Pocket Ledger.
 * - Probes real server reachability (`/api/health`) rather than trusting flaky browser flags alone.
 * - Automatically restores session token from HttpOnly cookie when online.
 * - Survives network cuts & bad connections cleanly, keeping offline transactions queued locally.
 * - Detects restored connectivity instantly (`online`, `focus`, `visibilitychange`, adaptive heartbeat)
 *   and immediately pushes queued offline transactions & pulls multi-user workspace state.
 */

import {
  apiSyncPush,
  apiSyncPull,
  apiProbeConnection,
  tryRestoreSession,
  getAuthToken,
  clearAuthToken,
  isNetworkOrGatewayError,
} from './api';
import {
  getActiveSession,
  collectPendingSyncPayload,
  markSyncedIds,
  hydrateFromSyncPull,
  getPendingSyncCount,
  setActiveSession,
} from './storage';

export type SyncLifecycleStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncState {
  status: SyncLifecycleStatus;
  isOnline: boolean;
  lastSyncedAt: number | null;
  pendingCount: number;
  lastError: string | null;
}

const initialOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

let currentSyncState: SyncState = {
  status: initialOnline ? 'idle' : 'offline',
  isOnline: initialOnline,
  lastSyncedAt: null,
  pendingCount: 0,
  lastError: null,
};

const syncListeners = new Set<(state: SyncState) => void>();
let isSyncInProgress = false;
let pendingResyncRequested = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let monitorTimer: ReturnType<typeof setTimeout> | null = null;
let offlineFailuresCount = 0;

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

function getNextMonitorDelayMs(): number {
  const hasPending = getPendingSyncCount() > 0;
  if (!currentSyncState.isOnline || currentSyncState.status === 'offline' || currentSyncState.status === 'error') {
    // Fast reconnect detection when offline or recovering from bad connection (5s -> 10s -> 15s max)
    const step = Math.min(3, offlineFailuresCount);
    return Math.min(15000, 5000 + step * 3500);
  }
  if (hasPending) {
    return 4000;
  }
  // Keepalive & background multi-user pull when connected
  return 25000;
}

function scheduleNextMonitorTick() {
  if (typeof window === 'undefined') return;
  if (monitorTimer) clearTimeout(monitorTimer);
  monitorTimer = setTimeout(() => {
    void runConnectionHeartbeat();
  }, getNextMonitorDelayMs());
}

async function runConnectionHeartbeat() {
  const session = getActiveSession();
  if (!session || session.user.mustChangePin) {
    scheduleNextMonitorTick();
    return;
  }

  const wasOffline = !currentSyncState.isOnline || currentSyncState.status === 'offline' || currentSyncState.status === 'error';
  const reachable = await apiProbeConnection();

  if (!reachable) {
    offlineFailuresCount = Math.min(offlineFailuresCount + 1, 5);
    emitSyncState({
      status: 'offline',
      isOnline: false,
      lastError: null,
    });
    scheduleNextMonitorTick();
    return;
  }

  // Active connection detected!
  offlineFailuresCount = 0;
  if (wasOffline) {
    emitSyncState({ isOnline: true, status: 'idle', lastError: null });
    await syncWithServer({ force: true });
  } else if (getPendingSyncCount() > 0 || !getAuthToken()) {
    await syncWithServer({ force: true });
  } else if (currentSyncState.status === 'synced') {
    // Periodic multi-user refresh while active
    await syncWithServer();
  }

  scheduleNextMonitorTick();
}

export async function syncWithServer(options?: { force?: boolean }): Promise<boolean> {
  const session = getActiveSession();
  if (!session || session.user.mustChangePin) {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    emitSyncState({
      status: online ? 'idle' : 'offline',
      isOnline: online,
    });
    return false;
  }

  // If browser explicitly says offline and not forcing a live probe, test quickly via apiProbeConnection
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const actuallyReachable = await apiProbeConnection();
    if (!actuallyReachable) {
      offlineFailuresCount = Math.min(offlineFailuresCount + 1, 5);
      emitSyncState({ status: 'offline', isOnline: false, lastError: null });
      scheduleNextMonitorTick();
      return false;
    }
  }

  if (isSyncInProgress) {
    if (options?.force || getPendingSyncCount() > 0) {
      pendingResyncRequested = true;
    }
    return false;
  }

  isSyncInProgress = true;
  emitSyncState({ status: 'syncing', isOnline: true, lastError: null });

  try {
    // 0. Ensure we have an active in-memory Bearer token (silently restore from HttpOnly cookie if needed)
    if (!getAuthToken()) {
      const restored = await tryRestoreSession();
      if (restored.networkError) {
        offlineFailuresCount = Math.min(offlineFailuresCount + 1, 5);
        emitSyncState({ status: 'offline', isOnline: false, lastError: null });
        return false;
      }
      if (!restored.ok || !restored.data) {
        emitSyncState({ status: 'idle', isOnline: true, lastError: null });
        return false;
      }
      await setActiveSession(restored.data.tenant, restored.data.user);
    }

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

    offlineFailuresCount = 0;
    emitSyncState({
      status: 'synced',
      isOnline: true,
      lastSyncedAt: pullResult.syncedAt,
      lastError: null,
    });
    return true;
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 401) {
      clearAuthToken();
      emitSyncState({
        status: 'idle',
        isOnline: true,
        lastError: null,
      });
      return false;
    }

    if (isNetworkOrGatewayError(err)) {
      offlineFailuresCount = Math.min(offlineFailuresCount + 1, 5);
      emitSyncState({
        status: 'offline',
        isOnline: false,
        lastError: null,
      });
      return false;
    }

    const message = err instanceof Error ? err.message : 'Sync failed';
    emitSyncState({
      status: 'error',
      isOnline: true,
      lastError: message,
    });
    return false;
  } finally {
    isSyncInProgress = false;
    scheduleNextMonitorTick();
    if (pendingResyncRequested) {
      pendingResyncRequested = false;
      scheduleBackgroundSync(250);
    }
  }
}

export function scheduleBackgroundSync(delayMs = 500): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void syncWithServer({ force: true });
  }, delayMs);
}

let listenersAttached = false;
export function initSyncListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  window.addEventListener('online', () => {
    offlineFailuresCount = 0;
    emitSyncState({ status: 'idle', isOnline: true, lastError: null });
    void syncWithServer({ force: true });
  });

  window.addEventListener('offline', () => {
    emitSyncState({ status: 'offline', isOnline: false, lastError: null });
    scheduleNextMonitorTick();
  });

  window.addEventListener('focus', () => {
    void syncWithServer({ force: true });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void syncWithServer({ force: true });
    }
  });

  window.addEventListener('pocket-ledger:local-mutation', () => {
    emitSyncState({});
    scheduleBackgroundSync(350);
  });

  // Start continuous resilient connection monitor
  scheduleNextMonitorTick();
}
