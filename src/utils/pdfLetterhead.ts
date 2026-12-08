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

export function resolveCompanyBrand(
  tenant?: Tenant | null,
  settings?: Partial<AppSettings> | null
): CompanyBrandInfo {
  return {
    businessName:
      (tenant?.businessName || settings?.businessName || 'Comfort Pocket Ledger').trim(),
    address: (tenant?.address || settings?.address || '').trim(),
    city: (tenant?.city || settings?.city || '').trim(),
    phone: (tenant?.phoneWhatsapp || settings?.phoneNumber || '').trim(),
    email: (tenant?.email || settings?.email || '').trim(),
    workspaceCode: (tenant?.workspaceCode || '').trim(),
    logoDataUrl: tenant?.logoDataUrl || settings?.logoDataUrl || null,
  };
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
          // Fallback to JPEG compression if PNG still exceeds threshold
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

function getJsPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return 'JPEG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'PNG';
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
  const accent = opts.accentRgb || [79, 70, 229]; // Indigo 600 default
  const { brand } = opts;

  // Top executive brand accent stripe
  pdf.setFillColor(accent[0], accent[1], accent[2]);
  pdf.rect(0, 0, pageW, 3.5, 'F');

  // Subtle letterhead backdrop
  pdf.setFillColor(248, 250, 252);
  pdf.rect(0, 3.5, pageW, 39.5, 'F');

  let textLeftX = 16;

  // Render company logo cleanly on the left if uploaded
  if (brand.logoDataUrl) {
    try {
      const boxSize = 24;
      const boxX = 16;
      const boxY = 10;
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.3);
      pdf.roundedRect(boxX, boxY, boxSize, boxSize, 2, 2, 'FD');

      const props = pdf.getImageProperties(brand.logoDataUrl);
      const ratio = Math.min((boxSize - 3) / props.width, (boxSize - 3) / props.height);
      const drawW = props.width * ratio;
      const drawH = props.height * ratio;
      const drawX = boxX + (boxSize - drawW) / 2;
      const drawY = boxY + (boxSize - drawH) / 2;

      pdf.addImage(
        brand.logoDataUrl,
        getJsPdfImageFormat(brand.logoDataUrl),
        drawX,
        drawY,
        drawW,
        drawH
      );
      textLeftX = 44;
    } catch {
      // Fallback gracefully if image metadata fails
      textLeftX = 16;
    }
  }

  // Company Title + Contact Details
  const maxCompanyTextWidth = 96;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14.5);
  const bizLines = pdf.splitTextToSize(brand.businessName.toUpperCase(), maxCompanyTextWidth);
  pdf.text(bizLines.slice(0, 2), textLeftX, 14.5);

  let infoY = 14.5 + Math.min(bizLines.length, 2) * 5.2;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(71, 85, 105);

  const locationStr = [brand.address, brand.city].filter(Boolean).join(', ');
  if (locationStr) {
    const locLines = pdf.splitTextToSize(locationStr, maxCompanyTextWidth);
    pdf.text(locLines.slice(0, 1), textLeftX, infoY);
    infoY += 4.1;
  }

  const contactBits: string[] = [];
  if (brand.phone) contactBits.push(`Tel: ${brand.phone}`);
  if (brand.email) contactBits.push(brand.email);
  if (contactBits.length > 0) {
    const contactLines = pdf.splitTextToSize(contactBits.join('  •  '), maxCompanyTextWidth);
    pdf.text(contactLines.slice(0, 1), textLeftX, infoY);
    infoY += 4.1;
  }

  if (brand.workspaceCode) {
    pdf.setTextColor(accent[0], accent[1], accent[2]);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.text(`Workspace ID: ${brand.workspaceCode}`, textLeftX, infoY);
  }

  // Right-side Document / Report Title Card
  const badgeW = 54;
  const badgeX = pageW - 16 - badgeW;
  pdf.setFillColor(accent[0], accent[1], accent[2]);
  pdf.roundedRect(badgeX, 9.5, badgeW, 25, 2.5, 2.5, 'F');

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12.5);
  const badgeTitleLines = pdf.splitTextToSize(opts.docBadgeTitle.toUpperCase(), badgeW - 6);
  pdf.text(badgeTitleLines.slice(0, 2), pageW - 19, 17, { align: 'right' });

  if (opts.docBadgeSub) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text(opts.docBadgeSub, pageW - 19, 25, { align: 'right' });
  }
  if (opts.statusText) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.3);
    pdf.text(opts.statusText, pageW - 19, 30.5, { align: 'right' });
  }

  // Crisp bottom letterhead divider
  pdf.setDrawColor(accent[0], accent[1], accent[2]);
  pdf.setLineWidth(0.7);
  pdf.line(16, 43, pageW - 16, 43);

  return 50;
}

export function drawA4PageFooter(
  pdf: jsPDF,
  brand: CompanyBrandInfo,
  pageNumber: number,
  totalPages: number
): void {
  const pageW = 210;
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.3);
  pdf.line(16, 282, pageW - 16, 282);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(100, 116, 139);
  const leftMeta = [brand.businessName, brand.phone, brand.email].filter(Boolean).join('  •  ');
  pdf.text(leftMeta, 16, 287);
  pdf.text(`Page ${pageNumber} of ${totalPages}`, pageW - 16, 287, { align: 'right' });
}
