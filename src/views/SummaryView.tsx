/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Weekly / Monthly Summary Screen
 * "Am I actually making money?"
 * High-clarity view with totals, daily net profit chart, and expense category breakdown.
 */

import React, { useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Users,
  PieChart,
  Calendar,
  Layers,
  ArrowDownLeft,
  ArrowUpRight,
} from 'lucide-react';
import {
  Transaction,
  ExpenseCategory,
  EXPENSE_CATEGORIES,
} from '../types';
import {
  getAllTransactions,
  getAllDebtors,
} from '../db/storage';
import {
  formatUsd,
  getStartOfWeek,
  getStartOfMonth,
  getDaysAgo,
} from '../utils/formatters';
import { SummaryChart } from '../components/SummaryChart';
import { Translations } from '../i18n/translations';

type RangeOption = 'this_week' | 'this_month' | 'last_7' | 'last_30';

interface SummaryViewProps {
  t: Translations;
}

export const SummaryView: React.FC<SummaryViewProps> = ({ t }) => {
  const [selectedRange, setSelectedRange] = useState<RangeOption>('last_7');

  const allTransactions = getAllTransactions();
  const debtorsList = getAllDebtors();
  const totalOutstandingCreditCents = debtorsList.reduce(
    (acc, d) => acc + Math.max(0, d.balanceCents),
    0
  );

  // Determine timestamp start for selected range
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

  const filteredTx = allTransactions.filter((tx) => tx.createdAt >= startMs);

  const totalSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const totalExpensesCents = filteredTx
    .filter((tx) => tx.type === 'expense')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const netProfitCents = totalSalesCents - totalExpensesCents;
  const isProfitable = netProfitCents >= 0;

  // Breakdown by Expense Category
  const expenseCategoryBreakdown = EXPENSE_CATEGORIES.map((cat) => {
    const sumCents = filteredTx
      .filter((tx) => tx.type === 'expense' && tx.category === cat)
      .reduce((acc, tx) => acc + tx.amountUsd, 0);
    const count = filteredTx.filter((tx) => tx.type === 'expense' && tx.category === cat).length;
    return { category: cat, sumCents, count };
  }).filter((item) => item.sumCents > 0);

  // Sales Payment Method Breakdown
  const cashSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'cash')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const ecocashSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'ecocash')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  const creditSalesCents = filteredTx
    .filter((tx) => tx.type === 'sale' && tx.paymentMethod === 'credit')
    .reduce((acc, tx) => acc + tx.amountUsd, 0);

  return (
    <div className="space-y-4 pb-12" id="summary-view-container">
      {/* Date Range Selector Buttons */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-2xl border border-slate-200" id="range-filter-buttons">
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

      {/* Main Net Profit Banner */}
      <div
        className={`p-5 rounded-3xl text-white shadow-lg space-y-4 border ${
          isProfitable
            ? 'bg-indigo-700 border-indigo-600'
            : 'bg-slate-900 border-slate-800'
        }`}
        id="profitability-banner"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-black uppercase tracking-widest text-indigo-100">
            Net Profit for Selected Period
          </span>
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${
              isProfitable
                ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/40'
                : 'bg-rose-500/30 text-rose-200 border border-rose-400/40'
            }`}
          >
            {isProfitable ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
            {isProfitable ? 'Making Money' : 'Operating at a Loss'}
          </span>
        </div>

        <div className="text-4xl sm:text-5xl font-black font-mono tracking-tight text-white">
          {formatUsd(netProfitCents)}
        </div>

        {/* Breakdown Row */}
        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/15 text-center">
          <div className="p-2 rounded-2xl bg-white/10">
            <span className="text-[10px] uppercase font-black text-emerald-300 block">
              Total Sales
            </span>
            <span className="text-sm sm:text-base font-bold font-mono text-white">
              +{formatUsd(totalSalesCents)}
            </span>
          </div>

          <div className="p-2 rounded-2xl bg-white/10">
            <span className="text-[10px] uppercase font-black text-rose-300 block">
              Expenses
            </span>
            <span className="text-sm sm:text-base font-bold font-mono text-white">
              -{formatUsd(totalExpensesCents)}
            </span>
          </div>

          <div className="p-2 rounded-2xl bg-white/10">
            <span className="text-[10px] uppercase font-black text-amber-300 block">
              Credit Owed
            </span>
            <span className="text-sm sm:text-base font-bold font-mono text-white">
              {formatUsd(totalOutstandingCreditCents)}
            </span>
          </div>
        </div>
      </div>

      {/* Daily Net Profit Bar Visualization */}
      <SummaryChart transactions={allTransactions} daysCount={daysCount} />

      {/* Payment Methods Split */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
          <DollarSign className="w-4 h-4 text-slate-500" />
          Sales by Payment Method
        </h3>

        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
            <span className="font-bold text-emerald-950 block">Cash (USD)</span>
            <span className="text-base font-black font-mono text-emerald-800">
              {formatUsd(cashSalesCents)}
            </span>
            <span className="text-[10px] text-emerald-600 block mt-0.5">
              {totalSalesCents > 0
                ? `${Math.round((cashSalesCents / totalSalesCents) * 100)}% of sales`
                : '0%'}
            </span>
          </div>

          <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl">
            <span className="font-bold text-blue-950 block">EcoCash</span>
            <span className="text-base font-black font-mono text-blue-800">
              {formatUsd(ecocashSalesCents)}
            </span>
            <span className="text-[10px] text-blue-600 block mt-0.5">
              {totalSalesCents > 0
                ? `${Math.round((ecocashSalesCents / totalSalesCents) * 100)}% of sales`
                : '0%'}
            </span>
          </div>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
            <span className="font-bold text-amber-950 block">On Credit</span>
            <span className="text-base font-black font-mono text-amber-800">
              {formatUsd(creditSalesCents)}
            </span>
            <span className="text-[10px] text-amber-600 block mt-0.5">
              {totalSalesCents > 0
                ? `${Math.round((creditSalesCents / totalSalesCents) * 100)}% of sales`
                : '0%'}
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
                    <span className="font-mono">{formatUsd(item.sumCents)} ({percent}%)</span>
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
  );
};
