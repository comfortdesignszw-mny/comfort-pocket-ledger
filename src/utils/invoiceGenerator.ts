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

export function generateInvoiceOrQuotePdf(
  docData: InvoiceQuote,
  customTenant?: Tenant | null
): void {
  const tenant = customTenant || getActiveTenant();
  const settings = getAppSettings();

  const businessName = (tenant?.businessName || settings.businessName || 'COMFORT POCKET LEDGER').toUpperCase();
  const address = tenant?.address || settings.address || '';
  const city = tenant?.city || settings.city || '';
  const phone = tenant?.phoneWhatsapp || settings.phoneNumber || '';
  const workspaceCode = tenant?.workspaceCode || '';

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = 210;
  const isQuote = docData.docType === 'quotation';
  const accentRgb: [number, number, number] = isQuote ? [16, 185, 129] : [79, 70, 229]; // Emerald for Quote, Indigo for Invoice

  // Top Header Banner
  pdf.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.rect(0, 0, pageW, 38, 'F');

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.text(businessName, 16, 16);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  const contactLine = [address, city, phone ? `WhatsApp/Tel: ${phone}` : ''].filter(Boolean).join('  •  ');
  if (contactLine) {
    pdf.text(contactLine, 16, 23);
  }
  if (workspaceCode) {
    pdf.text(`Workspace ID: ${workspaceCode}`, 16, 29);
  }

  // Document Badge Top Right
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.text(isQuote ? 'QUOTATION' : 'INVOICE', pageW - 16, 18, { align: 'right' });
  pdf.setFontSize(11);
  pdf.text(`# ${docData.docNumber}`, pageW - 16, 26, { align: 'right' });
  pdf.setFontSize(8.5);
  pdf.setFont('helvetica', 'normal');
  pdf.text(`STATUS: ${docData.status.toUpperCase()}`, pageW - 16, 32, { align: 'right' });

  // Bill To & Metadata Row
  let y = 50;
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text(isQuote ? 'PREPARED FOR:' : 'BILL TO:', 16, y);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(docData.customerName, 16, y + 6);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  if (docData.customerPhone) {
    pdf.text(`Tel / WhatsApp: ${docData.customerPhone}`, 16, y + 12);
  }
  if (docData.customerAddress) {
    pdf.text(docData.customerAddress, 16, y + 17);
  }

  // Right column dates
  const createdStr = new Date(docData.createdAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(`Issue Date: ${createdStr}`, pageW - 16, y, { align: 'right' });

  if (docData.dueOrValidUntil) {
    const dueStr = new Date(docData.dueOrValidUntil).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    pdf.setFont('helvetica', 'normal');
    pdf.text(`${isQuote ? 'Valid Until' : 'Due Date'}: ${dueStr}`, pageW - 16, y + 6, {
      align: 'right',
    });
  }

  if (docData.createdByName) {
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(100, 116, 139);
    pdf.text(`Prepared By: ${docData.createdByName}`, pageW - 16, y + 12, { align: 'right' });
  }

  y = 80;

  // Table Header
  pdf.setFillColor(241, 245, 249);
  pdf.rect(16, y, pageW - 32, 9, 'F');
  pdf.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.setLineWidth(0.6);
  pdf.line(16, y + 9, pageW - 16, y + 9);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  pdf.text('#', 19, y + 6);
  pdf.text('ITEM DESCRIPTION', 28, y + 6);
  pdf.text('QTY', 128, y + 6, { align: 'right' });
  pdf.text('UNIT PRICE', 160, y + 6, { align: 'right' });
  pdf.text('AMOUNT', pageW - 19, y + 6, { align: 'right' });

  y += 15;

  // Line Items
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);

  docData.items.forEach((item, idx) => {
    if (y > 250) {
      pdf.addPage();
      y = 20;
    }

    pdf.setTextColor(100, 116, 139);
    pdf.text(String(idx + 1), 19, y);

    pdf.setTextColor(15, 23, 42);
    pdf.setFont('helvetica', 'bold');
    const itemLabel = `${item.name}${item.unit ? ` (${item.unit})` : ''}`;
    const wrapped = pdf.splitTextToSize(itemLabel, 84);
    pdf.text(wrapped, 28, y);

    pdf.setFont('helvetica', 'normal');
    pdf.text(String(item.quantity), 128, y, { align: 'right' });
    pdf.text(formatUsd(item.unitPriceUsd), 160, y, { align: 'right' });
    pdf.setFont('helvetica', 'bold');
    pdf.text(formatUsd(item.totalUsd), pageW - 19, y, { align: 'right' });

    const rowHeight = Math.max(wrapped.length * 4.5, 7);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(16, y + rowHeight - 2, pageW - 16, y + rowHeight - 2);
    y += rowHeight + 2;
  });

  // Totals Summary Box
  y += 6;
  const boxX = 122;
  const boxW = pageW - 16 - boxX;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Subtotal:', boxX, y);
  pdf.text(formatUsd(docData.subtotalUsd), pageW - 19, y, { align: 'right' });
  y += 6;

  if (docData.discountUsd > 0) {
    pdf.text('Discount:', boxX, y);
    pdf.setTextColor(225, 29, 72);
    pdf.text(`-${formatUsd(docData.discountUsd)}`, pageW - 19, y, { align: 'right' });
    y += 6;
  }

  pdf.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.rect(boxX - 4, y - 4, boxW + 4, 12, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(isQuote ? 'QUOTED TOTAL:' : 'TOTAL DUE:', boxX, y + 4);
  pdf.text(formatUsd(docData.totalUsd), pageW - 19, y + 4, { align: 'right' });

  y += 20;

  if (docData.notes) {
    pdf.setFillColor(248, 250, 252);
    pdf.rect(16, y, pageW - 32, 20, 'F');
    pdf.setTextColor(51, 65, 85);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.text('TERMS & NOTES:', 20, y + 6);
    pdf.setFont('helvetica', 'normal');
    const wrappedNotes = pdf.splitTextToSize(docData.notes, pageW - 40);
    pdf.text(wrappedNotes, 20, y + 12);
  }

  // Footer
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.text('Thank you for your business! • Maita Basa • Siyabonga', pageW / 2, 282, {
    align: 'center',
  });

  const filename = `${docData.docType}_${docData.docNumber.toLowerCase()}.pdf`;
  pdf.save(filename);
}
