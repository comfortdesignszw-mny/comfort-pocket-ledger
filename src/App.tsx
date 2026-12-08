/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main Application Shell for Comfort Pocket Ledger
 * Multi-tenant, RBAC-enforced, offline-first mobile bookkeeping & D1 cloud-sync POS.
 */

import React, { useState, useEffect, useSyncExternalStore } from 'react';
import {
  Home,
  Users,
  BarChart3,
  Package,
  Settings as SettingsIcon,
  Plus,
  Lock,
  Wifi,
  WifiOff,
  Maximize2,
  Smartphone,
  CheckCircle2,
  RefreshCw,
  FileText,
  LogOut,
  KeyRound,
  Bell,
  FileBarChart2,
  X,
} from 'lucide-react';
import type {
  Transaction,
  TransactionType,
  SupportedLanguage,
  StockItem,
  WorkspaceNotification,
} from './types';
import {
  initDatabase,
  subscribeToDatabase,
  getDatabaseVersion,
  getAppSettings,
  updateAppSettings,
  getAllDebtors,
  getActiveSession,
  setActiveSession,
  clearActiveSession,
  getUnreadNotificationsCount,
  setWorkspaceNotificationsLocal,
  isNotificationSoundEnabled,
  claimNewlyArrivedUnreadNotifications,
} from './db/storage';
import {
  apiLogin,
  apiLogout,
  apiGetNotifications,
  tryRestoreSession,
  getAuthToken,
} from './db/api';
import {
  initSyncListeners,
  syncWithServer,
  subscribeToSyncState,
  getSyncState,
  type SyncState,
} from './db/sync';
import { initAudioUnlockListener, playNotificationAlert } from './utils/audio';
import { translations } from './i18n/translations';
import { AuthView } from './views/AuthView';
import { HomeView } from './views/HomeView';
import { DebtorsView } from './views/DebtorsView';
import { SummaryView } from './views/SummaryView';
import { StockView } from './views/StockView';
import { InvoicesView } from './views/InvoicesView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { RecordTransactionModal } from './components/RecordTransactionModal';
import { PinLockModal } from './components/PinLockModal';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { NotificationsPanelModal } from './components/NotificationsPanelModal';

type ActiveTab = 'home' | 'debtors' | 'summary' | 'stock' | 'invoices' | 'reports' | 'settings';

