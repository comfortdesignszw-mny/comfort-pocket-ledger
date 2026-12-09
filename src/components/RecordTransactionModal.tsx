/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * High-speed Record Sale / Record Expense modal with Multi-Product Receipt support.
 * Supports Camera Barcode Scanning, multi-item cart selection, price overrides,
 * quantity steppers, itemized PDF receipt generation, and debtor credit accounting.
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  Check,
  UserPlus,
  Users,
  Tag,
  AlertCircle,
  ArrowUpRight,
  ArrowDownLeft,
  FileText,
  Plus,
  Minus,
  RotateCcw,
  Camera,
  Barcode,
  Package,
  Layers,
  Sparkles,
  Search,
  Trash2,
  Receipt,
  ShoppingCart,
  PlusCircle,
} from 'lucide-react';
import {
  Transaction,
  TransactionLineItem,
  TransactionType,
  PaymentMethod,
  ExpenseCategory,
  EXPENSE_CATEGORIES,
  DebtorWithBalance,
  StockItem,
} from '../types';
import {
  saveTransaction,
  getAllDebtors,
  getAllStockItems,
  createDebtor,
  updateDebtor,
  findStockItemByBarcode,
  decrementStockForItems,
  getActiveUser,
} from '../db/storage';
import { apiSubmitEditRequest } from '../db/api';
import { syncWithServer } from '../db/sync';
import { parseToCents, formatUsd } from '../utils/formatters';
import {
  timestampToDateInputValue,
  dateInputValueToTimestamp,
} from '../utils/customerReminders';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { Keypad } from './Keypad';
import { Translations } from '../i18n/translations';
import { playSuccessChime } from '../utils/audio';

interface RecordTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: TransactionType;
  initialStockItem?: StockItem | null;
  editingTransaction?: Transaction | null;
  t: Translations;
  onSuccess?: (tx: Transaction, customMessage?: string) => void;
}

interface QuickItem {
  id: string;
  name: string;
  defaultPriceCents?: number;
  category?: ExpenseCategory;
}

const COMMON_SALE_ITEMS: QuickItem[] = [
  { id: 'tomatoes', name: 'Tomatoes', defaultPriceCents: 200 },
  { id: 'oil', name: 'Cooking Oil 2L', defaultPriceCents: 450 },
  { id: 'airtime1', name: 'Airtime $1', defaultPriceCents: 100 },
  { id: 'airtime2', name: 'Airtime $2', defaultPriceCents: 200 },
  { id: 'onions', name: 'Onions 1kg', defaultPriceCents: 150 },
  { id: 'cabbage', name: 'Cabbage', defaultPriceCents: 100 },
  { id: 'eggs', name: 'Eggs (Crate)', defaultPriceCents: 450 },
  { id: 'sugar', name: 'Sugar 2kg', defaultPriceCents: 250 },
  { id: 'rice', name: 'Rice 2kg', defaultPriceCents: 200 },
  { id: 'bread', name: 'Bread', defaultPriceCents: 100 },
  { id: 'mazoe', name: 'Mazoe 2L', defaultPriceCents: 350 },
  { id: 'matches', name: 'Matches (Box)', defaultPriceCents: 25 },
  { id: 'soap', name: 'Washing Soap', defaultPriceCents: 100 },
  { id: 'flour', name: 'Meal Meal 10kg', defaultPriceCents: 650 },
];

const COMMON_EXPENSE_ITEMS: QuickItem[] = [
  { id: 'restock', name: 'Wholesale restock', category: 'Stock/Restock', defaultPriceCents: 2000 },
  { id: 'kombi', name: 'Kombi fare', category: 'Transport', defaultPriceCents: 150 },
  { id: 'stall', name: 'Stall ticket / Fee', category: 'Rent/Stall fee', defaultPriceCents: 100 },
  { id: 'gonyeti', name: 'Pushcart (Gonyeti)', category: 'Transport', defaultPriceCents: 100 },
  { id: 'lunch', name: 'Sadza lunch', category: 'Food', defaultPriceCents: 150 },
  { id: 'data', name: 'WhatsApp data bundle', category: 'Airtime/Data', defaultPriceCents: 100 },
  { id: 'bags', name: 'Plastic carrier bags', category: 'Stock/Restock', defaultPriceCents: 100 },
  { id: 'cleaning', name: 'Cleaning fee', category: 'Rent/Stall fee', defaultPriceCents: 50 },
];

