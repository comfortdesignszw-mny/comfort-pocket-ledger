/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Home / Today Screen (RBAC-Aware & Sync-Ready)
 * - Sales Rep: Sees ONLY their own daily sales/totals & immutable history
 * - Supervisor: Oversees all staff sales, reverses errors, submits edit requests, compiles staff reports
 * - Admin: Full oversight, pending approval alerts, direct edits/deletes
 */

import React, { useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Users,
  Plus,
  Minus,
  Sparkles,
  Camera,
  Barcode,
  Package,
  Download,
  AlertTriangle,
  FileSpreadsheet,
  FileText,
  Settings as SettingsIcon,
  CheckCircle2,
  ExternalLink,
  ShieldAlert,
  FileBarChart2,
} from 'lucide-react';
import {
  Transaction,
  TransactionType,
  DebtorWithBalance,
  StockItem,
} from '../types';
import {
  getAllTransactions,
  getAllDebtors,
  getAllStockItems,
  getAllDebtorPayments,
  getAllEditRequests,
  getActiveUser,
  getStaffUsers,
  deleteTransaction,
  markTransactionReversedLocal,
  findStockItemByBarcode,
  exportDailyTransactionsCsv,
} from '../db/storage';
import { apiReverseTransaction, apiDeleteTransaction } from '../db/api';
import { syncWithServer } from '../db/sync';
import { generateDailyReportPdf } from '../utils/reportGenerator';
import {
  formatUsd,
  formatDate,
} from '../utils/formatters';
import { TransactionItem } from '../components/TransactionItem';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { Translations } from '../i18n/translations';

