/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Summary & Reports Screen (RBAC-Scoped, Consolidated Staff Compiler & Business Analytics)
 * - Sales Rep: Sees only their own collected sales/expenses + Download My Daily Report (PDF/CSV/JSON)
 * - Supervisor / Admin: Sees full business Profit Overview + Compile Staff Daily Reports +
 *   Full Workspace Archive + Date-Interval Reports (Daily/Weekly/Monthly/Custom PDF & CSV)
 */

import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Layers,
  Users,
  FileBarChart2,
  Download,
  Calendar,
  FileText,
  FileSpreadsheet,
  Database,
  CheckCircle2,
  BarChart3,
} from 'lucide-react';
import { EXPENSE_CATEGORIES } from '../types';
import {
  getAllTransactions,
  getAllDebtors,
  getAllDebtorPayments,
  getActiveUser,
  getStaffUsers,
  setStaffUsersLocal,
  exportDataAsCsv,
  exportFullJsonBackup,
  exportDailyTransactionsCsv,
  exportDailyTransactionsJson,
  ReportIntervalType,
} from '../db/storage';
import { apiListUsers, getAuthToken, tryRestoreSession } from '../db/api';
import {
  formatUsd,
  getStartOfWeek,
  getStartOfMonth,
  getDaysAgo,
} from '../utils/formatters';
import { generateDailyReportPdf, generateFullLedgerPdf } from '../utils/reportGenerator';
import { SummaryChart } from '../components/SummaryChart';
import { ReportsView } from './ReportsView';
import { Translations } from '../i18n/translations';

type RangeOption = 'this_week' | 'this_month' | 'last_7' | 'last_30';
type SummarySubView = 'overview' | 'compile';

interface SummaryViewProps {
  t: Translations;
  initialSubView?: SummarySubView;
  initialReportInterval?: ReportIntervalType;
  onToast?: (msg: string) => void;
}

