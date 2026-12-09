/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Customer Credit Reminder & Repayment Date Utilities
 * Builds warm, polite WhatsApp (`wa.me`) and SMS (`sms:`) links + overdue indicators.
 */

import type { DebtorWithBalance, InvoiceQuote } from '../types';
import { formatUsd } from './formatters';

export function buildWarmReminderMessage(params: {
  customerName: string;
  balanceCents: number;
  businessName?: string | null;
  expectedRepaymentDate?: number | null;
}): string {
  const biz = (params.businessName || 'our shop').trim();
  const balText = formatUsd(Math.max(0, params.balanceCents));
  const duePart = params.expectedRepaymentDate
    ? ` (expected by ${new Date(params.expectedRepaymentDate).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })})`
    : '';

  if (params.balanceCents > 0) {
    return `Warm greetings ${params.customerName}! Hope you are doing well. This is a friendly message from ${biz} regarding your customer credit balance of ${balText}${duePart}. Kindly reach out or pass by whenever convenient. Thank you so much for your continued support!`;
  }

  return `Warm greetings ${params.customerName}! Thank you for doing business with ${biz}. We truly appreciate your support and look forward to serving you again soon!`;
}

export function buildInvoiceReminderMessage(params: {
  customerName: string;
  docNumber: string;
  totalUsd: number;
  businessName?: string | null;
  dueOrValidUntil?: number | null;
}): string {
  const biz = (params.businessName || 'our company').trim();
  const amountText = formatUsd(Math.max(0, params.totalUsd));
  const dueText = params.dueOrValidUntil
    ? ` (due on ${new Date(params.dueOrValidUntil).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })})`
    : '';

  return `Warm greetings ${params.customerName}! This is a friendly payment reminder from ${biz} that Invoice ${params.docNumber} for ${amountText}${dueText} is now due for payment. Kindly process payment at your earliest convenience and let us know if you need a copy of the invoice. Thank you for your business!`;
}

export function normalizeWhatsAppDigits(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  let digits = trimmed.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) {
    digits = digits.slice(1);
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    digits = `263${digits.slice(1)}`;
  }
  digits = digits.replace(/\D/g, '');
  return digits.length >= 7 ? digits : null;
}

export function normalizeSmsNumber(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^\d+]/g, '');
  return cleaned.length >= 5 ? cleaned : null;
}

export function buildCustomerReminderLinks(
  customer: Pick<DebtorWithBalance, 'name' | 'phoneNumber' | 'balanceCents' | 'expectedRepaymentDate'>,
  businessName?: string | null
): {
  message: string;
  whatsappHref: string | null;
  smsHref: string | null;
} {
  const message = buildWarmReminderMessage({
    customerName: customer.name,
    balanceCents: customer.balanceCents,
    businessName,
    expectedRepaymentDate: customer.expectedRepaymentDate,
  });

  const waDigits = normalizeWhatsAppDigits(customer.phoneNumber);
  const smsNum = normalizeSmsNumber(customer.phoneNumber);

  return {
    message,
    whatsappHref: waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`
      : null,
    smsHref: smsNum ? `sms:${smsNum}?body=${encodeURIComponent(message)}` : null,
  };
}

export function buildInvoiceReminderLinks(
  invoice: Pick<InvoiceQuote, 'customerName' | 'customerPhone' | 'docNumber' | 'totalUsd' | 'dueOrValidUntil'>,
  businessName?: string | null
): {
  message: string;
  whatsappHref: string | null;
  smsHref: string | null;
} {
  const message = buildInvoiceReminderMessage({
    customerName: invoice.customerName,
    docNumber: invoice.docNumber,
    totalUsd: invoice.totalUsd,
    businessName,
    dueOrValidUntil: invoice.dueOrValidUntil,
  });

  const waDigits = normalizeWhatsAppDigits(invoice.customerPhone);
  const smsNum = normalizeSmsNumber(invoice.customerPhone);

  return {
    message,
    whatsappHref: waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`
      : null,
    smsHref: smsNum ? `sms:${smsNum}?body=${encodeURIComponent(message)}` : null,
  };
}

export function getRepaymentDateStatus(expectedRepaymentDate?: number | null, balanceCents = 0): {
  label: string;
  isOverdue: boolean;
  isDueToday: boolean;
} | null {
  if (!expectedRepaymentDate) return null;
  const formatted = new Date(expectedRepaymentDate).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  if (balanceCents <= 0) {
    return { label: `Repaid (${formatted})`, isOverdue: false, isDueToday: false };
  }

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const due = new Date(expectedRepaymentDate);
  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();

  if (dueStart < todayStart) {
    return { label: `Overdue (${formatted})`, isOverdue: true, isDueToday: false };
  }
  if (dueStart === todayStart) {
    return { label: `Due Today (${formatted})`, isOverdue: false, isDueToday: true };
  }
  return { label: `Due ${formatted}`, isOverdue: false, isDueToday: false };
}

export function timestampToDateInputValue(ts?: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dateInputValueToTimestamp(val: string): number | null {
  if (!val.trim()) return null;
  const parts = val.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
}

export function formatLocalDateKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function getDayMorningTimestamp(ts: number, hour = 8): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, 0, 0, 0).getTime();
}

