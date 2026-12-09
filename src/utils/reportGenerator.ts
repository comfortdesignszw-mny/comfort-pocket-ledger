/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Commercial A4 PDF Report & Ledger Export Generator
 * Carries Company Letterhead (Logo, Business Name, Phone, Email, Address)
 * across Daily, Weekly, Monthly, Custom Interval Reports, Full Ledger Backups, and Debtor Statements.
 */

import { jsPDF } from 'jspdf';
import type { DebtorWithBalance } from '../types';
import {
  computePeriodReportData,
  getActiveTenant,
  getActiveUser,
  getAllDebtors,
  getAllTransactions,
  getAppSettings,
  getDebtorById,
  getDebtorHistory,
  ReportIntervalType,
  ReportTypeFilter,
} from '../db/storage';
import { formatUsd } from './formatters';
import {
  drawA4CompanyLetterhead,
  drawA4PageFooter,
  resolveCompanyBrand,
} from './pdfLetterhead';

function applyFootersToAllPages(pdf: jsPDF, brand: ReturnType<typeof resolveCompanyBrand>) {
  const totalPages = pdf.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i);
    drawA4PageFooter(pdf, brand, i, totalPages);
  }
}

export function generatePeriodReportPdf(params: {
  reportTitle: string;
  interval: ReportIntervalType;
  startMs: number;
  endMs: number;
  staffUserId?: string;
  staffFilterLabel?: string;
  typeFilter?: ReportTypeFilter;
}): void {
  const tenant = getActiveTenant();
  const activeUser = getActiveUser();
  const settings = getAppSettings();
  const brand = resolveCompanyBrand(tenant, settings);
  const report = computePeriodReportData(params);

  const startStr = new Date(params.startMs).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const endStr = new Date(params.endMs).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const accent: [number, number, number] = [79, 70, 229];

  let y = drawA4CompanyLetterhead(pdf, {
    brand,
    docBadgeTitle: `${params.interval.toUpperCase()} REPORT`,
    docBadgeSub: startStr === endStr ? startStr : `${startStr} - ${endStr}`,
    statusText: `${report.activeCount} Active Record(s)`,
    accentRgb: accent,
  });

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > 274) {
      pdf.addPage();
      y = 18;
    }
  };

  // Report Meta Line
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(15, 23, 42);
  pdf.text(params.reportTitle, 16, y);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(100, 116, 139);
  const metaRight = `Compiled by: ${activeUser?.displayName || settings.ownerName || 'Manager'} (${(
    activeUser?.role || 'admin'
  ).toUpperCase()})`;
  pdf.text(metaRight, pageW - 16, y, { align: 'right' });
  y += 4.5;

  const filterMeta = `Staff Scope: ${params.staffFilterLabel || 'All Staff'}   •   Generated: ${new Date().toLocaleString()}`;
  pdf.text(filterMeta, 16, y);
  y += 7;

  // KPI Grid (4 boxes row 1, 3 boxes row 2)
  const kpiCards = [
    { label: 'COLLECTED SALES', value: formatUsd(report.collectedSalesCents), rgb: [16, 185, 129] as [number, number, number] },
    { label: 'TOTAL EXPENSES', value: formatUsd(report.totalExpensesCents), rgb: [225, 29, 72] as [number, number, number] },
    {
      label: report.netProfitCents >= 0 ? 'NET PROFIT' : 'NET LOSS',
      value: `${report.netProfitCents < 0 ? '-' : ''}${formatUsd(Math.abs(report.netProfitCents))}`,
      rgb: (report.netProfitCents >= 0 ? [79, 70, 229] : [225, 29, 72]) as [number, number, number],
    },
    { label: 'CREDIT ISSUED', value: formatUsd(report.creditSalesCents), rgb: [217, 119, 6] as [number, number, number] },
  ];

  const cardW = (pageW - 32 - 9) / 4;
  kpiCards.forEach((card, idx) => {
    const x = 16 + idx * (cardW + 3);
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(x, y, cardW, 17, 2, 2, 'FD');

    pdf.setFillColor(card.rgb[0], card.rgb[1], card.rgb[2]);
    pdf.rect(x, y, cardW, 1.8, 'F');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(card.label, x + 3, y + 6.5);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(card.rgb[0], card.rgb[1], card.rgb[2]);
    pdf.text(card.value, x + 3, y + 13.5);
  });
  y += 20;

  // Payment Channels Breakdown Bar
  pdf.setFillColor(238, 242, 255);
  pdf.roundedRect(16, y, pageW - 32, 9, 1.5, 1.5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(49, 46, 129);
  pdf.text(
    `Cash Sales: ${formatUsd(report.cashSalesCents)}    |    EcoCash: ${formatUsd(
      report.ecocashSalesCents
    )}    |    Debt Repayments Collected: ${formatUsd(report.debtRepaymentsCents)}`,
    pageW / 2,
    y + 5.8,
    { align: 'center' }
  );
  y += 14;

  // Interval Breakdown Table
  if (report.intervalBuckets.length > 0) {
    ensureSpace(22);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('INTERVAL BREAKDOWN', 16, y);
    y += 3;

    pdf.setFillColor(241, 245, 249);
    pdf.rect(16, y, pageW - 32, 7, 'F');
    pdf.setFontSize(7.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text('PERIOD', 18, y + 4.8);
    pdf.text('COUNT', 82, y + 4.8, { align: 'right' });
    pdf.text('COLLECTED', 114, y + 4.8, { align: 'right' });
    pdf.text('CREDIT', 142, y + 4.8, { align: 'right' });
    pdf.text('EXPENSES', 168, y + 4.8, { align: 'right' });
    pdf.text('NET', pageW - 18, y + 4.8, { align: 'right' });
    y += 9;

    report.intervalBuckets.forEach((b) => {
      ensureSpace(7);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(15, 23, 42);
      pdf.text(b.label, 18, y + 2.5);
      pdf.text(String(b.txCount), 82, y + 2.5, { align: 'right' });
      pdf.text(formatUsd(b.collectedCents), 114, y + 2.5, { align: 'right' });
      pdf.text(formatUsd(b.creditCents), 142, y + 2.5, { align: 'right' });
      pdf.text(formatUsd(b.expenseCents), 168, y + 2.5, { align: 'right' });
      pdf.setFont('helvetica', 'bold');
      pdf.text(
        `${b.netCents < 0 ? '-' : ''}${formatUsd(Math.abs(b.netCents))}`,
        pageW - 18,
        y + 2.5,
        { align: 'right' }
      );
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.2);
      pdf.line(16, y + 4.5, pageW - 16, y + 4.5);
      y += 6;
    });
    y += 4;
  }

  // Per-Staff Breakdown (Admin & Supervisor)
  if (report.staffBreakdown.length > 0 && activeUser?.role !== 'sales_rep') {
    ensureSpace(22);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('STAFF PERFORMANCE SUMMARY', 16, y);
    y += 3;

    pdf.setFillColor(241, 245, 249);
    pdf.rect(16, y, pageW - 32, 7, 'F');
    pdf.setFontSize(7.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text('STAFF MEMBER', 18, y + 4.8);
    pdf.text('RECORDS', 100, y + 4.8, { align: 'right' });
    pdf.text('COLLECTED', 134, y + 4.8, { align: 'right' });
    pdf.text('CREDIT', 164, y + 4.8, { align: 'right' });
    pdf.text('EXPENSES', pageW - 18, y + 4.8, { align: 'right' });
    y += 9;

    report.staffBreakdown.forEach((s) => {
      ensureSpace(7);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(15, 23, 42);
      pdf.text(s.name, 18, y + 2.5);
      pdf.setFont('helvetica', 'normal');
      pdf.text(String(s.txCount), 100, y + 2.5, { align: 'right' });
      pdf.text(formatUsd(s.collectedCents), 134, y + 2.5, { align: 'right' });
      pdf.text(formatUsd(s.creditCents), 164, y + 2.5, { align: 'right' });
      pdf.text(formatUsd(s.expenseCents), pageW - 18, y + 2.5, { align: 'right' });
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.2);
      pdf.line(16, y + 4.5, pageW - 16, y + 4.5);
      y += 6;
    });
    y += 4;
  }

  // Expense Categories if present
  if (report.expenseByCategory.length > 0) {
    ensureSpace(18);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('EXPENSES BY CATEGORY', 16, y);
    y += 4;
    const catLine = report.expenseByCategory
      .map((c) => `${c.category}: ${formatUsd(c.amountCents)}`)
      .join('   •   ');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    const wrappedCat = pdf.splitTextToSize(catLine, pageW - 32);
    pdf.text(wrappedCat, 16, y);
    y += wrappedCat.length * 4 + 4;
  }

  // Itemized Ledger Table
  ensureSpace(22);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`ITEMIZED LEDGER (${report.entries.length} Entries)`, 16, y);
  y += 3;

  const drawLedgerHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(16, y, pageW - 32, 7, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(51, 65, 85);
    pdf.text('DATE / TIME', 18, y + 4.8);
    pdf.text('TYPE / STAFF', 50, y + 4.8);
    pdf.text('DESCRIPTION & CUSTOMER', 92, y + 4.8);
    pdf.text('CHANNEL', 156, y + 4.8);
    pdf.text('AMOUNT', pageW - 18, y + 4.8, { align: 'right' });
    y += 9;
  };

  if (report.entries.length === 0) {
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text('No transactions recorded in this selected interval.', 16, y + 6);
  } else {
    drawLedgerHeader();
    report.entries.forEach((e) => {
      const descText = [e.description, e.customerName ? `Customer: ${e.customerName}` : '']
        .filter(Boolean)
        .join(' — ') || e.entryType;
      const wrappedDesc = pdf.splitTextToSize(descText, 60);
      const rowH = Math.max(wrappedDesc.length * 3.6 + 2.5, 7);

      if (y + rowH > 274) {
        pdf.addPage();
        y = 18;
        drawLedgerHeader();
      }

      const d = new Date(e.createdAt);
      const dateShort = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      const timeShort = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.4);
      pdf.setTextColor(71, 85, 105);
      pdf.text(`${dateShort} ${timeShort}`, 18, y + 2.5);

      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(
        e.status === 'REVERSED'
          ? 148
          : e.entryType === 'EXPENSE'
          ? 225
          : e.entryType === 'CREDIT SALE'
          ? 217
          : 15,
        e.status === 'REVERSED'
          ? 163
          : e.entryType === 'EXPENSE'
          ? 29
          : e.entryType === 'CREDIT SALE'
          ? 119
          : 23,
        e.status === 'REVERSED'
          ? 184
          : e.entryType === 'EXPENSE'
          ? 72
          : e.entryType === 'CREDIT SALE'
          ? 6
          : 42
      );
      pdf.text(e.entryType, 50, y + 2.5);
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(100, 116, 139);
      pdf.text(e.staffName.slice(0, 18), 50, y + 5.8);

      pdf.setTextColor(15, 23, 42);
      pdf.text(wrappedDesc, 92, y + 2.5);

      pdf.setTextColor(71, 85, 105);
      pdf.text(e.paymentOrCategory.slice(0, 14), 156, y + 2.5);

      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(15, 23, 42);
      pdf.text(
        e.status === 'REVERSED' ? 'VOID' : formatUsd(e.amountUsd),
        pageW - 18,
        y + 2.5,
        { align: 'right' }
      );

      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.18);
      pdf.line(16, y + rowH - 1, pageW - 16, y + rowH - 1);
      y += rowH;
    });
  }

  applyFootersToAllPages(pdf, brand);
  const slug = brand.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const startIso = new Date(params.startMs).toISOString().split('T')[0];
  const endIso = new Date(params.endMs).toISOString().split('T')[0];
  pdf.save(`${slug}_${params.interval}_report_${startIso}_to_${endIso}.pdf`);
}

