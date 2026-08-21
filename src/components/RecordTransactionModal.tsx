/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * High-speed 5-second Record Sale / Record Expense modal.
 * Keypad-first, thumb-friendly, with inline debtor creation.
 */

import React, { useState } from 'react';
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
  RotateCcw,
} from 'lucide-react';
import {
  Transaction,
  TransactionType,
  PaymentMethod,
  ExpenseCategory,
  EXPENSE_CATEGORIES,
  DebtorWithBalance,
} from '../types';
import { saveTransaction, getAllDebtors, createDebtor } from '../db/storage';
import { parseToCents, formatUsd } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import { Keypad } from './Keypad';
import { Translations } from '../i18n/translations';

interface RecordTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: TransactionType;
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

  // Inline debtor search / creation state
  const [debtorSearch, setDebtorSearch] = useState<string>('');
  const [isAddingNewDebtor, setIsAddingNewDebtor] = useState<boolean>(false);
  const [newDebtorName, setNewDebtorName] = useState<string>('');
  const [newDebtorPhone, setNewDebtorPhone] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  if (!isOpen) return null;

  const debtorsList: DebtorWithBalance[] = getAllDebtors();
  const filteredDebtors = debtorsList.filter((d) =>
    d.name.toLowerCase().includes(debtorSearch.toLowerCase())
  );

  const availableQuickItems = type === 'sale' ? COMMON_SALE_ITEMS : COMMON_EXPENSE_ITEMS;

  const handleToggleItem = (item: QuickItem) => {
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

    const saved = saveTransaction({
      id: editingTransaction ? editingTransaction.id : undefined,
      type,
      amountUsd: amountCents,
      description: description.trim() || (type === 'sale' ? 'Sale' : category),
      category: type === 'expense' ? category : null,
      paymentMethod: type === 'expense' ? 'cash' : paymentMethod,
      debtorId: type === 'sale' && paymentMethod === 'credit' ? selectedDebtorId : null,
      notes: notes.trim() || null,
      createdAt: editingTransaction ? editingTransaction.createdAt : Date.now(),
    });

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

          <button
            type="button"
            id="close-record-modal-btn"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-full transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {/* Sale / Expense Toggle */}
          {!editingTransaction && (
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl border border-slate-200" id="type-switcher">
              <button
                type="button"
                id="type-sale-btn"
                onClick={() => setType('sale')}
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
                onClick={() => setType('expense')}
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
          <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200" id="modal-keypad-wrapper">
            <Keypad
              value={amountStr}
              onChange={setAmountStr}
              presetAmounts={['0.50', '1.00', '2.00', '5.00', '10.00', '20.00']}
            />
          </div>

          {/* Error Message if any */}
          {errorMessage && (
            <div className="p-3 bg-rose-100 border border-rose-300 text-rose-800 text-xs font-semibold rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Quick Items for Multi-Selection Description & Pricing */}
          <div className="space-y-2" id="quick-tags-section">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Tag className="w-3.5 h-3.5 text-indigo-600" />
                <span>{t.quickTags} (Select multiple):</span>
              </div>
              {selectedCount > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200">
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
              {availableQuickItems.map((item) => {
                const isSelected = selectedItemIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    id={`quick-item-btn-${item.id}`}
                    onClick={() => handleToggleItem(item)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-semibold border flex items-center justify-between gap-1 transition-all touch-manipulation text-left ${
                      isSelected
                        ? type === 'sale'
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs ring-1 ring-emerald-500'
                          : 'bg-rose-600 text-white border-rose-700 shadow-xs ring-1 ring-rose-500'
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
                    <span className="text-xs font-bold text-amber-950 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-amber-800" />
                      Who is taking this credit?
                    </span>
                    {!isAddingNewDebtor && (
                      <button
                        type="button"
                        id="add-new-customer-inline-btn"
                        onClick={() => setIsAddingNewDebtor(true)}
                        className="text-xs font-bold text-amber-900 bg-amber-200 hover:bg-amber-300 px-2 py-1 rounded-lg flex items-center gap-1 transition-colors"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        + New
                      </button>
                    )}
                  </div>

                  {isAddingNewDebtor ? (
                    /* Inline New Debtor Form */
                    <div className="bg-white p-3 rounded-xl border border-amber-300 space-y-2" id="inline-new-debtor-form">
                      <input
                        type="text"
                        id="new-customer-name-input"
                        value={newDebtorName}
                        onChange={(e) => setNewDebtorName(e.target.value)}
                        placeholder="Customer Name (e.g. Mai Panashe)"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-slate-900"
                        autoFocus
                      />
                      <input
                        type="tel"
                        id="new-customer-phone-input"
                        value={newDebtorPhone}
                        onChange={(e) => setNewDebtorPhone(e.target.value)}
                        placeholder="Phone number (optional)"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-slate-900"
                      />
                      <div className="flex gap-2 justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => setIsAddingNewDebtor(false)}
                          className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          id="save-inline-debtor-btn"
                          onClick={handleCreateInlineDebtor}
                          className="px-3 py-1.5 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700"
                        >
                          Save Customer
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Customer Select Picklist */
                    <div className="space-y-2">
                      <input
                        type="text"
                        id="search-debtor-inline-input"
                        value={debtorSearch}
                        onChange={(e) => setDebtorSearch(e.target.value)}
                        placeholder="Search existing customer..."
                        className="w-full px-3 py-1.5 text-xs border border-amber-300 bg-white rounded-lg text-slate-900"
                      />
                      <div className="max-h-32 overflow-y-auto space-y-1 divide-y divide-amber-100 bg-white rounded-xl border border-amber-200 p-1">
                        {filteredDebtors.length === 0 ? (
                          <div className="p-3 text-center text-xs text-slate-500">
                            No customer found.{' '}
                            <button
                              type="button"
                              onClick={() => {
                                setNewDebtorName(debtorSearch);
                                setIsAddingNewDebtor(true);
                              }}
                              className="text-amber-800 font-bold underline"
                            >
                              Add "{debtorSearch || 'New'}" now
                            </button>
                          </div>
                        ) : (
                          filteredDebtors.map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              id={`select-debtor-${d.id}`}
                              onClick={() => setSelectedDebtorId(d.id)}
                              className={`w-full text-left p-2 rounded-lg flex items-center justify-between text-xs transition-colors ${
                                selectedDebtorId === d.id
                                  ? 'bg-amber-500 text-white font-bold'
                                  : 'hover:bg-amber-50 text-slate-900'
                              }`}
                            >
                              <div>
                                <div className="font-semibold">{d.name}</div>
                                {d.phoneNumber && (
                                  <div className="text-[10px] opacity-80">{d.phoneNumber}</div>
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
    </div>
  );
};
