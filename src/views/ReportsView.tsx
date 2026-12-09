/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Date-Interval Business Reports View (Admin & Supervisor)
 * - Supports Daily, Weekly, Monthly & Custom date ranges
 * - Staff & Transaction-type filters
 * - Displays Company Letterhead (Logo, Business Name, Phone, Email, Address)
 * - Exports professional PDF & CSV reports
 */

import React, { useState, useEffect } from 'react';
import {
  FileBarChart2,
  Calendar,
  Download,
  FileText,
  FileSpreadsheet,
  Users,
  ArrowLeft,
  Building2,
  Phone,
  Mail,
  MapPin,
  TrendingUp,
  TrendingDown,
  Layers,
  CheckCircle2,
} from 'lucide-react';
import {
  computePeriodReportData,
  exportPeriodReportCsv,
  getActiveTenant,
  getActiveUser,
  getAppSettings,
  getStaffUsers,
  setStaffUsersLocal,
  ReportIntervalType,
  ReportTypeFilter,
} from '../db/storage';
import { apiListUsers } from '../db/api';
import { generatePeriodReportPdf } from '../utils/reportGenerator';
import { getBrandLogoDisplaySrc, resolveCompanyBrand } from '../utils/pdfLetterhead';
import { formatUsd } from '../utils/formatters';
import type { Translations } from '../i18n/translations';

interface ReportsViewProps {
  t: Translations;
  onBack?: () => void;
  embedded?: boolean;
  initialInterval?: ReportIntervalType;
}

function toLocalDateInput(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateBounds(fromStr: string, toStr: string): { startMs: number; endMs: number } {
  const [fy, fm, fd] = fromStr.split('-').map((n) => parseInt(n, 10));
  const [ty, tm, td] = toStr.split('-').map((n) => parseInt(n, 10));
  const start = new Date(fy || 2025, (fm || 1) - 1, fd || 1, 0, 0, 0, 0);
  const end = new Date(ty || 2025, (tm || 1) - 1, td || 1, 23, 59, 59, 999);
  if (end.getTime() < start.getTime()) {
    return {
      startMs: start.getTime(),
      endMs: new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 59, 59, 999).getTime(),
    };
  }
  return { startMs: start.getTime(), endMs: end.getTime() };
}

function getBoundsForInterval(next: ReportIntervalType): { from: string; to: string } {
  const now = new Date();
  const today = toLocalDateInput(now);
  if (next === 'weekly') {
    const start = new Date(now);
    const day = start.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    start.setDate(start.getDate() + diff);
    return { from: toLocalDateInput(start), to: today };
  }
  if (next === 'monthly') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: toLocalDateInput(start), to: today };
  }
  return { from: today, to: today };
}

