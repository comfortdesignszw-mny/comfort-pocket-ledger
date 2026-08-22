/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Domain models for Comfort Pocket Ledger (Zimbabwe Informal Sector Bookkeeping)
 * Note on schema decisions:
 * 1. All monetary amounts are stored as INTEGER CENTS (e.g., $1.50 = 150 cents)
 *    to prevent IEEE 754 floating-point rounding errors in financial ledger calculations.
 * 2. Debtor balances are strictly COMPUTED from (sum of credit sales - sum of repayments),
 *    never stored as a static balance field, eliminating drift bugs.
 */

export type TransactionType = 'sale' | 'expense';

export type PaymentMethod = 'cash' | 'ecocash' | 'credit';

export type ExpenseCategory = 
  | 'Stock/Restock'
  | 'Transport'
  | 'Rent/Stall fee'
  | 'Airtime/Data'
  | 'Food'
  | 'Other';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Stock/Restock',
  'Transport',
  'Rent/Stall fee',
  'Airtime/Data',
  'Food',
  'Other',
];

export interface Vendor {
  id: string;
  businessName: string | null;
  ownerName: string | null;
  address?: string | null;
  city?: string | null;
  phoneNumber?: string | null;
  createdAt: number;
}

export interface TransactionLineItem {
  id: string;
  stockItemId?: string | null;
  name: string;
  quantity: number;
  unitPriceUsd: number; // in integer USD cents
  totalUsd: number; // in integer USD cents (quantity * unitPriceUsd)
  unit?: string; // e.g. "kg", "crate", "item", "bottle", "packet"
  barcode?: string | null;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  /** Amount in integer USD cents (e.g. $4.50 is 450) */
  amountUsd: number;
  description?: string | null;
  category?: ExpenseCategory | string | null;
  paymentMethod: PaymentMethod;
  /** Foreign key to Debtors table. Only present if paymentMethod === 'credit' */
  debtorId?: string | null;
  stockItemId?: string | null;
  quantitySold?: number | null;
  unitPriceUsd?: number | null;
  /** Itemized list of products in this sale / receipt */
  items?: TransactionLineItem[];
  createdAt: number; // Unix timestamp ms
  notes?: string | null;
}

export interface Debtor {
  id: string;
  name: string;
  phoneNumber?: string | null;
  createdAt: number; // Unix timestamp ms
}

export interface DebtorPayment {
  id: string;
  debtorId: string;
  /** Amount in integer USD cents */
  amountUsd: number;
  createdAt: number; // Unix timestamp ms
  notes?: string | null;
}

export interface StockItem {
  id: string;
  name: string;
  barcode?: string | null;
  unit: string; // e.g., "kg", "crate", "item", "litre", "packet", "bundle", "bottle"
  costPriceUsd?: number | null; // Cost price in integer cents
  sellingPriceUsd?: number | null; // Default selling price in integer cents
  quantityOnHand?: number | null;
  lowStockThreshold?: number | null; // Custom threshold when quantityOnHand triggers low-stock alert
  lastRestockedAt?: number | null;
  category?: string | null;
}

export interface DebtorWithBalance extends Debtor {
  /** Computed as: sum(credit sales) - sum(payments) in cents */
  balanceCents: number;
  totalCreditCents: number;
  totalPaidCents: number;
  lastActivityAt: number;
}

export type SupportedLanguage = 'en' | 'sn' | 'nd';

export interface AppSettings {
  businessName: string;
  ownerName: string;
  address?: string;
  city?: string;
  phoneNumber?: string;
  language: SupportedLanguage;
  pinHash: string | null;
  isPinEnabled: boolean;
  currencySymbol: string;
  themeMode: 'light' | 'dark';
}
