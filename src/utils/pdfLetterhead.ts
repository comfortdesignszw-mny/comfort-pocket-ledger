/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Company Letterhead & Logo Image Processor for PDF Documents
 */

import { jsPDF } from 'jspdf';
import type { AppSettings, Tenant } from '../types';

export interface CompanyBrandInfo {
  businessName: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  workspaceCode: string;
  logoDataUrl: string | null;
}

function readLocalCachedLogoDataUrl(tenantId?: string | null): string | null {
  if (!tenantId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`pocket_ledger_logo_cache_${tenantId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: string; dataUrl?: string };
    return typeof parsed?.dataUrl === 'string' && parsed.dataUrl.startsWith('data:image/')
      ? parsed.dataUrl
      : null;
  } catch {
    return null;
  }
}

export function resolveCompanyBrand(
  tenant?: Tenant | null,
  settings?: Partial<AppSettings> | null
): CompanyBrandInfo {
  const cachedLogo = tenant?.logoKey ? readLocalCachedLogoDataUrl(tenant.id) : null;
  return {
    businessName:
      (tenant?.businessName || settings?.businessName || 'Comfort Pocket Ledger').trim(),
    address: (tenant?.address || settings?.address || '').trim(),
    city: (tenant?.city || settings?.city || '').trim(),
    phone: (tenant?.phoneWhatsapp || settings?.phoneNumber || '').trim(),
    email: (tenant?.email || settings?.email || '').trim(),
    workspaceCode: (tenant?.workspaceCode || '').trim(),
    logoDataUrl: tenant?.logoDataUrl || cachedLogo || settings?.logoDataUrl || null,
  };
}

export function getBrandLogoDisplaySrc(
  tenant?: Tenant | null,
  settings?: Partial<AppSettings> | null
): string | null {
  if (tenant?.logoUrl) return tenant.logoUrl;
  const cachedLogo = tenant?.logoKey ? readLocalCachedLogoDataUrl(tenant.id) : null;
  return tenant?.logoDataUrl || cachedLogo || settings?.logoDataUrl || null;
}

/**
 * Resizes and normalizes any user-uploaded image (PNG, JPG, WebP, SVG) into a compact PNG Data URL
 * suitable for jsPDF and Cloudflare D1 storage.
 */
export function processLogoFileToPngDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (PNG, JPG, or WebP).'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected logo file.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Empty image file.'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const targetW = Math.max(24, Math.round((img.width || maxDim) * scale));
        const targetH = Math.max(24, Math.round((img.height || maxDim) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas rendering unavailable.'));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        let dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.length > 360_000) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        }
        resolve(dataUrl);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function getJsPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return 'JPEG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'PNG';
}

/**
 * Scales down font size smoothly if a single-line metric (such as large currency amounts)
 * exceeds available column width.
 */
export function fitFontSizeToWidth(
  pdf: jsPDF,
  text: string,
  maxWidthMm: number,
  preferredSize: number,
  minSize = 6.5
): number {
  let size = preferredSize;
  pdf.setFontSize(size);
  while (size > minSize && pdf.getTextWidth(text) > maxWidthMm) {
    size = Number((size - 0.5).toFixed(1));
    pdf.setFontSize(size);
  }
  return size;
}

export function drawA4CompanyLetterhead(
  pdf: jsPDF,
  opts: {
    brand: CompanyBrandInfo;
    docBadgeTitle: string;
    docBadgeSub?: string;
    statusText?: string;
    accentRgb?: [number, number, number];
  }
): number {
  const pageW = 210;
  const marginX = 16;
  const accent = opts.accentRgb || [79, 70, 229]; // Indigo 600 default
  const { brand } = opts;

  // Measure right-side Document / Report Title Card first
  const badgeW = 58;
  const badgeX = pageW - marginX - badgeW;
  const badgePadX = 3.5;
  const badgeTextMaxW = badgeW - badgePadX * 2;
  const badgeTopY = 9;

  pdf.setFont('helvetica', 'bold');
  let badgeTitleSize = 11.5;
  pdf.setFontSize(badgeTitleSize);
  let badgeTitleLines = pdf.splitTextToSize(opts.docBadgeTitle.toUpperCase(), badgeTextMaxW);
  if (badgeTitleLines.length > 2) {
    badgeTitleSize = 9.5;
    pdf.setFontSize(badgeTitleSize);
    badgeTitleLines = pdf.splitTextToSize(opts.docBadgeTitle.toUpperCase(), badgeTextMaxW);
  }

  let badgeInnerY = badgeTopY + 6 + badgeTitleLines.length * (badgeTitleSize * 0.42);

  let badgeSubLines: string[] = [];
  if (opts.docBadgeSub) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.3);
    badgeSubLines = pdf.splitTextToSize(opts.docBadgeSub, badgeTextMaxW);
    badgeInnerY += 1.2 + badgeSubLines.length * 3.8;
  }

  let statusLines: string[] = [];
  if (opts.statusText) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.3);
    statusLines = pdf.splitTextToSize(opts.statusText, badgeTextMaxW);
    badgeInnerY += 1.0 + statusLines.length * 3.4;
  }

  const badgeH = Math.max(25, badgeInnerY - badgeTopY + 2.5);

  // Measure left column logo + text dimensions
  let hasValidLogo = false;
  let logoDrawProps: {
    fmt: 'PNG' | 'JPEG' | 'WEBP';
    drawX: number;
    drawY: number;
    drawW: number;
    drawH: number;
  } | null = null;
  const boxSize = 24;
  const boxX = marginX;
  const boxY = 9.5;

  if (brand.logoDataUrl) {
    try {
      const props = pdf.getImageProperties(brand.logoDataUrl);
      const ratio = Math.min((boxSize - 3) / props.width, (boxSize - 3) / props.height);
      const drawW = props.width * ratio;
      const drawH = props.height * ratio;
      logoDrawProps = {
        fmt: getJsPdfImageFormat(brand.logoDataUrl),
        drawX: boxX + (boxSize - drawW) / 2,
        drawY: boxY + (boxSize - drawH) / 2,
        drawW,
        drawH,
      };
      hasValidLogo = true;
    } catch {
      hasValidLogo = false;
    }
  }

  const textLeftX = hasValidLogo ? marginX + boxSize + 4.5 : marginX;
  const maxCompanyTextWidth = Math.max(60, badgeX - textLeftX - 5);

  pdf.setFont('helvetica', 'bold');
  let bizFontSize = 14;
  pdf.setFontSize(bizFontSize);
  let bizLines = pdf.splitTextToSize(brand.businessName.toUpperCase(), maxCompanyTextWidth);
  if (bizLines.length > 2) {
    bizFontSize = 11.5;
    pdf.setFontSize(bizFontSize);
    bizLines = pdf.splitTextToSize(brand.businessName.toUpperCase(), maxCompanyTextWidth);
  }

  let leftInfoY = 14 + bizLines.length * (bizFontSize * 0.39);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.1);
  const locationStr = [brand.address, brand.city].filter(Boolean).join(', ');
  const locLines = locationStr ? pdf.splitTextToSize(locationStr, maxCompanyTextWidth) : [];
  if (locLines.length > 0) {
    leftInfoY += locLines.length * 3.8 + 0.6;
  }

  const contactBits: string[] = [];
  if (brand.phone) contactBits.push(`Tel: ${brand.phone}`);
  if (brand.email) contactBits.push(brand.email);
  const contactLines =
    contactBits.length > 0 ? pdf.splitTextToSize(contactBits.join('  •  '), maxCompanyTextWidth) : [];
  if (contactLines.length > 0) {
    leftInfoY += contactLines.length * 3.8 + 0.6;
  }

  const wsLines = brand.workspaceCode
    ? pdf.splitTextToSize(`Workspace ID: ${brand.workspaceCode}`, maxCompanyTextWidth)
    : [];
  if (wsLines.length > 0) {
    leftInfoY += wsLines.length * 3.6 + 0.8;
  }

  const headerBottomY = Math.max(
    43,
    leftInfoY + 2.5,
    badgeTopY + badgeH + 4,
    hasValidLogo ? boxY + boxSize + 4 : 43
  );

  // 1) Subtle letterhead backdrop + top accent bar
  pdf.setFillColor(248, 250, 252);
  pdf.rect(0, 3.5, pageW, headerBottomY - 3.5, 'F');

  pdf.setFillColor(accent[0], accent[1], accent[2]);
  pdf.rect(0, 0, pageW, 3.5, 'F');

  // 2) Logo frame + image
  if (hasValidLogo && logoDrawProps && brand.logoDataUrl) {
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(boxX, boxY, boxSize, boxSize, 2, 2, 'FD');
    pdf.addImage(
      brand.logoDataUrl,
      logoDrawProps.fmt,
      logoDrawProps.drawX,
      logoDrawProps.drawY,
      logoDrawProps.drawW,
      logoDrawProps.drawH
    );
  }

  // 3) Company Name & Contact Details (NO slice truncation)
  let drawY = 14;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(bizFontSize);
  pdf.text(bizLines, textLeftX, drawY);
  drawY += bizLines.length * (bizFontSize * 0.39);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.1);
  pdf.setTextColor(71, 85, 105);

  if (locLines.length > 0) {
    pdf.text(locLines, textLeftX, drawY);
    drawY += locLines.length * 3.8 + 0.6;
  }
  if (contactLines.length > 0) {
    pdf.text(contactLines, textLeftX, drawY);
    drawY += contactLines.length * 3.8 + 0.6;
  }
  if (wsLines.length > 0) {
    pdf.setTextColor(accent[0], accent[1], accent[2]);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.text(wsLines, textLeftX, drawY);
  }

  // 4) Right-side Badge Card + Wrapped Text
  pdf.setFillColor(accent[0], accent[1], accent[2]);
  pdf.roundedRect(badgeX, badgeTopY, badgeW, badgeH, 2.5, 2.5, 'F');

  const badgeRightTextX = pageW - marginX - badgePadX;
  let badgeDrawY = badgeTopY + 6;
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(badgeTitleSize);
  pdf.text(badgeTitleLines, badgeRightTextX, badgeDrawY, { align: 'right' });
  badgeDrawY += badgeTitleLines.length * (badgeTitleSize * 0.42);

  if (badgeSubLines.length > 0) {
    badgeDrawY += 1.2;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.3);
    pdf.text(badgeSubLines, badgeRightTextX, badgeDrawY, { align: 'right' });
    badgeDrawY += badgeSubLines.length * 3.8;
  }

  if (statusLines.length > 0) {
    badgeDrawY += 1.0;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.3);
    pdf.text(statusLines, badgeRightTextX, badgeDrawY, { align: 'right' });
  }

  // 5) Crisp bottom letterhead divider
  pdf.setDrawColor(accent[0], accent[1], accent[2]);
  pdf.setLineWidth(0.7);
  pdf.line(marginX, headerBottomY, pageW - marginX, headerBottomY);

  return headerBottomY + 7;
}

export function drawA4PageFooter(
  pdf: jsPDF,
  brand: CompanyBrandInfo,
  pageNumber: number,
  totalPages: number
): void {
  const pageW = 210;
  const marginX = 16;

  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.3);
  pdf.line(marginX, 280, pageW - marginX, 280);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.4);
  pdf.setTextColor(100, 116, 139);

  const pageLabel = `Page ${pageNumber} of ${totalPages}`;
  const pageLabelW = pdf.getTextWidth(pageLabel);
  const maxMetaW = pageW - marginX * 2 - pageLabelW - 6;

  const leftMeta = [brand.businessName, brand.phone, brand.email].filter(Boolean).join('  •  ');
  const wrappedMeta = pdf.splitTextToSize(leftMeta, Math.max(60, maxMetaW));

  pdf.text(wrappedMeta.slice(0, 2), marginX, 285);
  pdf.text(pageLabel, pageW - marginX, 285, { align: 'right' });
}