export const SummaryView = ({
  t,
  initialSubView = 'overview',
  initialReportInterval = 'daily' as ReportIntervalType,
  onToast,
}: SummaryViewProps) => {
  const [subView, setSubView] = useState<SummarySubView>(initialSubView);
  const [selectedRange, setSelectedRange] = useState<RangeOption>('last_7');
  const [selectedStaffFilter, setSelectedStaffFilter] = useState<string>('');
  const [dailyDateStr, setDailyDateStr] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  });
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  const activeUser = getActiveUser();
  const userRole = activeUser?.role || 'sales_rep';
  const isStaffLeader = userRole === 'admin' || userRole === 'supervisor';
  const staffUsers = getStaffUsers();

  useEffect(() => {
    if (!isStaffLeader) return;
    let cancelled = false;
    (async () => {
      if (!getAuthToken()) {
        await tryRestoreSession();
      }
      if (cancelled || !getAuthToken()) return;
      apiListUsers()
        .then((res) => {
          if (!cancelled && res.users && res.users.length > 0) {
            setStaffUsersLocal(res.users);
          }
        })
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, [isStaffLeader]);

  const notify = (msg: string) => {
    setExportNotice(msg);
    onToast?.(msg);
    setTimeout(() => setExportNotice(null), 3500);
  };

  const allTransactions = getAllTransactions();
  const allPayments = getAllDebtorPayments();
  const debtorsList = getAllDebtors();
  const totalOutstandingCreditCents = debtorsList.reduce(
    (acc, d) => acc + Math.max(0, d.balanceCents),
    0
  );

  // Selected daily log timestamp
  const [dy, dm, dd] = dailyDateStr.split('-').map((n) => parseInt(n, 10));
  const selectedDayStartMs = new Date(dy || 2026, (dm || 1) - 1, dd || 1, 0, 0, 0, 0).getTime();

  let startMs = getDaysAgo(7);
  let daysCount = 7;

  if (selectedRange === 'this_week') {
    startMs = getStartOfWeek();
    daysCount = 7;
  } else if (selectedRange === 'this_month') {
    startMs = getStartOfMonth();
    daysCount = 30;
  } else if (selectedRange === 'last_7') {
    startMs = getDaysAgo(7);
    daysCount = 7;
  } else if (selectedRange === 'last_30') {
    startMs = getDaysAgo(30);
    daysCount = 30;
  }

  // Only active (non-reversed) records count in totals
  const filteredTx = allTransactions.filter((tx) => !tx.isReversed && tx.createdAt >= startMs);
  const filteredPayments = allPayments.filter((p) => p.createdAt >= startMs);

  const cashSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'cash')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const ecocashSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'ecocash')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const repaymentsCollectedCents = filteredPayments.reduce((acc, p) => acc + p.amountUsd, 0);

  const creditSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'credit')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  // Collected Sales = Cash + EcoCash + Repayments
  const totalSalesCents = cashSalesCents + ecocashSalesCents + repaymentsCollectedCents;

  const totalExpensesCents = filteredTx
    .filter((tx) => tx.type === 'expense')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const netProfitCents = totalSalesCents - totalExpensesCents;
  const isProfitable = netProfitCents >= 0;

  const expenseCategoryBreakdown = EXPENSE_CATEGORIES.map((cat) => {
    const sumCents = filteredTx
      .filter((tx) => tx.type === 'expense' && tx.category === cat)
      .reduce((acc, tx) => acc + tx.amountUsd, 0);
    const count = filteredTx.filter((tx) => tx.type === 'expense' && tx.category === cat).length;
    return { category: cat, sumCents, count };
  }).filter((item) => item.sumCents > 0);

  // Per-Staff Performance Breakdown for Admin / Supervisor
  const staffMap = new Map<
    string,
    { name: string; collectedCents: number; creditCents: number; count: number }
  >();
  if (isStaffLeader) {
    filteredTx
      .filter((tx) => tx.type === 'sale')
      .forEach((tx) => {
        const key = tx.createdByUserId || tx.createdByName || 'staff';
        const name = tx.createdByName || 'Staff';
        const entry = staffMap.get(key) || {
          name,
          collectedCents: 0,
          creditCents: 0,
          count: 0,
        };
        if (tx.paymentMethod === 'credit') entry.creditCents += tx.amountUsd;
        else entry.collectedCents += tx.amountUsd;
        entry.count += 1;
        staffMap.set(key, entry);
      });
  }
  const staffBreakdown = Array.from(staffMap.values()).sort(
    (a, b) => b.collectedCents - a.collectedCents
  );

  return (
    <div className="space-y-4 pb-8" id="summary-view-container">
      {/* Header & Section Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-indigo-600" />
            <span>{t.summary}</span>
          </h2>
          <p className="text-xs text-slate-500">
            {isStaffLeader
              ? 'Profit overview, staff performance & company-letterhead PDF/CSV reports'
              : 'Your personal sales overview & daily log exports'}
          </p>
        </div>

        <div className="grid grid-cols-2 p-1 bg-slate-200/80 rounded-2xl border border-slate-200 shrink-0">
          <button
            type="button"
            id="summary-tab-overview"
            onClick={() => setSubView('overview')}
            className={`py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 ${
              subView === 'overview'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Overview</span>
          </button>

          <button
            type="button"
            id="summary-tab-compile"
            onClick={() => setSubView('compile')}
            className={`py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 ${
              subView === 'compile'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileBarChart2 className="w-3.5 h-3.5" />
            <span>Staff & Reports</span>
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-lg">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{exportNotice}</span>
        </div>
      )}

      {subView === 'overview' ? (
        <div className="space-y-4">
          {/* Date Range Selector Buttons */}
          <div
            className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-2xl border border-slate-200"
            id="range-filter-buttons"
          >
            <button
              type="button"
              id="filter-last-7-days"
              onClick={() => setSelectedRange('last_7')}
              className={`py-2 text-center text-xs font-black rounded-xl transition-all uppercase tracking-wider ${
                selectedRange === 'last_7'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.last7Days}
            </button>

            <button
              type="button"
              id="filter-this-week"
              onClick={() => setSelectedRange('this_week')}
              className={`py-2 text-center text-xs font-black rounded-xl transition-all uppercase tracking-wider ${
                selectedRange === 'this_week'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.thisWeek}
            </button>

            <button
              type="button"
              id="filter-this-month"
              onClick={() => setSelectedRange('this_month')}
              className={`py-2 text-center text-xs font-black rounded-xl transition-all uppercase tracking-wider ${
                selectedRange === 'this_month'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.thisMonth}
            </button>

            <button
              type="button"
              id="filter-last-30-days"
              onClick={() => setSelectedRange('last_30')}
              className={`py-2 text-center text-xs font-black rounded-xl transition-all uppercase tracking-wider ${
                selectedRange === 'last_30'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.last30Days}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Main Net Profit Banner */}
            <div
              className={`lg:col-span-6 p-5 rounded-3xl text-white shadow-lg space-y-4 border ${
                isProfitable ? 'bg-indigo-700 border-indigo-600' : 'bg-slate-900 border-slate-800'
              }`}
              id="profitability-banner"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-widest text-indigo-100">
                  {activeUser?.role === 'sales_rep' ? 'My Net Collected' : 'Net Profit for Period'}
                </span>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${
                    isProfitable
                      ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/40'
                      : 'bg-rose-500/30 text-rose-200 border border-rose-400/40'
                  }`}
                >
                  {isProfitable ? (
                    <TrendingUp className="w-4 h-4" />
                  ) : (
                    <TrendingDown className="w-4 h-4" />
                  )}
                  {isProfitable ? 'Making Money' : 'Operating at a Loss'}
                </span>
              </div>

              <div className="text-4xl sm:text-5xl font-black font-mono tabular-nums tracking-tight text-white">
                {formatUsd(netProfitCents)}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/15 text-center">
                <div className="p-2 rounded-2xl bg-white/10">
                  <span className="text-[10px] uppercase font-black text-emerald-300 block">
                    Collected Sales
                  </span>
                  <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-white">
                    +{formatUsd(totalSalesCents)}
                  </span>
                </div>

                <div className="p-2 rounded-2xl bg-white/10">
                  <span className="text-[10px] uppercase font-black text-rose-300 block">
                    Expenses
                  </span>
                  <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-white">
                    -{formatUsd(totalExpensesCents)}
                  </span>
                </div>

                <div className="p-2 rounded-2xl bg-white/10">
                  <span className="text-[10px] uppercase font-black text-amber-300 block">
                    Credit Owed
                  </span>
                  <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-white">
                    {formatUsd(totalOutstandingCreditCents)}
                  </span>
                </div>
              </div>
            </div>

            {/* Daily Net Profit Bar Visualization */}
            <div className="lg:col-span-6">
              <SummaryChart transactions={allTransactions} daysCount={daysCount} />
            </div>
          </div>

          {/* Payment Methods Split & Staff Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-slate-500" />
                Sales & Collections Breakdown
              </h3>

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <span className="font-bold text-emerald-950 block">Cash + Repaid</span>
                  <span className="text-base font-black font-mono tabular-nums text-emerald-800">
                    {formatUsd(cashSalesCents + repaymentsCollectedCents)}
                  </span>
                </div>

                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl">
                  <span className="font-bold text-blue-950 block">EcoCash</span>
                  <span className="text-base font-black font-mono tabular-nums text-blue-800">
                    {formatUsd(ecocashSalesCents)}
                  </span>
                </div>

                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
                  <span className="font-bold text-amber-950 block">Credit Issued</span>
                  <span className="text-base font-black font-mono tabular-nums text-amber-800">
                    {formatUsd(creditSalesCents)}
                  </span>
                </div>
              </div>
            </div>

            {/* Expense Categories Breakdown */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-slate-500" />
                Where Your Money Went (Expenses Breakdown)
              </h3>

              {expenseCategoryBreakdown.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-3">
                  No expenses recorded for this period.
                </p>
              ) : (
                <div className="space-y-2">
                  {expenseCategoryBreakdown.map((item) => {
                    const percent =
                      totalExpensesCents > 0
                        ? Math.round((item.sumCents / totalExpensesCents) * 100)
                        : 0;

                    return (
                      <div key={item.category} className="space-y-1">
                        <div className="flex justify-between text-xs font-semibold text-slate-800">
                          <span>
                            {item.category} ({item.count} items)
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatUsd(item.sumCents)} ({percent}%)
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${percent}%` }}
                            className="h-full bg-rose-500 rounded-full"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Staff Breakdown (Supervisor & Admin Only) */}
          {isStaffLeader && staffBreakdown.length > 0 && (
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-600" />
                Staff Sales Breakdown ({staffBreakdown.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {staffBreakdown.map((staff) => (
                  <div
                    key={staff.name}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900 block">{staff.name}</span>
                      <span className="text-[11px] text-slate-500">
                        {staff.count} sale{staff.count !== 1 ? 's' : ''}
                        {staff.creditCents > 0 ? ` • Credit: ${formatUsd(staff.creditCents)}` : ''}
                      </span>
                    </div>
                    <span className="font-mono font-black tabular-nums text-emerald-700 text-sm">
                      {formatUsd(staff.collectedCents)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Moved from Settings: Compile Staff Daily Reports & Full Workspace Export */}
          <div
            className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200 shadow-2xs space-y-4"
            id="backup-and-export-section"
          >
            <div className="flex items-center gap-2">
              <Download className="w-5 h-5 text-indigo-600" />
              <div>
                <h3 className="font-black text-sm text-slate-900">
                  {userRole === 'sales_rep' ? t.downloadMyReport : t.compileStaffReports}
                </h3>
                <p className="text-xs text-slate-500">
                  {userRole === 'sales_rep'
                    ? 'Export your personal daily sales totals with company letterhead (PDF / CSV / JSON)'
                    : 'Compile daily staff reports (combined or per-staff) & full company archive'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Report Date
                </label>
                <input
                  type="date"
                  id="compile-daily-date-input"
                  value={dailyDateStr}
                  onChange={(e) => setDailyDateStr(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
                />
              </div>

              {isStaffLeader && staffUsers.length > 0 && (
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Filter Daily Report by Staff Member
                  </label>
                  <select
                    id="compile-staff-filter"
                    value={selectedStaffFilter}
                    onChange={(e) => setSelectedStaffFilter(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
                  >
                    <option value="">All Staff Combined (+ Per-Staff Breakdown)</option>
                    {staffUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} (@{u.username} • {u.role.replace('_', ' ')})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Section 1: Daily Sales Logs */}
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-950">
                  <Calendar className="w-4 h-4 text-emerald-700" />
                  <span>{t.dailySalesLogs}</span>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full">
                  {userRole === 'sales_rep'
                    ? 'My Sales Only'
                    : selectedStaffFilter
                    ? 'Filtered Staff'
                    : 'All Staff'}
                </span>
              </div>
              <p className="text-[11px] text-emerald-800">{t.endOfDayPrompt}</p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  id="export-daily-pdf-btn"
                  onClick={() => {
                    generateDailyReportPdf(selectedDayStartMs, selectedStaffFilter || undefined);
                    notify('Daily Staff Report downloaded as PDF with company letterhead!');
                  }}
                  className="py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-xs"
                >
                  <FileText className="w-4 h-4" />
                  <span>{t.downloadPdf}</span>
                </button>

                <button
                  type="button"
                  id="export-daily-csv-btn"
                  onClick={() => {
                    exportDailyTransactionsCsv(selectedDayStartMs, selectedStaffFilter || undefined);
                    notify('Daily Staff Report downloaded as CSV with company header!');
                  }}
                  className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-xs"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>{t.downloadTodaysCsv}</span>
                </button>

                <button
                  type="button"
                  id="export-daily-json-btn"
                  onClick={() => {
                    exportDailyTransactionsJson(selectedDayStartMs, selectedStaffFilter || undefined);
                    notify('Daily Staff Log downloaded as JSON!');
                  }}
                  className="py-2.5 px-3 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
                >
                  <Database className="w-4 h-4 text-emerald-700" />
                  <span>{t.downloadTodaysJson}</span>
                </button>
              </div>
            </div>

            {/* Section 2: Full Business Archive (Supervisor & Admin Only) */}
            {isStaffLeader && (
              <div className="space-y-2 pt-1">
                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-slate-600" />
                  <span>
                    {t.fullDatabaseBackup} ({allTransactions.length} records, {debtorsList.length}{' '}
                    customers)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    id="export-full-pdf-btn"
                    onClick={() => {
                      generateFullLedgerPdf();
                      notify('Full Ledger Archive downloaded as PDF with company letterhead!');
                    }}
                    className="py-2.5 px-3 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-900 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <FileText className="w-4 h-4 text-indigo-700" />
                    <span>Full Archive (PDF)</span>
                  </button>

                  <button
                    type="button"
                    id="export-csv-btn"
                    onClick={() => {
                      exportDataAsCsv();
                      notify(t.backupSuccess);
                    }}
                    className="py-2.5 px-3 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    <span>{t.exportCsv}</span>
                  </button>

                  <button
                    type="button"
                    id="export-json-btn"
                    onClick={() => {
                      exportFullJsonBackup();
                      notify(t.backupSuccess);
                    }}
                    className="py-2.5 px-3 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <Database className="w-4 h-4 text-blue-700" />
                    <span>{t.exportJson}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Date-Interval Report Compiler (Daily / Weekly / Monthly PDF & CSV - RBAC scoped) */}
          <ReportsView t={t} embedded initialInterval={initialReportInterval} />
        </div>
      )}
    </div>
  );
};
