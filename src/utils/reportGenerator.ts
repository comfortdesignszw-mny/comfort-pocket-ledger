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
  fitFontSizeToWidth,
  resolveCompanyBrand,
} from './pdfLetterhead';

const MAX_CONTENT_Y = 272;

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
  const marginX = 16;
  const printableW = pageW - marginX * 2;
  const accent: [number, number, number] = [79, 70, 229];

  let y = drawA4CompanyLetterhead(pdf, {
    brand,
    docBadgeTitle: `${params.interval.toUpperCase()} REPORT`,
    docBadgeSub: startStr === endStr ? startStr : `${startStr} - ${endStr}`,
    statusText: `${report.activeCount} Active Record(s)`,
    accentRgb: accent,
  });

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > MAX_CONTENT_Y) {
      pdf.addPage();
      y = 18;
    }
  };

  // Report Meta Header (wrapped left title + right compiler metadata so zero overlap)
  const titleMaxW = 108;
  const rightMetaMaxW = 64;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.8);
  pdf.setTextColor(15, 23, 42);
  const titleLines = pdf.splitTextToSize(params.reportTitle, titleMaxW);
  pdf.text(titleLines, marginX, y);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(100, 116, 139);
  const metaRight = `Compiled by: ${activeUser?.displayName || settings.ownerName || 'Manager'} (${(
    activeUser?.role || 'admin'
  ).toUpperCase()})`;
  const rightMetaLines = pdf.splitTextToSize(metaRight, rightMetaMaxW);
  pdf.text(rightMetaLines, pageW - marginX, y, { align: 'right' });

  y += Math.max(titleLines.length * 4.5, rightMetaLines.length * 3.9) + 1;

  const filterMeta = `Staff Scope: ${params.staffFilterLabel || 'All Staff'}   •   Generated: ${new Date().toLocaleString()}`;
  const filterMetaLines = pdf.splitTextToSize(filterMeta, printableW);
  pdf.text(filterMetaLines, marginX, y);
  y += filterMetaLines.length * 3.8 + 4;

  // KPI Grid (4 boxes with auto-fitted currency font size)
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

  const cardW = (printableW - 9) / 4;
  kpiCards.forEach((card, idx) => {
    const x = marginX + idx * (cardW + 3);
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(x, y, cardW, 17.5, 2, 2, 'FD');

    pdf.setFillColor(card.rgb[0], card.rgb[1], card.rgb[2]);
    pdf.rect(x, y, cardW, 1.8, 'F');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.6);
    pdf.setTextColor(100, 116, 139);
    pdf.text(card.label, x + 3, y + 6.5);

    pdf.setFont('helvetica', 'bold');
    fitFontSizeToWidth(pdf, card.value, cardW - 6, 11, 6.8);
    pdf.setTextColor(card.rgb[0], card.rgb[1], card.rgb[2]);
    pdf.text(card.value, x + 3, y + 13.8);
  });
  y += 20.5;

  // Payment Channels Breakdown Bar (wrapped & auto-sized height)
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  const channelSummaryText = `Cash Sales: ${formatUsd(report.cashSalesCents)}   |   EcoCash: ${formatUsd(
    report.ecocashSalesCents
  )}   |   Debt Repayments Collected: ${formatUsd(report.debtRepaymentsCents)}`;
  const channelLines = pdf.splitTextToSize(channelSummaryText, printableW - 8);
  const channelBarH = Math.max(9.5, channelLines.length * 4 + 4.5);

  pdf.setFillColor(238, 242, 255);
  pdf.roundedRect(marginX, y, printableW, channelBarH, 1.5, 1.5, 'F');
  pdf.setTextColor(49, 46, 129);
  pdf.text(channelLines, pageW / 2, y + 5.6, { align: 'center' });
  y += channelBarH + 5;

  // Interval Breakdown Table
  if (report.intervalBuckets.length > 0) {
    ensureSpace(22);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('INTERVAL BREAKDOWN', marginX, y);
    y += 3;

    const drawIntervalHeader = () => {
      pdf.setFillColor(241, 245, 249);
      pdf.rect(marginX, y, printableW, 7, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.4);
      pdf.setTextColor(51, 65, 85);
      pdf.text('PERIOD', 18, y + 4.8);
      pdf.text('COUNT', 82, y + 4.8, { align: 'right' });
      pdf.text('COLLECTED', 114, y + 4.8, { align: 'right' });
      pdf.text('CREDIT', 142, y + 4.8, { align: 'right' });
      pdf.text('EXPENSES', 168, y + 4.8, { align: 'right' });
      pdf.text('NET', pageW - 18, y + 4.8, { align: 'right' });
      y += 9;
    };

    drawIntervalHeader();

    report.intervalBuckets.forEach((b) => {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      const labelLines = pdf.splitTextToSize(b.label, 50);
      const rowH = Math.max(labelLines.length * 3.8 + 2.5, 6.5);

      if (y + rowH > MAX_CONTENT_Y) {
        pdf.addPage();
        y = 18;
        drawIntervalHeader();
      }

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(15, 23, 42);
      pdf.text(labelLines, 18, y + 2.5);

      pdf.text(String(b.txCount), 82, y + 2.5, { align: 'right' });

      const colStr = formatUsd(b.collectedCents);
      fitFontSizeToWidth(pdf, colStr, 26, 8, 6.4);
      pdf.text(colStr, 114, y + 2.5, { align: 'right' });

      const credStr = formatUsd(b.creditCents);
      fitFontSizeToWidth(pdf, credStr, 24, 8, 6.4);
      pdf.text(credStr, 142, y + 2.5, { align: 'right' });

      const expStr = formatUsd(b.expenseCents);
      fitFontSizeToWidth(pdf, expStr, 22, 8, 6.4);
      pdf.text(expStr, 168, y + 2.5, { align: 'right' });

      pdf.setFont('helvetica', 'bold');
      const netStr = `${b.netCents < 0 ? '-' : ''}${formatUsd(Math.abs(b.netCents))}`;
      fitFontSizeToWidth(pdf, netStr, 22, 8, 6.4);
      pdf.text(netStr, pageW - 18, y + 2.5, { align: 'right' });

      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.2);
      pdf.line(marginX, y + rowH - 1.5, pageW - marginX, y + rowH - 1.5);
      y += rowH;
    });
    y += 4;
  }

  // Per-Staff Breakdown (Admin & Supervisor)
  if (report.staffBreakdown.length > 0 && activeUser?.role !== 'sales_rep') {
    ensureSpace(22);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('STAFF PERFORMANCE SUMMARY', marginX, y);
    y += 3;

    const drawStaffHeader = () => {
      pdf.setFillColor(241, 245, 249);
      pdf.rect(marginX, y, printableW, 7, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.4);
      pdf.setTextColor(51, 65, 85);
      pdf.text('STAFF MEMBER', 18, y + 4.8);
      pdf.text('RECORDS', 100, y + 4.8, { align: 'right' });
      pdf.text('COLLECTED', 134, y + 4.8, { align: 'right' });
      pdf.text('CREDIT', 164, y + 4.8, { align: 'right' });
      pdf.text('EXPENSES', pageW - 18, y + 4.8, { align: 'right' });
      y += 9;
    };

    drawStaffHeader();

    report.staffBreakdown.forEach((s) => {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      const nameLines = pdf.splitTextToSize(s.name, 66);
      const rowH = Math.max(nameLines.length * 3.8 + 2.5, 6.5);

      if (y + rowH > MAX_CONTENT_Y) {
        pdf.addPage();
        y = 18;
        drawStaffHeader();
      }

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(15, 23, 42);
      pdf.text(nameLines, 18, y + 2.5);

      pdf.setFont('helvetica', 'normal');
      pdf.text(String(s.txCount), 100, y + 2.5, { align: 'right' });

      const colStr = formatUsd(s.collectedCents);
      fitFontSizeToWidth(pdf, colStr, 28, 8, 6.4);
      pdf.text(colStr, 134, y + 2.5, { align: 'right' });

      const credStr = formatUsd(s.creditCents);
      fitFontSizeToWidth(pdf, credStr, 26, 8, 6.4);
      pdf.text(credStr, 164, y + 2.5, { align: 'right' });

      const expStr = formatUsd(s.expenseCents);
      fitFontSizeToWidth(pdf, expStr, 24, 8, 6.4);
      pdf.text(expStr, pageW - 18, y + 2.5, { align: 'right' });

      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.2);
      pdf.line(marginX, y + rowH - 1.5, pageW - marginX, y + rowH - 1.5);
      y += rowH;
    });
    y += 4;
  }

  // Expense Categories if present
  if (report.expenseByCategory.length > 0) {
    const catLine = report.expenseByCategory
      .map((c) => `${c.category}: ${formatUsd(c.amountCents)}`)
      .join('   •   ');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    const wrappedCat = pdf.splitTextToSize(catLine, printableW);
    ensureSpace(8 + wrappedCat.length * 4);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('EXPENSES BY CATEGORY', marginX, y);
    y += 4.5;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(wrappedCat, marginX, y);
    y += wrappedCat.length * 4 + 4;
  }

  // Itemized Ledger Table (Zero .slice truncation across ALL columns)
  ensureSpace(22);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`ITEMIZED LEDGER (${report.entries.length} Entries)`, marginX, y);
  y += 3;

  const drawLedgerHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(marginX, y, printableW, 7, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(51, 65, 85);
    pdf.text('DATE / TIME', 18, y + 4.8);
    pdf.text('TYPE / STAFF', 48, y + 4.8);
    pdf.text('DESCRIPTION & CUSTOMER', 88, y + 4.8);
    pdf.text('CHANNEL', 150, y + 4.8);
    pdf.text('AMOUNT', pageW - 18, y + 4.8, { align: 'right' });
    y += 9;
  };

  if (report.entries.length === 0) {
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text('No transactions recorded in this selected interval.', marginX, y + 6);
  } else {
    drawLedgerHeader();
    report.entries.forEach((e) => {
      const descText =
        [
          e.description,
          e.customerName ? `Customer: ${e.customerName}` : '',
          e.notes ? `Note: ${e.notes}` : '',
        ]
          .filter(Boolean)
          .join(' — ') || e.entryType;

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.3);
      const wrappedDesc = pdf.splitTextToSize(descText, 58);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.2);
      const typeLines = pdf.splitTextToSize(e.entryType, 37);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.1);
      const staffLines = pdf.splitTextToSize(e.staffName, 37);
      const channelLines = pdf.splitTextToSize(e.paymentOrCategory, 22);

      const dateColH = 2 * 3.4;
      const typeStaffH = (typeLines.length + staffLines.length) * 3.4;
      const descColH = wrappedDesc.length * 3.5;
      const chanColH = channelLines.length * 3.4;
      const rowH = Math.max(dateColH, typeStaffH, descColH, chanColH, 6.5) + 2.2;

      if (y + rowH > MAX_CONTENT_Y) {
        pdf.addPage();
        y = 18;
        drawLedgerHeader();
      }

      const d = new Date(e.createdAt);
      const dateShort = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      const timeShort = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.2);
      pdf.setTextColor(71, 85, 105);
      pdf.text(dateShort, 18, y + 2.5);
      pdf.text(timeShort, 18, y + 5.8);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.2);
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
      pdf.text(typeLines, 48, y + 2.5);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.1);
      pdf.setTextColor(100, 116, 139);
      pdf.text(staffLines, 48, y + 2.5 + typeLines.length * 3.4);

      pdf.setFontSize(7.3);
      pdf.setTextColor(15, 23, 42);
      pdf.text(wrappedDesc, 88, y + 2.5);

      pdf.setFontSize(7.1);
      pdf.setTextColor(71, 85, 105);
      pdf.text(channelLines, 150, y + 2.5);

      pdf.setFont('helvetica', 'bold');
      const amtLabel = e.status === 'REVERSED' ? 'VOID' : formatUsd(e.amountUsd);
      fitFontSizeToWidth(pdf, amtLabel, 19, 7.6, 6);
      pdf.setTextColor(15, 23, 42);
      pdf.text(amtLabel, pageW - 18, y + 2.5, { align: 'right' });

      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.18);
      pdf.line(marginX, y + rowH - 1, pageW - marginX, y + rowH - 1);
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
  const marginX = 16;
  const printableW = pageW - marginX * 2;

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

  // Auto-sized summary banner
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.8);
  const summaryText = `Total Credit Issued: ${formatUsd(totalExtended)}   |   Total Repaid: ${formatUsd(
    totalRepaid
  )}   |   Outstanding Owed: ${formatUsd(totalOutstanding)}`;
  const bannerLines = pdf.splitTextToSize(summaryText, printableW - 8);
  const bannerH = Math.max(12, bannerLines.length * 4.4 + 5);

  pdf.setFillColor(254, 243, 199);
  pdf.roundedRect(marginX, y, printableW, bannerH, 2, 2, 'F');
  pdf.setTextColor(146, 64, 14);
  pdf.text(bannerLines, pageW / 2, y + 6.5, { align: 'center' });
  y += bannerH + 5;

  const drawHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(marginX, y, printableW, 7.5, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(51, 65, 85);
    pdf.text('CUSTOMER NAME', 18, y + 5);
    pdf.text('PHONE / WHATSAPP', 64, y + 5);
    pdf.text('EXPECTED REPAY', 102, y + 5);
    pdf.text('CREDIT TAKEN', 148, y + 5, { align: 'right' });
    pdf.text('REPAID', 170, y + 5, { align: 'right' });
    pdf.text('BALANCE DUE', pageW - 18, y + 5, { align: 'right' });
    y += 10;
  };

  drawHeader();

  debtors.forEach((d: DebtorWithBalance) => {
    const dueStr = d.expectedRepaymentDate
      ? new Date(d.expectedRepaymentDate).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : '—';

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    const nameLines = pdf.splitTextToSize(d.name, 44);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);
    const phoneLines = pdf.splitTextToSize(d.phoneNumber || '—', 35);

    const rowH = Math.max(nameLines.length * 3.8, phoneLines.length * 3.8, 5) + 2.8;

    if (y + rowH > MAX_CONTENT_Y) {
      pdf.addPage();
      y = 18;
      drawHeader();
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(15, 23, 42);
    pdf.text(nameLines, 18, y);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(phoneLines, 64, y);
    pdf.text(dueStr, 102, y);

    const credStr = formatUsd(d.totalCreditCents);
    fitFontSizeToWidth(pdf, credStr, 23, 8, 6.2);
    pdf.text(credStr, 148, y, { align: 'right' });

    const repStr = formatUsd(d.totalPaidCents);
    fitFontSizeToWidth(pdf, repStr, 20, 8, 6.2);
    pdf.text(repStr, 170, y, { align: 'right' });

    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(
      d.balanceCents > 0 ? 180 : 16,
      d.balanceCents > 0 ? 83 : 185,
      d.balanceCents > 0 ? 9 : 129
    );
    const balStr = formatUsd(d.balanceCents);
    fitFontSizeToWidth(pdf, balStr, 20, 8, 6.2);
    pdf.text(balStr, pageW - 18, y, { align: 'right' });

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, y + rowH - 2, pageW - marginX, y + rowH - 2);
    y += rowH;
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
  const marginX = 16;
  const printableW = pageW - marginX * 2;

  let y = drawA4CompanyLetterhead(pdf, {
    brand,
    docBadgeTitle: 'CUSTOMER STATEMENT',
    docBadgeSub: debtor.name,
    statusText: `Balance: ${formatUsd(debtor.balanceCents)}`,
    accentRgb: [217, 119, 6],
  });

  // Customer Details Card (auto-sized height so long customer name/phone never clips)
  const leftCardMaxW = 96;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.8);
  const custLines = pdf.splitTextToSize(`Customer: ${debtor.name}`, leftCardMaxW);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.4);
  const phoneCardLines = debtor.phoneNumber
    ? pdf.splitTextToSize(`Phone: ${debtor.phoneNumber}`, leftCardMaxW)
    : [];

  const dueCardLines = debtor.expectedRepaymentDate
    ? pdf.splitTextToSize(
        `Expected Repayment Date: ${new Date(debtor.expectedRepaymentDate).toLocaleDateString(
          'en-GB',
          { day: '2-digit', month: 'short', year: 'numeric' }
        )}`,
        leftCardMaxW
      )
    : [];

  const leftCardH =
    6.5 +
    custLines.length * 4.4 +
    (phoneCardLines.length > 0 ? phoneCardLines.length * 4.2 + 0.6 : 0) +
    (dueCardLines.length > 0 ? dueCardLines.length * 4.2 + 0.6 : 0);

  const cardH = Math.max(24, leftCardH + 3.5);

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(marginX, y, printableW, cardH, 2, 2, 'FD');

  let cy = y + 6.5;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.8);
  pdf.setTextColor(15, 23, 42);
  pdf.text(custLines, 20, cy);
  cy += custLines.length * 4.4 + 0.6;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.4);
  pdf.setTextColor(71, 85, 105);
  if (phoneCardLines.length > 0) {
    pdf.text(phoneCardLines, 20, cy);
    cy += phoneCardLines.length * 4.2 + 0.6;
  }
  if (dueCardLines.length > 0) {
    pdf.text(dueCardLines, 20, cy);
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.6);
  pdf.setTextColor(51, 65, 85);
  pdf.text(`Credit Issued: ${formatUsd(debtor.totalCreditCents)}`, pageW - 20, y + 6.5, {
    align: 'right',
  });
  pdf.text(`Total Repaid: ${formatUsd(debtor.totalPaidCents)}`, pageW - 20, y + 12.5, {
    align: 'right',
  });
  pdf.setTextColor(180, 83, 9);
  pdf.text(`Balance Due: ${formatUsd(debtor.balanceCents)}`, pageW - 20, y + 18.5, {
    align: 'right',
  });
  y += cardH + 5;

  const drawStatementHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(marginX, y, printableW, 7.5, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text('DATE', 18, y + 5);
    pdf.text('EVENT', 52, y + 5);
    pdf.text('DESCRIPTION / NOTES', 86, y + 5);
    pdf.text('AMOUNT', pageW - 18, y + 5, { align: 'right' });
    y += 10;
  };

  drawStatementHeader();

  if (combinedHistory.length === 0) {
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text('No credit transactions or repayments recorded yet.', marginX, y + 4);
  } else {
    combinedHistory.forEach((h) => {
      const label = [h.description, h.notes].filter(Boolean).join(' — ') || (h.type === 'payment' ? 'Repayment' : 'Credit Sale');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      const wrappedLabel = pdf.splitTextToSize(label, 76);
      const rowH = Math.max(wrappedLabel.length * 3.8 + 2.5, 6.8);

      if (y + rowH > MAX_CONTENT_Y) {
        pdf.addPage();
        y = 18;
        drawStatementHeader();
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
      pdf.text(isRepay ? 'REPAYMENT' : 'CREDIT SALE', 52, y);

      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(15, 23, 42);
      pdf.text(wrappedLabel, 86, y);

      pdf.setFont('helvetica', 'bold');
      const amtStr = `${isRepay ? '-' : '+'}${formatUsd(h.amountUsd)}`;
      fitFontSizeToWidth(pdf, amtStr, 25, 8, 6.2);
      pdf.text(amtStr, pageW - 18, y, { align: 'right' });

      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.2);
      pdf.line(marginX, y + rowH - 2, pageW - marginX, y + rowH - 2);
      y += rowH;
    });
  }

  applyFootersToAllPages(pdf, brand);
  const custSlug = debtor.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  pdf.save(`statement_${custSlug}_${new Date().toISOString().split('T')[0]}.pdf`);
}
