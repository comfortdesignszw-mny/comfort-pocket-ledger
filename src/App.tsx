/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Main Application Shell for Comfort Pocket Ledger
 * An offline-first mobile bookkeeping app for informal-sector vendors in Zimbabwe.
 */

import React, { useState, useEffect, useSyncExternalStore } from 'react';
import {
  BookOpen,
  Home,
  Users,
  BarChart3,
  Package,
  Settings as SettingsIcon,
  Plus,
  Minus,
  Lock,
  WifiOff,
  Maximize2,
  Smartphone,
  CheckCircle2,
} from 'lucide-react';
import {
  Transaction,
  TransactionType,
  SupportedLanguage,
  StockItem,
} from './types';
import {
  initDatabase,
  subscribeToDatabase,
  getDatabaseVersion,
  getAppSettings,
  updateAppSettings,
  getAllDebtors,
} from './db/storage';
import { translations } from './i18n/translations';
import { HomeView } from './views/HomeView';
import { DebtorsView } from './views/DebtorsView';
import { SummaryView } from './views/SummaryView';
import { StockView } from './views/StockView';
import { SettingsView } from './views/SettingsView';
import { RecordTransactionModal } from './components/RecordTransactionModal';
import { PinLockModal } from './components/PinLockModal';
import { PwaInstallBanner } from './components/PwaInstallBanner';

type ActiveTab = 'home' | 'debtors' | 'summary' | 'stock' | 'settings';

export default function App() {
  // Initialize local database on boot and handle PWA shortcuts
  useEffect(() => {
    initDatabase();

    // Check PWA launch shortcuts (e.g. /?action=sale or /?tab=debtors)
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

    if (tab && ['home', 'debtors', 'summary', 'stock', 'settings'].includes(tab)) {
      setActiveTab(tab as ActiveTab);
    }
  }, []);

  // Reactively subscribe to all database mutations
  const dbVersion = useSyncExternalStore(
    subscribeToDatabase,
    getDatabaseVersion,
    getDatabaseVersion
  );

  const settings = getAppSettings();
  const [currentLanguage, setCurrentLanguage] = useState<SupportedLanguage>(settings.language || 'en');
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [isRecordModalOpen, setIsRecordModalOpen] = useState<boolean>(false);
  const [recordModalType, setRecordModalType] = useState<TransactionType>('sale');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [selectedStockItem, setSelectedStockItem] = useState<StockItem | null>(null);
  const [settingsTargetSection, setSettingsTargetSection] = useState<string | null>(null);
  
  // App frame view mode (Mobile Phone Frame vs Full Canvas)
  const [isPhoneFrame, setIsPhoneFrame] = useState<boolean>(true);

  // PIN security lock state
  const [isLocked, setIsLocked] = useState<boolean>(Boolean(settings.isPinEnabled && settings.pinHash));

  // Quick toast message
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const t = translations[currentLanguage] || translations.en;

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
    setRecordModalType(type);
    setEditingTx(editing || null);
    setSelectedStockItem(stockItem || null);
    setIsRecordModalOpen(true);
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Active debtors count for bottom badge
  const activeDebtorsCount = getAllDebtors().filter((d) => d.balanceCents > 0).length;

  return (
    <div className="min-h-screen bg-slate-900 text-slate-900 flex flex-col items-center justify-center sm:p-4 font-sans select-none antialiased">
      {/* PIN Lock Security Gate if locked */}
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
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
          <span className="text-slate-300 font-bold">{settings.businessName || "Tendai's Stall"}</span>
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
        {/* Top App Bar Header - Vibrant Palette Theme */}
        <header className="bg-indigo-600 text-white px-4 sm:px-5 pt-3.5 pb-3 sm:py-4 shadow-md shrink-0 sticky top-0 z-30 flex items-center justify-between border-b border-indigo-700">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-indigo-500/80 border border-indigo-300/40 text-white flex items-center justify-center font-black text-sm shrink-0 shadow-xs">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight truncate leading-none uppercase">
                  {settings.businessName || t.appName}
                </h1>
              </div>
              <p className="text-[11px] text-indigo-100 font-medium truncate mt-0.5">
                {[
                  settings.ownerName,
                  settings.address,
                  settings.city || 'Harare',
                ]
                  .filter(Boolean)
                  .join(' • ') || 'Offline Pocket Ledger'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Offline Badge */}
            <div className="flex items-center gap-1.5 bg-indigo-800 text-white px-2.5 py-1 rounded-full text-[10px] sm:text-xs font-bold border border-indigo-700/60 shadow-xs">
              <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse"></span>
              <span className="hidden xs:inline">OFFLINE</span>
            </div>

            {/* Language Switcher Badge */}
            <button
              type="button"
              id="header-lang-toggle"
              onClick={() => {
                const nextLang: SupportedLanguage =
                  currentLanguage === 'en' ? 'sn' : currentLanguage === 'sn' ? 'nd' : 'en';
                handleLanguageChange(nextLang);
              }}
              className="px-2 py-1 bg-indigo-700 hover:bg-indigo-800 active:bg-indigo-900 text-indigo-100 rounded-xl text-[11px] font-black border border-indigo-500 uppercase transition-colors"
              title="Toggle Language"
            >
              {currentLanguage}
            </button>

            {/* Instant Lock if enabled */}
            {settings.isPinEnabled && settings.pinHash && (
              <button
                type="button"
                id="header-lock-btn"
                onClick={() => setIsLocked(true)}
                className="p-1.5 text-indigo-100 hover:text-white active:bg-indigo-700 rounded-xl transition-colors"
                title="Lock Ledger"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        {/* PWA 1-Tap Mobile Install Banner */}
        <PwaInstallBanner />

        {/* Global Toast Alert */}
        {toastMessage && (
          <div className="absolute top-16 left-4 right-4 z-40 p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-xl animate-in fade-in duration-150">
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
              onNavigateToSettings={handleNavigateToSettings}
              t={t}
            />
          )}

          {activeTab === 'debtors' && <DebtorsView t={t} />}

          {activeTab === 'summary' && <SummaryView t={t} />}

          {activeTab === 'stock' && (
            <StockView
              t={t}
              onOpenSaleWithItem={(item) => handleOpenRecordModal('sale', null, item)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              t={t}
              currentLanguage={currentLanguage}
              onLanguageChange={handleLanguageChange}
              targetSection={settingsTargetSection}
            />
          )}
        </div>

        {/* BOTTOM NAVIGATION BAR - Vibrant Palette */}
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
            onSuccess={(saved) => {
              showToast(
                saved.type === 'sale'
                  ? `Sale of $${(saved.amountUsd / 100).toFixed(2)} recorded!`
                  : `Expense of $${(saved.amountUsd / 100).toFixed(2)} recorded!`
              );
            }}
          />
        )}
      </main>
    </div>
  );
}
