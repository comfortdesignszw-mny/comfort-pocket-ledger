/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Utility functions for USD Cents formatting, Date calculations,
 * and secure local PIN hashing.
 */

/**
 * Formats integer USD cents to readable string (e.g., 450 -> "$4.50")
 * Ensures 100% precision with zero float rounding glitches.
 */
export function formatUsd(cents: number | undefined | null): string {
  if (cents === undefined || cents === null || isNaN(cents)) {
    return '$0.00';
  }
  const isNegative = cents < 0;
  const absCents = Math.abs(cents);
  const dollars = Math.floor(absCents / 100);
  const remainder = absCents % 100;
  const remainderStr = remainder < 10 ? `0${remainder}` : `${remainder}`;
  return `${isNegative ? '-' : ''}$${dollars}.${remainderStr}`;
}

/**
 * Converts a decimal string (e.g., "4.50" or "4.5" or "10") to integer cents (450)
 */
export function parseToCents(amountStr: string): number {
  if (!amountStr) return 0;
  const cleanStr = amountStr.replace(/[^0-9.]/g, '');
  if (!cleanStr) return 0;
  
  const parts = cleanStr.split('.');
  const dollars = parseInt(parts[0] || '0', 10);
  let cents = 0;
  
  if (parts.length > 1) {
    const dec = parts[1].slice(0, 2);
    if (dec.length === 1) {
      cents = parseInt(dec, 10) * 10;
    } else if (dec.length === 2) {
      cents = parseInt(dec, 10);
    }
  }
  
  return (isNaN(dollars) ? 0 : dollars * 100) + cents;
}

/**
 * Formats a Unix timestamp to human-friendly local time or date
 */
export function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatShortDate(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/**
 * Checks if a timestamp belongs to today (local device time)
 */
export function isToday(timestamp: number): boolean {
  const now = new Date();
  const date = new Date(timestamp);
  return (
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate()
  );
}

/**
 * Checks if a timestamp belongs to yesterday
 */
export function isYesterday(timestamp: number): boolean {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const date = new Date(timestamp);
  return (
    yesterday.getFullYear() === date.getFullYear() &&
    yesterday.getMonth() === date.getMonth() &&
    yesterday.getDate() === date.getDate()
  );
}

/**
 * Returns the start of today in ms
 */
export function getStartOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Returns the start of the week (Monday) in ms
 */
export function getStartOfWeek(): number {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Returns the start of the month in ms
 */
export function getStartOfMonth(): number {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Returns N days ago in ms
 */
export function getDaysAgo(days: number): number {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Secure offline SHA-256 hash for 4-digit PIN verification
 */
export async function hashPin(pin: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`zimbabwe_ledger_salt_${pin}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}