export const ReportsView = ({
  t,
  onBack,
  embedded = false,
  initialInterval = 'daily' as ReportIntervalType,
}: ReportsViewProps) => {
  const safeInitialInterval: ReportIntervalType = initialInterval;
  const initBounds = getBoundsForInterval(safeInitialInterval);
  const [interval, setInterval] = useState<ReportIntervalType>(safeInitialInterval);
  const [fromDate, setFromDate] = useState<string>(initBounds.from);
  const [toDate, setToDate] = useState<string>(initBounds.to);
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<ReportTypeFilter>('all');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const tenant = getActiveTenant();
  const activeUser = getActiveUser();
  const isStaffLeader = activeUser?.role === 'admin' || activeUser?.role === 'supervisor';
  const settings = getAppSettings();
  const brand = resolveCompanyBrand(tenant, settings);
  const staffUsers = getStaffUsers();

  useEffect(() => {
    if (!isStaffLeader) return;
    apiListUsers()
      .then((res) => {
        if (res.users && res.users.length > 0) {
          setStaffUsersLocal(res.users);
        }
      })
      .catch(() => {});
  }, [isStaffLeader]);

  useEffect(() => {
    const bounds = getBoundsForInterval(safeInitialInterval);
    setInterval(safeInitialInterval);
    setFromDate(bounds.from);
    setToDate(bounds.to);
  }, [safeInitialInterval]);

  const handleSelectInterval = (next: ReportIntervalType) => {
    setInterval(next);
    if (next !== 'custom') {
      const bounds = getBoundsForInterval(next);
      setFromDate(bounds.from);
      setToDate(bounds.to);
    }
  };

  const { startMs, endMs } = parseDateBounds(fromDate, toDate);
  const report = computePeriodReportData({
    startMs,
    endMs,
    interval,
    staffUserId: staffFilter,
    typeFilter,
  });

  const selectedStaffObj = isStaffLeader ? staffUsers.find((u) => u.id === staffFilter) : activeUser;
  const staffFilterLabel = !isStaffLeader
    ? `${activeUser?.displayName || 'My Account'} (Personal)`
    : selectedStaffObj
    ? `${selectedStaffObj.displayName} (@${selectedStaffObj.username})`
    : 'All Staff Members';

  const reportTitle =
    interval === 'daily'
      ? `Daily Business Report (${fromDate})`
      : interval === 'weekly'
      ? `Weekly Business Report (${fromDate} to ${toDate})`
      : interval === 'monthly'
      ? `Monthly Business Report (${fromDate} to ${toDate})`
      : `Custom Period Report (${fromDate} to ${toDate})`;

  const handleExportPdf = () => {
    generatePeriodReportPdf({
      reportTitle,
      interval,
      startMs,
      endMs,
      staffUserId: staffFilter,
      staffFilterLabel,
      typeFilter,
    });
    setExportNotice(`${brand.businessName} PDF Report downloaded!`);
    setTimeout(() => setExportNotice(null), 3500);
  };

  const handleExportCsv = () => {
    exportPeriodReportCsv({
      reportTitle,
      interval,
      startMs,
      endMs,
      staffUserId: staffFilter,
      typeFilter,
    });
    setExportNotice(`${brand.businessName} CSV Report downloaded!`);
    setTimeout(() => setExportNotice(null), 3500);
  };

  const isProfitable = report.netProfitCents >= 0;

  return (
    <div className={`space-y-4 ${embedded ? '' : 'pb-12'}`} id="reports-view-container">
      {/* Header Bar */}
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                title="Back"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div>
              <h2 className="text-base font-black text-slate-900 flex items-center gap-1.5">
                <FileBarChart2 className="w-5 h-5 text-indigo-600" />
                <span>{t.reports} & Analytics</span>
              </h2>
              <p className="text-[11px] text-slate-500 font-medium">
                Compile date-interval workspace reports with company letterhead (PDF / CSV)
              </p>
            </div>
          </div>
        </div>
      )}

      {exportNotice && (
        <div className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-md">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{exportNotice}</span>
        </div>
      )}

      {/* Company Letterhead Preview Card */}
      <div
        className="bg-white p-3.5 rounded-3xl border-2 border-indigo-100 shadow-2xs flex items-center gap-3"
        id="reports-letterhead-preview"
      >
        {getBrandLogoDisplaySrc(tenant, settings) ? (
          <img
            src={getBrandLogoDisplaySrc(tenant, settings) || ''}
            alt={brand.businessName}
            className="w-12 h-12 rounded-2xl object-contain border border-slate-200 bg-white p-1 shrink-0"
          />
        ) : (
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-black text-slate-900 uppercase truncate">
              {brand.businessName}
            </h3>
            {brand.workspaceCode && (
              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded border border-indigo-200">
                {brand.workspaceCode}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 mt-0.5">
            {(brand.address || brand.city) && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" />
                {[brand.address, brand.city].filter(Boolean).join(', ')}
              </span>
            )}
            {brand.phone && (
              <span className="inline-flex items-center gap-1">
                <Phone className="w-3 h-3 text-slate-400" />
                {brand.phone}
              </span>
            )}
            {brand.email && (
              <span className="inline-flex items-center gap-1">
                <Mail className="w-3 h-3 text-slate-400" />
                {brand.email}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Controls: Interval Tabs + Date Pickers + Staff & Type Filters */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="reports-filter-card">
        <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-2xl border border-slate-200">
          {(['daily', 'weekly', 'monthly', 'custom'] as ReportIntervalType[]).map((mode) => (
            <button
              key={mode}
              type="button"
              id={`report-interval-${mode}`}
              onClick={() => handleSelectInterval(mode)}
              className={`py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                interval === mode
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
              <Calendar className="w-3 h-3 text-indigo-600" /> From Date
            </label>
            <input
              type="date"
              id="report-from-date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setInterval('custom');
              }}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
              <Calendar className="w-3 h-3 text-indigo-600" /> To Date
            </label>
            <input
              type="date"
              id="report-to-date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setInterval('custom');
              }}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {isStaffLeader ? (
            <div>
              <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
                <Users className="w-3 h-3 text-indigo-600" /> Staff Member
              </label>
              <select
                id="report-staff-filter"
                value={staffFilter}
                onChange={(e) => setStaffFilter(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
              >
                <option value="all">All Staff Members ({staffUsers.length})</option>
                {staffUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} (@{u.username} • {u.role.replace('_', ' ')})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="px-3 py-2 bg-indigo-50 border border-indigo-200 rounded-xl flex items-center gap-2 text-xs font-bold text-indigo-950">
              <Users className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span className="truncate">Scope: {activeUser?.displayName} (My Sales & Expenses)</span>
            </div>
          )}

          <div>
            <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
              <Layers className="w-3 h-3 text-indigo-600" /> Transaction Type
            </label>
            <select
              id="report-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as ReportTypeFilter)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
            >
              <option value="all">All Records (Sales, Repayments & Expenses)</option>
              <option value="sale">Collected Sales Only (Cash & EcoCash)</option>
              <option value="credit">Credit Sales Only (Debtors)</option>
              <option value="expense">Expenses Only</option>
            </select>
          </div>
        </div>

        {/* Export Actions: PDF & CSV */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            id="report-export-pdf-btn"
            onClick={handleExportPdf}
            className="py-3 px-4 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm border-b-2 border-indigo-800"
          >
            <FileText className="w-4 h-4" />
            <span>{t.downloadPdf}</span>
          </button>

          <button
            type="button"
            id="report-export-csv-btn"
            onClick={handleExportCsv}
            className="py-3 px-4 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm border-b-2 border-emerald-800"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Download CSV</span>
          </button>
        </div>
      </div>

      {/* Live Financial Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" id="reports-kpi-grid">
        <div className="bg-white p-3.5 rounded-2xl border border-emerald-200 shadow-2xs">
          <span className="text-[10px] font-black uppercase text-emerald-700 block">
            Collected Sales
          </span>
          <span className="text-lg font-black font-mono text-emerald-700">
            {formatUsd(report.collectedSalesCents)}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            Cash {formatUsd(report.cashSalesCents)} • Eco {formatUsd(report.ecocashSalesCents)}
          </span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-rose-200 shadow-2xs">
          <span className="text-[10px] font-black uppercase text-rose-700 block">
            Expenses
          </span>
          <span className="text-lg font-black font-mono text-rose-700">
            {formatUsd(report.totalExpensesCents)}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            {report.expenseByCategory.length} categories
          </span>
        </div>

        <div
          className={`bg-white p-3.5 rounded-2xl border shadow-2xs ${
            isProfitable ? 'border-indigo-200' : 'border-rose-300'
          }`}
        >
          <span className="text-[10px] font-black uppercase text-indigo-700 flex items-center gap-1">
            {isProfitable ? (
              <TrendingUp className="w-3 h-3 text-indigo-600" />
            ) : (
              <TrendingDown className="w-3 h-3 text-rose-600" />
            )}
            {isProfitable ? 'Net Profit' : 'Net Loss'}
          </span>
          <span
            className={`text-lg font-black font-mono ${
              isProfitable ? 'text-indigo-700' : 'text-rose-700'
            }`}
          >
            {report.netProfitCents < 0 ? '-' : ''}
            {formatUsd(Math.abs(report.netProfitCents))}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            {report.activeCount} active records
          </span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-amber-200 shadow-2xs">
          <span className="text-[10px] font-black uppercase text-amber-800 block">
            Credit Issued
          </span>
          <span className="text-lg font-black font-mono text-amber-800">
            {formatUsd(report.creditSalesCents)}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            Repaid: {formatUsd(report.debtRepaymentsCents)}
          </span>
        </div>
      </div>

      {/* Interval Buckets Table */}
      {report.intervalBuckets.length > 0 && (
        <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-2.5">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-700">
            Interval Breakdown ({report.intervalBuckets.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 font-bold">
                  <th className="py-1.5 pr-2">Period</th>
                  <th className="py-1.5 px-2 text-right">Count</th>
                  <th className="py-1.5 px-2 text-right">Collected</th>
                  <th className="py-1.5 px-2 text-right">Expenses</th>
                  <th className="py-1.5 pl-2 text-right">Net</th>
                </tr>
              </thead>
              <tbody>
                {report.intervalBuckets.map((b) => (
                  <tr key={b.label} className="border-b border-slate-100 last:border-b-0">
                    <td className="py-2 pr-2 font-bold text-slate-800">{b.label}</td>
                    <td className="py-2 px-2 text-right font-mono text-slate-600">{b.txCount}</td>
                    <td className="py-2 px-2 text-right font-mono font-bold text-emerald-700">
                      {formatUsd(b.collectedCents)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-rose-700">
                      {formatUsd(b.expenseCents)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono font-black text-slate-900">
                      {b.netCents < 0 ? '-' : ''}
                      {formatUsd(Math.abs(b.netCents))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Staff Breakdown Table */}
      {report.staffBreakdown.length > 0 && (
        <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-2.5">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-indigo-600" />
            <span>Staff Performance Summary ({report.staffBreakdown.length})</span>
          </h3>
          <div className="space-y-2">
            {report.staffBreakdown.map((s) => (
              <div
                key={s.userId}
                className="p-2.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900 block">{s.name}</span>
                  <span className="text-[11px] text-slate-500">
                    {s.txCount} record{s.txCount !== 1 ? 's' : ''}
                    {s.creditCents > 0 ? ` • Credit: ${formatUsd(s.creditCents)}` : ''}
                    {s.expenseCents > 0 ? ` • Expenses: ${formatUsd(s.expenseCents)}` : ''}
                  </span>
                </div>
                <span className="font-mono font-black text-emerald-700 text-sm">
                  {formatUsd(s.collectedCents)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Itemized Ledger Preview */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-700">
            Matching Ledger Entries ({report.entries.length})
          </h3>
          {report.entries.length > 0 && (
            <button
              type="button"
              onClick={handleExportPdf}
              className="text-[11px] font-bold text-indigo-600 hover:underline flex items-center gap-1"
            >
              <Download className="w-3 h-3" /> Export PDF
            </button>
          )}
        </div>

        {report.entries.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">
            No transactions recorded for this date interval and filter.
          </p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {report.entries.slice(0, 100).map((entry) => (
              <div
                key={entry.id}
                className={`p-2.5 rounded-2xl border text-xs flex items-center justify-between gap-2 ${
                  entry.status === 'REVERSED'
                    ? 'bg-slate-50 border-slate-200 opacity-60'
                    : 'bg-slate-50/70 border-slate-200'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase ${
                        entry.entryType === 'EXPENSE'
                          ? 'bg-rose-100 text-rose-800'
                          : entry.entryType === 'CREDIT SALE'
                          ? 'bg-amber-100 text-amber-900'
                          : entry.entryType === 'DEBT REPAYMENT'
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {entry.entryType}
                    </span>
                    <span className="font-bold text-slate-800 truncate">{entry.staffName}</span>
                    <span className="text-[10px] text-slate-400">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 truncate mt-0.5">
                    {entry.description || entry.paymentOrCategory}
                    {entry.customerName ? ` • ${entry.customerName}` : ''}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <span className="font-mono font-black text-slate-900">
                    {entry.status === 'REVERSED' ? 'VOID' : formatUsd(entry.amountUsd)}
                  </span>
                  <span className="text-[10px] text-slate-400 block">
                    {entry.paymentOrCategory}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