export function generateDailyReportPdf(targetTimestamp?: number, filterUserId?: string): void {
  const target = targetTimestamp ? new Date(targetTimestamp) : new Date();
  target.setHours(0, 0, 0, 0);
  const startMs = target.getTime();
  const endMs = startMs + 24 * 60 * 60 * 1000 - 1;
  const dateLabel = target.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  generatePeriodReportPdf({
    reportTitle: `Daily Sales & Expense Log (${dateLabel})`,
    interval: 'daily',
    startMs,
    endMs,
    staffUserId: filterUserId || 'all',
    staffFilterLabel: filterUserId ? 'Selected Staff' : 'Workspace Staff',
  });
}

export function generateFullLedgerPdf(): void {
  const txs = getAllTransactions();
  if (txs.length === 0) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    generatePeriodReportPdf({
      reportTitle: 'Full Ledger Archive',
      interval: 'custom',
      startMs: today.getTime(),
      endMs: Date.now(),
      staffUserId: 'all',
      staffFilterLabel: 'All Staff',
    });
    return;
  }

  const minTs = txs.reduce((m, t) => Math.min(m, t.createdAt), txs[0].createdAt);
  generatePeriodReportPdf({
    reportTitle: 'Complete Business Ledger Archive',
    interval: 'monthly',
    startMs: minTs,
    endMs: Date.now(),
    staffUserId: 'all',
    staffFilterLabel: 'All Staff',
  });
}

