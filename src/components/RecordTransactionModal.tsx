/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * High-speed 5-second Record Sale / Record Expense modal.
 * Supports Camera Barcode Scanning, automatic stock item linking,
 * quantity adjustments, real-time inventory decrement, and inline debtor credit.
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
} from 'lucide-react';
import {
  Transaction,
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
  findStockItemByBarcode,
  findStockItemById,
  decrementStockQuantity,
} from '../db/storage';
import { parseToCents, formatUsd } from '../utils/formatters';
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
  onSuccess?: (tx: Transaction) => void;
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
  const [type, setType] = useState<TransactionType>(editingTransaction ? editingTransaction.type : initialType);
  const [amountStr, setAmountStr] = useState<string>(
    editingTransaction ? (editingTransaction.amountUsd / 100).toFixed(2) : ''
  );
  const [description, setDescription] = useState<string>(editingTransaction?.description || '');
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [downloadPdfOnSave, setDownloadPdfOnSave] = useState<boolean>(type === 'sale');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(editingTransaction?.paymentMethod || 'cash');
  const [category, setCategory] = useState<ExpenseCategory>(
    (editingTransaction?.category as ExpenseCategory) || 'Stock/Restock'
  );
  const [selectedDebtorId, setSelectedDebtorId] = useState<string>(editingTransaction?.debtorId || '');
  const [notes, setNotes] = useState<string>(editingTransaction?.notes || '');

  // Barcode & Stock Linking state
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [linkedStockItem, setLinkedStockItem] = useState<StockItem | null>(initialStockItem || null);
  const [saleQuantity, setSaleQuantity] = useState<number>(editingTransaction?.quantitySold || 1);
  const [unitPriceCents, setUnitPriceCents] = useState<number>(
    editingTransaction?.unitPriceUsd || (initialStockItem?.sellingPriceUsd || 100)
  );

  // Inline debtor search / creation state
  const [debtorSearch, setDebtorSearch] = useState<string>('');
  const [stockSearch, setStockSearch] = useState<string>('');
  const [isAddingNewDebtor, setIsAddingNewDebtor] = useState<boolean>(false);
  const [newDebtorName, setNewDebtorName] = useState<string>('');
  const [newDebtorPhone, setNewDebtorPhone] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  // Synchronize initial stock item if passed
  useEffect(() => {
    if (initialStockItem) {
      applyStockItem(initialStockItem);
      setSelectedItemIds([initialStockItem.id]);
    }
  }, [initialStockItem]);

  const applyStockItem = (item: StockItem) => {
    setLinkedStockItem(item);
    setDescription(item.name);
    const unitPrice = item.sellingPriceUsd || 100;
    setUnitPriceCents(unitPrice);
    setSaleQuantity(1);
    setAmountStr((unitPrice / 100).toFixed(2));
    setType('sale');
  };

  const handleSelectStockProduct = (item: StockItem) => {
    if (linkedStockItem?.id === item.id) {
      // Deselect / detach
      handleDetachStockItem();
      setDescription('');
      setSelectedItemIds([]);
      setAmountStr('');
    } else {
      applyStockItem(item);
      setSelectedItemIds([item.id]);
    }
  };

  const handleBarcodeScanned = (scannedCode: string) => {
    const matchedItem = findStockItemByBarcode(scannedCode);

    if (matchedItem) {
      // Recognized item in inventory
      applyStockItem(matchedItem);
      setErrorMessage('');
    } else {
      // Unrecognized barcode
      setDescription(`Item (Barcode: ${scannedCode})`);
      setLinkedStockItem(null);
      setErrorMessage(`Barcode ${scannedCode} is not in your stock inventory. You can enter the amount and item name manually.`);
    }
  };

  const handleAdjustSaleQuantity = (delta: number) => {
    const nextQty = Math.max(1, saleQuantity + delta);
    setSaleQuantity(nextQty);
    const totalCents = nextQty * unitPriceCents;
    setAmountStr((totalCents / 100).toFixed(2));
  };

  const handleSetSaleQuantityDirectly = (qty: number) => {
    const validQty = Math.max(1, qty);
    setSaleQuantity(validQty);
    const totalCents = validQty * unitPriceCents;
    setAmountStr((totalCents / 100).toFixed(2));
  };

  const handleDetachStockItem = () => {
    setLinkedStockItem(null);
    setSaleQuantity(1);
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

  const availableQuickItems = type === 'sale' ? COMMON_SALE_ITEMS : COMMON_EXPENSE_ITEMS;

  const handleToggleItem = (item: QuickItem) => {
    // If selecting quick items, detach stock item link to avoid confusion
    if (linkedStockItem) {
      setLinkedStockItem(null);
    }

    let nextSelected: string[];
    if (selectedItemIds.includes(item.id)) {
      nextSelected = selectedItemIds.filter((id) => id !== item.id);
    } else {
      nextSelected = [...selectedItemIds, item.id];
    }
    setSelectedItemIds(nextSelected);

    // If items are selected, join their descriptions
    const selectedObjects = availableQuickItems.filter((i) => nextSelected.includes(i.id));
    if (selectedObjects.length > 0) {
      setDescription(selectedObjects.map((i) => i.name).join(', '));

      // Calculate sum of default prices
      const sumCents = selectedObjects.reduce((acc, i) => acc + (i.defaultPriceCents || 0), 0);
      if (sumCents > 0) {
        setAmountStr((sumCents / 100).toFixed(2));
      }

      // If expense item has a category, set the category
      const lastItemWithCategory = [...selectedObjects].reverse().find((i) => i.category);
      if (lastItemWithCategory?.category) {
        setCategory(lastItemWithCategory.category);
      }
    } else {
      // Cleared all
      setDescription('');
    }
  };

  const handleClearSelectedItems = () => {
    setSelectedItemIds([]);
    setDescription('');
  };

  const handleSave = () => {
    setErrorMessage('');
    const amountCents = parseToCents(amountStr);

    if (amountCents <= 0) {
      setErrorMessage('Please enter an amount greater than $0.00');
      return;
    }

    if (type === 'sale' && paymentMethod === 'credit' && !selectedDebtorId) {
      setErrorMessage('Please select or add a customer for credit sales.');
      return;
    }

    // Save transaction
    const saved = saveTransaction({
      id: editingTransaction ? editingTransaction.id : undefined,
      type,
      amountUsd: amountCents,
      description: description.trim() || (type === 'sale' ? 'Sale' : category),
      category: type === 'expense' ? category : null,
      paymentMethod: type === 'expense' ? 'cash' : paymentMethod,
      debtorId: type === 'sale' && paymentMethod === 'credit' ? selectedDebtorId : null,
      stockItemId: linkedStockItem ? linkedStockItem.id : null,
      quantitySold: linkedStockItem ? saleQuantity : null,
      unitPriceUsd: linkedStockItem ? unitPriceCents : null,
      notes: notes.trim() || null,
      createdAt: editingTransaction ? editingTransaction.createdAt : Date.now(),
    });

    // Auto decrement inventory if linked to a stock item
    if (type === 'sale' && linkedStockItem) {
      decrementStockQuantity(linkedStockItem.id, saleQuantity);
    }

    playSuccessChime();

    // Auto generate receipt if requested
    if (type === 'sale' && downloadPdfOnSave) {
      const debtor = selectedDebtorId ? debtorsList.find((d) => d.id === selectedDebtorId) : null;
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
    const created = createDebtor(newDebtorName.trim(), newDebtorPhone.trim() || null);
    setSelectedDebtorId(created.id);
    setIsAddingNewDebtor(false);
    setNewDebtorName('');
    setNewDebtorPhone('');
    setDebtorSearch('');
  };

  const selectedCount = selectedItemIds.length;
  const currentStockOnHand = linkedStockItem?.quantityOnHand ?? null;
  const remainingStockAfterSale = currentStockOnHand !== null ? currentStockOnHand - saleQuantity : null;
  const isStockInsufficient = currentStockOnHand !== null && saleQuantity > currentStockOnHand;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      id="record-transaction-modal-backdrop"
    >
      <div
        className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[85vh] overflow-hidden border border-slate-200 animate-in fade-in slide-in-from-bottom duration-200"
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
                title="Scan product barcode"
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
                  setLinkedStockItem(null);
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
          {/* SCANNED / LINKED STOCK ITEM PANEL */}
          {/* ------------------------------------------------------------- */}
          {linkedStockItem && type === 'sale' && (
            <div
              className="p-3.5 bg-indigo-50/80 border-2 border-indigo-300 rounded-2xl space-y-3 animate-in fade-in zoom-in-95 duration-150"
              id="scanned-stock-item-panel"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold shrink-0">
                    <Package className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-wider block">
                      Recognized Stock Product
                    </span>
                    <h4 className="font-bold text-slate-900 text-sm">{linkedStockItem.name}</h4>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDetachStockItem}
                  className="text-[11px] font-bold text-slate-500 hover:text-rose-600 underline"
                  title="Remove stock link"
                >
                  Detach
                </button>
              </div>

              {/* Barcode & Stock Status Details */}
              <div className="flex items-center gap-2 flex-wrap text-xs">
                {linkedStockItem.barcode && (
                  <span className="font-mono text-[10px] font-bold bg-white px-2 py-0.5 rounded-md border border-indigo-200 text-indigo-800 flex items-center gap-1">
                    <Barcode className="w-3 h-3" /> {linkedStockItem.barcode}
                  </span>
                )}
                {currentStockOnHand !== null && (
                  <span className="font-bold text-slate-700 bg-white px-2 py-0.5 rounded-md border border-indigo-200 text-[11px]">
                    Available: {currentStockOnHand} {linkedStockItem.unit}
                  </span>
                )}
                <span className="font-bold text-emerald-700 bg-white px-2 py-0.5 rounded-md border border-indigo-200 text-[11px]">
                  Unit: {formatUsd(unitPriceCents)}
                </span>
              </div>

              {/* Quantity Stepper & Calculation */}
              <div className="p-3 bg-white rounded-xl border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-slate-700">Quantity Sold:</label>
                  <div className="flex items-center bg-slate-100 border border-slate-300 rounded-xl p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => handleAdjustSaleQuantity(-1)}
                      className="w-8 h-8 rounded-lg bg-white active:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-sm"
                      title="Decrease Quantity"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>

                    <input
                      type="number"
                      min="1"
                      value={saleQuantity}
                      onChange={(e) => handleSetSaleQuantityDirectly(parseInt(e.target.value, 10) || 1)}
                      className="w-12 text-center font-mono font-black text-sm text-slate-900 bg-transparent focus:outline-none"
                    />

                    <button
                      type="button"
                      onClick={() => handleAdjustSaleQuantity(1)}
                      className="w-8 h-8 rounded-lg bg-white active:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-sm"
                      title="Increase Quantity"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Calculation breakdown */}
                <div className="text-right">
                  <div className="text-xs text-slate-500 font-mono">
                    {saleQuantity} × {formatUsd(unitPriceCents)}
                  </div>
                  <div className="text-sm font-black text-emerald-700 font-mono">
                    = {formatUsd(saleQuantity * unitPriceCents)}
                  </div>
                </div>
              </div>

              {/* Remaining stock indicator / warnings */}
              {remainingStockAfterSale !== null && (
                <div
                  className={`text-xs px-2.5 py-1.5 rounded-xl font-medium flex items-center justify-between ${
                    isStockInsufficient
                      ? 'bg-rose-100 text-rose-800 border border-rose-300'
                      : remainingStockAfterSale <= (linkedStockItem.lowStockThreshold ?? 5)
                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                      : 'bg-indigo-100/70 text-indigo-900'
                  }`}
                >
                  <span>
                    {isStockInsufficient
                      ? `⚠️ Warning: Selling ${saleQuantity}, only ${currentStockOnHand} in stock!`
                      : remainingStockAfterSale <= (linkedStockItem.lowStockThreshold ?? 5)
                      ? `⚠️ Low Stock Alert: ${remainingStockAfterSale} ${linkedStockItem.unit} remaining after sale (Alert at ≤${linkedStockItem.lowStockThreshold ?? 5})`
                      : `Inventory after sale: ${remainingStockAfterSale} ${linkedStockItem.unit} remaining`}
                  </span>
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
              {t.amount} (USD)
            </label>
            <div className="text-4xl sm:text-5xl font-black tracking-tight font-mono">
              ${amountStr || '0.00'}
            </div>
          </div>

          {/* Numeric Keypad for fast thumb entry */}
          {!linkedStockItem && (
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

          {/* Quick Items for Fast Selection & Pricing */}
          <div className="space-y-2" id="quick-tags-section">
            {type === 'sale' && localStockItems.length > 0 ? (
              /* DYNAMIC LOCAL STOCK ITEMS (Per-user on device) */
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Package className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{t.stockSuggestions} ({localStockItems.length}):</span>
                  </div>
                  {linkedStockItem && (
                    <button
                      type="button"
                      id="detach-quick-stock-btn"
                      onClick={() => {
                        handleDetachStockItem();
                        setDescription('');
                        setSelectedItemIds([]);
                        setAmountStr('');
                      }}
                      className="text-[11px] text-slate-500 hover:text-rose-600 font-semibold flex items-center gap-0.5 underline"
                    >
                      <RotateCcw className="w-3 h-3" /> Deselect
                    </button>
                  )}
                </div>

                {localStockItems.length > 4 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      id="search-quick-stock-input"
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                      placeholder="Search your stock products..."
                      className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto p-1.5 bg-slate-50 border border-slate-200 rounded-2xl">
                  {filteredStockItems.length === 0 ? (
                    <div className="col-span-2 sm:col-span-3 p-3 text-center text-xs text-slate-500">
                      No stock product found matching "{stockSearch}"
                    </div>
                  ) : (
                    filteredStockItems.map((item) => {
                      const isSelected = linkedStockItem?.id === item.id;
                      const qtyOnHand = item.quantityOnHand ?? 0;
                      const threshold = item.lowStockThreshold ?? 5;
                      const isOutOfStock = qtyOnHand <= 0;
                      const isLowStock = !isOutOfStock && qtyOnHand <= threshold;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          id={`quick-stock-item-${item.id}`}
                          onClick={() => handleSelectStockProduct(item)}
                          className={`p-2 rounded-xl text-xs font-semibold border flex flex-col justify-between gap-1 transition-all touch-manipulation text-left ${
                            isSelected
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
                            {isSelected ? (
                              <Check className="w-3.5 h-3.5 shrink-0 stroke-[3] text-white" />
                            ) : (
                              <Plus className="w-3 h-3 shrink-0 opacity-40" />
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-1 w-full text-[10px] mt-0.5">
                            <span
                              className={`font-mono font-bold px-1 py-0.5 rounded ${
                                isSelected
                                  ? 'bg-black/20 text-white'
                                  : 'bg-slate-100 text-emerald-800 font-bold'
                              }`}
                            >
                              {item.sellingPriceUsd ? formatUsd(item.sellingPriceUsd) : '$0.00'}
                            </span>

                            <span
                              className={`font-medium truncate ${
                                isSelected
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
              /* Fallback Default Market Items if Stock is empty */
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Tag className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{t.quickTags} (Default Suggestions):</span>
                  </div>
                  {selectedCount > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                        {selectedCount} item{selectedCount > 1 ? 's' : ''} marked
                      </span>
                      <button
                        type="button"
                        onClick={handleClearSelectedItems}
                        className="text-[11px] text-slate-500 hover:text-rose-600 font-semibold flex items-center gap-0.5 underline"
                      >
                        <RotateCcw className="w-3 h-3" /> Clear
                      </button>
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-slate-500 bg-amber-50/70 border border-amber-200 p-2 rounded-xl">
                  💡 {t.noStockPrompt} Add products in the Stock Tracker to see your custom stock items here.
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-1 bg-slate-50 border border-slate-200 rounded-2xl">
                  {COMMON_SALE_ITEMS.map((item) => {
                    const isSelected = selectedItemIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        id={`quick-item-btn-${item.id}`}
                        onClick={() => handleToggleItem(item)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border flex items-center justify-between gap-1 transition-all touch-manipulation text-left ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs ring-1 ring-emerald-500'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                        }`}
                      >
                        <span className="truncate flex items-center gap-1">
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />
                          ) : (
                            <Plus className="w-3 h-3 shrink-0 opacity-40" />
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
            ) : (
              /* Expense Quick Items */
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Tag className="w-3.5 h-3.5 text-rose-600" />
                    <span>{t.quickTags} (Select multiple):</span>
                  </div>
                  {selectedCount > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                        {selectedCount} item{selectedCount > 1 ? 's' : ''} marked
                      </span>
                      <button
                        type="button"
                        onClick={handleClearSelectedItems}
                        className="text-[11px] text-slate-500 hover:text-rose-600 font-semibold flex items-center gap-0.5 underline"
                      >
                        <RotateCcw className="w-3 h-3" /> Clear
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-1 bg-slate-50 border border-slate-200 rounded-2xl">
                  {COMMON_EXPENSE_ITEMS.map((item) => {
                    const isSelected = selectedItemIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        id={`quick-item-btn-${item.id}`}
                        onClick={() => handleToggleItem(item)}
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
                            <Plus className="w-3 h-3 shrink-0 opacity-40" />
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
              <span className="text-[11px] text-slate-400">Combine multiple or type custom</span>
            </div>
            <input
              type="text"
              id="transaction-desc-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={type === 'sale' ? 'e.g. Tomatoes, Cooking Oil, Bread' : 'e.g. Kombi fare, Stall ticket'}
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
                              onClick={() => setSelectedDebtorId(d.id)}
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

          {/* PDF Receipt Option for Sales */}
          {type === 'sale' && (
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
                  Auto-download .PDF receipt on save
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
            onClick={handleSave}
            className={`flex-2 py-3.5 px-4 rounded-2xl font-black text-white text-sm shadow-md flex items-center justify-center gap-2 active:scale-98 transition-transform uppercase tracking-wider ${
              type === 'sale'
                ? 'bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 border-b-4 border-emerald-700'
                : 'bg-rose-500 hover:bg-rose-600 active:bg-rose-700 border-b-4 border-rose-700'
            }`}
          >
            <Check className="w-5 h-5 stroke-[3]" />
            {t.save} {type === 'sale' ? 'Sale' : 'Expense'}
          </button>
        </div>
      </div>

      {/* Embedded Camera Barcode Scanner */}
      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeScanned}
        title="Scan Item to Sell"
        subtitle="Point camera at product barcode to auto-populate price & stock"
      />
    </div>
  );
};
