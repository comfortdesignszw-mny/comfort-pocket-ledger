/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Offline PDF Receipt Generator for Comfort Pocket Ledger
 * Generates clean, professional commercial receipts for market sales.
 */

import { jsPDF } from 'jspdf';
import { Transaction, DebtorWithBalance, AppSettings } from '../types';
import { getAppSettings, getAllDebtors, getActiveTenant } from '../db/storage';
import { formatUsd } from './formatters';

export function generateSaleReceiptPdf(
  transaction: Transaction,
  customSettings?: AppSettings,
  debtor?: DebtorWithBalance | null
): void {
  const settings = customSettings || getAppSettings();
  const tenant = getActiveTenant();
  
  let customer = debtor;
  if (!customer && transaction.debtorId) {
    const debtors = getAllDebtors();
    customer = debtors.find((d) => d.id === transaction.debtorId) || null;
  }

  const items = transaction.items && transaction.items.length > 0 ? transaction.items : null;
  const itemCount = items ? items.length : 1;
  const hasLogo = Boolean(tenant?.logoDataUrl || settings.logoDataUrl);
  const logoDataUrl = tenant?.logoDataUrl || settings.logoDataUrl || null;
  const email = tenant?.email || settings.email || '';

  // Calculate needed receipt height dynamically
  const calculatedHeight = Math.max(
    172,
    126 + (hasLogo ? 18 : 0) + (email ? 4 : 0) + itemCount * 12 + (transaction.notes ? 10 : 0)
  );

  // Create an 80mm width standard thermal / mobile voucher receipt format
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, calculatedHeight],
  });

  const pageWidth = 80;
  const headerH = hasLogo ? 33 : 18;

  // Header - Indigo Brand Bar (or Rose if reversed)
  if (transaction.isReversed) {
    doc.setFillColor(225, 29, 72);
  } else {
    doc.setFillColor(79, 70, 229);
  }
  doc.rect(0, 0, pageWidth, headerH, 'F');

  let titleY = 8;
  if (logoDataUrl) {
    try {
      const box = 14;
      const boxX = (pageWidth - box) / 2;
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(boxX, 3, box, box, 2, 2, 'F');
      const props = doc.getImageProperties(logoDataUrl);
      const ratio = Math.min((box - 2) / props.width, (box - 2) / props.height);
      const w = props.width * ratio;
      const h = props.height * ratio;
      const fmt = logoDataUrl.startsWith('data:image/jpeg') || logoDataUrl.startsWith('data:image/jpg')
        ? 'JPEG'
        : logoDataUrl.startsWith('data:image/webp')
        ? 'WEBP'
        : 'PNG';
      doc.addImage(logoDataUrl, fmt, boxX + (box - w) / 2, 3 + (box - h) / 2, w, h);
      titleY = 22.5;
    } catch {
      titleY = 8;
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  const businessTitle = (tenant?.businessName || settings.businessName || 'COMFORT POCKET LEDGER').toUpperCase();
  doc.text(businessTitle, pageWidth / 2, titleY, { align: 'center' });

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    transaction.isReversed ? 'VOID / REVERSED RECEIPT' : 'OFFICIAL SALES RECEIPT',
    pageWidth / 2,
    titleY + 5,
    { align: 'center' }
  );

  let y = headerH + 5;

  // Business Location & Contact Details
  doc.setTextColor(50, 50, 50);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');

  if (tenant?.workspaceCode) {
    doc.text(`Workspace: ${tenant.workspaceCode}`, pageWidth / 2, y, { align: 'center' });
    y += 4;
  }

  const locationParts = [tenant?.address || settings.address, tenant?.city || settings.city].filter(Boolean);
  if (locationParts.length > 0) {
    doc.text(locationParts.join(', '), pageWidth / 2, y, { align: 'center' });
    y += 4;
  }

  const phone = tenant?.phoneWhatsapp || settings.phoneNumber;
  if (phone) {
    doc.text(`Tel / WhatsApp: ${phone}`, pageWidth / 2, y, { align: 'center' });
    y += 4;
  }

  if (email) {
    doc.text(`Email: ${email}`, pageWidth / 2, y, { align: 'center' });
    y += 4;
  }

  // Dotted separator
  doc.setDrawColor(200, 200, 200);
  doc.setLineDashPattern([1, 1], 0);
  doc.line(6, y, pageWidth - 6, y);
  y += 4;

  // Receipt Meta Info
  const receiptNumber = `REC-${transaction.id.slice(-6).toUpperCase()}`;
  const txDate = new Date(transaction.createdAt);
  const dateStr = txDate.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = txDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  doc.setFontSize(7);
  doc.setTextColor(100, 100, 100);
  doc.text(`Receipt #: ${receiptNumber}`, 6, y);
  doc.text(`${dateStr} ${timeStr}`, pageWidth - 6, y, { align: 'right' });
  y += 4;

  const methodLabel =
    transaction.paymentMethod === 'credit'
      ? 'CREDIT (ON ACCOUNT)'
      : transaction.paymentMethod === 'ecocash'
      ? 'PAID - ECOCASH'
      : 'PAID - CASH (USD)';

  doc.text(`Payment: ${methodLabel}`, 6, y);
  if (transaction.createdByName) {
    doc.text(`Staff: ${transaction.createdByName}`, pageWidth - 6, y, { align: 'right' });
  }
  y += 5;

  // Customer Details if Credit or specified
  if (customer) {
    doc.setFillColor(254, 243, 199); // Amber 100
    doc.rect(6, y - 2, pageWidth - 12, 10, 'F');
    doc.setTextColor(146, 64, 14); // Amber 800
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(`Customer: ${customer.name}`, 8, y + 2);
    if (customer.phoneNumber) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.text(`Phone: ${customer.phoneNumber}`, 8, y + 6);
    }
    y += 12;
  }

  // Solid line for table header
  doc.setLineDashPattern([], 0);
  doc.setDrawColor(79, 70, 229);
  doc.setLineWidth(0.4);
  doc.line(6, y, pageWidth - 6, y);
  y += 3.5;

  // Items Header
  doc.setTextColor(79, 70, 229);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('ITEM & QUANTITY', 6, y);
  doc.text('TOTAL', pageWidth - 6, y, { align: 'right' });
  y += 2.5;

  doc.setDrawColor(220, 220, 220);
  doc.setLineWidth(0.2);
  doc.line(6, y, pageWidth - 6, y);
  y += 4;

  // Render individual items
  doc.setTextColor(30, 30, 30);
  doc.setFont('helvetica', 'normal');

  if (items && items.length > 0) {
    items.forEach((item, index) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      const itemName = `${index + 1}. ${item.name}${item.unit ? ` (${item.unit})` : ''}`;
      const splitName = doc.splitTextToSize(itemName, 48);
      doc.text(splitName, 6, y);
      
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text(formatUsd(item.totalUsd), pageWidth - 6, y, { align: 'right' });
      
      y += Math.max(splitName.length * 3.5, 3.5);

      // Sub-line showing Qty x Unit Price
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 100, 100);
      const qtyPriceText = `${item.quantity} x ${formatUsd(item.unitPriceUsd)}${item.barcode ? ` [${item.barcode}]` : ''}`;
      doc.text(qtyPriceText, 8, y);
      doc.setTextColor(30, 30, 30);
      
      y += 4.5;
    });
  } else {
    // Single item fallback
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const desc = transaction.description || 'General Goods / Sale';
    const splitDesc = doc.splitTextToSize(desc, 46);
    doc.text(splitDesc, 6, y);
    doc.text(formatUsd(transaction.amountUsd), pageWidth - 6, y, { align: 'right' });
    y += Math.max(splitDesc.length * 4, 6);
  }

  if (transaction.notes) {
    doc.setFontSize(6.5);
    doc.setTextColor(120, 120, 120);
    doc.setFont('helvetica', 'italic');
    const splitNotes = doc.splitTextToSize(`Note: ${transaction.notes}`, 66);
    doc.text(splitNotes, 6, y);
    y += splitNotes.length * 3.5 + 2;
  }

  // Subtotal / Total section
  y += 2;
  doc.setDrawColor(79, 70, 229);
  doc.setLineWidth(0.4);
  doc.setLineDashPattern([], 0);
  doc.line(6, y, pageWidth - 6, y);
  y += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(17, 24, 39);
  doc.text('TOTAL AMOUNT:', 6, y);
  doc.text(formatUsd(transaction.amountUsd), pageWidth - 6, y, { align: 'right' });
  y += 6;

  // Footer notes & thank you
  doc.setDrawColor(220, 220, 220);
  doc.setLineDashPattern([1, 1], 0);
  doc.line(6, y, pageWidth - 6, y);
  y += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(79, 70, 229);
  doc.text('Maita Basa • Siyabonga • Thank You!', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.setTextColor(140, 140, 140);
  doc.text('Comfort Pocket Ledger • 100% Offline Bookkeeper', pageWidth / 2, y, { align: 'center' });

  // Download PDF
  const filename = `receipt_${receiptNumber.toLowerCase()}_${dateStr.replace(/\s+/g, '_')}.pdf`;
  doc.save(filename);
}
