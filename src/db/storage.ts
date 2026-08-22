/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Local SQLite/Drift-style database layer for Comfort Pocket Ledger.
 * 
 * Architectural Guarantees:
 * 1. 100% Offline-First: Zero network calls. All data persists on-device.
 * 2. Integer Cents Precision: Every financial value is an integer count of cents.
 * 3. Computed Balance: Debtor balances are derived in real-time from ledger records,
 *    preventing synchronization drift.
 * 4. High Performance: Efficient memory caching + indexed lookup for 2,000+ records.
 */

import {
  Transaction,
  Debtor,
  DebtorPayment,
  StockItem,
  Vendor,
  AppSettings,
  DebtorWithBalance,
  ExpenseCategory,
} from '../types';
import { formatUsd } from '../utils/formatters';

const STORAGE_KEYS = {
  TRANSACTIONS: 'pocket_ledger_transactions_v1',
  DEBTORS: 'pocket_ledger_debtors_v1',
  DEBTOR_PAYMENTS: 'pocket_ledger_debtor_payments_v1',
  STOCK_ITEMS: 'pocket_ledger_stock_items_v1',
  VENDOR: 'pocket_ledger_vendor_v1',
  SETTINGS: 'pocket_ledger_settings_v1',
};

// Event listener subscribers for reactive state updates (Riverpod-style)
type StateChangeCallback = () => void;
const subscribers: Set<StateChangeCallback> = new Set();
let dbVersion = 0;

export function getDatabaseVersion(): number {
  return dbVersion;
}

export function subscribeToDatabase(callback: StateChangeCallback): () => void {
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
  };
}

function notifySubscribers() {
  dbVersion++;
  subscribers.forEach((cb) => {
    try {
      cb();
    } catch (e) {
      console.error('Error notifying database subscriber:', e);
    }
  });
}

// In-memory cache for fast, synchronous querying on low-spec devices
let transactionsCache: Transaction[] = [];
let debtorsCache: Debtor[] = [];
let debtorPaymentsCache: DebtorPayment[] = [];
let stockItemsCache: StockItem[] = [];
let vendorCache: Vendor | null = null;
let settingsCache: AppSettings = {
  businessName: "",
  ownerName: "",
  address: "",
  city: "Harare",
  phoneNumber: "",
  language: 'en',
  pinHash: null,
  isPinEnabled: false,
  currencySymbol: '$',
  themeMode: 'light',
};

let isInitialized = false;

export function initDatabase(): void {
  if (isInitialized) return;

  try {
    const rawVendor = localStorage.getItem(STORAGE_KEYS.VENDOR);
    if (rawVendor) {
      vendorCache = JSON.parse(rawVendor);
    } else {
      vendorCache = {
        id: 'vendor-1',
        businessName: "",
        ownerName: "",
        address: "",
        city: "Harare",
        phoneNumber: "",
        createdAt: Date.now(),
      };
      localStorage.setItem(STORAGE_KEYS.VENDOR, JSON.stringify(vendorCache));
    }

    const rawSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (rawSettings) {
      settingsCache = { ...settingsCache, ...JSON.parse(rawSettings) };
    } else {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settingsCache));
    }

    const rawDebtors = localStorage.getItem(STORAGE_KEYS.DEBTORS);
    debtorsCache = rawDebtors ? JSON.parse(rawDebtors) : [];

    const rawDebtorPayments = localStorage.getItem(STORAGE_KEYS.DEBTOR_PAYMENTS);
    debtorPaymentsCache = rawDebtorPayments ? JSON.parse(rawDebtorPayments) : [];

    const rawTransactions = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
    transactionsCache = rawTransactions ? JSON.parse(rawTransactions) : [];

    const rawStock = localStorage.getItem(STORAGE_KEYS.STOCK_ITEMS);
    stockItemsCache = rawStock ? JSON.parse(rawStock) : [];

    // Production policy: Fresh devices start with an empty state (no auto-seeding sample data)

    isInitialized = true;
  } catch (err) {
    console.error('Failed to initialize local database:', err);
  }
}

// -------------------------------------------------------------
// TRANSACTIONS DAO
// -------------------------------------------------------------