export function generateDebtorsSummaryPdf(): void {
  const tenant = getActiveTenant();
  const settings = getAppSettings();
  const brand = resolveCompanyBrand(tenant, settings);
  const debtors = getAllDebtors();

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;

  let y = drawA4CompanyLetterhead(pdf, {
    brand,
    docBadgeTitle: 'CUSTOMERS LEDGER',
    docBadgeSub: `${debtors.length} Customers`,
    statusText: new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    accentRgb: [217, 119, 6],
  });

  const totalOutstanding = debtors.reduce((acc, d) => acc + Math.max(0, d.balanceCents), 0);
  const totalExtended = debtors.reduce((acc, d) => acc + d.totalCreditCents, 0);
  const totalRepaid = debtors.reduce((acc, d) => acc + d.totalPaidCents, 0);

  pdf.setFillColor(254, 243, 199);
  pdf.roundedRect(16, y, pageW - 32, 13, 2, 2, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(146, 64, 14);
  pdf.text(
    `Total Credit Issued: ${formatUsd(totalExtended)}    |    Total Repaid: ${formatUsd(
      totalRepaid
    )}    |    Outstanding Owed: ${formatUsd(totalOutstanding)}`,
    pageW / 2,
    y + 8,
    { align: 'center' }
  );
  y += 18;

  const drawHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(16, y, pageW - 32, 7.5, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(51, 65, 85);
    pdf.text('CUSTOMER NAME', 18, y + 5);
    pdf.text('PHONE / WHATSAPP', 68, y + 5);
    pdf.text('EXPECTED REPAY', 110, y + 5);
    pdf.text('CREDIT TAKEN', 146, y + 5, { align: 'right' });
    pdf.text('REPAID', 168, y + 5, { align: 'right' });
    pdf.text('BALANCE DUE', pageW - 18, y + 5, { align: 'right' });
    y += 10;
  };

  drawHeader();

  debtors.forEach((d: DebtorWithBalance) => {
    if (y > 272) {
      pdf.addPage();
      y = 18;
      drawHeader();
    }
    const dueStr = d.expectedRepaymentDate
      ? new Date(d.expectedRepaymentDate).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : '—';

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(15, 23, 42);
    pdf.text(d.name.slice(0, 26), 18, y);

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(71, 85, 105);
    pdf.text((d.phoneNumber || '—').slice(0, 18), 68, y);
    pdf.text(dueStr, 110, y);
    pdf.text(formatUsd(d.totalCreditCents), 146, y, { align: 'right' });
    pdf.text(formatUsd(d.totalPaidCents), 168, y, { align: 'right' });

    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(d.balanceCents > 0 ? 180 : 16, d.balanceCents > 0 ? 83 : 185, d.balanceCents > 0 ? 9 : 129);
    pdf.text(formatUsd(d.balanceCents), pageW - 18, y, { align: 'right' });

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(16, y + 2.5, pageW - 16, y + 2.5);
    y += 7;
  });

  applyFootersToAllPages(pdf, brand);
  const slug = brand.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  pdf.save(`${slug}_customers_ledger_${new Date().toISOString().split('T')[0]}.pdf`);
}

export function generateSingleDebtorStatementPdf(debtorId: string): void {
  const debtor = getDebtorById(debtorId);
  if (!debtor) return;

  const tenant = getActiveTenant();
  const settings = getAppSettings();
  const brand = resolveCompanyBrand(tenant, settings);
  const { combinedHistory } = getDebtorHistory(debtorId);

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;

  let y = drawA4CompanyLetterhead(pdf, {
    brand,
    docBadgeTitle: 'CUSTOMER STATEMENT',
    docBadgeSub: debtor.name,
    statusText: `Balance: ${formatUsd(debtor.balanceCents)}`,
    accentRgb: [217, 119, 6],
  });

  // Customer Details Card
  pdf.setFillColor(248, 250, 252);
  pdf.roundedRect(16, y, pageW - 32, 23, 2, 2, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Customer: ${debtor.name}`, 20, y + 6.5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  if (debtor.phoneNumber) pdf.text(`Phone: ${debtor.phoneNumber}`, 20, y + 12.5);
  if (debtor.expectedRepaymentDate) {
    const dueStr = new Date(debtor.expectedRepaymentDate).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    pdf.text(`Expected Repayment Date: ${dueStr}`, 20, y + 18);
  }

  pdf.setFont('helvetica', 'bold');
  pdf.text(`Credit Issued: ${formatUsd(debtor.totalCreditCents)}`, pageW - 20, y + 6.5, { align: 'right' });
  pdf.text(`Total Repaid: ${formatUsd(debtor.totalPaidCents)}`, pageW - 20, y + 12.5, { align: 'right' });
  pdf.setTextColor(180, 83, 9);
  pdf.text(`Balance Due: ${formatUsd(debtor.balanceCents)}`, pageW - 20, y + 18.5, { align: 'right' });
  y += 28;

  pdf.setFillColor(241, 245, 249);
  pdf.rect(16, y, pageW - 32, 7.5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(51, 65, 85);
  pdf.text('DATE', 18, y + 5);
  pdf.text('EVENT', 54, y + 5);
  pdf.text('DESCRIPTION / NOTES', 90, y + 5);
  pdf.text('AMOUNT', pageW - 18, y + 5, { align: 'right' });
  y += 10;

  combinedHistory.forEach((h) => {
    if (y > 272) {
      pdf.addPage();
      y = 18;
    }
    const dateStr = new Date(h.createdAt).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const isRepay = h.type === 'payment';

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(dateStr, 18, y);

    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(isRepay ? 16 : 217, isRepay ? 185 : 119, isRepay ? 129 : 6);
    pdf.text(isRepay ? 'REPAYMENT' : 'CREDIT SALE', 54, y);

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(15, 23, 42);
    const label = [h.description, h.notes].filter(Boolean).join(' — ');
    pdf.text(pdf.splitTextToSize(label, 72).slice(0, 1), 90, y);

    pdf.setFont('helvetica', 'bold');
    pdf.text(`${isRepay ? '-' : '+'}${formatUsd(h.amountUsd)}`, pageW - 18, y, {
      align: 'right',
    });

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(16, y + 2.5, pageW - 16, y + 2.5);
    y += 7;
  });

  applyFootersToAllPages(pdf, brand);
  const custSlug = debtor.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  pdf.save(`statement_${custSlug}_${new Date().toISOString().split('T')[0]}.pdf`);
}
