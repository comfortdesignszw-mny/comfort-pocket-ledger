/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main Application Shell for Comfort Pocket Ledger
 * Responsive Web App, Desktop PWA & Mobile PWA Layout:
 * - Persistent Desktop Sidebar (lg:) + Spacious Fluid Workspace
 * - Mobile Bottom Navigation Bar (< lg)
 * - Global Footer + Terms of Use & Privacy Policy on every page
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
  CheckCircle2,
  RefreshCw,
  FileText,
  LogOut,
  KeyRound,
  Bell,
  Download,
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
  getAllInvoicesQuotes,
  recordDebtorPayment,
  markInvoiceReminderSent,
  getActiveSession,
  setActiveSession,
  clearActiveSession,
  getWorkspaceNotifications,
  setWorkspaceNotificationsLocal,
  isNotificationSoundEnabled,
  claimNewlyArrivedUnreadNotifications,
  type ReportIntervalType,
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
import { initAudioUnlockListener, playNotificationAlert, playSuccessChime } from './utils/audio';
import {
  computeScheduledNotifications,
  evaluateAndClaimDueReminders,
  acknowledgeReminderCycle,
} from './utils/scheduledReminders';
import { formatUsd } from './utils/formatters';
import { getBrandLogoDisplaySrc } from './utils/pdfLetterhead';
import { translations } from './i18n/translations';
import { usePwaInstall } from './hooks/usePwaInstall';
import { AuthView } from './views/AuthView';
import { HomeView } from './views/HomeView';
import { DebtorsView } from './views/DebtorsView';
import { SummaryView } from './views/SummaryView';
import { StockView } from './views/StockView';
import { InvoicesView } from './views/InvoicesView';
import { SettingsView } from './views/SettingsView';
import { RecordTransactionModal } from './components/RecordTransactionModal';
import { PinLockModal } from './components/PinLockModal';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { NotificationsPanelModal } from './components/NotificationsPanelModal';
import { AppFooter } from './components/AppFooter';

type ActiveTab = 'home' | 'debtors' | 'summary' | 'stock' | 'invoices' | 'settings';

