/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Lightweight, zero-dependency high-performance SVG Bar Chart
 * Visualizes daily net profits / losses for low-spec Android devices.
 */

import React, { useState } from 'react';
import { Transaction } from '../types';
import { getAllDebtorPayments } from '../db/storage';
import { formatUsd, formatShortDate } from '../utils/formatters';

interface DailySummary {
  dateStr: string;
  timestamp: number;
  salesCents: number;
  expensesCents: number;
  netCents: number;
}

interface SummaryChartProps {
  transactions: Transaction[];
  daysCount?: number; // e.g. 7 or 30
}

export const SummaryChart: React.FC<SummaryChartProps> = ({
  transactions,
  daysCount = 7,
}) => {
  const [selectedDay, setSelectedDay] = useState<DailySummary | null>(null);

  // Group transactions by calendar day for the past `daysCount` days
  const now = new Date();
  const dailyData: DailySummary[] = [];
  const allDebtorPayments = getAllDebtorPayments();

  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    const dayStart = d.getTime();
    const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;

    const dayTx = transactions.filter(
      (t) => !t.isReversed && t.createdAt >= dayStart && t.createdAt <= dayEnd
    );
    const dayRepayments = allDebtorPayments.filter((p) => p.createdAt >= dayStart && p.createdAt <= dayEnd);

    const directSalesCents = dayTx
      .filter((t) => t.type === 'sale' && t.paymentMethod !== 'credit')
      .reduce((acc, t) => acc + t.amountUsd, 0);

    const repaymentsCents = dayRepayments.reduce((acc, p) => acc + p.amountUsd, 0);
    const salesCents = directSalesCents + repaymentsCents;

    const expensesCents = dayTx
      .filter((t) => t.type === 'expense')
      .reduce((acc, t) => acc + t.amountUsd, 0);
    const netCents = salesCents - expensesCents;

    dailyData.push({
      dateStr: formatShortDate(dayStart),
      timestamp: dayStart,
      salesCents,
      expensesCents,
      netCents,
    });
  }

  // Find max absolute value for scaling
  const maxVal = Math.max(
    ...dailyData.map((d) => Math.max(d.salesCents, d.expensesCents, Math.abs(d.netCents))),
    500 // minimum scale of $5.00
  );

  const chartHeight = 140;

  return (
    <div className="w-full bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3" id="summary-chart-card">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
          Daily Net Profit ({daysCount} Days)
        </h3>
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <span className="flex items-center gap-1 text-emerald-700">
            <span className="w-2.5 h-2.5 bg-emerald-500 rounded-sm"></span>
            Profit
          </span>
          <span className="flex items-center gap-1 text-rose-700">
            <span className="w-2.5 h-2.5 bg-rose-500 rounded-sm"></span>
            Loss
          </span>
        </div>
      </div>

      {/* Selected Day Tooltip */}
      {selectedDay && (
        <div className="p-2.5 bg-slate-900 text-white rounded-xl text-xs flex items-center justify-between animate-in fade-in duration-100">
          <div>
            <span className="font-bold">{selectedDay.dateStr}</span>:
            <span className="text-emerald-400 ml-2">Sales: {formatUsd(selectedDay.salesCents)}</span>
            <span className="text-rose-400 ml-2">Exp: {formatUsd(selectedDay.expensesCents)}</span>
          </div>
          <div className="font-mono font-bold">
            Net: {formatUsd(selectedDay.netCents)}
          </div>
        </div>
      )}

      {/* SVG Bar Visualization */}
      <div className="h-36 flex items-end gap-1 sm:gap-2 pt-4 pb-1 px-1 border-b border-slate-200">
        {dailyData.map((day) => {
          const heightPercent = Math.min(Math.max((Math.abs(day.netCents) / maxVal) * 100, 6), 100);
          const isProfit = day.netCents >= 0;
          const isSelected = selectedDay?.timestamp === day.timestamp;

          return (
            <div
              key={day.timestamp}
              onClick={() => setSelectedDay(day)}
              className="flex-1 h-full flex flex-col justify-end items-center group cursor-pointer"
            >
              {/* Bar */}
              <div
                style={{ height: `${heightPercent}%` }}
                className={`w-full max-w-[28px] rounded-t-md transition-all ${
                  isProfit
                    ? isSelected
                      ? 'bg-emerald-700 ring-2 ring-emerald-400'
                      : 'bg-emerald-500 hover:bg-emerald-600'
                    : isSelected
                    ? 'bg-rose-700 ring-2 ring-rose-400'
                    : 'bg-rose-500 hover:bg-rose-600'
                }`}
              />
            </div>
          );
        })}
      </div>

      {/* X-Axis Date Labels */}
      <div className="flex justify-between text-[10px] font-semibold text-slate-500 px-1">
        {dailyData.map((day, idx) => (
          <span
            key={day.timestamp}
            className={`text-center flex-1 truncate ${
              daysCount > 7 && idx % 3 !== 0 ? 'hidden sm:inline' : ''
            }`}
          >
            {day.dateStr}
          </span>
        ))}
      </div>
    </div>
  );
};