export function getAllTransactions(): Transaction[] {
  initDatabase();
  // Return sorted by date descending (newest first)
  return [...transactionsCache].sort((a, b) => b.createdAt - a.createdAt);
}

export function getTransactionsBetween(startMs: number, endMs: number): Transaction[] {
  initDatabase();
  return transactionsCache.filter((t) => t.createdAt >= startMs && t.createdAt <= endMs);
}

export function getTransactionById(id: string): Transaction | undefined {
  initDatabase();
  return transactionsCache.find((t) => t.id === id);
}

export function saveTransaction(tx: Omit<Transaction, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): Transaction {
  initDatabase();
  const id = tx.id || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = tx.createdAt || Date.now();

  const newTx: Transaction = {
    ...tx,
    id,
    createdAt,
  };

  const existingIndex = transactionsCache.findIndex((t) => t.id === id);
  if (existingIndex >= 0) {
    transactionsCache[existingIndex] = newTx;
  } else {
    transactionsCache.unshift(newTx);
  }

  persistTransactions();
  notifySubscribers();
  return newTx;
}

export function deleteTransaction(id: string): boolean {
  initDatabase();
  const initialLength = transactionsCache.length;
  transactionsCache = transactionsCache.filter((t) => t.id !== id);
  if (transactionsCache.length !== initialLength) {
    persistTransactions();
    notifySubscribers();
    return true;
  }
  return false;
}