export const RecordTransactionModal: React.FC<RecordTransactionModalProps> = ({
  isOpen,
  onClose,
  initialType = 'sale',
  initialStockItem = null,
  editingTransaction = null,
  t,
  onSuccess,
}) => {
  const activeUser = getActiveUser();
  const isSupervisorEditing = Boolean(editingTransaction && activeUser?.role === 'supervisor');
  const isSalesRepEditing = Boolean(editingTransaction && activeUser?.role === 'sales_rep');

  const [type, setType] = useState<TransactionType>(editingTransaction ? editingTransaction.type : initialType);
  const [amountStr, setAmountStr] = useState<string>(
    editingTransaction ? (editingTransaction.amountUsd / 100).toFixed(2) : ''
  );
  const [description, setDescription] = useState<string>(editingTransaction?.description || '');
  const [selectedExpenseItemIds, setSelectedExpenseItemIds] = useState<string[]>([]);
  const [downloadPdfOnSave, setDownloadPdfOnSave] = useState<boolean>(true);
  const [editReason, setEditReason] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(editingTransaction?.paymentMethod || 'cash');
  const [category, setCategory] = useState<ExpenseCategory>(
    (editingTransaction?.category as ExpenseCategory) || 'Stock/Restock'
  );
  const [selectedDebtorId, setSelectedDebtorId] = useState<string>(editingTransaction?.debtorId || '');
  const [notes, setNotes] = useState<string>(editingTransaction?.notes || '');

  // Multi-Product Line Items State for Sales
  const [lineItems, setLineItems] = useState<TransactionLineItem[]>(() => {
    if (editingTransaction?.items && editingTransaction.items.length > 0) {
      return editingTransaction.items;
    }
    if (initialStockItem) {
      const price = initialStockItem.sellingPriceUsd || 100;
      return [
        {
          id: `item_${Date.now()}_1`,
          stockItemId: initialStockItem.id,
          name: initialStockItem.name,
          quantity: 1,
          unitPriceUsd: price,
          totalUsd: price,
          unit: initialStockItem.unit,
          barcode: initialStockItem.barcode || undefined,
        },
      ];
    }
    return [];
  });

  // Custom Item Form Drawer / Input
  const [isAddingCustomItem, setIsAddingCustomItem] = useState<boolean>(false);
  const [customItemName, setCustomItemName] = useState<string>('');
  const [customItemPrice, setCustomItemPrice] = useState<string>('');
  const [customItemQty, setCustomItemQty] = useState<number>(1);

  // Barcode & Stock Linking state
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);

  // Inline debtor search / creation state
  const [debtorSearch, setDebtorSearch] = useState<string>('');
  const [stockSearch, setStockSearch] = useState<string>('');
  const [isAddingNewDebtor, setIsAddingNewDebtor] = useState<boolean>(false);
  const [newDebtorName, setNewDebtorName] = useState<string>('');
  const [newDebtorPhone, setNewDebtorPhone] = useState<string>('');
  const [creditRepaymentDateStr, setCreditRepaymentDateStr] = useState<string>(() => {
    if (editingTransaction?.debtorId) {
      const deb = getAllDebtors().find((d) => d.id === editingTransaction.debtorId);
      if (deb?.expectedRepaymentDate) {
        return timestampToDateInputValue(deb.expectedRepaymentDate);
      }
    }
    return '';
  });
  const [errorMessage, setErrorMessage] = useState<string>('');

  // Synchronize initial stock item if passed
  useEffect(() => {
    if (initialStockItem && lineItems.length === 0) {
      const price = initialStockItem.sellingPriceUsd || 100;
      setLineItems([
        {
          id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          stockItemId: initialStockItem.id,
          name: initialStockItem.name,
          quantity: 1,
          unitPriceUsd: price,
          totalUsd: price,
          unit: initialStockItem.unit,
          barcode: initialStockItem.barcode || undefined,
        },
      ]);
    }
  }, [initialStockItem]);

  // Recalculate total amount and auto description when lineItems change
  useEffect(() => {
    if (type === 'sale' && lineItems.length > 0) {
      const sumCents = lineItems.reduce((acc, item) => acc + item.totalUsd, 0);
      setAmountStr((sumCents / 100).toFixed(2));
      const descSummary = lineItems.map((item) => `${item.name} (x${item.quantity})`).join(', ');
      setDescription(descSummary);
    }
  }, [lineItems, type]);

  const handleAddStockProductToSale = (stockItem: StockItem) => {
    setErrorMessage('');
    const existingIndex = lineItems.findIndex((item) => item.stockItemId === stockItem.id);
    const unitPrice = stockItem.sellingPriceUsd || 100;

    if (existingIndex >= 0) {
      // Increment quantity
      const updated = [...lineItems];
      const existing = updated[existingIndex];
      const nextQty = existing.quantity + 1;
      updated[existingIndex] = {
        ...existing,
        quantity: nextQty,
        totalUsd: nextQty * existing.unitPriceUsd,
      };
      setLineItems(updated);
    } else {
      // Add new line item
      const newItem: TransactionLineItem = {
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        stockItemId: stockItem.id,
        name: stockItem.name,
        quantity: 1,
        unitPriceUsd: unitPrice,
        totalUsd: unitPrice,
        unit: stockItem.unit,
        barcode: stockItem.barcode || undefined,
      };
      setLineItems([...lineItems, newItem]);
    }
  };

  const handleAddQuickSaleItem = (quickItem: QuickItem) => {
    setErrorMessage('');
    const unitPrice = quickItem.defaultPriceCents || 100;
    const existingIndex = lineItems.findIndex((item) => item.name.toLowerCase() === quickItem.name.toLowerCase());

    if (existingIndex >= 0) {
      const updated = [...lineItems];
      const existing = updated[existingIndex];
      const nextQty = existing.quantity + 1;
      updated[existingIndex] = {
        ...existing,
        quantity: nextQty,
        totalUsd: nextQty * existing.unitPriceUsd,
      };
      setLineItems(updated);
    } else {
      const newItem: TransactionLineItem = {
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: quickItem.name,
        quantity: 1,
        unitPriceUsd: unitPrice,
        totalUsd: unitPrice,
      };
      setLineItems([...lineItems, newItem]);
    }
  };

  const handleAddCustomProduct = () => {
    if (!customItemName.trim()) {
      setErrorMessage('Please enter a product name');
      return;
    }
    const priceCents = parseToCents(customItemPrice);
    if (priceCents <= 0) {
      setErrorMessage('Please enter a valid price for the product');
      return;
    }
    const qty = Math.max(1, customItemQty);
    const newItem: TransactionLineItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: customItemName.trim(),
      quantity: qty,
      unitPriceUsd: priceCents,
      totalUsd: qty * priceCents,
    };
    setLineItems([...lineItems, newItem]);
    setCustomItemName('');
    setCustomItemPrice('');
    setCustomItemQty(1);
    setIsAddingCustomItem(false);
    setErrorMessage('');
  };

  const handleUpdateItemQuantity = (id: string, delta: number) => {
    const updated = lineItems
      .map((item) => {
        if (item.id === id) {
          const nextQty = item.quantity + delta;
          if (nextQty <= 0) return null;
          return {
            ...item,
            quantity: nextQty,
            totalUsd: nextQty * item.unitPriceUsd,
          };
        }
        return item;
      })
      .filter((item): item is TransactionLineItem => item !== null);

    setLineItems(updated);
    if (updated.length === 0) {
      setAmountStr('');
      setDescription('');
    }
  };

  const handleSetItemQuantityDirect = (id: string, qty: number) => {
    const validQty = Math.max(1, qty);
    const updated = lineItems.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          quantity: validQty,
          totalUsd: validQty * item.unitPriceUsd,
        };
      }
      return item;
    });
    setLineItems(updated);
  };

  const handleUpdateItemPrice = (id: string, newPriceStr: string) => {
    const priceCents = parseToCents(newPriceStr);
    const updated = lineItems.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          unitPriceUsd: priceCents,
          totalUsd: item.quantity * priceCents,
        };
      }
      return item;
    });
    setLineItems(updated);
  };

  const handleRemoveLineItem = (id: string) => {
    const updated = lineItems.filter((item) => item.id !== id);
    setLineItems(updated);
    if (updated.length === 0) {
      setAmountStr('');
      setDescription('');
    }
  };

  const handleClearAllItems = () => {
    setLineItems([]);
    setAmountStr('');
    setDescription('');
  };

  const handleBarcodeScanned = (scannedCode: string) => {
    const matchedItem = findStockItemByBarcode(scannedCode);

    if (matchedItem) {
      handleAddStockProductToSale(matchedItem);
      setErrorMessage('');
    } else {
      // Unrecognized barcode - offer to add as custom item
      setCustomItemName(`Item (${scannedCode})`);
      setIsAddingCustomItem(true);
      setErrorMessage(`Barcode ${scannedCode} not in inventory. Enter name and price to add to this sale.`);
    }
  };

  if (!isOpen) return null;

  const debtorsList: DebtorWithBalance[] = getAllDebtors();
  const filteredDebtors = debtorsList.filter((d) =>
    d.name.toLowerCase().includes(debtorSearch.toLowerCase())
  );

  const localStockItems: StockItem[] = getAllStockItems();
  const filteredStockItems = localStockItems.filter((item) =>
    item.name.toLowerCase().includes(stockSearch.toLowerCase()) ||
    (item.barcode && item.barcode.includes(stockSearch)) ||
    (item.category && item.category.toLowerCase().includes(stockSearch.toLowerCase()))
  );

  const handleToggleExpenseQuickItem = (item: QuickItem) => {
    let nextSelected: string[];
    if (selectedExpenseItemIds.includes(item.id)) {
      nextSelected = selectedExpenseItemIds.filter((id) => id !== item.id);
    } else {
      nextSelected = [...selectedExpenseItemIds, item.id];
    }
    setSelectedExpenseItemIds(nextSelected);

    const selectedObjects = COMMON_EXPENSE_ITEMS.filter((i) => nextSelected.includes(i.id));
    if (selectedObjects.length > 0) {
      setDescription(selectedObjects.map((i) => i.name).join(', '));
      const sumCents = selectedObjects.reduce((acc, i) => acc + (i.defaultPriceCents || 0), 0);
      if (sumCents > 0) {
        setAmountStr((sumCents / 100).toFixed(2));
      }
      const lastItemWithCategory = [...selectedObjects].reverse().find((i) => i.category);
      if (lastItemWithCategory?.category) {
        setCategory(lastItemWithCategory.category);
      }
    } else {
      setDescription('');
    }
  };

  const handleSave = async () => {
    setErrorMessage('');
    if (isSalesRepEditing) {
      setErrorMessage('Sales Rep records are immutable once saved.');
      return;
    }

    const amountCents = parseToCents(amountStr);

    if (amountCents <= 0) {
      setErrorMessage('Please enter an amount greater than $0.00');
      return;
    }

    if (type === 'sale' && paymentMethod === 'credit' && !selectedDebtorId) {
      setErrorMessage('Please select or add a customer for credit sales.');
      return;
    }

    const creditRepayTs =
      type === 'sale' && paymentMethod === 'credit'
        ? dateInputValueToTimestamp(creditRepaymentDateStr)
        : null;

    if (type === 'sale' && paymentMethod === 'credit' && !creditRepayTs) {
      setErrorMessage('Expected repayment date is required for all credit sales.');
      return;
    }

    // Supervisor editing an existing transaction must submit an Edit Request for Admin approval
    if (isSupervisorEditing && editingTransaction) {
      if (!editReason.trim()) {
        setErrorMessage('Please explain why this transaction needs editing (required for Admin approval).');
        return;
      }
      setIsSubmitting(true);
      try {
        await apiSubmitEditRequest({
          transactionId: editingTransaction.id,
          reason: editReason.trim(),
          proposedAmountUsd: amountCents,
          proposedDescription: description.trim() || editingTransaction.description || 'Sale',
          proposedPaymentMethod: type === 'expense' ? 'cash' : paymentMethod,
          proposedNotes: notes.trim() || null,
          proposedItems: type === 'sale' && lineItems.length > 0 ? lineItems : undefined,
        });
        playSuccessChime();
        void syncWithServer();
        onSuccess?.(editingTransaction, 'Edit request submitted for Admin Approval!');
        onClose();
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to submit edit request. Connect to network and retry.'
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // Save mandatory expected repayment date onto customer for credit sale
    if (type === 'sale' && paymentMethod === 'credit' && selectedDebtorId && creditRepayTs) {
      const targetCustomer = debtorsList.find((d) => d.id === selectedDebtorId);
      if (targetCustomer) {
        updateDebtor(
          targetCustomer.id,
          targetCustomer.name,
          targetCustomer.phoneNumber || null,
          creditRepayTs,
          targetCustomer.notes ?? null
        );
      }
    }

    // Save transaction (New entry or Admin direct edit)
    const saved = saveTransaction({
      id: editingTransaction ? editingTransaction.id : undefined,
      type,
      amountUsd: amountCents,
      description:
        description.trim() ||
        (type === 'sale'
          ? lineItems.length > 0
            ? lineItems.map((i) => i.name).join(', ')
            : 'Sale'
          : category),
      category: type === 'expense' ? category : null,
      paymentMethod: type === 'expense' ? 'cash' : paymentMethod,
      debtorId: type === 'sale' && paymentMethod === 'credit' ? selectedDebtorId : null,
      stockItemId:
        type === 'sale' && lineItems.length === 1 && lineItems[0].stockItemId
          ? lineItems[0].stockItemId
          : null,
      quantitySold:
        type === 'sale' && lineItems.length > 0
          ? lineItems.reduce((acc, i) => acc + i.quantity, 0)
          : null,
      unitPriceUsd: type === 'sale' && lineItems.length === 1 ? lineItems[0].unitPriceUsd : null,
      items: type === 'sale' && lineItems.length > 0 ? lineItems : undefined,
      notes: notes.trim() || null,
      createdAt: editingTransaction ? editingTransaction.createdAt : Date.now(),
    });

    // Auto decrement inventory for new sales
    if (type === 'sale' && !editingTransaction) {
      if (lineItems.length > 0) {
        decrementStockForItems(lineItems);
      }
    }

    playSuccessChime();

    // Auto generate and download itemized PDF receipt on all successful sales
    if (type === 'sale' && !editingTransaction && downloadPdfOnSave) {
      const debtor = selectedDebtorId ? getAllDebtors().find((d) => d.id === selectedDebtorId) : null;
      generateSaleReceiptPdf(saved, undefined, debtor);
    } else if (type === 'sale' && editingTransaction && downloadPdfOnSave) {
      const debtor = selectedDebtorId ? getAllDebtors().find((d) => d.id === selectedDebtorId) : null;
      generateSaleReceiptPdf(saved, undefined, debtor);
    }

    if (onSuccess) onSuccess(saved);
    onClose();
  };

  const handleCreateInlineDebtor = () => {
    if (!newDebtorName.trim()) {
      setErrorMessage('Please enter a customer name');
      return;
    }
    const repayTs = dateInputValueToTimestamp(creditRepaymentDateStr);
    const created = createDebtor(
      newDebtorName.trim(),
      newDebtorPhone.trim() || null,
      repayTs,
      null
    );
    setSelectedDebtorId(created.id);
    setIsAddingNewDebtor(false);
    setNewDebtorName('');
    setNewDebtorPhone('');
    setDebtorSearch('');
  };

  const totalLineItemsCount = lineItems.length;
  const totalUnitsCount = lineItems.reduce((acc, i) => acc + i.quantity, 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      id="record-transaction-modal-backdrop"
    >
      <div
        className="bg-white w-full max-w-xl rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[88vh] overflow-hidden border border-slate-200 animate-in fade-in slide-in-from-bottom duration-200"
        id="record-transaction-modal"
      >
        {/* Modal Header */}
        <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            {type === 'sale' ? (
              <span className="p-2 bg-emerald-100 text-emerald-800 rounded-2xl border border-emerald-300">
                <ArrowDownLeft className="w-5 h-5 stroke-[2.5]" />
              </span>
            ) : (
              <span className="p-2 bg-rose-100 text-rose-800 rounded-2xl border border-rose-300">
                <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
              </span>
            )}
            <div>
              <h2 className="text-lg font-black text-slate-900 leading-tight">
                {editingTransaction
                  ? 'Edit Transaction'
                  : type === 'sale'
                  ? t.recordSale
                  : t.recordExpense}
              </h2>
              <p className="text-xs text-slate-500 font-medium">{t.offlineNotice}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Quick Barcode Scanner Trigger Button */}
            {type === 'sale' && !editingTransaction && (
              <button
                type="button"
                id="modal-scan-barcode-btn"
                onClick={() => setIsScannerOpen(true)}
                className="py-1.5 px-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
                title="Scan product barcode to add to receipt"
              >
                <Camera className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Scan Barcode</span>
                <span className="sm:hidden">Scan</span>
              </button>
            )}

            <button
              type="button"
              id="close-record-modal-btn"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-full transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {/* Sale / Expense Toggle */}
          {!editingTransaction && (
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl border border-slate-200" id="type-switcher">
              <button
                type="button"
                id="type-sale-btn"
                onClick={() => {
                  setType('sale');
                  setDownloadPdfOnSave(true);
                }}
                className={`py-2.5 text-center font-black text-xs sm:text-sm uppercase tracking-wider rounded-xl transition-all ${
                  type === 'sale'
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                + Record Sale
              </button>
              <button
                type="button"
                id="type-expense-btn"
                onClick={() => {
                  setType('expense');
                  setDownloadPdfOnSave(false);
                  setLineItems([]);
                }}
                className={`py-2.5 text-center font-black text-xs sm:text-sm uppercase tracking-wider rounded-xl transition-all ${
                  type === 'expense'
                    ? 'bg-rose-500 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                - Record Expense
              </button>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* MULTI-PRODUCT CART & RECEIPT LIST (For Sales) */}
          {/* ------------------------------------------------------------- */}
          {type === 'sale' && (
            <div className="space-y-3" id="sale-receipt-items-section">
              {/* Header with Add Custom Product Button */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-800">
                  <Receipt className="w-4 h-4 text-indigo-600" />
                  <span>Products in this Sale / Receipt:</span>
                  {totalLineItemsCount > 0 && (
                    <span className="bg-indigo-100 text-indigo-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-indigo-200">
                      {totalLineItemsCount} {totalLineItemsCount === 1 ? 'item' : 'items'} ({totalUnitsCount} pcs)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    id="add-custom-product-toggle-btn"
                    onClick={() => setIsAddingCustomItem(!isAddingCustomItem)}
                    className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-2 py-1 rounded-lg border border-indigo-200 flex items-center gap-1 transition-colors"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>+ Add Custom Item</span>
                  </button>

                  {totalLineItemsCount > 0 && (
                    <button
                      type="button"
                      id="clear-all-sale-items-btn"
                      onClick={handleClearAllItems}
                      className="text-[11px] font-bold text-slate-500 hover:text-rose-600 underline flex items-center gap-0.5"
                    >
                      <RotateCcw className="w-3 h-3" /> Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Custom Item Add Form */}
              {isAddingCustomItem && (
                <div className="p-3 bg-indigo-50/80 border-2 border-indigo-300 rounded-2xl space-y-2.5 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-indigo-900 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                      Add Custom Product to Receipt
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsAddingCustomItem(false)}
                      className="text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="sm:col-span-2">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block mb-0.5">
                        Product Name
                      </label>
                      <input
                        type="text"
                        value={customItemName}
                        onChange={(e) => setCustomItemName(e.target.value)}
                        placeholder="e.g. Fresh Mangoes 1kg"
                        className="w-full px-3 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        autoFocus
                      />
                    </div>

                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block mb-0.5">
                        Unit Price ($)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={customItemPrice}
                        onChange={(e) => setCustomItemPrice(e.target.value)}
                        placeholder="1.50"
                        className="w-full px-3 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-700">Quantity:</span>
                      <div className="flex items-center bg-white border border-indigo-200 rounded-xl p-0.5 gap-1">
                        <button
                          type="button"
                          onClick={() => setCustomItemQty(Math.max(1, customItemQty - 1))}
                          className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center text-xs font-bold"
                        >
                          -
                        </button>
                        <span className="w-8 text-center text-xs font-mono font-bold">{customItemQty}</span>
                        <button
                          type="button"
                          onClick={() => setCustomItemQty(customItemQty + 1)}
                          className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center text-xs font-bold"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleAddCustomProduct}
                      className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add to Receipt
                    </button>
                  </div>
                </div>
              )}

              {/* Itemized List / Table of Products in this Receipt */}
              {lineItems.length > 0 ? (
                <div className="space-y-1.5 p-2 bg-slate-50 border border-slate-200 rounded-2xl max-h-56 overflow-y-auto">
                  {lineItems.map((item, index) => {
                    const matchedStock = item.stockItemId
                      ? localStockItems.find((s) => s.id === item.stockItemId)
                      : null;
                    const stockOnHand = matchedStock?.quantityOnHand ?? null;
                    const isLowStock = stockOnHand !== null && (stockOnHand - item.quantity) <= (matchedStock?.lowStockThreshold ?? 5);

                    return (
                      <div
                        key={item.id}
                        className="p-2.5 bg-white border border-slate-200 rounded-xl flex flex-col gap-2 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <span className="text-[11px] font-mono font-bold text-slate-400 mt-0.5">
                              {index + 1}.
                            </span>
                            <div>
                              <h4 className="text-xs font-bold text-slate-900 truncate">
                                {item.name}
                                {item.unit && <span className="text-slate-500 font-normal ml-1">({item.unit})</span>}
                              </h4>
                              {item.barcode && (
                                <span className="text-[9px] font-mono bg-slate-100 px-1 py-0.2 rounded text-slate-500 inline-flex items-center gap-0.5">
                                  <Barcode className="w-2.5 h-2.5" /> {item.barcode}
                                </span>
                              )}
                              {stockOnHand !== null && (
                                <span
                                  className={`text-[10px] ml-1.5 font-medium ${
                                    isLowStock ? 'text-amber-700 font-bold' : 'text-slate-400'
                                  }`}
                                >
                                  Stock: {stockOnHand} avail
                                </span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveLineItem(item.id)}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition-colors"
                            title="Remove item from receipt"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Quantity Stepper & Price / Total row */}
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs">
                          {/* Quantity Controls */}
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase text-slate-500">Qty:</span>
                            <div className="flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5">
                              <button
                                type="button"
                                onClick={() => handleUpdateItemQuantity(item.id, -1)}
                                className="w-6 h-6 rounded bg-white hover:bg-slate-200 active:bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-xs"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <input
                                type="number"
                                min="1"
                                value={item.quantity}
                                onChange={(e) => handleSetItemQuantityDirect(item.id, parseInt(e.target.value, 10) || 1)}
                                className="w-8 text-center text-xs font-mono font-bold bg-transparent focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleUpdateItemQuantity(item.id, 1)}
                                className="w-6 h-6 rounded bg-white hover:bg-slate-200 active:bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-xs"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          {/* Unit Price & Line Total */}
                          <div className="flex items-center gap-2 font-mono">
                            <div className="flex items-center gap-1 text-[11px] text-slate-500">
                              <span>@</span>
                              <input
                                type="number"
                                step="0.01"
                                value={(item.unitPriceUsd / 100).toFixed(2)}
                                onChange={(e) => handleUpdateItemPrice(item.id, e.target.value)}
                                className="w-14 px-1 py-0.5 bg-slate-50 border border-slate-200 rounded text-right font-mono text-xs focus:outline-none focus:bg-white"
                                title="Edit unit price"
                              />
                            </div>
                            <span className="text-xs font-black text-emerald-700">
                              = {formatUsd(item.totalUsd)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3.5 bg-indigo-50/50 border border-dashed border-indigo-200 rounded-2xl text-center space-y-1">
                  <ShoppingCart className="w-6 h-6 text-indigo-400 mx-auto" />
                  <p className="text-xs font-bold text-indigo-950">No products added yet</p>
                  <p className="text-[11px] text-slate-500">
                    Tap any stock item or quick suggestion below to add multiple products to this receipt.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Amount Display */}
          <div
            className={`p-4 rounded-3xl border-4 text-center transition-colors shadow-sm ${
              type === 'sale'
                ? 'bg-white border-emerald-500 text-emerald-950'
                : 'bg-white border-rose-500 text-rose-950'
            }`}
            id="amount-display-card"
          >
            <label className="text-xs font-black uppercase tracking-widest block mb-1 text-slate-500">
              {type === 'sale' && lineItems.length > 0 ? 'Receipt Total Amount' : t.amount} (USD)
            </label>
            <div className="text-4xl sm:text-5xl font-black tracking-tight font-mono">
              ${amountStr || '0.00'}
            </div>
          </div>

          {/* Numeric Keypad for fast thumb entry (When no multiple line items are active or for expenses) */}
          {(type === 'expense' || lineItems.length === 0) && (
            <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200" id="modal-keypad-wrapper">
              <Keypad
                value={amountStr}
                onChange={setAmountStr}
                presetAmounts={['0.50', '1.00', '2.00', '5.00', '10.00', '20.00']}
              />
            </div>
          )}

          {/* Error Message if any */}
          {errorMessage && (
            <div className="p-3 bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Quick Items for Fast Selection & Multi-Product Adding */}
          <div className="space-y-2" id="quick-tags-section">
            {type === 'sale' && localStockItems.length > 0 ? (
              /* DYNAMIC LOCAL STOCK ITEMS (Per-user on device) */
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Package className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{t.stockSuggestions} (Tap to add to receipt):</span>
                  </div>
                </div>

                {localStockItems.length > 4 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      id="search-quick-stock-input"
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                      placeholder="Search stock items to add..."
                      className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto p-1.5 bg-slate-50 border border-slate-200 rounded-2xl">
                  {filteredStockItems.length === 0 ? (
                    <div className="col-span-2 sm:col-span-3 p-3 text-center text-xs text-slate-500">
                      No stock product found matching "{stockSearch}"
                    </div>
                  ) : (
                    filteredStockItems.map((item) => {
                      const inCartItem = lineItems.find((li) => li.stockItemId === item.id);
                      const inCartQty = inCartItem?.quantity || 0;
                      const qtyOnHand = item.quantityOnHand ?? 0;
                      const threshold = item.lowStockThreshold ?? 5;
                      const isOutOfStock = qtyOnHand <= 0;
                      const isLowStock = !isOutOfStock && qtyOnHand <= threshold;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          id={`quick-stock-item-${item.id}`}
                          onClick={() => handleAddStockProductToSale(item)}
                          className={`p-2 rounded-xl text-xs font-semibold border flex flex-col justify-between gap-1 transition-all touch-manipulation text-left ${
                            inCartQty > 0
                              ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs ring-2 ring-emerald-500/50'
                              : isOutOfStock
                              ? 'bg-slate-100/80 text-slate-500 border-slate-200 hover:bg-slate-200/70'
                              : isLowStock
                              ? 'bg-amber-50 text-slate-900 border-amber-300 hover:bg-amber-100/80'
                              : 'bg-white text-slate-800 border-slate-200 hover:bg-emerald-50/50 hover:border-emerald-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1 w-full">
                            <span className="font-bold truncate flex-1 leading-snug">
                              {item.name}
                            </span>
                            {inCartQty > 0 ? (
                              <span className="bg-white text-emerald-800 text-[10px] font-black px-1.5 py-0.2 rounded-full">
                                {inCartQty}x
                              </span>
                            ) : (
                              <Plus className="w-3.5 h-3.5 shrink-0 opacity-50" />
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-1 w-full text-[10px] mt-0.5">
                            <span
                              className={`font-mono font-bold px-1 py-0.5 rounded ${
                                inCartQty > 0
                                  ? 'bg-black/20 text-white'
                                  : 'bg-slate-100 text-emerald-800 font-bold'
                              }`}
                            >
                              {item.sellingPriceUsd ? formatUsd(item.sellingPriceUsd) : '$0.00'}
                            </span>

                            <span
                              className={`font-medium truncate ${
                                inCartQty > 0
                                  ? 'text-emerald-100'
                                  : isOutOfStock
                                  ? 'text-rose-600 font-bold'
                                  : isLowStock
                                  ? 'text-amber-700 font-bold'
                                  : 'text-slate-500'
                              }`}
                            >
                              {isOutOfStock
                                ? 'Out of stock'
                                : `${qtyOnHand} ${item.unit}`}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : type === 'sale' ? (
              /* Fallback Quick Market Items */
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Tag className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Quick Suggestions (Tap to add multiple items):</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-1 bg-slate-50 border border-slate-200 rounded-2xl">
                  {COMMON_SALE_ITEMS.map((item) => {
                    const inCartItem = lineItems.find((li) => li.name.toLowerCase() === item.name.toLowerCase());
                    const inCartQty = inCartItem?.quantity || 0;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        id={`quick-item-btn-${item.id}`}
                        onClick={() => handleAddQuickSaleItem(item)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border flex items-center justify-between gap-1 transition-all touch-manipulation text-left ${
                          inCartQty > 0
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs ring-1 ring-emerald-500'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                        }`}
                      >
                        <span className="truncate flex items-center gap-1">
                          {inCartQty > 0 ? (
                            <span className="bg-white text-emerald-800 text-[10px] font-black px-1.5 py-0.2 rounded-full">
                              {inCartQty}x
                            </span>
                          ) : (
                            <Plus className="w-3.5 h-3.5 shrink-0 opacity-40" />
                          )}
                          <span className="truncate">{item.name}</span>
                        </span>
                        {item.defaultPriceCents && (
                          <span
                            className={`text-[10px] font-mono shrink-0 px-1 py-0.5 rounded ${
                              inCartQty > 0
                                ? 'bg-black/20 text-white font-bold'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {formatUsd(item.defaultPriceCents)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              /* Expense Quick Items */
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Tag className="w-3.5 h-3.5 text-rose-600" />
                    <span>{t.quickTags} (Select multiple):</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-1 bg-slate-50 border border-slate-200 rounded-2xl">
                  {COMMON_EXPENSE_ITEMS.map((item) => {
                    const isSelected = selectedExpenseItemIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        id={`quick-item-btn-${item.id}`}
                        onClick={() => handleToggleExpenseQuickItem(item)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border flex items-center justify-between gap-1 transition-all touch-manipulation text-left ${
                          isSelected
                            ? 'bg-rose-600 text-white border-rose-700 shadow-xs ring-1 ring-rose-500'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                        }`}
                      >
                        <span className="truncate flex items-center gap-1">
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />
                          ) : (
                            <Plus className="w-3.5 h-3.5 shrink-0 opacity-40" />
                          )}
                          <span className="truncate">{item.name}</span>
                        </span>
                        {item.defaultPriceCents && (
                          <span
                            className={`text-[10px] font-mono shrink-0 px-1 py-0.5 rounded ${
                              isSelected
                                ? 'bg-black/20 text-white font-bold'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {formatUsd(item.defaultPriceCents)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Description Text Input */}
          <div className="space-y-1" id="description-input-section">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700 block">
                {t.description}
              </label>
              <span className="text-[11px] text-slate-400">Custom note / receipt description</span>
            </div>
            <input
              type="text"
              id="transaction-desc-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={type === 'sale' ? 'e.g. Sale of goods' : 'e.g. Kombi fare, Stall ticket'}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          {/* TYPE-SPECIFIC CONTROLS */}
          {type === 'sale' ? (
            /* Sale Payment Method Selector */
            <div className="space-y-2" id="payment-method-section">
              <label className="text-xs font-semibold text-slate-700 block">
                {t.paymentMethod}
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  id="pay-method-cash"
                  onClick={() => setPaymentMethod('cash')}
                  className={`py-2.5 px-2 rounded-xl text-xs font-bold border flex flex-col items-center gap-1 transition-all ${
                    paymentMethod === 'cash'
                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>💵 {t.cash}</span>
                </button>

                <button
                  type="button"
                  id="pay-method-ecocash"
                  onClick={() => setPaymentMethod('ecocash')}
                  className={`py-2.5 px-2 rounded-xl text-xs font-bold border flex flex-col items-center gap-1 transition-all ${
                    paymentMethod === 'ecocash'
                      ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>📱 {t.ecocash}</span>
                </button>

                <button
                  type="button"
                  id="pay-method-credit"
                  onClick={() => setPaymentMethod('credit')}
                  className={`py-2.5 px-2 rounded-xl text-xs font-bold border flex flex-col items-center gap-1 transition-all ${
                    paymentMethod === 'credit'
                      ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>🤝 {t.onCredit}</span>
                </button>
              </div>

              {/* INLINE DEBTOR PICKER (When 'On Credit' is selected) */}
              {paymentMethod === 'credit' && (
                <div
                  className="mt-3 p-3 bg-amber-50/80 border border-amber-300 rounded-2xl space-y-2 animate-in fade-in duration-150"
                  id="inline-debtor-picker"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-amber-950 flex items-center gap-1">
                      <Users className="w-4 h-4 text-amber-700" />
                      Select Credit Customer *
                    </span>
                    {!isAddingNewDebtor && (
                      <button
                        type="button"
                        id="add-new-debtor-toggle-btn"
                        onClick={() => setIsAddingNewDebtor(true)}
                        className="text-xs font-bold text-amber-800 hover:text-amber-950 underline flex items-center gap-0.5"
                      >
                        <UserPlus className="w-3.5 h-3.5" /> + New Customer
                      </button>
                    )}
                  </div>

                  <div className="text-[11px] text-amber-900 bg-amber-100/70 p-2 rounded-xl border border-amber-200">
                    💡 <strong>Accounting note:</strong> Credit sales are added directly to the customer's credit balance. They will only be credited to daily cash sales once repayment is recorded.
                  </div>

                  {isAddingNewDebtor ? (
                    /* Inline Customer Creator */
                    <div className="p-2.5 bg-white rounded-xl border border-amber-200 space-y-2">
                      <input
                        type="text"
                        id="inline-debtor-name-input"
                        value={newDebtorName}
                        onChange={(e) => setNewDebtorName(e.target.value)}
                        placeholder="Customer Name (e.g. Mai Panashe)"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                        autoFocus
                      />
                      <input
                        type="text"
                        id="inline-debtor-phone-input"
                        value={newDebtorPhone}
                        onChange={(e) => setNewDebtorPhone(e.target.value)}
                        placeholder="Phone number (optional)"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setIsAddingNewDebtor(false)}
                          className="flex-1 py-1.5 bg-slate-100 text-slate-700 text-xs font-bold rounded-lg"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          id="save-inline-debtor-btn"
                          onClick={handleCreateInlineDebtor}
                          className="flex-1 py-1.5 bg-amber-600 text-white text-xs font-bold rounded-lg"
                        >
                          Save & Select
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Search & Pick Existing Debtor */
                    <div className="space-y-1.5">
                      <input
                        type="text"
                        id="search-inline-debtor-input"
                        value={debtorSearch}
                        onChange={(e) => setDebtorSearch(e.target.value)}
                        placeholder="Search existing customer..."
                        className="w-full px-3 py-1.5 bg-white border border-amber-200 rounded-xl text-xs text-slate-900 focus:outline-none"
                      />
                      <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                        {filteredDebtors.length === 0 ? (
                          <div className="p-2 text-center text-xs text-amber-800 font-medium">
                            No customers found. Tap "+ New Customer" above.
                          </div>
                        ) : (
                          filteredDebtors.map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              id={`select-debtor-${d.id}`}
                              onClick={() => {
                                setSelectedDebtorId(d.id);
                                if (d.expectedRepaymentDate) {
                                  setCreditRepaymentDateStr(
                                    timestampToDateInputValue(d.expectedRepaymentDate)
                                  );
                                }
                              }}
                              className={`w-full p-2 rounded-xl text-xs text-left flex items-center justify-between border transition-all ${
                                selectedDebtorId === d.id
                                  ? 'bg-amber-600 text-white border-amber-700 font-bold shadow-xs'
                                  : 'bg-white text-slate-800 border-amber-200 hover:bg-amber-100/50'
                              }`}
                            >
                              <div className="truncate">
                                <span className="block truncate font-bold">{d.name}</span>
                                {d.phoneNumber && (
                                  <span className="text-[10px] opacity-75">{d.phoneNumber}</span>
                                )}
                              </div>
                              <div className="text-right">
                                <span className="text-[10px] opacity-75 block">Owes:</span>
                                <span className="font-mono font-bold">
                                  ${(d.balanceCents / 100).toFixed(2)}
                                </span>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* Mandatory Expected Repayment Date input for Credit Sale */}
                  <div className="pt-2 border-t border-amber-200/80 space-y-1">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <label
                        htmlFor="credit-repayment-date-input"
                        className="text-[11px] font-bold text-amber-950 flex items-center gap-1"
                      >
                        <span>{t.expectedRepaymentDate} *</span>
                        <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">
                          Required
                        </span>
                      </label>
                      <input
                        type="date"
                        id="credit-repayment-date-input"
                        value={creditRepaymentDateStr}
                        onChange={(e) => {
                          setCreditRepaymentDateStr(e.target.value);
                          if (errorMessage) setErrorMessage('');
                        }}
                        required={paymentMethod === 'credit'}
                        className={`px-2.5 py-1.5 bg-white border rounded-lg text-xs text-slate-900 font-semibold ${
                          !creditRepaymentDateStr ? 'border-rose-400 ring-1 ring-rose-200' : 'border-amber-300'
                        }`}
                      />
                    </div>
                    <p className="text-[10px] text-amber-800">
                      08:00 AM payment due reminder will alert on this date until marked as paid.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Expense Category Picklist (Fixed list §4) */
            <div className="space-y-2" id="expense-category-section">
              <label className="text-xs font-semibold text-slate-700 block">
                {t.category} (Tap one)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {EXPENSE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    id={`cat-btn-${cat.replace(/[\/\s]/g, '-').toLowerCase()}`}
                    onClick={() => setCategory(cat)}
                    className={`p-2.5 rounded-xl text-xs font-bold border text-left transition-all ${
                      category === cat
                        ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {cat === 'Stock/Restock' && '📦 '}
                    {cat === 'Transport' && '🚐 '}
                    {cat === 'Rent/Stall fee' && '🎪 '}
                    {cat === 'Airtime/Data' && '📶 '}
                    {cat === 'Food' && '🍲 '}
                    {cat === 'Other' && '📝 '}
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Optional Notes */}
          <div className="space-y-1" id="notes-section">
            <input
              type="text"
              id="transaction-notes-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Additional notes (optional)"
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-800 text-xs focus:outline-none focus:ring-1 focus:ring-slate-800"
            />
          </div>

          {/* Supervisor Edit Approval Reason Box */}
          {isSupervisorEditing && (
            <div className="p-3 bg-amber-50 border-2 border-amber-300 rounded-2xl space-y-1.5">
              <label className="text-xs font-black text-amber-950 block">
                Edit Reason (Requires Admin Approval) *
              </label>
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="e.g. Wrong quantity entered by cashier"
                className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl text-xs text-slate-900"
              />
            </div>
          )}

          {/* PDF Receipt Option for Sales */}
          {type === 'sale' && !isSupervisorEditing && (
            <label
              htmlFor="download-pdf-on-save-checkbox"
              className="flex items-center gap-2 p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl cursor-pointer select-none hover:bg-indigo-100/70 transition-colors"
            >
              <input
                type="checkbox"
                id="download-pdf-on-save-checkbox"
                checked={downloadPdfOnSave}
                onChange={(e) => setDownloadPdfOnSave(e.target.checked)}
                className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300"
              />
              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="text-xs font-bold text-indigo-950 truncate">
                  Auto-download itemized .PDF receipt on save
                </span>
              </div>
            </label>
          )}
        </div>

        {/* Modal Footer with 1 Large Save Button */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex gap-3">
          <button
            type="button"
            id="cancel-record-btn"
            onClick={onClose}
            className="flex-1 py-3.5 px-4 rounded-2xl border border-slate-300 font-bold text-slate-700 text-sm hover:bg-slate-200 active:scale-98 transition-transform"
          >
            {t.cancel}
          </button>

          <button
            type="button"
            id="save-transaction-btn"
            disabled={isSubmitting}
            onClick={handleSave}
            className={`flex-2 py-3.5 px-4 rounded-2xl font-black text-white text-sm shadow-md flex items-center justify-center gap-2 active:scale-98 transition-transform uppercase tracking-wider disabled:opacity-60 ${
              isSupervisorEditing
                ? 'bg-amber-600 hover:bg-amber-700 border-b-4 border-amber-800'
                : type === 'sale'
                ? 'bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 border-b-4 border-emerald-700'
                : 'bg-rose-500 hover:bg-rose-600 active:bg-rose-700 border-b-4 border-rose-700'
            }`}
          >
            <Check className="w-5 h-5 stroke-[3]" />
            {isSupervisorEditing
              ? 'Submit Edit for Approval'
              : `${t.save} ${type === 'sale' ? 'Sale' : 'Expense'}`}
          </button>
        </div>
      </div>

      {/* Embedded Camera Barcode Scanner */}
      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeScanned}
        title="Scan Item to Add to Receipt"
        subtitle="Point camera at product barcode to add to this sale"
      />
    </div>
  );
};