export default function App() {
  const [summaryInitialSubView, setSummaryInitialSubView] = useState<'overview' | 'compile'>('overview');
  const [summaryInitialInterval, setSummaryInitialInterval] = useState<ReportIntervalType>('daily');
  const [reminderTick, setReminderTick] = useState<number>(0);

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

    if (tab === 'customers' || tab === 'debtors') {
      setActiveTab('debtors');
    } else if (tab === 'reports') {
      setSummaryInitialSubView('compile');
      setActiveTab('summary');
    } else if (tab && ['home', 'summary', 'stock', 'invoices', 'settings'].includes(tab)) {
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

  const allDebtors = activeTenant ? getAllDebtors() : [];
  const allInvoicesQuotes = activeTenant ? getAllInvoicesQuotes() : [];

  const scheduledResult =
    activeTenant && activeUser && !activeUser.mustChangePin
      ? computeScheduledNotifications({
          tenant: activeTenant,
          user: activeUser,
          debtors: allDebtors,
          invoicesQuotes: allInvoicesQuotes,
        })
      : { notifications: [] };

  const serverNotifs = isSupervisorOrAdmin ? getWorkspaceNotifications() : [];
  const combinedNotifications: WorkspaceNotification[] = [
    ...scheduledResult.notifications,
    ...serverNotifs,
  ].sort((a, b) => b.createdAt - a.createdAt);

  const unreadNotifsCount = combinedNotifications.filter((n) => !n.isRead).length;
  // Touch reminderTick in calculation dependency
  void reminderTick;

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

  const { isInstallable, isInstalled, isDesktop, promptInstall } = usePwaInstall();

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

  // Optional Device PIN security lock state
  const [isLocked, setIsLocked] = useState<boolean>(Boolean(settings.isPinEnabled && settings.pinHash));

  // Quick toast message
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const t = translations[currentLanguage] || translations.en;

  const emitNotificationsAlert = (arrived: WorkspaceNotification[]) => {
    if (arrived.length === 0) return;

    const latest = arrived[0];
    setActiveNotifBanner(latest);
    setTimeout(() => {
      setActiveNotifBanner((prev) => (prev?.id === latest.id ? null : prev));
    }, 8000);

    if (isNotificationSoundEnabled()) {
      playNotificationAlert();
    }

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      const notifBody = latest.message || `${latest.actorName} alert`;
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

  const triggerAlertsForNewlyArrived = () => {
    const newlyArrived = claimNewlyArrivedUnreadNotifications();
    emitNotificationsAlert(newlyArrived);
  };

  // Sync PWA Home-Screen App Icon Badge count for ALL authenticated users
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (!activeUser || activeUser.mustChangePin) {
      void nav.clearAppBadge?.().catch(() => {});
      return;
    }
    if (unreadNotifsCount > 0) {
      void nav.setAppBadge?.(unreadNotifsCount).catch(() => {});
    } else {
      void nav.clearAppBadge?.().catch(() => {});
    }
  }, [unreadNotifsCount, activeUser?.id, activeUser?.mustChangePin]);

  // Scheduled EOD, Monthly Report, 08:00hrs Credit Due & Invoice Due evaluator for ALL roles
  useEffect(() => {
    if (!activeTenant || !activeUser || activeUser.mustChangePin) return;

    const runSchedulerCheck = () => {
      const result = evaluateAndClaimDueReminders({
        tenant: activeTenant,
        user: activeUser,
        debtors: getAllDebtors(),
        invoicesQuotes: getAllInvoicesQuotes(),
      });
      if (result.newlyTriggered.length > 0) {
        emitNotificationsAlert(result.newlyTriggered);
      }
      setReminderTick((v) => v + 1);
    };

    runSchedulerCheck();
    const schedTimer = window.setInterval(runSchedulerCheck, 60_000);
    const onResume = () => runSchedulerCheck();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') runSchedulerCheck();
    };
    window.addEventListener('focus', onResume);
    window.addEventListener('online', onResume);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(schedTimer);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('online', onResume);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeTenant?.id, activeUser?.id, activeUser?.role, activeUser?.mustChangePin]);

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

  const handleOpenSummaryReports = (
    subView: 'overview' | 'compile' = 'overview',
    interval: ReportIntervalType = 'daily'
  ) => {
    setSummaryInitialSubView(subView);
    setSummaryInitialInterval(interval);
    setActiveTab('summary');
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
    );
  }

  // Active credit customers count for sidebar / mobile badge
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

  const handleHeaderSyncClick = async () => {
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
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'home', label: t.today, icon: Home },
    { id: 'debtors', label: t.debtors, icon: Users, badge: activeDebtorsCount },
    { id: 'invoices', label: t.invoicesAndQuotes, icon: FileText },
    { id: 'summary', label: t.summary, icon: BarChart3 },
    { id: 'stock', label: t.stock, icon: Package },
    { id: 'settings', label: t.settings, icon: SettingsIcon },
  ];

  const activeSectionTitle =
    navItems.find((n) => n.id === activeTab)?.label || activeTenant.businessName || t.appName;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex font-sans antialiased">
      {/* PIN Lock Security Gate if device screen lock enabled */}
      {isLocked && settings.pinHash && (
        <PinLockModal
          storedPinHash={settings.pinHash}
          onSuccess={() => setIsLocked(false)}
          t={t}
        />
      )}

      {/* PERSISTENT DESKTOP SIDEBAR (lg and wider) */}
      <aside
        className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-slate-900 text-white border-r border-slate-800 z-30 select-none"
        id="desktop-sidebar"
      >
        {/* Brand Block */}
        <div className="p-4 border-b border-slate-800 flex items-center gap-3">
          <img
            src={getBrandLogoDisplaySrc(activeTenant) || '/icon-192.png'}
            alt={activeTenant.businessName || 'PocketLedger'}
            className="w-10 h-10 rounded-xl border border-indigo-400/40 shrink-0 object-contain bg-white p-0.5"
          />
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-black tracking-tight truncate uppercase text-white">
              {activeTenant.businessName || t.appName}
            </h1>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[10px] font-mono text-indigo-300 truncate">
                {activeTenant.workspaceCode}
              </span>
              <span className={`px-1.5 py-0.2 rounded text-[8px] font-black uppercase ${rolePillStyle}`}>
                {roleShortLabel}
              </span>
            </div>
          </div>
        </div>

        {/* Primary Action CTA */}
        <div className="p-3.5 pb-2">
          <button
            type="button"
            id="sidebar-record-sale-btn"
            onClick={() => handleOpenRecordModal('sale')}
            className="w-full py-3 px-4 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white rounded-2xl font-black text-xs uppercase tracking-wider border-b-4 border-emerald-700 shadow-lg flex items-center justify-center gap-2 transition-transform active:scale-98"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>{t.recordSale}</span>
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto" aria-label="Primary Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                id={`sidebar-nav-${item.id}`}
                onClick={() => {
                  if (item.id === 'summary') {
                    setSummaryInitialSubView('overview');
                  }
                  setActiveTab(item.id);
                }}
                className={`w-full px-3.5 py-2.5 rounded-2xl text-xs font-bold flex items-center justify-between gap-2 transition-all ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black shrink-0">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Desktop PWA Install CTA & Session Controls */}
        <div className="p-3 border-t border-slate-800 space-y-2">
          {isDesktop && !isInstalled && isInstallable && (
            <button
              type="button"
              id="sidebar-install-desktop-pwa"
              onClick={() => void promptInstall()}
              className="w-full py-2 px-3 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Install Desktop App</span>
            </button>
          )}

          <div className="px-2 py-1.5 rounded-xl bg-slate-800/80 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">{activeUser.displayName}</p>
              <p className="text-[10px] font-mono text-slate-400 truncate">@{activeUser.username}</p>
            </div>
            <button
              type="button"
              id="sidebar-logout-btn"
              onClick={handleLogout}
              className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-700 rounded-lg transition-colors"
              title={t.logoutSwitchUser}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT SHELL */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen min-w-0" id="app-main-viewport">
        {/* Top App Bar Header */}
        <header className="bg-indigo-600 text-white px-3.5 sm:px-6 py-3 shadow-md shrink-0 sticky top-0 z-20 flex items-center justify-between border-b border-indigo-700 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={getBrandLogoDisplaySrc(activeTenant) || '/icon-192.png'}
              alt="PocketLedger"
              className="w-9 h-9 rounded-2xl border border-indigo-300/40 shrink-0 shadow-xs object-contain bg-white lg:hidden"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm sm:text-base font-black tracking-tight truncate leading-none uppercase lg:hidden">
                  {activeTenant.businessName || t.appName}
                </h2>
                <h2 className="hidden lg:block text-base font-black tracking-tight truncate leading-none uppercase">
                  {activeSectionTitle}
                </h2>
                <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 lg:hidden ${rolePillStyle}`}>
                  {roleShortLabel}
                </span>
              </div>
              <p className="text-[11px] text-indigo-100 font-medium truncate mt-0.5">
                {activeTenant.businessName} • {activeUser.displayName}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Sync / Offline Status Button */}
            <button
              type="button"
              id="header-sync-btn"
              onClick={handleHeaderSyncClick}
              className="flex items-center gap-1 bg-indigo-800 hover:bg-indigo-900 text-white px-2.5 py-1 rounded-full text-[10px] font-bold border border-indigo-700/60 shadow-xs"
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

            {/* Notification Bell with Badge (All Users: Reports + Credit Due + Admin/Supervisor Alerts) */}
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

            {/* Mobile Invoices Shortcut */}
            <button
              type="button"
              id="header-invoices-btn"
              onClick={() => setActiveTab(activeTab === 'invoices' ? 'home' : 'invoices')}
              className={`lg:hidden p-1.5 rounded-xl border transition-colors ${
                activeTab === 'invoices'
                  ? 'bg-white text-indigo-700 border-white'
                  : 'bg-indigo-700 hover:bg-indigo-800 text-indigo-100 border-indigo-500'
              }`}
              title={t.invoicesAndQuotes}
            >
              <FileText className="w-4 h-4" />
            </button>

            {/* Quick Lock Button (if enabled) */}
            {settings.isPinEnabled && settings.pinHash && !isLocked && (
              <button
                type="button"
                onClick={() => setIsLocked(true)}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 bg-indigo-700 hover:bg-indigo-800 text-indigo-100 rounded-xl text-[11px] font-bold border border-indigo-500"
                title="Lock screen"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Lock</span>
              </button>
            )}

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

            {/* Mobile Sign Out */}
            <button
              type="button"
              id="header-logout-btn"
              onClick={handleLogout}
              className="lg:hidden p-1.5 text-indigo-100 hover:text-white hover:bg-indigo-700 rounded-xl transition-colors"
              title={t.logoutSwitchUser}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Inline Cloud Sync PIN Unlock Bar */}
        {showSyncUnlockBar && !hasCloudToken && syncState.status !== 'offline' && (
          <form
            onSubmit={handleQuickReconnect}
            className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center gap-2 z-20"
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

        {/* PWA Install Banner */}
        <PwaInstallBanner />

        {/* Live Workspace & Reminder Notification Popup Banner */}
        {activeNotifBanner && (
          <div className="w-full max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 pt-2">
            <div
              id="live-notification-banner"
              className="p-3 bg-slate-900 text-white rounded-2xl shadow-xl border border-indigo-400/50 flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top duration-200"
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
          </div>
        )}

        {/* Global Toast Alert */}
        {toastMessage && (
          <div className="fixed top-16 right-4 left-4 lg:left-auto lg:w-96 z-40 p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-xl">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Fluid Responsive Content Container + Global Footer */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 lg:pb-6 flex flex-col justify-between gap-8">
          <div className="flex-1">
            {activeTab === 'home' && (
              <HomeView
                onOpenRecordModal={handleOpenRecordModal}
                onNavigateToDebtors={() => setActiveTab('debtors')}
                onNavigateToInvoices={() => setActiveTab('invoices')}
                onNavigateToReports={() => handleOpenSummaryReports('compile', 'daily')}
                onNavigateToSettings={handleNavigateToSettings}
                t={t}
              />
            )}

            {activeTab === 'debtors' && <DebtorsView t={t} />}

            {activeTab === 'summary' && (
              <SummaryView
                t={t}
                initialSubView={summaryInitialSubView}
                initialReportInterval={summaryInitialInterval}
                onToast={showToast}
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

          <AppFooter variant="light" />
        </main>
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR (< lg screens) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-1.5 py-2 flex justify-around items-center z-30 shadow-lg"
        id="bottom-navigation-bar"
      >
        {/* Today */}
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
          <span className="text-[10px] font-black uppercase tracking-tight">{t.today}</span>
        </button>

        {/* Customers */}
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
          <span className="text-[10px] font-black uppercase tracking-tight">{t.debtors}</span>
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

        {/* Summary & Reports */}
        <button
          type="button"
          id="nav-tab-summary"
          onClick={() => handleOpenSummaryReports('overview')}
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
          <span className="text-[9px] font-black uppercase tracking-tight truncate max-w-[68px]">
            {t.summary}
          </span>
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
          <span className="text-[10px] font-black uppercase tracking-tight">{t.stock}</span>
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
          <span className="text-[10px] font-black uppercase tracking-tight">{t.settings}</span>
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

      {/* Notifications & Reminders Panel Modal (All Authenticated Users) */}
      <NotificationsPanelModal
        isOpen={isNotificationsOpen}
        onClose={() => {
          setIsNotificationsOpen(false);
          setSelectedNotifForModal(null);
        }}
        t={t}
        notifications={combinedNotifications}
        initialSelectedNotif={selectedNotifForModal}
        onAckReminderCycle={(cycleKey) => {
          if (activeTenant && activeUser) {
            acknowledgeReminderCycle(activeTenant.id, activeUser.id, cycleKey);
            setReminderTick((v) => v + 1);
          }
        }}
        onOpenDailyReport={(cycleKey) => {
          if (cycleKey && activeTenant && activeUser) {
            acknowledgeReminderCycle(activeTenant.id, activeUser.id, cycleKey);
            setReminderTick((v) => v + 1);
          }
          handleOpenSummaryReports('compile', 'daily');
        }}
        onOpenMonthlyReport={(cycleKey) => {
          if (cycleKey && activeTenant && activeUser) {
            acknowledgeReminderCycle(activeTenant.id, activeUser.id, cycleKey);
            setReminderTick((v) => v + 1);
          }
          handleOpenSummaryReports('compile', 'monthly');
        }}
        onOpenInvoices={() => setActiveTab('invoices')}
        onMarkCustomerCreditPaid={(customerId, customerName, balanceCents) => {
          if (balanceCents > 0) {
            recordDebtorPayment(
              customerId,
              balanceCents,
              'Marked paid via credit due reminder'
            );
            playSuccessChime();
            void syncWithServer();
            setReminderTick((v) => v + 1);
            showToast(
              `Marked ${customerName} as Paid (${formatUsd(balanceCents)}). Due reminder stopped!`
            );
          }
        }}
        onMarkInvoiceReminderSent={(invoiceId, invoiceNumber) => {
          markInvoiceReminderSent(invoiceId);
          void syncWithServer();
          setReminderTick((v) => v + 1);
          showToast(`Client reminder marked sent for ${invoiceNumber}. Alert stopped!`);
        }}
      />
    </div>
  );
}