function persistTransactions() {
  try {
    localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(transactionsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

// -------------------------------------------------------------
// DEBTORS & PAYMENTS DAO
// -------------------------------------------------------------

export function getAllDebtors(): DebtorWithBalance[] {
  initDatabase();

  return debtorsCache.map((debtor) => {
    // 1. Calculate sum of credit sales for this debtor
    const creditSales = transactionsCache.filter(
      (t) => t.paymentMethod === 'credit' && t.debtorId === debtor.id
    );
    const totalCreditCents = creditSales.reduce((acc, t) => acc + t.amountUsd, 0);

    // 2. Calculate sum of repayments made by this debtor
    const payments = debtorPaymentsCache.filter((p) => p.debtorId === debtor.id);
    const totalPaidCents = payments.reduce((acc, p) => acc + p.amountUsd, 0);

    // 3. Current computed balance owed
    const balanceCents = totalCreditCents - totalPaidCents;

    // Determine last activity date
    let lastActivityAt = debtor.createdAt;
    creditSales.forEach((s) => {
      if (s.createdAt > lastActivityAt) lastActivityAt = s.createdAt;
    });
    payments.forEach((p) => {
      if (p.createdAt > lastActivityAt) lastActivityAt = p.createdAt;
    });

    return {
      ...debtor,
      balanceCents,
      totalCreditCents,
      totalPaidCents,
      lastActivityAt,
    };
  }).sort((a, b) => b.balanceCents - a.balanceCents); // Sorted highest balance owed first!
}

export function getDebtorById(id: string): DebtorWithBalance | undefined {
  return getAllDebtors().find((d) => d.id === id);
}

export function createDebtor(name: string, phoneNumber?: string | null): Debtor {
  initDatabase();
  const newDebtor: Debtor = {
    id: `debtor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
    phoneNumber: phoneNumber?.trim() || null,
    createdAt: Date.now(),
  };

  debtorsCache.unshift(newDebtor);
  persistDebtors();
  notifySubscribers();
  return newDebtor;
}

export function updateDebtor(id: string, name: string, phoneNumber?: string | null): boolean {
  initDatabase();
  const debtor = debtorsCache.find((d) => d.id === id);
  if (debtor) {
    debtor.name = name.trim();
    debtor.phoneNumber = phoneNumber?.trim() || null;
    persistDebtors();
    notifySubscribers();
    return true;
  }
  return false;
}

export function deleteDebtor(id: string): boolean {
  initDatabase();
  debtorsCache = debtorsCache.filter((d) => d.id !== id);
  // Also clean up linked payments
  debtorPaymentsCache = debtorPaymentsCache.filter((p) => p.debtorId !== id);
  // Remove link from transactions but preserve the sales record
  transactionsCache = transactionsCache.map((t) => (t.debtorId === id ? { ...t, debtorId: null } : t));

  persistDebtors();
  persistDebtorPayments();
  persistTransactions();
  notifySubscribers();
  return true;
}

export function getDebtorHistory(debtorId: string): {
  creditSales: Transaction[];
  payments: DebtorPayment[];
  combinedHistory: Array<{
    id: string;
    type: 'credit_sale' | 'payment';
    amountUsd: number;
    createdAt: number;
    description?: string | null;
    notes?: string | null;
  }>;
} {
  initDatabase();
  const creditSales = transactionsCache.filter(
    (t) => t.paymentMethod === 'credit' && t.debtorId === debtorId
  );
  const payments = debtorPaymentsCache.filter((p) => p.debtorId === debtorId);

  const combinedHistory = [
    ...creditSales.map((s) => ({
      id: s.id,
      type: 'credit_sale' as const,
      amountUsd: s.amountUsd,
      createdAt: s.createdAt,
      description: s.description || 'Credit Sale',
      notes: s.notes,
    })),
    ...payments.map((p) => ({
      id: p.id,
      type: 'payment' as const,
      amountUsd: p.amountUsd,
      createdAt: p.createdAt,
      description: 'Debt Repayment',
      notes: p.notes,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt);

  return { creditSales, payments, combinedHistory };
}

export function recordDebtorPayment(
  debtorId: string,
  amountCents: number,
  notes?: string | null,
  createdAt?: number
): DebtorPayment {
  initDatabase();
  const payment: DebtorPayment = {
    id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    debtorId,
    amountUsd: amountCents,
    createdAt: createdAt || Date.now(),
    notes: notes?.trim() || null,
  };

  debtorPaymentsCache.unshift(payment);
  persistDebtorPayments();
  notifySubscribers();
  return payment;
}

export function deleteDebtorPayment(paymentId: string): boolean {
  initDatabase();
  debtorPaymentsCache = debtorPaymentsCache.filter((p) => p.id !== paymentId);
  persistDebtorPayments();
  notifySubscribers();
  return true;
}

export function getAllDebtorPayments(): DebtorPayment[] {
  initDatabase();
  return [...debtorPaymentsCache].sort((a, b) => b.createdAt - a.createdAt);
}

function persistDebtors() {
  try {
    localStorage.setItem(STORAGE_KEYS.DEBTORS, JSON.stringify(debtorsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

function persistDebtorPayments() {
  try {
    localStorage.setItem(STORAGE_KEYS.DEBTOR_PAYMENTS, JSON.stringify(debtorPaymentsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

// -------------------------------------------------------------
// STOCK ITEMS DAO
// -------------------------------------------------------------

export function getAllStockItems(): StockItem[] {
  initDatabase();
  return [...stockItemsCache];
}

export function findStockItemByBarcode(barcode: string): StockItem | undefined {
  if (!barcode) return undefined;
  initDatabase();
  const clean = barcode.trim();
  return stockItemsCache.find((s) => s.barcode && s.barcode.trim() === clean);
}

export function findStockItemById(id: string): StockItem | undefined {
  if (!id) return undefined;
  initDatabase();
  return stockItemsCache.find((s) => s.id === id);
}

export function saveStockItem(item: Omit<StockItem, 'id'> & { id?: string }): StockItem {
  initDatabase();
  const id = item.id || `stock_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const newItem: StockItem = {
    ...item,
    id,
    barcode: item.barcode?.trim() || null,
    costPriceUsd: item.costPriceUsd !== undefined ? item.costPriceUsd : null,
    sellingPriceUsd: item.sellingPriceUsd !== undefined ? item.sellingPriceUsd : null,
    lowStockThreshold: item.lowStockThreshold !== undefined ? item.lowStockThreshold : 5,
    category: item.category || null,
    lastRestockedAt: item.lastRestockedAt || Date.now(),
  };

  const existingIdx = stockItemsCache.findIndex((s) => s.id === id);
  if (existingIdx >= 0) {
    stockItemsCache[existingIdx] = newItem;
  } else {
    stockItemsCache.push(newItem);
  }

  persistStock();
  notifySubscribers();
  return newItem;
}

export function restockStockItem(
  id: string,
  quantityToAdd: number,
  costPriceUsd?: number | null,
  sellingPriceUsd?: number | null
): StockItem | undefined {
  initDatabase();
  const item = stockItemsCache.find((s) => s.id === id);
  if (!item) return undefined;

  const currentQty = item.quantityOnHand || 0;
  const updatedItem: StockItem = {
    ...item,
    quantityOnHand: Math.max(0, currentQty + quantityToAdd),
    costPriceUsd: costPriceUsd !== undefined ? costPriceUsd : item.costPriceUsd,
    sellingPriceUsd: sellingPriceUsd !== undefined ? sellingPriceUsd : item.sellingPriceUsd,
    lastRestockedAt: Date.now(),
  };

  const idx = stockItemsCache.findIndex((s) => s.id === id);
  stockItemsCache[idx] = updatedItem;
  persistStock();
  notifySubscribers();
  return updatedItem;
}

export function decrementStockQuantity(id: string, quantitySold: number): StockItem | undefined {
  initDatabase();
  const item = stockItemsCache.find((s) => s.id === id);
  if (!item) return undefined;

  const currentQty = item.quantityOnHand || 0;
  const updatedItem: StockItem = {
    ...item,
    quantityOnHand: Math.max(0, currentQty - quantitySold),
  };

  const idx = stockItemsCache.findIndex((s) => s.id === id);
  stockItemsCache[idx] = updatedItem;
  persistStock();
  notifySubscribers();
  return updatedItem;
}

export function decrementStockForItems(items: Array<{ stockItemId?: string | null; quantity: number }>): void {
  initDatabase();
  let hasChanges = false;
  items.forEach(({ stockItemId, quantity }) => {
    if (stockItemId && quantity > 0) {
      const idx = stockItemsCache.findIndex((s) => s.id === stockItemId);
      if (idx >= 0) {
        const currentQty = stockItemsCache[idx].quantityOnHand || 0;
        stockItemsCache[idx] = {
          ...stockItemsCache[idx],
          quantityOnHand: Math.max(0, currentQty - quantity),
        };
        hasChanges = true;
      }
    }
  });
  if (hasChanges) {
    persistStock();
    notifySubscribers();
  }
}

export function deleteStockItem(id: string): boolean {
  initDatabase();
  stockItemsCache = stockItemsCache.filter((s) => s.id !== id);
  persistStock();
  notifySubscribers();
  return true;
}

function persistStock() {
  try {
    localStorage.setItem(STORAGE_KEYS.STOCK_ITEMS, JSON.stringify(stockItemsCache));
  } catch (e) {
    console.error('LocalStorage persist error:', e);
  }
}

// -------------------------------------------------------------
// SETTINGS & VENDOR DAO
// -------------------------------------------------------------

export function getAppSettings(): AppSettings {
  initDatabase();
  return { ...settingsCache };
}

export function updateAppSettings(partial: Partial<AppSettings>): AppSettings {
  initDatabase();
  settingsCache = { ...settingsCache, ...partial };
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settingsCache));
  } catch (e) {
    console.error('Settings persist error:', e);
  }
  notifySubscribers();
  return settingsCache;
}

export function getVendor(): Vendor | null {
  initDatabase();
  return vendorCache;
}

export function updateVendor(
  businessName: string,
  ownerName: string,
  address?: string,
  city?: string,
  phoneNumber?: string
): Vendor {
  initDatabase();
  vendorCache = {
    id: vendorCache?.id || 'vendor-1',
    businessName: businessName.trim(),
    ownerName: ownerName.trim(),
    address: address !== undefined ? address.trim() : vendorCache?.address,
    city: city !== undefined ? city.trim() : vendorCache?.city,
    phoneNumber: phoneNumber !== undefined ? phoneNumber.trim() : vendorCache?.phoneNumber,
    createdAt: vendorCache?.createdAt || Date.now(),
  };
  try {
    localStorage.setItem(STORAGE_KEYS.VENDOR, JSON.stringify(vendorCache));
  } catch (e) {
    console.error('Vendor persist error:', e);
  }
  updateAppSettings({
    businessName: vendorCache.businessName || '',
    ownerName: vendorCache.ownerName || '',
    address: vendorCache.address || '',
    city: vendorCache.city || '',
    phoneNumber: vendorCache.phoneNumber || '',
  });
  return vendorCache;
}

// -------------------------------------------------------------
// EXPORT & BACKUP ENGINE
// -------------------------------------------------------------

export function exportDataAsCsv(): void {
  initDatabase();
  const transactions = getAllTransactions();
  const debtors = getAllDebtors();
  const debtorMap = new Map(debtors.map((d) => [d.id, d.name]));

  // 1. Transactions CSV
  let csvContent = 'Date,Time,Type,Amount (USD),Category/Payment Method,Customer (Debtor),Description,Notes\n';

  transactions.forEach((tx) => {
    const d = new Date(tx.createdAt);
    const dateStr = d.toISOString().split('T')[0];
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const debtorName = tx.debtorId ? (debtorMap.get(tx.debtorId) || 'Unknown') : '';
    const catOrMethod = tx.type === 'expense' ? (tx.category || 'Expense') : tx.paymentMethod.toUpperCase();
    const cleanDesc = (tx.description || '').replace(/"/g, '""');
    const cleanNotes = (tx.notes || '').replace(/"/g, '""');

    csvContent += `"${dateStr}","${timeStr}","${tx.type.toUpperCase()}","${(tx.amountUsd / 100).toFixed(2)}","${catOrMethod}","${debtorName}","${cleanDesc}","${cleanNotes}"\n`;
  });

  csvContent += '\n\n--- OUTSTANDING CREDIT / DEBTORS ---\n';
  csvContent += 'Customer Name,Phone Number,Total Credit Taken (USD),Total Repaid (USD),Current Balance Owed (USD)\n';

  debtors.forEach((d) => {
    csvContent += `"${d.name}","${d.phoneNumber || ''}","${(d.totalCreditCents / 100).toFixed(2)}","${(d.totalPaidCents / 100).toFixed(2)}","${(d.balanceCents / 100).toFixed(2)}"\n`;
  });

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `pocket_ledger_backup_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportDailyTransactionsCsv(targetTimestamp?: number): void {
  initDatabase();
  const targetDate = targetTimestamp ? new Date(targetTimestamp) : new Date();
  targetDate.setHours(0, 0, 0, 0);
  const dayStart = targetDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
  const dateIso = targetDate.toISOString().split('T')[0];

  const dailyTx = transactionsCache.filter(
    (tx) => tx.createdAt >= dayStart && tx.createdAt <= dayEnd
  ).sort((a, b) => a.createdAt - b.createdAt);

  const dailyPayments = debtorPaymentsCache.filter(
    (p) => p.createdAt >= dayStart && p.createdAt <= dayEnd
  ).sort((a, b) => a.createdAt - b.createdAt);

  const debtors = getAllDebtors();
  const debtorMap = new Map(debtors.map((d) => [d.id, d.name]));

  let cashSalesCents = 0;
  let ecocashSalesCents = 0;
  let creditSalesCents = 0;
  let debtorRepaymentsCents = 0;
  let totalExpensesCents = 0;

  let csvContent = `COMFORT POCKET LEDGER - DAILY SALES LOG FOR ${dateIso}\n`;
  csvContent += `Business:,"${vendorCache?.businessName || 'Market Trader'}"\n`;
  csvContent += `Owner:,"${vendorCache?.ownerName || 'Vendor'}"\n`;
  csvContent += `Generated:,"${new Date().toLocaleString()}"\n\n`;

  csvContent += 'Time,Type,Amount (USD),Payment/Category,Customer (Debtor),Description,Notes\n';

  // Merge transactions and debtor payments in chronological order
  const combinedEntries: Array<{
    createdAt: number;
    timeStr: string;
    type: string;
    amountUsd: number;
    paymentOrCategory: string;
    debtorName: string;
    description: string;
    notes: string;
  }> = [];

  dailyTx.forEach((tx) => {
    const d = new Date(tx.createdAt);
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const debtorName = tx.debtorId ? (debtorMap.get(tx.debtorId) || 'Customer') : '';
    const catOrMethod = tx.type === 'expense' ? (tx.category || 'Expense') : tx.paymentMethod.toUpperCase();
    
    if (tx.type === 'sale') {
      if (tx.paymentMethod === 'cash') cashSalesCents += tx.amountUsd;
      else if (tx.paymentMethod === 'ecocash') ecocashSalesCents += tx.amountUsd;
      else if (tx.paymentMethod === 'credit') creditSalesCents += tx.amountUsd;
    } else {
      totalExpensesCents += tx.amountUsd;
    }

    combinedEntries.push({
      createdAt: tx.createdAt,
      timeStr,
      type: tx.type.toUpperCase(),
      amountUsd: tx.amountUsd,
      paymentOrCategory: catOrMethod,
      debtorName,
      description: tx.description || '',
      notes: tx.notes || '',
    });
  });

  dailyPayments.forEach((p) => {
    const d = new Date(p.createdAt);
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const debtorName = debtorMap.get(p.debtorId) || 'Customer';
    debtorRepaymentsCents += p.amountUsd;

    combinedEntries.push({
      createdAt: p.createdAt,
      timeStr,
      type: 'DEBT_REPAYMENT',
      amountUsd: p.amountUsd,
      paymentOrCategory: 'CASH (REPAID)',
      debtorName,
      description: `Debt Repayment received from ${debtorName}`,
      notes: p.notes || '',
    });
  });

  combinedEntries.sort((a, b) => a.createdAt - b.createdAt);

  combinedEntries.forEach((entry) => {
    const cleanDesc = entry.description.replace(/"/g, '""');
    const cleanNotes = entry.notes.replace(/"/g, '""');
    csvContent += `"${entry.timeStr}","${entry.type}","${(entry.amountUsd / 100).toFixed(2)}","${entry.paymentOrCategory}","${entry.debtorName}","${cleanDesc}","${cleanNotes}"\n`;
  });

  // Collected Daily Sales = Cash Sales + EcoCash Sales + Debtor Repayments Received Today
  const totalCollectedDailySalesCents = cashSalesCents + ecocashSalesCents + debtorRepaymentsCents;
  const netProfitCents = totalCollectedDailySalesCents - totalExpensesCents;

  csvContent += '\n--- DAILY RECONCILIATION SUMMARY ---\n';
  csvContent += `Collected Daily Sales (USD),${(totalCollectedDailySalesCents / 100).toFixed(2)}\n`;
  csvContent += `Cash Sales (USD),${(cashSalesCents / 100).toFixed(2)}\n`;
  csvContent += `EcoCash Sales (USD),${(ecocashSalesCents / 100).toFixed(2)}\n`;
  csvContent += `Debt Repayments Collected (USD),${(debtorRepaymentsCents / 100).toFixed(2)}\n`;
  csvContent += `Total Expenses (USD),${(totalExpensesCents / 100).toFixed(2)}\n`;
  csvContent += `Net Profit/Loss (USD),${(netProfitCents / 100).toFixed(2)}\n`;
  csvContent += `Credit Sales Recorded (Debtors A/C) (USD),${(creditSalesCents / 100).toFixed(2)}\n`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `daily_sales_log_${dateIso}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportDailyTransactionsJson(targetTimestamp?: number): void {
  initDatabase();
  const targetDate = targetTimestamp ? new Date(targetTimestamp) : new Date();
  targetDate.setHours(0, 0, 0, 0);
  const dayStart = targetDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
  const dateIso = targetDate.toISOString().split('T')[0];

  const dailyTx = transactionsCache.filter(
    (tx) => tx.createdAt >= dayStart && tx.createdAt <= dayEnd
  ).sort((a, b) => a.createdAt - b.createdAt);

  const dailyPayments = debtorPaymentsCache.filter(
    (p) => p.createdAt >= dayStart && p.createdAt <= dayEnd
  ).sort((a, b) => a.createdAt - b.createdAt);

  let cashSalesCents = 0;
  let ecocashSalesCents = 0;
  let creditSalesCents = 0;
  let debtorRepaymentsCents = 0;
  let totalExpensesCents = 0;

  dailyTx.forEach((tx) => {
    if (tx.type === 'sale') {
      if (tx.paymentMethod === 'cash') cashSalesCents += tx.amountUsd;
      else if (tx.paymentMethod === 'ecocash') ecocashSalesCents += tx.amountUsd;
      else if (tx.paymentMethod === 'credit') creditSalesCents += tx.amountUsd;
    } else {
      totalExpensesCents += tx.amountUsd;
    }
  });

  dailyPayments.forEach((p) => {
    debtorRepaymentsCents += p.amountUsd;
  });

  const totalCollectedDailySalesCents = cashSalesCents + ecocashSalesCents + debtorRepaymentsCents;
  const netProfitCents = totalCollectedDailySalesCents - totalExpensesCents;

  const dailyExport = {
    logType: 'Daily Sales & Expense Log',
    date: dateIso,
    exportedAt: new Date().toISOString(),
    vendor: vendorCache,
    summary: {
      collectedDailySalesUsd: totalCollectedDailySalesCents / 100,
      cashSalesUsd: cashSalesCents / 100,
      ecocashSalesUsd: ecocashSalesCents / 100,
      debtRepaymentsCollectedUsd: debtorRepaymentsCents / 100,
      creditSalesRecordedUsd: creditSalesCents / 100,
      totalExpensesUsd: totalExpensesCents / 100,
      netProfitUsd: netProfitCents / 100,
      totalTransactionsCount: dailyTx.length,
      totalRepaymentsCount: dailyPayments.length,
    },
    transactions: dailyTx,
    debtorRepayments: dailyPayments,
  };

  const jsonString = JSON.stringify(dailyExport, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `daily_sales_log_${dateIso}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportFullJsonBackup(): void {
  initDatabase();
  const fullBackup = {
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    vendor: vendorCache,
    settings: settingsCache,
    transactions: transactionsCache,
    debtors: debtorsCache,
    debtorPayments: debtorPaymentsCache,
    stockItems: stockItemsCache,
  };

  const jsonString = JSON.stringify(fullBackup, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `pocket_ledger_database_${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function clearEntireDatabase(): void {
  transactionsCache = [];
  debtorsCache = [];
  debtorPaymentsCache = [];
  stockItemsCache = [];
  localStorage.removeItem(STORAGE_KEYS.TRANSACTIONS);
  localStorage.removeItem(STORAGE_KEYS.DEBTORS);
  localStorage.removeItem(STORAGE_KEYS.DEBTOR_PAYMENTS);
  localStorage.removeItem(STORAGE_KEYS.STOCK_ITEMS);
  notifySubscribers();
}

// -------------------------------------------------------------
// REALISTIC MARKET DATA SEEDING (FOR TESTING 2GB RAM / 2000 RECORDS)
// -------------------------------------------------------------

export function seedMarketData(recordCount: number = 50): void {
  initDatabase();

  const sampleDebtorProfiles = [
    { name: 'Mai Panashe (Hairdresser)', phone: '+263 77 234 5678' },
    { name: 'Baba Tinashe (Kombi Driver)', phone: '+263 71 890 1234' },
    { name: 'Amai Rudo (Vegetable Corner)', phone: '+263 77 456 7890' },
    { name: 'Brother Farai (Phone Repairs)', phone: '+263 73 345 6789' },
    { name: 'Tete Chipo (Clothing Stall)', phone: '+263 78 567 8901' },
    { name: 'Gogo Nyasha', phone: '+263 77 112 2334' },
    { name: 'Sekuru Mutasa', phone: '+263 71 998 8776' },
    { name: 'Kudzi Mechanic', phone: '+263 77 654 3210' },
  ];

  const existingDebtors = sampleDebtorProfiles.map((d) => createDebtor(d.name, d.phone));

  const saleItems = [
    { desc: 'Tomatoes (Wooden basket)', amount: 200 },
    { desc: 'Tomatoes (Small cup)', amount: 50 },
    { desc: 'Cooking Oil 2L (Pure Drop)', amount: 450 },
    { desc: 'Econet Airtime $1 USD', amount: 100 },
    { desc: 'Econet Airtime $2 USD', amount: 200 },
    { desc: 'NetOne Airtime $1 USD', amount: 100 },
    { desc: 'Cabbage (Medium head)', amount: 100 },
    { desc: 'Onions (1kg pocket)', amount: 150 },
    { desc: 'Green Pepper (5 pack)', amount: 100 },
    { desc: 'Eggs (Crate of 30)', amount: 450 },
    { desc: 'Eggs (Half crate 15)', amount: 250 },
    { desc: 'Mazoe Orange Crush 2L', amount: 350 },
    { desc: 'Sugar 2kg (Gold Star)', amount: 260 },
    { desc: 'Rice 2kg (Mahatma)', amount: 280 },
    { desc: 'Flour 2kg (Gloria)', amount: 220 },
    { desc: 'Bathing Soap (Geisha)', amount: 120 },
    { desc: 'Washing Powder 500g', amount: 150 },
    { desc: 'Matches (Box of 10)', amount: 100 },
    { desc: 'Potatoes (Pocket 15kg)', amount: 900 },
  ];

  const expenseItems: Array<{ cat: ExpenseCategory; desc: string; amount: number }> = [
    { cat: 'Stock/Restock', desc: 'Restock wholesale cooking oil & sugar', amount: 4500 },
    { cat: 'Stock/Restock', desc: 'Restock fresh tomatoes & onions from farm truck', amount: 3200 },
    { cat: 'Stock/Restock', desc: 'Airtime bulk pin cards from distributor', amount: 5000 },
    { cat: 'Transport', desc: 'Kombi transport fare to Mbare wholesale', amount: 150 },
    { cat: 'Transport', desc: 'Push-cart (Gonyeti) offloading fee', amount: 100 },
    { cat: 'Rent/Stall fee', desc: 'City Council Daily Stall Ticket', amount: 200 },
    { cat: 'Airtime/Data', desc: 'Personal WhatsApp bundle', amount: 100 },
    { cat: 'Food', desc: 'Lunch (Sadza & Chicken stall)', amount: 150 },
    { cat: 'Other', desc: 'Plastic packing bags (pack of 100)', amount: 120 },
  ];

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const newTransactions: Transaction[] = [];

  for (let i = 0; i < recordCount; i++) {
    // Spread evenly across the past 30 days
    const dayOffset = Math.floor(Math.random() * 30);
    const hourOffset = Math.floor(Math.random() * 12) + 7; // 7am to 7pm market hours
    const minuteOffset = Math.floor(Math.random() * 60);
    const txTime = now - dayOffset * dayMs + (hourOffset - 12) * 3600000 + minuteOffset * 60000;

    const isExpense = Math.random() < 0.22; // 22% expenses, 78% sales

    if (isExpense) {
      const exp = expenseItems[Math.floor(Math.random() * expenseItems.length)];
      newTransactions.push({
        id: `seed_exp_${i}_${Date.now()}`,
        type: 'expense',
        amountUsd: exp.amount + Math.floor(Math.random() * 5) * 10,
        description: exp.desc,
        category: exp.cat,
        paymentMethod: 'cash',
        debtorId: null,
        createdAt: txTime,
        notes: null,
      });
    } else {
      const sale = saleItems[Math.floor(Math.random() * saleItems.length)];
      const randPay = Math.random();
      let payMethod: 'cash' | 'ecocash' | 'credit' = 'cash';
      let debtorId: string | null = null;

      if (randPay > 0.85) {
        payMethod = 'credit';
        debtorId = existingDebtors[Math.floor(Math.random() * existingDebtors.length)].id;
      } else if (randPay > 0.65) {
        payMethod = 'ecocash';
      }

      newTransactions.push({
        id: `seed_sale_${i}_${Date.now()}`,
        type: 'sale',
        amountUsd: sale.amount,
        description: sale.desc,
        category: null,
        paymentMethod: payMethod,
        debtorId: debtorId,
        createdAt: txTime,
        notes: payMethod === 'credit' ? 'Promised to pay Friday' : null,
      });
    }
  }

  // Also seed some debtor repayments
  existingDebtors.forEach((d) => {
    const paymentCount = Math.floor(Math.random() * 3) + 1;
    for (let j = 0; j < paymentCount; j++) {
      const payTime = now - Math.floor(Math.random() * 15) * dayMs;
      debtorPaymentsCache.push({
        id: `seed_pay_${d.id}_${j}`,
        debtorId: d.id,
        amountUsd: (Math.floor(Math.random() * 4) + 1) * 100, // $1 to $4
        createdAt: payTime,
        notes: 'Partial cash payment at stall',
      });
    }
  });

  transactionsCache = [...newTransactions, ...transactionsCache];
  persistTransactions();
  persistDebtorPayments();
  notifySubscribers();
}
