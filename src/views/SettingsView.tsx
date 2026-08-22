/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Settings Screen
 * - Business & Owner profile
 * - 4-Digit PIN lock security toggle
 * - Language switcher (English / ChiShona / isiNdebele)
 * - Data Backup & CSV Export (The MVP's entire offline backup story)
 * - Test Volume Seeder (50 / 500 / 2,000 transactions for low-spec performance test)
 * - Danger zone / data reset
 */

import React, { useState, useEffect } from 'react';
import {
  Store,
  Lock,
  Globe,
  Download,
  FileSpreadsheet,
  Database,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Smartphone,
  Share,
  WifiOff,
  Sparkles,
  MapPin,
  Phone,
  Building2,
  Calendar,
} from 'lucide-react';
import { AppSettings, SupportedLanguage } from '../types';
import {
  getAppSettings,
  updateAppSettings,
  updateVendor,
  exportDataAsCsv,
  exportFullJsonBackup,
  exportDailyTransactionsCsv,
  exportDailyTransactionsJson,
  seedMarketData,
  clearEntireDatabase,
  getAllTransactions,
  getAllDebtors,
} from '../db/storage';
import { hashPin } from '../utils/formatters';
import { Translations } from '../i18n/translations';
import { usePwaInstall } from '../hooks/usePwaInstall';

interface SettingsViewProps {
  t: Translations;
  currentLanguage: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  targetSection?: string | null;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  t,
  currentLanguage,
  onLanguageChange,
  targetSection,
}) => {
  const settings = getAppSettings();
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePwaInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [businessName, setBusinessName] = useState(settings.businessName || '');
  const [ownerName, setOwnerName] = useState(settings.ownerName || '');
  const [phoneNumber, setPhoneNumber] = useState(settings.phoneNumber || '');
  const [address, setAddress] = useState(settings.address || '');
  const [city, setCity] = useState(settings.city || '');
  const [isSavedProfile, setIsSavedProfile] = useState(false);

  // PIN settings state
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');

  // Backup notice feedback
  const [backupToast, setBackupToast] = useState<string | null>(null);
  const [seedToast, setSeedToast] = useState<string | null>(null);

  const transactionsCount = getAllTransactions().length;
  const debtorsCount = getAllDebtors().length;

  useEffect(() => {
    if (targetSection === 'backup-export' || targetSection === 'export-card') {
      const el = document.getElementById('backup-and-export-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [targetSection]);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateVendor(businessName, ownerName, address, city, phoneNumber);
    setIsSavedProfile(true);
    setTimeout(() => setIsSavedProfile(false), 3000);
  };

  const handleSaveNewPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPin.length !== 4 || !/^\d+$/.test(newPin)) {
      setPinError('PIN must be exactly 4 numeric digits');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('PINs do not match. Please re-enter.');
      return;
    }

    const hashed = await hashPin(newPin);
    updateAppSettings({
      pinHash: hashed,
      isPinEnabled: true,
    });

    setIsPinModalOpen(false);
    setNewPin('');
    setConfirmPin('');
    setPinError('');
  };

  const handleTogglePin = async () => {
    if (settings.isPinEnabled) {
      // Disable PIN
      updateAppSettings({ isPinEnabled: false });
    } else {
      // If PIN is already stored, re-enable it; otherwise open setter
      if (settings.pinHash) {
        updateAppSettings({ isPinEnabled: true });
      } else {
        setIsPinModalOpen(true);
      }
    }
  };

  const handleExportCsv = () => {
    exportDataAsCsv();
    setBackupToast(t.backupSuccess);
    setTimeout(() => setBackupToast(null), 3500);
  };

  const handleExportJson = () => {
    exportFullJsonBackup();
    setBackupToast(t.backupSuccess);
    setTimeout(() => setBackupToast(null), 3500);
  };

  const handleExportDailyCsv = () => {
    exportDailyTransactionsCsv();
    setBackupToast("Today's Daily Sales Log downloaded as CSV!");
    setTimeout(() => setBackupToast(null), 3500);
  };

  const handleExportDailyJson = () => {
    exportDailyTransactionsJson();
    setBackupToast("Today's Daily Sales Log downloaded as JSON!");
    setTimeout(() => setBackupToast(null), 3500);
  };

  const handleSeed = (count: number) => {
    seedMarketData(count);
    setSeedToast(`Seeded ${count} market records! Total ledger: ${getAllTransactions().length}`);
    setTimeout(() => setSeedToast(null), 4000);
  };

  const handleResetData = () => {
    if (
      window.confirm(
        'Are you completely sure you want to reset all ledger transactions and customer debts? This action cannot be undone.'
      )
    ) {
      clearEntireDatabase();
      alert('All ledger data has been reset.');
    }
  };

  return (
    <div className="space-y-4 pb-12" id="settings-view-container">
      {/* Toast Notification */}
      {backupToast && (
        <div className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-lg animate-in fade-in duration-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{backupToast}</span>
        </div>
      )}

      {seedToast && (
        <div className="p-3 bg-blue-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-lg animate-in fade-in duration-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{seedToast}</span>
        </div>
      )}

      {/* Business Profile */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="profile-card">
        <div className="flex items-center gap-2">
          <Store className="w-5 h-5 text-slate-700" />
          <h3 className="font-bold text-sm text-slate-900">{t.businessProfile}</h3>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {t.businessName}
            </label>
            <input
              type="text"
              id="business-name-input"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g. Tendai's Fresh Produce & Grocery"
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t.ownerName}
              </label>
              <input
                type="text"
                id="owner-name-input"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="e.g. Tendai Moyo"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t.ownerPhone}
              </label>
              <div className="relative">
                <input
                  type="tel"
                  id="owner-phone-input"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="e.g. +263 77 123 4567"
                  className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t.businessAddress}
              </label>
              <div className="relative">
                <input
                  type="text"
                  id="business-address-input"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. Stand 45, Fresh Market or Shop 12 Arcade"
                  className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t.businessCity}
              </label>
              <div className="relative">
                <input
                  type="text"
                  id="business-city-input"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g. Harare, Bulawayo, Mutare..."
                  className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            {isSavedProfile ? (
              <span className="text-xs font-bold text-emerald-600 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Saved & Updated!
              </span>
            ) : (
              <span className="text-[11px] text-slate-400">Printed on PDF sales receipts & SMS reminders</span>
            )}

            <button
              type="submit"
              id="save-profile-btn"
              className="py-2 px-4 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-colors"
            >
              Save Profile
            </button>
          </div>
        </form>
      </div>

      {/* PWA Native App Installation Section */}
      <div className="bg-gradient-to-br from-indigo-900 to-indigo-950 p-4 sm:p-5 rounded-3xl text-white shadow-md space-y-3.5 border border-indigo-700/80" id="pwa-install-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-indigo-500/30 border border-indigo-400/40 text-amber-300 flex items-center justify-center font-bold">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-sm text-white">Native App Installation (PWA)</h3>
              <p className="text-[11px] text-indigo-200">Run Comfort Ledger like a native phone app</p>
            </div>
          </div>

          {isInstalled ? (
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> Installed
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-black uppercase tracking-wider">
              Ready to Install
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-[10px] py-1 border-y border-indigo-800/80">
          <div className="p-1.5 rounded-xl bg-indigo-800/40">
            <WifiOff className="w-3.5 h-3.5 mx-auto mb-1 text-emerald-400" />
            <span className="font-bold text-slate-100 block">100% Offline</span>
            <span className="text-indigo-300 text-[9px]">Zero data used</span>
          </div>
          <div className="p-1.5 rounded-xl bg-indigo-800/40">
            <Sparkles className="w-3.5 h-3.5 mx-auto mb-1 text-amber-400" />
            <span className="font-bold text-slate-100 block">1-Tap Launch</span>
            <span className="text-indigo-300 text-[9px]">Home screen</span>
          </div>
          <div className="p-1.5 rounded-xl bg-indigo-800/40">
            <ShieldCheck className="w-3.5 h-3.5 mx-auto mb-1 text-blue-400" />
            <span className="font-bold text-slate-100 block">On-Device</span>
            <span className="text-indigo-300 text-[9px]">Private & safe</span>
          </div>
        </div>

        {isInstalled ? (
          <div className="p-3 bg-emerald-500/15 border border-emerald-500/30 rounded-2xl flex items-center gap-2 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Comfort Ledger is active in standalone mode with offline cache enabled.</span>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              id="install-pwa-settings-btn"
              onClick={async () => {
                if (isIOS) {
                  setShowIosGuide(true);
                } else if (isInstallable) {
                  await promptInstall();
                } else {
                  setShowIosGuide(true);
                }
              }}
              className="w-full py-3 px-4 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm border-b-2 border-emerald-700 active:translate-y-0.5 transition-all"
            >
              <Download className="w-4 h-4 stroke-[2.5]" />
              <span>{isInstallable ? 'Install Native App Now' : isIOS ? 'How to Install on iPhone' : 'Install on Device'}</span>
            </button>
            <p className="text-[10px] text-indigo-300 text-center">
              Installs without app stores • Instant launch • No background data usage
            </p>
          </div>
        )}
      </div>

      {/* iOS Installation Guide Modal from Settings */}
      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          id="ios-settings-guide-modal"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-sm">Add to Home Screen</h3>
                  <p className="text-[11px] text-slate-500">Fast installation in Safari & Chrome</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <Trash2 className="w-4 h-4 hidden" />
                ✕
              </button>
            </div>

            <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs text-slate-700">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div>
                  Tap the browser menu / <strong className="text-indigo-900">Share</strong> button (
                  <Share className="w-3.5 h-3.5 inline text-blue-600 -mt-0.5" />).
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div>
                  Select <strong className="text-indigo-900">"Add to Home Screen"</strong> or <strong className="text-indigo-900">"Install App"</strong>.
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs uppercase tracking-wider rounded-2xl transition-colors shadow-sm"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* Language Selector */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="language-card">
        <div className="flex items-center gap-2">
          <Globe className="w-5 h-5 text-slate-700" />
          <h3 className="font-bold text-sm text-slate-900">{t.language}</h3>
        </div>

        <div className="grid grid-cols-3 gap-2" id="language-selector-buttons">
          <button
            type="button"
            id="lang-btn-en"
            onClick={() => onLanguageChange('en')}
            className={`p-3 rounded-2xl border text-center transition-all ${
              currentLanguage === 'en'
                ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="text-xs block font-bold">English</span>
            <span className="text-[10px] opacity-75">Default</span>
          </button>

          <button
            type="button"
            id="lang-btn-sn"
            onClick={() => onLanguageChange('sn')}
            className={`p-3 rounded-2xl border text-center transition-all ${
              currentLanguage === 'sn'
                ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="text-xs block font-bold">ChiShona</span>
            <span className="text-[10px] opacity-75">Shona</span>
          </button>

          <button
            type="button"
            id="lang-btn-nd"
            onClick={() => onLanguageChange('nd')}
            className={`p-3 rounded-2xl border text-center transition-all ${
              currentLanguage === 'nd'
                ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="text-xs block font-bold">isiNdebele</span>
            <span className="text-[10px] opacity-75">Ndebele</span>
          </button>
        </div>
      </div>

      {/* 4-Digit PIN Security Lock */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="pin-lock-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-slate-700" />
            <div>
              <h3 className="font-bold text-sm text-slate-900">{t.pinLock}</h3>
              <p className="text-xs text-slate-500">{t.pinLockDescription}</p>
            </div>
          </div>

          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              id="pin-toggle-checkbox"
              checked={settings.isPinEnabled}
              onChange={handleTogglePin}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-600"></div>
          </label>
        </div>

        {settings.isPinEnabled && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between text-xs">
            <span className="text-amber-950 font-medium">
              🔒 PIN protection is active on launch.
            </span>
            <button
              type="button"
              id="change-pin-btn"
              onClick={() => setIsPinModalOpen(true)}
              className="font-bold text-amber-900 underline"
            >
              Change PIN
            </button>
          </div>
        )}
      </div>

      {/* Offline Data Export & Backup (CSV & JSON) */}
      <div
        className={`bg-white p-4 rounded-3xl border shadow-2xs space-y-4 transition-all ${
          targetSection === 'backup-export'
            ? 'border-indigo-500 ring-2 ring-indigo-500/30'
            : 'border-slate-200'
        }`}
        id="backup-and-export-section"
      >
        <div className="flex items-center gap-2">
          <Download className="w-5 h-5 text-slate-700" />
          <div>
            <h3 className="font-bold text-sm text-slate-900">{t.backupAndExportSection || t.exportData}</h3>
            <p className="text-xs text-slate-500">{t.exportDataDescription}</p>
          </div>
        </div>

        {/* Section 1: Today's Daily Sales Logs */}
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-950">
              <Calendar className="w-4 h-4 text-emerald-700" />
              <span>{t.dailySalesLogs}</span>
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full">
              Today's Log
            </span>
          </div>
          <p className="text-[11px] text-emerald-800">
            {t.endOfDayPrompt}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              id="export-daily-csv-btn"
              onClick={handleExportDailyCsv}
              className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-xs"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{t.downloadTodaysCsv}</span>
            </button>

            <button
              type="button"
              id="export-daily-json-btn"
              onClick={handleExportDailyJson}
              className="py-2.5 px-3 bg-white hover:bg-emerald-100 active:bg-emerald-200 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <Database className="w-4 h-4 text-emerald-700" />
              <span>{t.downloadTodaysJson}</span>
            </button>
          </div>
        </div>

        {/* Section 2: Full Database Backup */}
        <div className="space-y-2 pt-1">
          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-slate-600" />
            <span>{t.fullDatabaseBackup}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              id="export-csv-btn"
              onClick={handleExportCsv}
              className="py-2.5 px-3 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>{t.exportCsv}</span>
            </button>

            <button
              type="button"
              id="export-json-btn"
              onClick={handleExportJson}
              className="py-2.5 px-3 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <Database className="w-4 h-4 text-blue-700" />
              <span>{t.exportJson}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Realistic Market Demo Seeder (For low-spec testing up to 2,000 records) */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="demo-seed-card">
        <div className="flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-slate-700" />
          <div>
            <h3 className="font-bold text-sm text-slate-900">{t.seedSampleData}</h3>
            <p className="text-xs text-slate-500">
              Current database: {transactionsCount} transactions, {debtorsCount} debtors.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1">
          <button
            type="button"
            id="seed-50-btn"
            onClick={() => handleSeed(50)}
            className="py-2.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold text-center transition-colors"
          >
            +50 Records
          </button>

          <button
            type="button"
            id="seed-500-btn"
            onClick={() => handleSeed(500)}
            className="py-2.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold text-center transition-colors"
          >
            +500 Records
          </button>

          <button
            type="button"
            id="seed-2000-btn"
            onClick={() => handleSeed(2000)}
            className="py-2.5 px-2 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold text-center transition-colors"
          >
            +2,000 Records
          </button>
        </div>
      </div>

      {/* Reset Data Safety Zone */}
      <div className="bg-rose-50/70 p-4 rounded-3xl border border-rose-200 shadow-2xs flex items-center justify-between">
        <div>
          <h4 className="text-xs font-bold text-rose-950">Danger Zone</h4>
          <p className="text-[11px] text-rose-800">Clear all records and start fresh</p>
        </div>

        <button
          type="button"
          id="clear-all-data-btn"
          onClick={handleResetData}
          className="py-2 px-3 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-bold text-xs rounded-xl flex items-center gap-1 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Reset All
        </button>
      </div>

      {/* Set PIN Modal */}
      {isPinModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          id="pin-setup-modal-backdrop"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <Lock className="w-5 h-5 text-amber-600" />
              {t.setNewPin}
            </h3>

            {pinError && (
              <div className="p-2.5 bg-rose-100 border border-rose-300 text-rose-800 text-xs rounded-xl font-semibold">
                {pinError}
              </div>
            )}

            <form onSubmit={handleSaveNewPin} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Enter 4-Digit PIN
                </label>
                <input
                  type="password"
                  maxLength={4}
                  id="new-pin-input"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-center text-xl font-mono tracking-widest text-slate-900"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Confirm 4-Digit PIN
                </label>
                <input
                  type="password"
                  maxLength={4}
                  id="confirm-pin-input"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-center text-xl font-mono tracking-widest text-slate-900"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsPinModalOpen(false);
                    setNewPin('');
                    setConfirmPin('');
                    setPinError('');
                  }}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="save-new-pin-btn"
                  className="flex-1 py-2.5 bg-amber-600 text-white font-bold text-xs rounded-xl hover:bg-amber-700"
                >
                  Set PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
