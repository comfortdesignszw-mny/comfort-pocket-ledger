/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Commercial A4 PDF Invoice & Quotation Generator for Comfort Pocket Ledger
 */

import { jsPDF } from 'jspdf';
import type { InvoiceQuote, Tenant } from '../types';
import { getActiveTenant, getAppSettings } from '../db/storage';
import { formatUsd } from './formatters';
import {
  drawA4CompanyLetterhead,
  drawA4PageFooter,
  fitFontSizeToWidth,
  resolveCompanyBrand,
} from './pdfLetterhead';

export function generateInvoiceOrQuotePdf(
  docData: InvoiceQuote,
  customTenant?: Tenant | null
): void {
  const tenant = customTenant || getActiveTenant();
  const settings = getAppSettings();
  const brand = resolveCompanyBrand(tenant, settings);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = 210;
  const marginX = 16;
  const maxContentY = 272;
  const isQuote = docData.docType === 'quotation';
  const accentRgb: [number, number, number] = isQuote ? [16, 185, 129] : [79, 70, 229];

  // Executive Company Letterhead with Logo, Name, Phone, Email & Address
  let y = drawA4CompanyLetterhead(pdf, {
    brand,
    docBadgeTitle: isQuote ? 'QUOTATION' : 'INVOICE',
    docBadgeSub: `# ${docData.docNumber}`,
    statusText: `STATUS: ${docData.status.toUpperCase()}`,
    accentRgb,
  });

  // Bill To (Left max 96mm) & Document Meta Dates (Right max 74mm)
  const leftMaxW = 96;
  const rightMaxW = 74;
  const sectionTopY = y + 1;
  let leftY = sectionTopY;

  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(isQuote ? 'PREPARED FOR:' : 'BILL TO:', marginX, leftY);
  leftY += 5.5;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11.5);
  const custNameLines = pdf.splitTextToSize(docData.customerName, leftMaxW);
  pdf.text(custNameLines, marginX, leftY);
  leftY += custNameLines.length * 4.9;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  if (docData.customerPhone) {
    const phoneLines = pdf.splitTextToSize(`Tel / WhatsApp: ${docData.customerPhone}`, leftMaxW);
    pdf.text(phoneLines, marginX, leftY);
    leftY += phoneLines.length * 4.2;
  }
  if (docData.customerAddress) {
    const addrLines = pdf.splitTextToSize(docData.customerAddress, leftMaxW);
    pdf.text(addrLines, marginX, leftY);
    leftY += addrLines.length * 4.2;
  }

  let rightY = sectionTopY;
  const createdStr = new Date(docData.createdAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.2);
  const issueLines = pdf.splitTextToSize(`Issue Date: ${createdStr}`, rightMaxW);
  pdf.text(issueLines, pageW - marginX, rightY, { align: 'right' });
  rightY += issueLines.length * 4.5;

  if (docData.dueOrValidUntil) {
    const dueStr = new Date(docData.dueOrValidUntil).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    pdf.setFont('helvetica', 'normal');
    const dueLines = pdf.splitTextToSize(
      `${isQuote ? 'Valid Until' : 'Due Date'}: ${dueStr}`,
      rightMaxW
    );
    pdf.text(dueLines, pageW - marginX, rightY, { align: 'right' });
    rightY += dueLines.length * 4.5;
  }

  if (docData.createdByName) {
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(100, 116, 139);
    const prepLines = pdf.splitTextToSize(`Prepared By: ${docData.createdByName}`, rightMaxW);
    pdf.text(prepLines, pageW - marginX, rightY, { align: 'right' });
    rightY += prepLines.length * 4.5;
  }

  y = Math.max(leftY, rightY) + 6;

  const drawTableHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(marginX, y, pageW - marginX * 2, 9, 'F');
    pdf.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    pdf.setLineWidth(0.6);
    pdf.line(marginX, y + 9, pageW - marginX, y + 9);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text('#', 18.5, y + 6);
    pdf.text('ITEM DESCRIPTION', 27, y + 6);
    pdf.text('QTY', 126, y + 6, { align: 'right' });
    pdf.text('UNIT PRICE', 160, y + 6, { align: 'right' });
    pdf.text('AMOUNT', pageW - 18.5, y + 6, { align: 'right' });
    y += 14.5;
  };

  drawTableHeader();

  // Line Items with automatic column wrapping & page-break header re-drawing
  docData.items.forEach((item, idx) => {
    const itemLabel = `${item.name}${item.unit ? ` (${item.unit})` : ''}`;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.2);
    const wrapped = pdf.splitTextToSize(itemLabel, 82);
    const rowHeight = Math.max(wrapped.length * 4.4 + 2.5, 8);

    if (y + rowHeight > maxContentY) {
      pdf.addPage();
      y = 18;
      drawTableHeader();
    }

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(100, 116, 139);
    pdf.text(String(idx + 1), 18.5, y);

    pdf.setTextColor(15, 23, 42);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.2);
    pdf.text(wrapped, 27, y);

    pdf.setFont('helvetica', 'normal');
    const qtyStr = String(item.quantity);
    fitFontSizeToWidth(pdf, qtyStr, 16, 9.2, 7);
    pdf.text(qtyStr, 126, y, { align: 'right' });

    const unitPriceStr = formatUsd(item.unitPriceUsd);
    fitFontSizeToWidth(pdf, unitPriceStr, 30, 9.2, 6.8);
    pdf.text(unitPriceStr, 160, y, { align: 'right' });

    pdf.setFont('helvetica', 'bold');
    const totalLineStr = formatUsd(item.totalUsd);
    fitFontSizeToWidth(pdf, totalLineStr, 29, 9.2, 6.8);
    pdf.text(totalLineStr, pageW - 18.5, y, { align: 'right' });

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, y + rowHeight - 2.2, pageW - marginX, y + rowHeight - 2.2);
    y += rowHeight + 1.5;
  });

  // Totals Summary Box (ensure space so it never clips under page footer)
  const totalsNeededH = docData.discountUsd > 0 ? 32 : 25;
  if (y + totalsNeededH > maxContentY) {
    pdf.addPage();
    y = 20;
  } else {
    y += 5;
  }

  const boxX = 118;
  const boxW = pageW - marginX - boxX;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Subtotal:', boxX, y);
  pdf.text(formatUsd(docData.subtotalUsd), pageW - 18.5, y, { align: 'right' });
  y += 6;

  if (docData.discountUsd > 0) {
    pdf.setTextColor(71, 85, 105);
    pdf.text('Discount:', boxX, y);
    pdf.setTextColor(225, 29, 72);
    pdf.text(`-${formatUsd(docData.discountUsd)}`, pageW - 18.5, y, { align: 'right' });
    y += 6;
  }

  pdf.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.roundedRect(boxX - 4, y - 4, boxW + 4, 12, 1.8, 1.8, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  const totalTitle = isQuote ? 'QUOTED TOTAL:' : 'TOTAL DUE:';
  pdf.text(totalTitle, boxX, y + 3.8);

  const totalTitleW = pdf.getTextWidth(totalTitle);
  const totalAmountStr = formatUsd(docData.totalUsd);
  fitFontSizeToWidth(pdf, totalAmountStr, Math.max(24, boxW - totalTitleW - 6), 11.5, 7.5);
  pdf.text(totalAmountStr, pageW - 18.5, y + 3.8, { align: 'right' });

  y += 16;

  // Terms & Notes Box with exact wrapped height & page-break guard
  if (docData.notes) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.8);
    const wrappedNotes = pdf.splitTextToSize(docData.notes, pageW - marginX * 2 - 8);
    const notesBoxH = Math.max(18, 11 + wrappedNotes.length * 4.2);

    if (y + notesBoxH > maxContentY) {
      pdf.addPage();
      y = 20;
    }

    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(marginX, y, pageW - marginX * 2, notesBoxH, 1.5, 1.5, 'FD');

    pdf.setTextColor(51, 65, 85);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.8);
    pdf.text('TERMS & NOTES:', marginX + 4, y + 6);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.8);
    pdf.text(wrappedNotes, marginX + 4, y + 11.5);
  }

  // Footer on all pages
  const totalPages = pdf.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i);
    drawA4PageFooter(pdf, brand, i, totalPages);
  }

  const filename = `${docData.docType}_${docData.docNumber.toLowerCase()}.pdf`;
  pdf.save(filename);
}