interface HomeViewProps {
  onOpenRecordModal: (
    type: TransactionType,
    editingTx?: Transaction | null,
    stockItem?: StockItem | null
  ) => void;
  onNavigateToDebtors: () => void;
  onNavigateToStock?: () => void;
  onNavigateToInvoices?: () => void;
  onNavigateToReports?: () => void;
  onNavigateToSettings?: (section?: string) => void;
  t: Translations;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onOpenRecordModal,
  onNavigateToDebtors,
  onNavigateToStock,
  onNavigateToInvoices,
  onNavigateToReports,
  onNavigateToSettings,
  t,
}) => {
  const [selectedDayOffset, setSelectedDayOffset] = useState<number>(0);
  const [isHomeScannerOpen, setIsHomeScannerOpen] = useState<boolean>(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const activeUser = getActiveUser();
  const userRole = activeUser?.role || 'sales_rep';
  const staffRoster = userRole === 'admin' ? getStaffUsers() : [];
  const allTransactions = getAllTransactions();
  const debtorsList = getAllDebtors();
  const debtorsMap = new Map<string, DebtorWithBalance>(debtorsList.map((d) => [d.id, d]));
  const allStockItems = getAllStockItems();
  const pendingApprovals = getAllEditRequests().filter((r) => r.status === 'pending');

  const lowStockItems = allStockItems.filter(
    (item) => (item.quantityOnHand ?? 0) <= (item.lowStockThreshold ?? 5)
  );

  // Calculate target day's range
  const targetDate = new Date();
  targetDate.setDate(targetDate.getDate() - selectedDayOffset);
  targetDate.setHours(0, 0, 0, 0);
  const dayStart = targetDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;

  const dayTransactions = allTransactions.filter(
    (tx) => tx.createdAt >= dayStart && tx.createdAt <= dayEnd
  );
  const activeDayTransactions = dayTransactions.filter((tx) => !tx.isReversed);

  const dayDebtorPayments = getAllDebtorPayments().filter(
    (p) => p.createdAt >= dayStart && p.createdAt <= dayEnd
  );
  const totalRepaymentsCollectedCents = dayDebtorPayments.reduce(
    (acc, p) => acc + p.amountUsd,
    0
  );

  const directSalesCollectedCents = activeDayTransactions
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod !== 'credit')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const totalSalesCents = directSalesCollectedCents + totalRepaymentsCollectedCents;

  const totalExpensesCents = activeDayTransactions
    .filter((tx) => tx.type === 'expense')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const netProfitCents = totalSalesCents - totalExpensesCents;
  const isNetProfit = netProfitCents >= 0;

  const totalOutstandingCreditCents = debtorsList.reduce(
    (acc, d) => acc + Math.max(0, d.balanceCents),
    0
  );
  const activeDebtorsCount = debtorsList.filter((d) => d.balanceCents > 0).length;

  const handleDelete = async (id: string) => {
    try {
      await apiDeleteTransaction(id);
    } catch {
      // Offline or local-only fallback
    }
    deleteTransaction(id);
    void syncWithServer();
    setDownloadNotice('Transaction removed.');
    setTimeout(() => setDownloadNotice(null), 3000);
  };

  const handleReverse = async (tx: Transaction, reason: string) => {
    try {
      await apiReverseTransaction(tx.id, reason);
      markTransactionReversedLocal(tx.id, activeUser?.displayName || 'Supervisor', reason);
      void syncWithServer();
      setDownloadNotice('Sale reversed and stock quantities restored.');
    } catch (err) {
      setDownloadNotice(
        err instanceof Error ? err.message : 'Connect to network to reverse synced sales.'
      );
    }
    setTimeout(() => setDownloadNotice(null), 3500);
  };

  const handleQuickDownloadDaily = () => {
    exportDailyTransactionsCsv(dayStart);
    setDownloadNotice(
      userRole === 'sales_rep'
        ? 'Your personal daily report saved as CSV!'
        : 'All-staff daily sales report compiled & saved (CSV)!'
    );
    setTimeout(() => setDownloadNotice(null), 3500);
  };

  const handleEdit = (tx: Transaction) => {
    onOpenRecordModal(tx.type, tx, null);
  };

  const handleHomeBarcodeScanned = (barcode: string) => {
    const matchedStockItem = findStockItemByBarcode(barcode);
    onOpenRecordModal('sale', null, matchedStockItem || null);
  };

  const getDayTitle = () => {
    if (selectedDayOffset === 0) return t.today;
    if (selectedDayOffset === 1) return t.yesterday;
    return formatDate(dayStart);
  };

  return (
    <div className="space-y-4 pb-12" id="home-view-container">
      {/* Toast Notice */}
      {downloadNotice && (
        <div
          className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-lg animate-in fade-in duration-200"
          id="daily-download-toast"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{downloadNotice}</span>
        </div>
      )}

      {/* Pending Admin Approvals Alert */}
      {userRole === 'admin' && pendingApprovals.length > 0 && (
        <div
          onClick={() => onNavigateToSettings?.('approvals')}
          className="bg-amber-50 border-2 border-amber-300 rounded-3xl p-3.5 shadow-sm flex items-center justify-between gap-2 cursor-pointer hover:bg-amber-100/70 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-black uppercase text-amber-950">
                {pendingApprovals.length} Pending Supervisor Edit{pendingApprovals.length > 1 ? 's' : ''}
              </h3>
              <p className="text-[11px] text-amber-800 font-medium">
                Tap to review & approve or reject in Settings
              </p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-amber-700 shrink-0" />
        </div>
      )}

      {/* Date Header & Navigator */}
      <div className="flex items-center justify-between bg-white px-3.5 py-2.5 rounded-2xl border border-slate-200 shadow-2xs">
        <button
          type="button"
          id="prev-day-btn"
          onClick={() => setSelectedDayOffset((prev) => prev + 1)}
          className="p-1.5 rounded-xl text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
          title="Previous day"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-1.5 font-bold text-slate-800 text-sm sm:text-base">
          <Calendar className="w-4 h-4 text-indigo-600" />
          <span className="capitalize">{getDayTitle()}</span>
          {userRole === 'sales_rep' && (
            <span className="ml-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase">
              My Sales
            </span>
          )}
        </div>

        <button
          type="button"
          id="next-day-btn"
          disabled={selectedDayOffset <= 0}
          onClick={() => setSelectedDayOffset((prev) => Math.max(0, prev - 1))}
          className={`p-1.5 rounded-xl transition-colors ${
            selectedDayOffset <= 0
              ? 'text-slate-300 cursor-not-allowed'
              : 'text-slate-600 hover:bg-slate-100 active:bg-slate-200'
          }`}
          title="Next day"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* LOW STOCK ALERT */}
      {lowStockItems.length > 0 && (
        <div
          className="bg-rose-50 border-2 border-rose-300 rounded-3xl p-4 shadow-sm space-y-2.5"
          id="low-stock-alert-notification"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-rose-500 text-white flex items-center justify-center font-bold shrink-0 shadow-xs">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-rose-950 flex items-center gap-1.5">
                  <span>{t.lowStockAlertTitle}</span>
                  <span className="px-1.5 py-0.2 bg-rose-200 text-rose-900 rounded-md text-[10px]">
                    {lowStockItems.length}
                  </span>
                </h3>
                <p className="text-[11px] text-rose-800 font-medium">
                  {lowStockItems.length} {t.lowStockAlertDesc}
                </p>
              </div>
            </div>

            <button
              type="button"
              id="low-stock-restock-btn"
              onClick={onNavigateToStock}
              className="py-1.5 px-3 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white rounded-xl text-xs font-black uppercase tracking-wider shrink-0 transition-colors shadow-xs"
            >
              {t.restockNow}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {lowStockItems.slice(0, 4).map((item) => (
              <span
                key={item.id}
                onClick={onNavigateToStock}
                className="text-[11px] font-bold px-2 py-0.5 bg-white/90 border border-rose-200 text-rose-900 rounded-lg cursor-pointer hover:bg-rose-100 flex items-center gap-1"
              >
                <Package className="w-3 h-3 text-rose-600" />
                <span className="truncate max-w-[140px]">{item.name}</span>
                <span className="text-rose-600 font-mono font-black">
                  ({item.quantityOnHand} left)
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* TODAY'S STATS HERO */}
      <div className="space-y-3" id="running-total-hero">
        <div
          className={`p-4 sm:p-5 rounded-3xl text-white shadow-lg flex flex-col items-center justify-center text-center transition-all ${
            isNetProfit
              ? 'bg-indigo-700 border border-indigo-600'
              : 'bg-slate-900 border border-slate-800'
          }`}
        >
          <div className="flex items-center gap-1.5 mb-1 text-indigo-200">
            <span className="text-xs font-black uppercase tracking-widest">
              {userRole === 'sales_rep'
                ? 'My Net Collected'
                : selectedDayOffset === 0
                ? t.netProfit
                : 'Day Net Profit'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                isNetProfit
                  ? 'bg-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/30 text-rose-300'
              }`}
            >
              {isNetProfit ? t.profit : t.loss}
            </span>
          </div>
          <div className="text-4xl sm:text-5xl font-black font-mono tracking-tight text-white my-1">
            {formatUsd(netProfitCents)}
          </div>
          <p className="text-[11px] text-indigo-200/90 font-medium">
            {userRole === 'sales_rep'
              ? 'Your personal collected sales minus expenses'
              : selectedDayOffset === 0
              ? "Business live balance across all staff today"
              : 'Net earnings for selected date'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-white p-3.5 sm:p-4 rounded-3xl border-4 border-emerald-500 shadow-sm flex flex-col items-center justify-center text-center">
            <span className="text-emerald-700 font-black text-xs uppercase tracking-wider mb-1">
              {t.totalSales}
            </span>
            <span className="text-2xl sm:text-3xl font-black text-emerald-700 font-mono">
              +{formatUsd(totalSalesCents)}
            </span>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-3xl border-4 border-rose-500 shadow-sm flex flex-col items-center justify-center text-center">
            <span className="text-rose-700 font-black text-xs uppercase tracking-wider mb-1">
              {t.totalExpenses}
            </span>
            <span className="text-2xl sm:text-3xl font-black text-rose-700 font-mono">
              -{formatUsd(totalExpensesCents)}
            </span>
          </div>
        </div>
      </div>

      {/* #1 ACTION: QUICK SALE & EXPENSE BUTTONS + SCAN TO SELL + INVOICES */}
      <div className="space-y-2.5" id="quick-action-buttons">
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            id="btn-record-sale-main"
            onClick={() => onOpenRecordModal('sale', null, null)}
            className="bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white rounded-3xl p-4 shadow-xl flex flex-col sm:flex-row items-center justify-center gap-2 transition-transform active:scale-95 touch-manipulation border-b-6 border-emerald-700 font-black text-base sm:text-lg uppercase tracking-tight"
          >
            <Plus className="w-6 h-6 stroke-[3]" />
            <span>{t.recordSale}</span>
          </button>

          <button
            type="button"
            id="btn-record-expense-main"
            onClick={() => onOpenRecordModal('expense', null, null)}
            className="bg-rose-500 hover:bg-rose-600 active:bg-rose-700 text-white rounded-3xl p-4 shadow-xl flex flex-col sm:flex-row items-center justify-center gap-2 transition-transform active:scale-95 touch-manipulation border-b-6 border-rose-700 font-black text-base sm:text-lg uppercase tracking-tight"
          >
            <Minus className="w-6 h-6 stroke-[3]" />
            <span>{t.recordExpense}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            id="btn-scan-to-sell-main"
            onClick={() => setIsHomeScannerOpen(true)}
            className="py-3 px-3 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-2xl shadow-md border-b-4 border-indigo-800 flex items-center justify-center gap-1.5 font-black text-xs sm:text-sm uppercase tracking-wider transition-transform active:scale-98"
          >
            <Camera className="w-4 h-4" />
            <Barcode className="w-4 h-4" />
            <span>{t.scanToSell}</span>
          </button>

          {onNavigateToInvoices && (
            <button
              type="button"
              id="btn-open-invoices-main"
              onClick={onNavigateToInvoices}
              className="py-3 px-3 bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white rounded-2xl shadow-md border-b-4 border-slate-700 flex items-center justify-center gap-1.5 font-black text-xs sm:text-sm uppercase tracking-wider transition-transform active:scale-98"
            >
              <FileText className="w-4 h-4 text-amber-300" />
              <span>Invoices / Quotes</span>
            </button>
          )}
        </div>
      </div>

      {/* END OF DAY LOGS & STAFF REPORTS */}
      <div
        className="bg-emerald-50/90 rounded-3xl p-4 sm:p-5 shadow-sm border border-emerald-200 flex flex-col gap-3"
        id="end-of-day-log-notification"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center font-bold shrink-0 shadow-xs">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs sm:text-sm font-black text-emerald-950 uppercase tracking-tight">
                  {t.endOfDayLog}
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-200 text-emerald-900 rounded-full">
                  {userRole === 'sales_rep' ? 'My Report' : 'All Staff'}
                </span>
              </div>
              <p className="text-[11px] text-emerald-800 font-medium mt-0.5">
                {userRole === 'sales_rep'
                  ? 'Export only your own daily sales & receipt log to CSV/JSON.'
                  : 'Compile daily sales across all staff with per-rep breakdown.'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            id="btn-download-todays-tx-direct"
            onClick={handleQuickDownloadDaily}
            className="py-3 px-3 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-transform active:scale-98 shadow-xs border-b-2 border-emerald-800"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>
              {userRole === 'sales_rep' ? t.downloadMyReport : 'Daily CSV Report'}
            </span>
          </button>

          <button
            type="button"
            id="btn-download-todays-pdf-direct"
            onClick={() => {
              generateDailyReportPdf(dayStart);
              setDownloadNotice('Daily PDF Report with company letterhead downloaded!');
              setTimeout(() => setDownloadNotice(null), 3500);
            }}
            className="py-3 px-3 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-transform active:scale-98 shadow-xs border-b-2 border-indigo-800"
          >
            <FileText className="w-4 h-4" />
            <span>{t.downloadPdf}</span>
          </button>

          {userRole !== 'sales_rep' && onNavigateToReports && (
            <button
              type="button"
              id="btn-open-interval-reports"
              onClick={onNavigateToReports}
              className="py-2.5 px-3 bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-2xl text-xs font-black tracking-wider flex items-center justify-center gap-1.5 transition-colors"
            >
              <FileBarChart2 className="w-3.5 h-3.5 text-indigo-700" />
              <span>Interval Reports (PDF/CSV)</span>
            </button>
          )}

          <button
            type="button"
            id="btn-link-to-settings-export"
            onClick={() => onNavigateToSettings?.('backup-export')}
            className={`py-2.5 px-3 bg-white hover:bg-emerald-100 active:bg-emerald-200 border border-emerald-300 text-emerald-900 rounded-2xl text-xs font-black tracking-wider flex items-center justify-center gap-1.5 transition-colors ${
              userRole === 'sales_rep' || !onNavigateToReports ? 'sm:col-span-2' : ''
            }`}
          >
            <SettingsIcon className="w-3.5 h-3.5 text-emerald-700" />
            <span>Settings » {t.backupAndExportSection}</span>
            <ExternalLink className="w-3.5 h-3.5 text-emerald-700 ml-0.5" />
          </button>
        </div>
      </div>

      {/* ADMIN DASHBOARD: Workspace Team Roster */}
      {userRole === 'admin' && (
        <div
          className="bg-white rounded-3xl p-4 shadow-2xs border border-slate-200 space-y-2.5"
          id="admin-team-roster-card"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-900">
                  {t.staffRoster} ({staffRoster.length})
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Active staff accounts in this workspace
                </p>
              </div>
            </div>

            <button
              type="button"
              id="admin-roster-manage-btn"
              onClick={() => onNavigateToSettings?.('staff')}
              className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 rounded-xl text-[11px] font-bold"
            >
              Manage Staff
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {staffRoster.map((member) => (
              <div
                key={member.id}
                className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 text-xs ${
                  member.isActive
                    ? 'bg-slate-50/80 border-slate-200'
                    : 'bg-rose-50/50 border-rose-200 opacity-75'
                }`}
              >
                <div className="min-w-0">
                  <span className="font-bold text-slate-900 block truncate">
                    {member.displayName}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    @{member.username}
                  </span>
                </div>
                <span
                  className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${
                    member.role === 'admin'
                      ? 'bg-indigo-100 text-indigo-800'
                      : member.role === 'supervisor'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {member.role === 'admin'
                    ? t.roleAdmin
                    : member.role === 'supervisor'
                    ? t.roleSupervisor
                    : t.roleSalesRep}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* OUTSTANDING CREDIT BANNER */}
      {totalOutstandingCreditCents > 0 && (
        <div
          onClick={onNavigateToDebtors}
          className="bg-orange-50 rounded-3xl p-4 sm:p-5 shadow-sm border border-orange-200 flex flex-col gap-2 cursor-pointer hover:border-orange-300 transition-colors"
          id="credit-alert-banner"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-orange-500 text-white flex items-center justify-center font-bold shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-black text-orange-950 uppercase tracking-tight">
                {activeDebtorsCount} {activeDebtorsCount === 1 ? 'Customer owes' : 'Customers owe'} you
              </h2>
            </div>
            <div className="font-mono font-black text-orange-950 text-lg">
              {formatUsd(totalOutstandingCreditCents)}
            </div>
          </div>

          <div className="bg-orange-100 hover:bg-orange-200 py-2 px-3 rounded-xl text-center border border-dashed border-orange-300 text-orange-900 font-black text-xs tracking-wider uppercase flex items-center justify-center gap-1.5 transition-colors">
            <span>Tap to View Credit Ledger & Record Repayments</span>
            <ChevronRight className="w-4 h-4" />
          </div>
        </div>
      )}

      {/* TODAY'S TRANSACTIONS LEDGER LIST */}
      <div className="space-y-2.5 pt-2" id="today-transactions-section">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            {selectedDayOffset === 0 ? t.todayTransactions : `${getDayTitle()} Records`} (
            {dayTransactions.length})
          </h3>
          {dayTransactions.length > 0 && (
            <span className="text-[11px] text-slate-400 font-medium">
              {userRole === 'sales_rep' ? 'Immutable receipts' : 'Tap ⋮ for actions'}
            </span>
          )}
        </div>

        {dayTransactions.length === 0 ? (
          <div
            className="p-8 text-center bg-white rounded-3xl border border-dashed border-slate-300 space-y-3"
            id="empty-today-state"
          >
            <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">
                {selectedDayOffset === 0 ? t.noTransactionsToday : 'No records for this day'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Tap "+ Record Sale" above to record your first sale and generate a receipt!
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5" id="transactions-list">
            {dayTransactions.map((tx) => (
              <TransactionItem
                key={tx.id}
                transaction={tx}
                debtorsMap={debtorsMap}
                userRole={userRole}
                onEdit={handleEdit}
                onReverse={handleReverse}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>

      {/* Camera Barcode Scanner */}
      <BarcodeScannerModal
        isOpen={isHomeScannerOpen}
        onClose={() => setIsHomeScannerOpen(false)}
        onScan={handleHomeBarcodeScanned}
        title="Scan to Sell"
        subtitle="Point camera at product to open sale with prefilled price & stock"
      />
    </div>
  );
};
