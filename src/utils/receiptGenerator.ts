/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline PDF Receipt Generator for Comfort Pocket Ledger
 * Generates clean, responsive 80mm commercial thermal/mobile receipts
 * using exact two-pass vertical measurement so zero text is ever clipped.
 */

import { jsPDF } from 'jspdf';
import { Transaction, DebtorWithBalance, AppSettings } from '../types';
import { getAppSettings, getAllDebtors, getActiveTenant } from '../db/storage';
import { formatUsd } from './formatters';
import { fitFontSizeToWidth, getJsPdfImageFormat, resolveCompanyBrand } from './pdfLetterhead';

function renderReceiptDocument(
  doc: jsPDF,
  params: {
    transaction: Transaction;
    brand: ReturnType<typeof resolveCompanyBrand>;
    customer: DebtorWithBalance | null | undefined;
  }
): number {
  const { transaction, brand, customer } = params;
  const pageWidth = 80;
  const marginX = 5.5;
  const leftX = marginX;
  const rightX = pageWidth - marginX;
  const printableW = pageWidth - marginX * 2; // 69mm

  const isReversed = Boolean(transaction.isReversed);
  const accentRgb: [number, number, number] = isReversed ? [225, 29, 72] : [79, 70, 229];
  const logoDataUrl = brand.logoDataUrl || null;

  // Validate logo geometry beforehand so header height adapts accurately
  let logoDrawProps: {
    fmt: 'PNG' | 'JPEG' | 'WEBP';
    boxX: number;
    boxY: number;
    boxSize: number;
    drawX: number;
    drawY: number;
    drawW: number;
    drawH: number;
  } | null = null;

  if (logoDataUrl) {
    try {
      const boxSize = 14.5;
      const boxX = (pageWidth - boxSize) / 2;
      const boxY = 3.5;
      const props = doc.getImageProperties(logoDataUrl);
      const ratio = Math.min((boxSize - 2) / props.width, (boxSize - 2) / props.height);
      const drawW = props.width * ratio;
      const drawH = props.height * ratio;
      logoDrawProps = {
        fmt: getJsPdfImageFormat(logoDataUrl),
        boxX,
        boxY,
        boxSize,
        drawX: boxX + (boxSize - drawW) / 2,
        drawY: boxY + (boxSize - drawH) / 2,
        drawW,
        drawH,
      };
    } catch {
      logoDrawProps = null;
    }
  }

  // Measure Header text
  doc.setFont('helvetica', 'bold');
  let titleSize = 10.2;
  doc.setFontSize(titleSize);
  const businessTitle = brand.businessName.toUpperCase();
  let bizLines = doc.splitTextToSize(businessTitle, printableW - 2);
  if (bizLines.length > 2) {
    titleSize = 9;
    doc.setFontSize(titleSize);
    bizLines = doc.splitTextToSize(businessTitle, printableW - 2);
  }

  const titleStartY = logoDrawProps ? 22.5 : 8;
  const bizBlockH = bizLines.length * (titleSize * 0.42);
  const subtitleText = isReversed ? 'VOID / REVERSED RECEIPT' : 'OFFICIAL SALES RECEIPT';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  const subtitleLines = doc.splitTextToSize(subtitleText, printableW - 2);
  const subtitleY = titleStartY + bizBlockH + 0.8;
  const headerH = Math.max(
    logoDrawProps ? 33 : 19,
    subtitleY + subtitleLines.length * 3.4 + 2.5
  );

  // Draw Header Background Band
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(0, 0, pageWidth, headerH, 'F');

  // Logo frame + image
  if (logoDrawProps && logoDataUrl) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(
      logoDrawProps.boxX,
      logoDrawProps.boxY,
      logoDrawProps.boxSize,
      logoDrawProps.boxSize,
      2,
      2,
      'F'
    );
    doc.addImage(
      logoDataUrl,
      logoDrawProps.fmt,
      logoDrawProps.drawX,
      logoDrawProps.drawY,
      logoDrawProps.drawW,
      logoDrawProps.drawH
    );
  }

  // Header White Text
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleSize);
  doc.text(bizLines, pageWidth / 2, titleStartY, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.text(subtitleLines, pageWidth / 2, subtitleY, { align: 'center' });

  let y = headerH + 4.8;

  // Business Location & Contact Details (all centered & wrapped safely within 69mm)
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);

  const contactCenterLines: string[] = [];
  if (brand.workspaceCode) contactCenterLines.push(`Workspace: ${brand.workspaceCode}`);
  const locationStr = [brand.address, brand.city].filter(Boolean).join(', ');
  if (locationStr) contactCenterLines.push(locationStr);
  if (brand.phone) contactCenterLines.push(`Tel / WhatsApp: ${brand.phone}`);
  if (brand.email) contactCenterLines.push(`Email: ${brand.email}`);

  contactCenterLines.forEach((rawLine) => {
    const wrapped = doc.splitTextToSize(rawLine, printableW);
    doc.text(wrapped, pageWidth / 2, y, { align: 'center' });
    y += wrapped.length * 3.6 + 0.5;
  });

  // Dotted separator
  y += 1.2;
  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([1, 1], 0);
  doc.line(leftX, y, rightX, y);
  y += 4;

  // Receipt Meta Block (non-overlapping rows: auto-stack if left + right exceed printable width)
  const receiptNumber = `REC-${transaction.id.slice(-6).toUpperCase()}`;
  const txDate = new Date(transaction.createdAt);
  const dateStr = txDate.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = txDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(30, 41, 59);
  const recLabel = `Receipt #: ${receiptNumber}`;
  const dtLabel = `${dateStr} • ${timeStr}`;

  if (doc.getTextWidth(recLabel) + doc.getTextWidth(dtLabel) + 4 <= printableW) {
    doc.text(recLabel, leftX, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(dtLabel, rightX, y, { align: 'right' });
    y += 4;
  } else {
    const recWrapped = doc.splitTextToSize(recLabel, printableW);
    doc.text(recWrapped, leftX, y);
    y += recWrapped.length * 3.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(dtLabel, leftX, y);
    y += 3.8;
  }

  const methodLabel =
    transaction.paymentMethod === 'credit'
      ? 'CREDIT (ON ACCOUNT)'
      : transaction.paymentMethod === 'ecocash'
      ? 'PAID • ECOCASH'
      : 'PAID • CASH (USD)';
  const payText = `Payment: ${methodLabel}`;
  const staffText = transaction.createdByName ? `Staff: ${transaction.createdByName}` : '';

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  if (staffText && doc.getTextWidth(payText) + doc.getTextWidth(staffText) + 4 <= printableW) {
    doc.setTextColor(30, 41, 59);
    doc.text(payText, leftX, y);
    doc.setTextColor(71, 85, 105);
    doc.text(staffText, rightX, y, { align: 'right' });
    y += 4.2;
  } else {
    doc.setTextColor(30, 41, 59);
    const payWrapped = doc.splitTextToSize(payText, printableW);
    doc.text(payWrapped, leftX, y);
    y += payWrapped.length * 3.5;
    if (staffText) {
      doc.setTextColor(71, 85, 105);
      const staffWrapped = doc.splitTextToSize(staffText, printableW);
      doc.text(staffWrapped, leftX, y);
      y += staffWrapped.length * 3.5;
    }
    y += 0.8;
  }

  if (isReversed && transaction.reversedReason) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(225, 29, 72);
    const revWrapped = doc.splitTextToSize(`Reason: ${transaction.reversedReason}`, printableW);
    doc.text(revWrapped, leftX, y);
    y += revWrapped.length * 3.4 + 1;
  }

  // Customer Card (auto-sized rounded card so long names/phones/due dates never spill)
  if (customer) {
    const custPadX = 2.5;
    const custInnerW = printableW - custPadX * 2;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const custNameLines = doc.splitTextToSize(`Customer: ${customer.name}`, custInnerW);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    const custDetailLines: string[] = [];
    if (customer.phoneNumber) {
      custDetailLines.push(...doc.splitTextToSize(`Phone: ${customer.phoneNumber}`, custInnerW));
    }
    if (transaction.paymentMethod === 'credit' && customer.expectedRepaymentDate) {
      const dueStr = new Date(customer.expectedRepaymentDate).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      custDetailLines.push(...doc.splitTextToSize(`Repayment Due: ${dueStr}`, custInnerW));
    }
    if (customer.balanceCents > 0) {
      custDetailLines.push(
        ...doc.splitTextToSize(`Account Balance: ${formatUsd(customer.balanceCents)}`, custInnerW)
      );
    }

    const boxH =
      3.5 + custNameLines.length * 3.6 + (custDetailLines.length > 0 ? custDetailLines.length * 3.4 + 0.6 : 0) + 1.8;

    doc.setFillColor(254, 243, 199); // Amber 100
    doc.setDrawColor(252, 211, 77); // Amber 300
    doc.setLineWidth(0.25);
    doc.roundedRect(leftX, y, printableW, boxH, 1.5, 1.5, 'FD');

    let cy = y + 3.8;
    doc.setTextColor(146, 64, 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(custNameLines, leftX + custPadX, cy);
    cy += custNameLines.length * 3.6;

    if (custDetailLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.9);
      doc.text(custDetailLines, leftX + custPadX, cy);
    }

    y += boxH + 3;
  } else {
    y += 1.5;
  }

  // Items Header Bar
  doc.setLineDashPattern([], 0);
  doc.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.setLineWidth(0.45);
  doc.line(leftX, y, rightX, y);
  y += 1.2;

  doc.setFillColor(241, 245, 249);
  doc.rect(leftX, y, printableW, 5.5, 'F');
  doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.text('ITEM & QTY', leftX + 1.5, y + 3.9);
  doc.text('AMOUNT', rightX - 1.5, y + 3.9, { align: 'right' });
  y += 6.2;

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(leftX, y, rightX, y);
  y += 3.8;

  // Render Individual Line Items (width measured dynamically against amount text width!)
  const items = transaction.items && transaction.items.length > 0 ? transaction.items : null;

  if (items && items.length > 0) {
    items.forEach((item, index) => {
      const amountText = formatUsd(item.totalUsd);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.9);
      const amountW = doc.getTextWidth(amountText);
      const nameMaxW = Math.max(30, printableW - amountW - 4.5);

      const itemName = `${index + 1}. ${item.name}${item.unit ? ` (${item.unit})` : ''}`;
      const splitName = doc.splitTextToSize(itemName, nameMaxW);

      doc.setTextColor(15, 23, 42);
      doc.text(splitName, leftX + 0.5, y);
      doc.text(amountText, rightX - 0.5, y, { align: 'right' });

      y += splitName.length * 3.6;

      // Sub-line showing Qty x Unit Price + wrapped barcode
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.7);
      doc.setTextColor(100, 116, 139);
      const qtyPriceText = `${item.quantity} × ${formatUsd(item.unitPriceUsd)}${
        item.barcode ? ` [${item.barcode}]` : ''
      }`;
      const wrappedSub = doc.splitTextToSize(qtyPriceText, printableW - 3.5);
      doc.text(wrappedSub, leftX + 2.5, y);
      y += wrappedSub.length * 3.2;

      if (index < items.length - 1) {
        doc.setDrawColor(241, 245, 249);
        doc.setLineWidth(0.2);
        doc.line(leftX, y + 0.4, rightX, y + 0.4);
      }
      y += 2.6;
    });
  } else {
    const amountText = formatUsd(transaction.amountUsd);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    const amountW = doc.getTextWidth(amountText);
    const descMaxW = Math.max(30, printableW - amountW - 4.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    const desc = transaction.description || 'General Goods / Sale';
    const splitDesc = doc.splitTextToSize(desc, descMaxW);
    doc.text(splitDesc, leftX + 0.5, y);
    doc.setFont('helvetica', 'bold');
    doc.text(amountText, rightX - 0.5, y, { align: 'right' });
    y += Math.max(splitDesc.length * 3.8, 4.5) + 2;
  }

  // Notes Box if present
  if (transaction.notes) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.8);
    const splitNotes = doc.splitTextToSize(`Note: ${transaction.notes}`, printableW - 5);
    const noteBoxH = splitNotes.length * 3.3 + 3.2;

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.roundedRect(leftX, y, printableW, noteBoxH, 1.2, 1.2, 'FD');

    doc.setTextColor(71, 85, 105);
    doc.text(splitNotes, leftX + 2.5, y + 3.4);
    y += noteBoxH + 2.5;
  }

  // Highlighted TOTAL AMOUNT Card
  y += 1;
  const totalBoxH = 10;
  doc.setFillColor(isReversed ? 255 : 238, isReversed ? 241 : 242, isReversed ? 242 : 255);
  doc.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.setLineWidth(0.4);
  doc.roundedRect(leftX, y, printableW, totalBoxH, 1.5, 1.5, 'FD');

  const totalAmountStr = formatUsd(transaction.amountUsd);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('TOTAL AMOUNT:', leftX + 2.5, y + 6.4);

  const labelW = doc.getTextWidth('TOTAL AMOUNT:');
  const totalValMaxW = printableW - labelW - 7;
  fitFontSizeToWidth(doc, totalAmountStr, Math.max(20, totalValMaxW), 10.5, 7);
  doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.text(totalAmountStr, rightX - 2.5, y + 6.4, { align: 'right' });
  y += totalBoxH + 5;

  // Footer
  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([1, 1], 0);
  doc.line(leftX, y, rightX, y);
  doc.setLineDashPattern([], 0);
  y += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  const thankYouLines = doc.splitTextToSize('Maita Basa • Siyabonga • Thank You!', printableW);
  doc.text(thankYouLines, pageWidth / 2, y, { align: 'center' });
  y += thankYouLines.length * 3.6 + 0.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  const footerBrandLines = doc.splitTextToSize(
    `${brand.businessName} • Comfort Pocket Ledger`,
    printableW
  );
  doc.text(footerBrandLines, pageWidth / 2, y, { align: 'center' });
  y += footerBrandLines.length * 3.1;

  return y;
}

export function generateSaleReceiptPdf(
  transaction: Transaction,
  customSettings?: AppSettings,
  debtor?: DebtorWithBalance | null
): void {
  const settings = customSettings || getAppSettings();
  const tenant = getActiveTenant();
  const brand = resolveCompanyBrand(tenant, settings);

  let customer = debtor;
  if (!customer && transaction.debtorId) {
    const debtors = getAllDebtors();
    customer = debtors.find((d) => d.id === transaction.debtorId) || null;
  }

  // Pass 1: Measure exact rendered height on a tall temporary 80mm canvas
  const measureDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, 2000],
  });
  const finalY = renderReceiptDocument(measureDoc, { transaction, brand, customer });
  const exactHeight = Math.max(120, Math.ceil(finalY + 7));

  // Pass 2: Render crisp receipt onto exact-height 80mm sheet so zero content clips
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, exactHeight],
  });
  renderReceiptDocument(doc, { transaction, brand, customer });

  const receiptNumber = `REC-${transaction.id.slice(-6).toUpperCase()}`;
  const dateStr = new Date(transaction.createdAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const filename = `receipt_${receiptNumber.toLowerCase()}_${dateStr.replace(/\s+/g, '_')}.pdf`;
  doc.save(filename);
}
