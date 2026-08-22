/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Home / Today Screen
 * The #1 primary screen: Instant launch with zero onboarding wall.
 * Big thumb-friendly "+ Record Sale", "Scan to Sell", and "+ Record Expense" buttons.
 * Large Today's running totals: Total sales, Total expenses, Net profit.
 */

import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  TrendingUp,
  TrendingDown,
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
  Database,
  Settings as SettingsIcon,
  CheckCircle2,
  ExternalLink,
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
  deleteTransaction,
  findStockItemByBarcode,
  exportDailyTransactionsCsv,
  exportDailyTransactionsJson,
} from '../db/storage';
import {
  formatUsd,
  formatDate,
  isToday,
  isYesterday,
  getStartOfToday,
} from '../utils/formatters';
import { TransactionItem } from '../components/TransactionItem';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { Translations } from '../i18n/translations';

interface HomeViewProps {
  onOpenRecordModal: (type: TransactionType, editingTx?: Transaction | null, stockItem?: StockItem | null) => void;
  onNavigateToDebtors: () => void;
  onNavigateToStock?: () => void;
  onNavigateToSettings?: (section?: string) => void;
  t: Translations;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onOpenRecordModal,
  onNavigateToDebtors,
  onNavigateToStock,
  onNavigateToSettings,
  t,
}) => {
  const [selectedDayOffset, setSelectedDayOffset] = useState<number>(0); // 0 = today, 1 = yesterday, etc.
  const [isHomeScannerOpen, setIsHomeScannerOpen] = useState<boolean>(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const allTransactions = getAllTransactions();
  const debtorsList = getAllDebtors();
  const debtorsMap = new Map<string, DebtorWithBalance>(debtorsList.map((d) => [d.id, d]));
  const allStockItems = getAllStockItems();

  // Find stock items running lower than their configured threshold
  const lowStockItems = allStockItems.filter(
    (item) => (item.quantityOnHand ?? 0) <= (item.lowStockThreshold ?? 5)
  );

  // Calculate target day's range
  const targetDate = new Date();
  targetDate.setDate(targetDate.getDate() - selectedDayOffset);
  targetDate.setHours(0, 0, 0, 0);
  const dayStart = targetDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;

  // Filter transactions for chosen day
  const dayTransactions = allTransactions.filter(
    (tx) => tx.createdAt >= dayStart && tx.createdAt <= dayEnd
  );

  // Retrieve debtor repayments received on chosen day
  const dayDebtorPayments = getAllDebtorPayments().filter(
    (p) => p.createdAt >= dayStart && p.createdAt <= dayEnd
  );
  const totalRepaymentsCollectedCents = dayDebtorPayments.reduce((acc, p) => acc + p.amountUsd, 0);

  // Cash and EcoCash sales directly collected into pocket/till today
  const directSalesCollectedCents = dayTransactions
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod !== 'credit')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  // Total collected sales = Direct cash/ecocash sales + Debtor repayments paid back today
  const totalSalesCents = directSalesCollectedCents + totalRepaymentsCollectedCents;

  // Credit sales given to customers today (debited to their credit balances, not pocket sales)
  const creditSalesGivenTodayCents = dayTransactions
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'credit')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const totalExpensesCents = dayTransactions
    .filter((tx) => tx.type === 'expense')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const netProfitCents = totalSalesCents - totalExpensesCents;
  const isNetProfit = netProfitCents >= 0;

  // Total outstanding credit across all debtors
  const totalOutstandingCreditCents = debtorsList.reduce((acc, d) => acc + Math.max(0, d.balanceCents), 0);
  const activeDebtorsCount = debtorsList.filter((d) => d.balanceCents > 0).length;

  const handleDelete = (id: string) => {
    deleteTransaction(id);
  };

  const handleQuickDownloadDaily = (format: 'csv' | 'json') => {
    if (format === 'csv') {
      exportDailyTransactionsCsv(dayStart);
      setDownloadNotice("Today's sales log saved to device (CSV)!");
    } else {
      exportDailyTransactionsJson(dayStart);
      setDownloadNotice("Today's sales log saved to device (JSON)!");
    }
    setTimeout(() => setDownloadNotice(null), 3500);
  };

  const handleEdit = (tx: Transaction) => {
    onOpenRecordModal(tx.type, tx, null);
  };

  const handleHomeBarcodeScanned = (barcode: string) => {
    const matchedStockItem = findStockItemByBarcode(barcode);
    if (matchedStockItem) {
      // Stock product found: open sale form preloaded with this stock item!
      onOpenRecordModal('sale', null, matchedStockItem);
    } else {
      // Open sale modal with custom barcode note
      onOpenRecordModal('sale', null, null);
    }
  };

  const getDayTitle = () => {
    if (selectedDayOffset === 0) return t.today;
    if (selectedDayOffset === 1) return t.yesterday;
    return formatDate(dayStart);
  };

  return (
    <div className="space-y-4 pb-12" id="home-view-container">
      {/* Toast Notice for Quick Daily Download */}
      {downloadNotice && (
        <div className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-lg animate-in fade-in duration-200" id="daily-download-toast">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{downloadNotice}</span>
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
          {selectedDayOffset === 0 && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse ml-1" />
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

      {/* ⚠️ NOTIFICATION: LOW STOCK ALERT (If stock is running below set threshold) */}
      {lowStockItems.length > 0 && (
        <div
          className="bg-rose-50 border-2 border-rose-300 rounded-3xl p-4 shadow-sm space-y-2.5 animate-in fade-in"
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

          {/* Quick chips of low items */}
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
            {lowStockItems.length > 4 && (
              <span
                onClick={onNavigateToStock}
                className="text-[11px] font-bold px-2 py-0.5 bg-rose-200/70 text-rose-900 rounded-lg cursor-pointer"
              >
                +{lowStockItems.length - 4} more
              </span>
            )}
          </div>
        </div>
      )}

      {/* TODAY'S STATS HERO - Vibrant Palette 3-Card Pattern */}
      <div className="space-y-3" id="running-total-hero">
        {/* Net Profit Big Banner Card */}
        <div
          className={`p-4 sm:p-5 rounded-3xl text-white shadow-lg flex flex-col items-center justify-center text-center transition-all ${
            isNetProfit ? 'bg-indigo-700 border border-indigo-600' : 'bg-slate-900 border border-slate-800'
          }`}
        >
          <div className="flex items-center gap-1.5 mb-1 text-indigo-200">
            <span className="text-xs font-black uppercase tracking-widest">
              {selectedDayOffset === 0 ? t.netProfit : 'Day Net Profit'}
            </span>
            {isNetProfit ? (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/30 text-emerald-300 text-[10px] font-bold">
                {t.profit}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-rose-500/30 text-rose-300 text-[10px] font-bold">
                {t.loss}
              </span>
            )}
          </div>
          <div className="text-4xl sm:text-5xl font-black font-mono tracking-tight text-white my-1">
            {formatUsd(netProfitCents)}
          </div>
          <p className="text-[11px] text-indigo-200/90 font-medium">
            {selectedDayOffset === 0 ? "Today's live balance after all costs" : 'Net earnings for selected date'}
          </p>
        </div>

        {/* 2-Column Split: Total Sales (Border-4 Emerald) & Total Expenses (Border-4 Rose) */}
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

      {/* #1 ACTION: QUICK SALE & EXPENSE BUTTONS + SCAN TO SELL */}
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

        {/* Scan to Sell Quick Button */}
        <button
          type="button"
          id="btn-scan-to-sell-main"
          onClick={() => setIsHomeScannerOpen(true)}
          className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-2xl shadow-md border-b-4 border-indigo-800 flex items-center justify-center gap-2 font-black text-sm uppercase tracking-wider transition-transform active:scale-98"
        >
          <Camera className="w-4 h-4" />
          <Barcode className="w-4 h-4" />
          <span>{t.scanToSell}</span>
        </button>
      </div>

      {/* 📥 NOTIFICATION: END OF DAY DAILY SALES LOGS SAVE & DOWNLOAD */}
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
                  Daily Log
                </span>
              </div>
              <p className="text-[11px] text-emerald-800 font-medium mt-0.5">
                {t.endOfDayPrompt}
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons: 1-Tap Download + Direct Link to Settings Backup & Export */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            id="btn-download-todays-tx-direct"
            onClick={() => handleQuickDownloadDaily('csv')}
            className="py-3 px-3 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-transform active:scale-98 shadow-xs border-b-2 border-emerald-800"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{t.downloadTodaysTransactions}</span>
          </button>

          <button
            type="button"
            id="btn-link-to-settings-export"
            onClick={() => onNavigateToSettings?.('backup-export')}
            className="py-3 px-3 bg-white hover:bg-emerald-100 active:bg-emerald-200 border border-emerald-300 text-emerald-900 rounded-2xl text-xs font-black tracking-wider flex items-center justify-center gap-1.5 transition-colors"
          >
            <SettingsIcon className="w-3.5 h-3.5 text-emerald-700" />
            <span>Settings » {t.backupAndExportSection || 'Export CSV / JSON'}</span>
            <ExternalLink className="w-3.5 h-3.5 text-emerald-700 ml-0.5" />
          </button>
        </div>
      </div>

      {/* OUTSTANDING CREDIT SECTION - Vibrant Orange Banner */}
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
            {selectedDayOffset === 0 ? t.todayTransactions : `${getDayTitle()} Records`} ({dayTransactions.length})
          </h3>
          {dayTransactions.length > 0 && (
            <span className="text-[11px] text-slate-400 font-medium">Tap row for options</span>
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
                Tap the green button above to record your first sale or scan a barcode!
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
                onEdit={handleEdit}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>

      {/* Home Camera Barcode Scanner for instant Scan to Sell */}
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
