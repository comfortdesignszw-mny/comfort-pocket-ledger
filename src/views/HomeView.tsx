/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Home / Today Screen (RBAC-Aware, Responsive Desktop & Mobile, Offline-First)
 * - Sales Rep: Sees ONLY their own daily sales/totals & immutable history
 * - Supervisor: Oversees all staff sales, reverses errors, submits edit requests, compiles staff reports
 * - Admin: Full oversight, pending approval alerts, direct edits/deletes
 * Note: Low Stock alerts live exclusively in StockView; Team Roster lives exclusively in SettingsView.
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
  Download,
  FileSpreadsheet,
  FileText,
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
  getAllDebtorPayments,
  getAllEditRequests,
  getActiveUser,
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
  onNavigateToInvoices?: () => void;
  onNavigateToReports?: () => void;
  onNavigateToSettings?: (section?: string) => void;
  t: Translations;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onOpenRecordModal,
  onNavigateToDebtors,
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
  const allTransactions = getAllTransactions();
  const debtorsList = getAllDebtors();
  const debtorsMap = new Map<string, DebtorWithBalance>(debtorsList.map((d) => [d.id, d]));
  const pendingApprovals = getAllEditRequests().filter((r) => r.status === 'pending');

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
    <div className="space-y-4 lg:space-y-5 pb-8" id="home-view-container">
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
      <div className="flex items-center justify-between bg-white px-4 py-3 rounded-2xl border border-slate-200 shadow-2xs">
        <button
          type="button"
          id="prev-day-btn"
          onClick={() => setSelectedDayOffset((prev) => prev + 1)}
          className="p-1.5 rounded-xl text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
          title="Previous day"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 font-bold text-slate-800 text-sm sm:text-base">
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

      {/* DESKTOP 2-COLUMN / MOBILE STACK HERO + ACTIONS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* TODAY'S STATS HERO */}
        <div className="lg:col-span-7 space-y-3" id="running-total-hero">
          <div
            className={`p-5 rounded-3xl text-white shadow-lg flex flex-col items-center justify-center text-center transition-all ${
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
            <div className="text-4xl sm:text-5xl font-black font-mono tabular-nums tracking-tight text-white my-1">
              {formatUsd(netProfitCents)}
            </div>
            <p className="text-[11px] text-indigo-200/90 font-medium">
              {userRole === 'sales_rep'
                ? 'Your personal collected sales minus expenses'
                : selectedDayOffset === 0
                ? 'Business live balance across all staff today'
                : 'Net earnings for selected date'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white p-4 rounded-3xl border-4 border-emerald-500 shadow-sm flex flex-col items-center justify-center text-center">
              <span className="text-emerald-700 font-black text-xs uppercase tracking-wider mb-1">
                {t.totalSales}
              </span>
              <span className="text-2xl sm:text-3xl font-black text-emerald-700 font-mono tabular-nums">
                +{formatUsd(totalSalesCents)}
              </span>
            </div>

            <div className="bg-white p-4 rounded-3xl border-4 border-rose-500 shadow-sm flex flex-col items-center justify-center text-center">
              <span className="text-rose-700 font-black text-xs uppercase tracking-wider mb-1">
                {t.totalExpenses}
              </span>
              <span className="text-2xl sm:text-3xl font-black text-rose-700 font-mono tabular-nums">
                -{formatUsd(totalExpensesCents)}
              </span>
            </div>
          </div>
        </div>

        {/* #1 ACTION: QUICK SALE & EXPENSE BUTTONS + SCAN TO SELL + INVOICES + CREDIT */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-3" id="quick-action-buttons">
          <div className="grid grid-cols-2 lg:grid-cols-1 gap-3 flex-1">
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
              className="py-3.5 px-3 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-2xl shadow-md border-b-4 border-indigo-800 flex items-center justify-center gap-1.5 font-black text-xs sm:text-sm uppercase tracking-wider transition-transform active:scale-98"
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
                className="py-3.5 px-3 bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white rounded-2xl shadow-md border-b-4 border-slate-700 flex items-center justify-center gap-1.5 font-black text-xs sm:text-sm uppercase tracking-wider transition-transform active:scale-98"
              >
                <FileText className="w-4 h-4 text-amber-300" />
                <span>Invoices / Quotes</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* END OF DAY LOGS & OUTSTANDING CREDIT ROW */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* END OF DAY LOGS & STAFF REPORTS */}
        <div
          className={`${
            totalOutstandingCreditCents > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-emerald-50/90 rounded-3xl p-4 sm:p-5 shadow-sm border border-emerald-200 flex flex-col justify-between gap-3`}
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
                    ? 'Export only your own daily sales & receipt log to CSV or PDF.'
                    : 'Compile daily sales across all staff with company letterhead.'}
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
              <span>{userRole === 'sales_rep' ? t.downloadMyReport : 'Daily CSV Report'}</span>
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

            {onNavigateToReports && (
              <button
                type="button"
                id="btn-link-to-summary-reports"
                onClick={onNavigateToReports}
                className="sm:col-span-2 py-2.5 px-3 bg-white hover:bg-emerald-100 active:bg-emerald-200 border border-emerald-300 text-emerald-900 rounded-2xl text-xs font-black tracking-wider flex items-center justify-center gap-1.5 transition-colors"
              >
                <FileBarChart2 className="w-3.5 h-3.5 text-emerald-700" />
                <span>{t.summary} » {t.compileStaffReports}</span>
                <ExternalLink className="w-3.5 h-3.5 text-emerald-700 ml-0.5" />
              </button>
            )}
          </div>
        </div>

        {/* OUTSTANDING CREDIT BANNER */}
        {totalOutstandingCreditCents > 0 && (
          <div
            onClick={onNavigateToDebtors}
            className="lg:col-span-5 bg-orange-50 rounded-3xl p-4 sm:p-5 shadow-sm border border-orange-200 flex flex-col justify-between gap-3 cursor-pointer hover:border-orange-300 transition-colors"
            id="credit-alert-banner"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-orange-500 text-white flex items-center justify-center font-bold shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-black text-orange-950 uppercase tracking-tight">
                    {activeDebtorsCount} {activeDebtorsCount === 1 ? 'Customer owes' : 'Customers owe'} you
                  </h2>
                  <p className="text-[11px] text-orange-800">Track repayment dates & send reminders</p>
                </div>
              </div>
              <div className="font-mono font-black text-orange-950 text-xl tabular-nums">
                {formatUsd(totalOutstandingCreditCents)}
              </div>
            </div>

            <div className="bg-orange-100 hover:bg-orange-200 py-2.5 px-3 rounded-xl text-center border border-dashed border-orange-300 text-orange-900 font-black text-xs tracking-wider uppercase flex items-center justify-center gap-1.5 transition-colors">
              <span>Open Customers & Credit Ledger</span>
              <ChevronRight className="w-4 h-4" />
            </div>
          </div>
        )}
      </div>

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
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5" id="transactions-list">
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