export default function App() {
  useEffect(() => {
    initDatabase();
    initSyncListeners();
    initAudioUnlockListener();

    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const tab = params.get('tab');

    if (action === 'sale') {
      setRecordModalType('sale');
      setIsRecordModalOpen(true);
    } else if (action === 'expense') {
      setRecordModalType('expense');
      setIsRecordModalOpen(true);
    }

    if (tab && ['home', 'debtors', 'summary', 'stock', 'invoices', 'reports', 'settings'].includes(tab)) {
      setActiveTab(tab as ActiveTab);
    }

    if (getActiveSession()) {
      void syncWithServer({ force: true });
    }
  }, []);

  // Reactively subscribe to all database mutations
  useSyncExternalStore(subscribeToDatabase, getDatabaseVersion, getDatabaseVersion);

  const settings = getAppSettings();
  const activeSession = getActiveSession();
  const activeUser = activeSession?.user || null;
  const activeTenant = activeSession?.tenant || null;
  const isSupervisorOrAdmin = activeUser?.role === 'admin' || activeUser?.role === 'supervisor';
  const unreadNotifsCount = isSupervisorOrAdmin ? getUnreadNotificationsCount() : 0;

  const [currentLanguage, setCurrentLanguage] = useState<SupportedLanguage>(settings.language || 'en');
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [isRecordModalOpen, setIsRecordModalOpen] = useState<boolean>(false);
  const [recordModalType, setRecordModalType] = useState<TransactionType>('sale');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [selectedStockItem, setSelectedStockItem] = useState<StockItem | null>(null);
  const [settingsTargetSection, setSettingsTargetSection] = useState<string | null>(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState<boolean>(false);
  const [selectedNotifForModal, setSelectedNotifForModal] = useState<WorkspaceNotification | null>(null);
  const [activeNotifBanner, setActiveNotifBanner] = useState<WorkspaceNotification | null>(null);

  // Sync status & reactive auth token subscription
  const [hasCloudToken, setHasCloudToken] = useState<boolean>(() => Boolean(getAuthToken()));
  const [syncState, setSyncState] = useState<SyncState>({
    status: typeof navigator !== 'undefined' && navigator.onLine ? 'idle' : 'offline',
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    lastSyncedAt: null,
    pendingCount: 0,
    lastError: null,
  });

  useEffect(() => {
    const unsubSync = subscribeToSyncState(setSyncState);
    const onAuthChanged = () => setHasCloudToken(Boolean(getAuthToken()));
    window.addEventListener('pocket-ledger:auth-changed', onAuthChanged);
    return () => {
      unsubSync();
      window.removeEventListener('pocket-ledger:auth-changed', onAuthChanged);
    };
  }, []);

  // Quick inline PIN reconnect prompt when page refreshed while online without cookie/memory token
  const [showSyncUnlockBar, setShowSyncUnlockBar] = useState(false);
  const [quickPin, setQuickPin] = useState('');
  const [quickPinErr, setQuickPinErr] = useState('');
  const [isQuickConnecting, setIsQuickConnecting] = useState(false);

  // App frame view mode (Mobile Phone Frame vs Full Canvas)
  const [isPhoneFrame, setIsPhoneFrame] = useState<boolean>(true);

  // Optional Device PIN security lock state
  const [isLocked, setIsLocked] = useState<boolean>(Boolean(settings.isPinEnabled && settings.pinHash));

  // Quick toast message
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const t = translations[currentLanguage] || translations.en;

  const triggerAlertsForNewlyArrived = () => {
    const newlyArrived = claimNewlyArrivedUnreadNotifications();
    if (newlyArrived.length === 0) return;

    const latest = newlyArrived[0];
    setActiveNotifBanner(latest);
    setTimeout(() => {
      setActiveNotifBanner((prev) => (prev?.id === latest.id ? null : prev));
    }, 6500);

    if (isNotificationSoundEnabled()) {
      playNotificationAlert();
    }

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      const notifBody = latest.message || `${latest.actorName} recorded a transaction`;
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(latest.title, {
              body: notifBody,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: latest.id,
            })
          )
          .catch(() => {
            try {
              new Notification(latest.title, { body: notifBody, icon: '/icon-192.png' });
            } catch {
              // ignore
            }
          });
      } else {
        try {
          new Notification(latest.title, { body: notifBody, icon: '/icon-192.png' });
        } catch {
          // ignore
        }
      }
    }
  };

  // Sync PWA Home-Screen App Icon Badge count for Admin / Supervisor
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (!isSupervisorOrAdmin) {
      void nav.clearAppBadge?.().catch(() => {});
      return;
    }
    if (unreadNotifsCount > 0) {
      void nav.setAppBadge?.(unreadNotifsCount).catch(() => {});
    } else {
      void nav.clearAppBadge?.().catch(() => {});
    }
  }, [unreadNotifsCount, isSupervisorOrAdmin]);

  // Listen to sync notification updates & poll server every 10s for Admin & Supervisor alerts
  useEffect(() => {
    if (!isSupervisorOrAdmin || !activeUser || activeUser.mustChangePin) return;

    const onSyncNotifsUpdated = () => {
      triggerAlertsForNewlyArrived();
    };
    window.addEventListener('pocket-ledger:notifications-updated', onSyncNotifsUpdated);

    const fetchNotifications = async () => {
      if (!getSyncState().isOnline && !navigator.onLine) return;
      if (!getAuthToken()) {
        const res = await tryRestoreSession();
        if (!res.ok) return;
      }
      try {
        const res = await apiGetNotifications();
        setWorkspaceNotificationsLocal(res.notifications);
        triggerAlertsForNewlyArrived();
      } catch {
        // silent offline resilience
      }
    };

    void fetchNotifications();
    const timer = window.setInterval(() => {
      void fetchNotifications();
    }, 10_000);

    const onFocusOrOnline = () => {
      void fetchNotifications();
    };
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    return () => {
      window.removeEventListener('pocket-ledger:notifications-updated', onSyncNotifsUpdated);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
      window.clearInterval(timer);
    };
  }, [isSupervisorOrAdmin, activeUser?.id, activeUser?.mustChangePin]);

  const handleNavigateToSettings = (section?: string) => {
    if (section) {
      setSettingsTargetSection(section);
    }
    setActiveTab('settings');
  };

  const handleLanguageChange = (lang: SupportedLanguage) => {
    setCurrentLanguage(lang);
    updateAppSettings({ language: lang });
  };

  const handleOpenRecordModal = (
    type: TransactionType,
    editing?: Transaction | null,
    stockItem?: StockItem | null
  ) => {
    // Enforce RBAC: Sales Reps have immutable transactions and cannot open edit mode
    if (editing && activeUser?.role === 'sales_rep') {
      showToast('Sales Rep transactions are immutable.');
      return;
    }
    setRecordModalType(type);
    setEditingTx(editing || null);
    setSelectedStockItem(stockItem || null);
    setIsRecordModalOpen(true);
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3200);
  };

  const handleQuickReconnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeUser) return;
    setQuickPinErr('');
    if (!/^\d{4}$/.test(quickPin)) {
      setQuickPinErr('Enter 4-digit PIN');
      return;
    }
    setIsQuickConnecting(true);
    try {
      const res = await apiLogin({
        workspaceIdentifier: activeTenant.workspaceCode,
        username: activeUser.username,
        pin: quickPin,
      });
      await setActiveSession(res.tenant, res.user, quickPin);
      setQuickPin('');
      setShowSyncUnlockBar(false);
      await syncWithServer();
      showToast('Cloud sync connected!');
    } catch (err) {
      setQuickPinErr(err instanceof Error ? err.message : 'Invalid PIN');
    } finally {
      setIsQuickConnecting(false);
    }
  };

  const handleLogout = () => {
    void apiLogout();
    clearActiveSession();
    setActiveTab('home');
    setShowSyncUnlockBar(false);
    setIsNotificationsOpen(false);
    setSelectedNotifForModal(null);
    setActiveNotifBanner(null);
  };

  // GATE 1 & 2: Tenant Sign-In / Business Signup OR Mandatory First-Login PIN Change
  if (!activeSession || !activeUser || !activeTenant || activeUser.mustChangePin) {
    return (
      <div className="min-h-screen bg-slate-900 text-slate-900 flex flex-col items-center justify-center sm:p-4 font-sans select-none antialiased">
        <main
          className={`w-full bg-slate-50 flex flex-col overflow-hidden transition-all relative ${
            isPhoneFrame
              ? 'max-w-md h-[100dvh] sm:h-[880px] sm:max-h-[92vh] sm:rounded-[36px] sm:border-8 sm:border-slate-800 shadow-2xl'
              : 'max-w-3xl min-h-[100dvh] sm:rounded-3xl sm:border border-slate-700 shadow-2xl'
          }`}
        >
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            <AuthView
              t={t}
              currentLanguage={currentLanguage}
              onLanguageChange={handleLanguageChange}
              mustChangePinUser={
                activeSession && activeUser?.mustChangePin
                  ? { tenant: activeTenant!, user: activeUser }
                  : null
              }
              onAuthenticated={() => {
                setActiveTab('home');
                showToast('Signed in to workspace!');
              }}
            />
          </div>
        </main>
      </div>
    );
  }

  // Active debtors count for bottom badge
  const activeDebtorsCount = getAllDebtors().filter((d) => d.balanceCents > 0).length;

  const roleShortLabel =
    activeUser.role === 'admin'
      ? 'ADMIN'
      : activeUser.role === 'supervisor'
      ? 'SUPERVISOR'
      : 'SALES REP';

  const rolePillStyle =
    activeUser.role === 'admin'
      ? 'bg-amber-400 text-amber-950'
      : activeUser.role === 'supervisor'
      ? 'bg-emerald-300 text-emerald-950'
      : 'bg-indigo-200 text-indigo-950';

  return (
    <div className="min-h-screen bg-slate-900 text-slate-900 flex flex-col items-center justify-center sm:p-4 font-sans select-none antialiased">
      {/* PIN Lock Security Gate if device screen lock enabled */}
      {isLocked && settings.pinHash && (
        <PinLockModal
          storedPinHash={settings.pinHash}
          onSuccess={() => setIsLocked(false)}
          t={t}
        />
      )}

      {/* Top Desktop Helper Bar */}
      <header className="w-full max-w-md hidden sm:flex items-center justify-between py-2 px-3 text-slate-400 text-xs mb-2">
        <div className="flex items-center gap-1.5 font-medium">
          <span
            className={`w-2 h-2 rounded-full ${
              syncState.status === 'offline' ? 'bg-amber-400' : 'bg-emerald-400'
            }`}
          />
          <span className="text-slate-200 font-bold">{activeTenant.businessName}</span>
          <span className="text-[10px] font-mono text-slate-400">({activeTenant.workspaceCode})</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPhoneFrame(!isPhoneFrame)}
            className="flex items-center gap-1 hover:text-white bg-slate-800 px-2.5 py-1 rounded-lg transition-colors"
            title="Toggle device frame"
          >
            {isPhoneFrame ? <Maximize2 className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
            <span>{isPhoneFrame ? 'Full Width' : 'Phone Frame'}</span>
          </button>

          {settings.isPinEnabled && settings.pinHash && !isLocked && (
            <button
              type="button"
              onClick={() => setIsLocked(true)}
              className="flex items-center gap-1 hover:text-amber-400 bg-slate-800 px-2.5 py-1 rounded-lg transition-colors"
              title="Lock app"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Lock</span>
            </button>
          )}
        </div>
      </header>

      {/* Main App Container */}
      <main
        className={`w-full bg-slate-50 flex flex-col overflow-hidden transition-all relative ${
          isPhoneFrame
            ? 'max-w-md h-[100dvh] sm:h-[880px] sm:max-h-[92vh] sm:rounded-[36px] sm:border-8 sm:border-slate-800 shadow-2xl sm:ring-1 sm:ring-white/10'
            : 'max-w-3xl min-h-[100dvh] sm:rounded-3xl sm:border border-slate-700 shadow-2xl'
        }`}
        id="app-main-viewport"
      >
        {/* Top App Bar Header */}
        <header className="bg-indigo-600 text-white px-3.5 sm:px-5 pt-3.5 pb-3 shadow-md shrink-0 sticky top-0 z-30 flex items-center justify-between border-b border-indigo-700 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/icon-192.png"
              alt="PocketLedger"
              className="w-9 h-9 rounded-2xl border border-indigo-300/40 shrink-0 shadow-xs object-cover bg-white"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm sm:text-base font-black tracking-tight truncate leading-none uppercase">
                  {activeTenant.businessName || t.appName}
                </h1>
                <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${rolePillStyle}`}>
                  {roleShortLabel}
                </span>
              </div>
              <p className="text-[11px] text-indigo-100 font-medium truncate mt-0.5">
                {activeUser.displayName} • {activeTenant.workspaceCode}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Sync / Offline Pill */}
            <button
              type="button"
              id="header-sync-btn"
              onClick={async () => {
                if (!hasCloudToken && syncState.isOnline) {
                  const restored = await tryRestoreSession();
                  if (restored.ok) {
                    const ok = await syncWithServer({ force: true });
                    if (ok) showToast('Session restored & synced with cloud!');
                    return;
                  }
                  if (!restored.networkError) {
                    setShowSyncUnlockBar((v) => !v);
                    return;
                  }
                }
                const ok = await syncWithServer({ force: true });
                if (ok) {
                  showToast('Connected & synced with cloud!');
                } else {
                  showToast(
                    syncState.pendingCount > 0
                      ? `Offline — ${syncState.pendingCount} item(s) saved locally & will auto-sync when online.`
                      : 'Offline mode — transactions save locally & auto-sync when online.'
                  );
                }
              }}
              className="flex items-center gap-1 bg-indigo-800 hover:bg-indigo-900 text-white px-2 py-1 rounded-full text-[10px] font-bold border border-indigo-700/60 shadow-xs"
              title="Cloud Sync Status"
            >
              {syncState.status === 'offline' || !syncState.isOnline ? (
                <>
                  <WifiOff className="w-3 h-3 text-amber-300" />
                  <span className="hidden xs:inline">
                    {syncState.pendingCount > 0 ? `OFFLINE (${syncState.pendingCount})` : 'OFFLINE'}
                  </span>
                </>
              ) : syncState.status === 'syncing' ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin text-emerald-300" />
                  <span className="hidden xs:inline">SYNCING</span>
                </>
              ) : !hasCloudToken ? (
                <>
                  <KeyRound className="w-3 h-3 text-amber-300" />
                  <span className="hidden xs:inline">SYNC PIN</span>
                </>
              ) : (
                <>
                  <Wifi className="w-3 h-3 text-emerald-300" />
                  <span className="hidden xs:inline">
                    {syncState.pendingCount > 0 ? `SYNC (${syncState.pendingCount})` : 'ONLINE'}
                  </span>
                </>
              )}
            </button>

            {/* Notification Bell with Badge (Admin & Supervisor) */}
            {isSupervisorOrAdmin && (
              <button
                type="button"
                id="header-notifications-btn"
                onClick={() => {
                  setSelectedNotifForModal(null);
                  setIsNotificationsOpen(true);
                }}
                className="relative p-1.5 rounded-xl border bg-indigo-700 hover:bg-indigo-800 text-indigo-100 border-indigo-500 transition-colors"
                title={t.notifications}
              >
                <Bell className="w-4 h-4" />
                {unreadNotifsCount > 0 && (
                  <span
                    id="header-notifications-badge"
                    className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center border border-indigo-700 shadow-xs"
                  >
                    {unreadNotifsCount > 99 ? '99+' : unreadNotifsCount}
                  </span>
                )}
              </button>
            )}

            {/* Reports Shortcut Button (Admin & Supervisor) */}
            {isSupervisorOrAdmin && (
              <button
                type="button"
                id="header-reports-btn"
                onClick={() => setActiveTab(activeTab === 'reports' ? 'home' : 'reports')}
                className={`p-1.5 rounded-xl border transition-colors ${
                  activeTab === 'reports'
                    ? 'bg-white text-indigo-700 border-white'
                    : 'bg-indigo-700 hover:bg-indigo-800 text-indigo-100 border-indigo-500'
                }`}
                title={t.reports}
              >
                <FileBarChart2 className="w-4 h-4" />
              </button>
            )}

            {/* Invoices Shortcut Button */}
            <button
              type="button"
              id="header-invoices-btn"
              onClick={() => setActiveTab(activeTab === 'invoices' ? 'home' : 'invoices')}
              className={`p-1.5 rounded-xl border transition-colors ${
                activeTab === 'invoices'
                  ? 'bg-white text-indigo-700 border-white'
                  : 'bg-indigo-700 hover:bg-indigo-800 text-indigo-100 border-indigo-500'
              }`}
              title={t.invoicesAndQuotes}
            >
              <FileText className="w-4 h-4" />
            </button>

            {/* Language Switcher Badge */}
            <button
              type="button"
              id="header-lang-toggle"
              onClick={() => {
                const nextLang: SupportedLanguage =
                  currentLanguage === 'en' ? 'sn' : currentLanguage === 'sn' ? 'nd' : 'en';
                handleLanguageChange(nextLang);
              }}
              className="px-2 py-1 bg-indigo-700 hover:bg-indigo-800 text-indigo-100 rounded-xl text-[11px] font-black border border-indigo-500 uppercase transition-colors"
              title="Toggle Language"
            >
              {currentLanguage}
            </button>

            {/* Switch User / Sign Out */}
            <button
              type="button"
              id="header-logout-btn"
              onClick={handleLogout}
              className="p-1.5 text-indigo-100 hover:text-white hover:bg-indigo-700 rounded-xl transition-colors"
              title={t.logoutSwitchUser}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Inline Cloud Sync PIN Unlock Bar (only when online after browser refresh without memory token) */}
        {showSyncUnlockBar && !hasCloudToken && syncState.status !== 'offline' && (
          <form
            onSubmit={handleQuickReconnect}
            className="bg-amber-50 border-b border-amber-200 px-3.5 py-2 flex items-center gap-2 z-20"
          >
            <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={quickPin}
              onChange={(e) => setQuickPin(e.target.value.replace(/\D/g, ''))}
              placeholder="4-digit PIN"
              className="w-24 px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-xs font-mono font-bold text-center text-slate-900"
              autoFocus
            />
            <button
              type="submit"
              disabled={isQuickConnecting}
              className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold"
            >
              {isQuickConnecting ? '...' : 'Sync'}
            </button>
            {quickPinErr && <span className="text-[10px] font-bold text-rose-700 truncate">{quickPinErr}</span>}
            <button
              type="button"
              onClick={() => setShowSyncUnlockBar(false)}
              className="ml-auto text-xs font-bold text-slate-500 px-1"
            >
              ✕
            </button>
          </form>
        )}

        {/* PWA 1-Tap Mobile Install Banner */}
        <PwaInstallBanner />

        {/* Live Workspace Transaction Notification Popup Banner (Admin & Supervisor) */}
        {activeNotifBanner && isSupervisorOrAdmin && (
          <div
            id="live-notification-banner"
            className="mx-3 mt-2 p-3 bg-slate-900 text-white rounded-2xl shadow-xl border border-indigo-400/50 flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top duration-200 z-30"
          >
            <button
              type="button"
              onClick={() => {
                setSelectedNotifForModal(activeNotifBanner);
                setIsNotificationsOpen(true);
                setActiveNotifBanner(null);
              }}
              className="flex items-center gap-2.5 text-left min-w-0 flex-1"
            >
              <div className="w-8 h-8 rounded-xl bg-rose-500 text-white flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black truncate">{activeNotifBanner.title}</p>
                <p className="text-[11px] text-slate-300 truncate">{activeNotifBanner.message}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveNotifBanner(null)}
              className="p-1 text-slate-400 hover:text-white rounded-lg shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Global Toast Alert */}
        {toastMessage && (
          <div className="absolute top-16 left-4 right-4 z-40 p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-xl">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Scrollable Main Screen Content */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-4 bg-slate-50">
          {activeTab === 'home' && (
            <HomeView
              onOpenRecordModal={handleOpenRecordModal}
              onNavigateToDebtors={() => setActiveTab('debtors')}
              onNavigateToStock={() => setActiveTab('stock')}
              onNavigateToInvoices={() => setActiveTab('invoices')}
              onNavigateToReports={isSupervisorOrAdmin ? () => setActiveTab('reports') : undefined}
              onNavigateToSettings={handleNavigateToSettings}
              t={t}
            />
          )}

          {activeTab === 'debtors' && <DebtorsView t={t} />}

          {activeTab === 'summary' && (
            <SummaryView
              t={t}
              onOpenReports={isSupervisorOrAdmin ? () => setActiveTab('reports') : undefined}
            />
          )}

          {activeTab === 'stock' && (
            <StockView
              t={t}
              onOpenSaleWithItem={(item) => handleOpenRecordModal('sale', null, item)}
            />
          )}

          {activeTab === 'invoices' && (
            <InvoicesView
              t={t}
              onBack={() => setActiveTab('home')}
              onToast={showToast}
            />
          )}

          {activeTab === 'reports' && isSupervisorOrAdmin && (
            <ReportsView t={t} onBack={() => setActiveTab('home')} />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              t={t}
              currentLanguage={currentLanguage}
              onLanguageChange={handleLanguageChange}
              targetSection={settingsTargetSection}
              onToast={showToast}
              onLogout={handleLogout}
            />
          )}
        </div>

        {/* BOTTOM NAVIGATION BAR */}
        <nav
          className="bg-white border-t border-slate-200 px-2 py-2 shrink-0 flex justify-around items-center z-30 shadow-lg"
          id="bottom-navigation-bar"
        >
          {/* Home */}
          <button
            type="button"
            id="nav-tab-home"
            onClick={() => setActiveTab('home')}
            className={`flex-1 py-1 px-0.5 flex flex-col items-center gap-0.5 transition-colors touch-manipulation ${
              activeTab === 'home' ? 'text-indigo-600 font-black' : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <div
              className={`p-1 rounded-xl transition-all ${
                activeTab === 'home' ? 'bg-indigo-50 text-indigo-600 scale-105' : ''
              }`}
            >
              <Home className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider">{t.today}</span>
          </button>

          {/* Debtors / Credit */}
          <button
            type="button"
            id="nav-tab-debtors"
            onClick={() => setActiveTab('debtors')}
            className={`flex-1 py-1 px-0.5 flex flex-col items-center gap-0.5 transition-colors relative touch-manipulation ${
              activeTab === 'debtors'
                ? 'text-indigo-600 font-black'
                : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <div
              className={`p-1 rounded-xl relative transition-all ${
                activeTab === 'debtors' ? 'bg-indigo-50 text-indigo-600 scale-105' : ''
              }`}
            >
              <Users className="w-5 h-5" />
              {activeDebtorsCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-amber-500 text-slate-950 text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center border border-white">
                  {activeDebtorsCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider">Debtors</span>
          </button>

          {/* Center Quick + Log Sale Button */}
          <button
            type="button"
            id="nav-quick-add-btn"
            onClick={() => handleOpenRecordModal('sale')}
            className="w-13 h-13 -mt-5 rounded-full bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white flex items-center justify-center shadow-xl border-4 border-slate-100 transition-transform active:scale-95 touch-manipulation shrink-0 border-b-4 border-b-emerald-700"
            title="Quick Record Sale"
          >
            <Plus className="w-7 h-7 stroke-[3]" />
          </button>

          {/* Summary / Profit */}
          <button
            type="button"
            id="nav-tab-summary"
            onClick={() => setActiveTab('summary')}
            className={`flex-1 py-1 px-0.5 flex flex-col items-center gap-0.5 transition-colors touch-manipulation ${
              activeTab === 'summary'
                ? 'text-indigo-600 font-black'
                : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <div
              className={`p-1 rounded-xl transition-all ${
                activeTab === 'summary' ? 'bg-indigo-50 text-indigo-600 scale-105' : ''
              }`}
            >
              <BarChart3 className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider">{t.summary}</span>
          </button>

          {/* Stock */}
          <button
            type="button"
            id="nav-tab-stock"
            onClick={() => setActiveTab('stock')}
            className={`flex-1 py-1 px-0.5 flex flex-col items-center gap-0.5 transition-colors touch-manipulation ${
              activeTab === 'stock'
                ? 'text-indigo-600 font-black'
                : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <div
              className={`p-1 rounded-xl transition-all ${
                activeTab === 'stock' ? 'bg-indigo-50 text-indigo-600 scale-105' : ''
              }`}
            >
              <Package className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider">{t.stock}</span>
          </button>

          {/* Settings */}
          <button
            type="button"
            id="nav-tab-settings"
            onClick={() => setActiveTab('settings')}
            className={`flex-1 py-1 px-0.5 flex flex-col items-center gap-0.5 transition-colors touch-manipulation ${
              activeTab === 'settings'
                ? 'text-indigo-600 font-black'
                : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <div
              className={`p-1 rounded-xl transition-all ${
                activeTab === 'settings' ? 'bg-indigo-50 text-indigo-600 scale-105' : ''
              }`}
            >
              <SettingsIcon className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider">{t.settings}</span>
          </button>
        </nav>

        {/* Record Transaction Modal */}
        {isRecordModalOpen && (
          <RecordTransactionModal
            isOpen={isRecordModalOpen}
            onClose={() => {
              setIsRecordModalOpen(false);
              setEditingTx(null);
              setSelectedStockItem(null);
            }}
            initialType={recordModalType}
            initialStockItem={selectedStockItem}
            editingTransaction={editingTx}
            t={t}
            onSuccess={(saved, customMessage) => {
              if (customMessage) {
                showToast(customMessage);
                return;
              }
              const offlineSuffix =
                !syncState.isOnline || syncState.status === 'offline'
                  ? ' (saved offline — auto-syncs online)'
                  : '';
              showToast(
                (saved.type === 'sale'
                  ? `Sale of $${(saved.amountUsd / 100).toFixed(2)} recorded!`
                  : `Expense of $${(saved.amountUsd / 100).toFixed(2)} recorded!`) + offlineSuffix
              );
            }}
          />
        )}
        {/* Workspace Notifications Panel Modal */}
        {isSupervisorOrAdmin && (
          <NotificationsPanelModal
            isOpen={isNotificationsOpen}
            onClose={() => {
              setIsNotificationsOpen(false);
              setSelectedNotifForModal(null);
            }}
            t={t}
            initialSelectedNotif={selectedNotifForModal}
          />
        )}
      </main>
    </div>
  );
}
