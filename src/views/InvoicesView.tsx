/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Customer Invoices & Quotations Manager
 * Supports multi-item stock/custom quotes & invoices, A4 PDF generation,
 * 1-tap Quote -> Invoice conversion, and 1-tap Invoice -> Paid Sale (auto-receipt + stock decrement).
 */

import React, { useState } from 'react';
import {
  FileText,
  Plus,
  Download,
  ArrowRight,
  CheckCircle2,
  Trash2,
  X,
  Package,
  DollarSign,
  ShoppingCart,
  MessageCircle,
  MessageSquare,
  Calendar,
  Copy,
  Check,
  Clock,
} from 'lucide-react';
import type {
  InvoiceQuote,
  InvoiceDocType,
  TransactionLineItem,
  PaymentMethod,
} from '../types';
import {
  getAllInvoicesQuotes,
  saveInvoiceQuote,
  convertQuoteToInvoice,
  convertInvoiceToSale,
  deleteInvoiceQuote,
  markInvoiceReminderSent,
  getAllDebtors,
  updateDebtor,
  getAllStockItems,
  getActiveUser,
  getActiveTenant,
  getAppSettings,
} from '../db/storage';
import { formatUsd, formatDate, parseToCents } from '../utils/formatters';
import { generateInvoiceOrQuotePdf } from '../utils/invoiceGenerator';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import { playSuccessChime } from '../utils/audio';
import {
  buildInvoiceReminderLinks,
  dateInputValueToTimestamp,
  timestampToDateInputValue,
} from '../utils/customerReminders';
import type { Translations } from '../i18n/translations';

interface InvoicesViewProps {
  t: Translations;
  onBack?: () => void;
  onToast?: (msg: string) => void;
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({ t, onBack, onToast }) => {
  const [filterType, setFilterType] = useState<'all' | 'quotation' | 'invoice'>('all');
  const [isCreatorOpen, setIsCreatorOpen] = useState(false);
  const [docType, setDocType] = useState<InvoiceDocType>('quotation');
  const [customerId, setCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [items, setItems] = useState<TransactionLineItem[]>([]);
  const [discountStr, setDiscountStr] = useState('');
  const [validDays, setValidDays] = useState('7');
  const [dueDateStr, setDueDateStr] = useState(() =>
    timestampToDateInputValue(Date.now() + 7 * 24 * 60 * 60 * 1000)
  );
  const [notes, setNotes] = useState('');

  // Custom line item input
  const [customName, setCustomName] = useState('');
  const [customQty, setCustomQty] = useState('1');
  const [customPrice, setCustomPrice] = useState('');

  // Convert-to-sale modal state
  const [payModalDoc, setPayModalDoc] = useState<InvoiceQuote | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payDebtorId, setPayDebtorId] = useState('');
  const [payRepayDateStr, setPayRepayDateStr] = useState('');
  const [copiedInvId, setCopiedInvId] = useState<string | null>(null);

  const docs = getAllInvoicesQuotes().filter((d) =>
    filterType === 'all' ? true : d.docType === filterType
  );
  const debtors = getAllDebtors();
  const stockItems = getAllStockItems();
  const activeUser = getActiveUser();
  const activeTenant = getActiveTenant();
  const settings = getAppSettings();
  const bizName = activeTenant?.businessName || settings.businessName || 'our company';

  const openCreator = (type: InvoiceDocType) => {
    const defaultDays = type === 'quotation' ? 14 : 7;
    setDocType(type);
    setCustomerId('');
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setItems([]);
    setDiscountStr('');
    setValidDays(String(defaultDays));
    setDueDateStr(timestampToDateInputValue(Date.now() + defaultDays * 24 * 60 * 60 * 1000));
    setNotes('');
    setIsCreatorOpen(true);
  };

  const handleSelectExistingCustomer = (id: string) => {
    setCustomerId(id);
    const found = debtors.find((d) => d.id === id);
    if (found) {
      setCustomerName(found.name);
      setCustomerPhone(found.phoneNumber || '');
    }
  };

  const handleAddStockItem = (stockId: string) => {
    const s = stockItems.find((i) => i.id === stockId);
    if (!s) return;
    const price = s.sellingPriceUsd || 100;
    const idx = items.findIndex((i) => i.stockItemId === s.id);
    if (idx >= 0) {
      const next = [...items];
      next[idx] = {
        ...next[idx],
        quantity: next[idx].quantity + 1,
        totalUsd: (next[idx].quantity + 1) * next[idx].unitPriceUsd,
      };
      setItems(next);
    } else {
      setItems([
        ...items,
        {
          id: `li_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          stockItemId: s.id,
          name: s.name,
          quantity: 1,
          unitPriceUsd: price,
          totalUsd: price,
          unit: s.unit,
          barcode: s.barcode,
        },
      ]);
    }
  };

  const handleAddCustomLine = () => {
    if (!customName.trim()) return;
    const priceCents = parseToCents(customPrice);
    const qty = Math.max(1, parseInt(customQty, 10) || 1);
    if (priceCents <= 0) return;

    setItems([
      ...items,
      {
        id: `li_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: customName.trim(),
        quantity: qty,
        unitPriceUsd: priceCents,
        totalUsd: qty * priceCents,
      },
    ]);
    setCustomName('');
    setCustomQty('1');
    setCustomPrice('');
  };

  const subtotalCents = items.reduce((acc, i) => acc + i.totalUsd, 0);
  const discountCents = parseToCents(discountStr);
  const totalCents = Math.max(0, subtotalCents - discountCents);

  const handleSaveDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || items.length === 0) return;
    const days = Math.max(1, parseInt(validDays, 10) || 7);
    const explicitDueTs = dateInputValueToTimestamp(dueDateStr);
    const dueTs = explicitDueTs || Date.now() + days * 24 * 60 * 60 * 1000;

    const saved = saveInvoiceQuote({
      docType,
      customerId: customerId || null,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim() || null,
      customerAddress: customerAddress.trim() || null,
      items,
      subtotalUsd: subtotalCents,
      discountUsd: discountCents,
      totalUsd: totalCents,
      status: 'sent',
      dueOrValidUntil: dueTs,
      notes: notes.trim() || null,
    });

    playSuccessChime();
    generateInvoiceOrQuotePdf(saved);
    setIsCreatorOpen(false);
    onToast?.(`${docType === 'quotation' ? 'Quotation' : 'Invoice'} ${saved.docNumber} saved & PDF downloaded!`);
  };

  const handleConvertQuote = (quoteId: string) => {
    const inv = convertQuoteToInvoice(quoteId);
    if (inv) {
      playSuccessChime();
      generateInvoiceOrQuotePdf(inv);
      onToast?.(`Converted to Invoice ${inv.docNumber}!`);
    }
  };

  const handleCopyInvoiceReminder = async (doc: InvoiceQuote) => {
    const links = buildInvoiceReminderLinks(doc, bizName);
    try {
      await navigator.clipboard.writeText(links.message);
      markInvoiceReminderSent(doc.id);
      setCopiedInvId(doc.id);
      onToast?.(`Reminder copied & marked sent for ${doc.docNumber}. Reminders stopped.`);
      setTimeout(() => setCopiedInvId(null), 2500);
    } catch {
      markInvoiceReminderSent(doc.id);
      onToast?.(`Reminder marked sent for ${doc.docNumber}.`);
    }
  };

  const handleConfirmPaidSale = () => {
    if (!payModalDoc) return;
    const debtorId = payMethod === 'credit' ? payDebtorId || payModalDoc.customerId : null;
    if (payMethod === 'credit' && !debtorId) {
      onToast?.('Select a customer account for Credit payment.');
      return;
    }

    const repayTs = payMethod === 'credit' ? dateInputValueToTimestamp(payRepayDateStr) : null;
    if (payMethod === 'credit' && !repayTs) {
      onToast?.('Expected repayment date is required for credit sales.');
      return;
    }

    if (payMethod === 'credit' && debtorId && repayTs) {
      const targetDebtor = debtors.find((d) => d.id === debtorId);
      if (targetDebtor) {
        updateDebtor(
          targetDebtor.id,
          targetDebtor.name,
          targetDebtor.phoneNumber || null,
          repayTs,
          targetDebtor.notes ?? null
        );
      }
    }

    const result = convertInvoiceToSale(payModalDoc.id, payMethod, debtorId);
    if (result) {
      playSuccessChime();
      const deb = debtorId ? getAllDebtors().find((d) => d.id === debtorId) || null : null;
      generateSaleReceiptPdf(result.transaction, undefined, deb);
      onToast?.(`Invoice ${result.invoice.docNumber} recorded as Sale & Receipt PDF downloaded!`);
    }
    setPayModalDoc(null);
  };

  return (
    <div className="space-y-4 pb-12" id="invoices-view-container">
      {/* Top Action Header */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-black text-slate-900">{t.invoicesAndQuotes}</h2>
          <p className="text-xs text-slate-500">Create PDF quotes, invoices & convert to sales</p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold"
          >
            Back
          </button>
        )}
      </div>

      {/* Big Thumb-Friendly Creation Buttons */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          id="btn-new-quotation"
          onClick={() => openCreator('quotation')}
          className="py-3.5 px-3 bg-emerald-500 hover:bg-emerald-600 text-white rounded-2xl font-black text-xs sm:text-sm uppercase tracking-wider border-b-4 border-emerald-700 shadow-md flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>{t.createQuotation}</span>
        </button>

        <button
          type="button"
          id="btn-new-invoice"
          onClick={() => openCreator('invoice')}
          className="py-3.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black text-xs sm:text-sm uppercase tracking-wider border-b-4 border-indigo-800 shadow-md flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>{t.createInvoice}</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-2xl border border-slate-200">
        {(['all', 'quotation', 'invoice'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilterType(tab)}
            className={`py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
              filterType === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
            }`}
          >
            {tab === 'all' ? 'All Docs' : tab === 'quotation' ? 'Quotations' : 'Invoices'}
          </button>
        ))}
      </div>

      {/* Document List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {docs.length === 0 ? (
          <div className="md:col-span-2 p-8 text-center bg-white rounded-3xl border border-dashed border-slate-300 space-y-2">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No invoices or quotations yet</p>
            <p className="text-xs text-slate-500">
              Tap "+ New Quotation" or "+ New Invoice" to prepare a customer PDF.
            </p>
          </div>
        ) : (
          docs.map((doc) => {
            const isQuote = doc.docType === 'quotation';
            const isPaid = doc.status === 'paid';
            const isConverted = doc.status === 'converted';
            const dueMs = doc.dueOrValidUntil || null;
            const todayStart = new Date(
              new Date().getFullYear(),
              new Date().getMonth(),
              new Date().getDate()
            ).getTime();
            const dueDayStart = dueMs
              ? new Date(
                  new Date(dueMs).getFullYear(),
                  new Date(dueMs).getMonth(),
                  new Date(dueMs).getDate()
                ).getTime()
              : null;
            const isOverdue = Boolean(!isQuote && !isPaid && dueDayStart && dueDayStart < todayStart);
            const isDueToday = Boolean(!isQuote && !isPaid && dueDayStart && dueDayStart === todayStart);
            const reminderLinks = !isQuote && !isPaid ? buildInvoiceReminderLinks(doc, bizName) : null;

            return (
              <div
                key={doc.id}
                className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-3 flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-lg ${
                          isQuote
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                        }`}
                      >
                        {isQuote ? 'Quote' : 'Invoice'}
                      </span>
                      <span className="font-mono font-black text-xs px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800">
                        {doc.docNumber}
                      </span>
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                          isPaid
                            ? 'bg-emerald-100 text-emerald-800'
                            : isConverted
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {doc.status}
                      </span>
                      {doc.reminderSentAt && !isPaid && !isQuote && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          Reminder Sent
                        </span>
                      )}
                    </div>
                    <h4 className="font-bold text-sm text-slate-900 mt-1">{doc.customerName}</h4>
                    <p className="text-[11px] text-slate-500">
                      {doc.items.length} item(s) • {formatDate(doc.createdAt)}
                      {doc.createdByName ? ` • By ${doc.createdByName}` : ''}
                    </p>
                    {dueMs && (
                      <p
                        className={`text-[11px] font-bold mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md ${
                          isPaid
                            ? 'bg-slate-100 text-slate-600'
                            : isOverdue
                            ? 'bg-rose-100 text-rose-800'
                            : isDueToday
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-indigo-50 text-indigo-800'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        <span>
                          {isQuote ? 'Valid until ' : isOverdue ? 'Overdue: ' : isDueToday ? 'Due Today: ' : 'Due: '}
                          {new Date(dueMs).toLocaleDateString('en-GB', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="text-right">
                    <div className="font-mono font-black text-lg text-slate-900">
                      {formatUsd(doc.totalUsd)}
                    </div>
                  </div>
                </div>

                {/* Admin / Client Reminder Bar on Unpaid Invoices */}
                {!isQuote && !isPaid && activeUser?.role === 'admin' && reminderLinks && (
                  <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-900">
                        Client Payment Reminder
                      </span>
                      {doc.reminderSentAt && (
                        <span className="text-[10px] font-bold text-emerald-700">
                          Sent {formatDate(doc.reminderSentAt)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {reminderLinks.whatsappHref && (
                        <a
                          href={reminderLinks.whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            markInvoiceReminderSent(doc.id);
                            onToast?.(`WhatsApp reminder opened for ${doc.docNumber}.`);
                          }}
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <MessageCircle className="w-3 h-3" />
                          <span>{t.remindWhatsapp}</span>
                        </a>
                      )}
                      {reminderLinks.smsHref && (
                        <a
                          href={reminderLinks.smsHref}
                          onClick={() => {
                            markInvoiceReminderSent(doc.id);
                            onToast?.(`SMS reminder opened for ${doc.docNumber}.`);
                          }}
                          className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>{t.remindSms}</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyInvoiceReminder(doc)}
                        className="px-2.5 py-1 bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        {copiedInvId === doc.id ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedInvId === doc.id ? 'Copied & Sent' : 'Copy Message'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => generateInvoiceOrQuotePdf(doc)}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>

                  {isQuote && !isConverted && (
                    <button
                      type="button"
                      onClick={() => handleConvertQuote(doc.id)}
                      className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-xs font-bold flex items-center gap-1"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                      <span>{t.convertToInvoice}</span>
                    </button>
                  )}

                  {!isQuote && !isPaid && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayMethod('cash');
                        const dId = doc.customerId || '';
                        setPayDebtorId(dId);
                        const deb = dId ? debtors.find((d) => d.id === dId) : undefined;
                        setPayRepayDateStr(
                          deb?.expectedRepaymentDate
                            ? timestampToDateInputValue(deb.expectedRepaymentDate)
                            : ''
                        );
                        setPayModalDoc(doc);
                      }}
                      className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t.markPaidAsSale}</span>
                    </button>
                  )}

                  {activeUser?.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => deleteInvoiceQuote(doc.id)}
                      className="ml-auto p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                      title="Delete document"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Create Invoice / Quotation Modal */}
      {isCreatorOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full max-w-xl rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden border border-slate-200">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-indigo-600" />
                <h3 className="font-black text-slate-900 text-base uppercase">
                  New {docType === 'quotation' ? 'Quotation' : 'Invoice'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCreatorOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveDoc} className="p-4 overflow-y-auto space-y-3.5 flex-1">
              {debtors.length > 0 && (
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Pick Existing Customer (Optional)
                  </label>
                  <select
                    value={customerId}
                    onChange={(e) => handleSelectExistingCustomer(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900"
                  >
                    <option value="">-- Enter custom customer below --</option>
                    {debtors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} {d.phoneNumber ? `(${d.phoneNumber})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. Chiedza Catering"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Phone / WhatsApp
                  </label>
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+263 77..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm text-slate-900"
                  />
                </div>
              </div>

              {/* Stock Quick-Add Picker */}
              {stockItems.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                    <Package className="w-3.5 h-3.5 text-indigo-600" />
                    Tap Stock Products to Add:
                  </label>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-slate-50 rounded-2xl border border-slate-200">
                    {stockItems.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleAddStockItem(s.id)}
                        className="px-2.5 py-1 bg-white hover:bg-indigo-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3 text-indigo-600" />
                        <span>{s.name}</span>
                        <span className="font-mono text-[10px] text-emerald-700">
                          {formatUsd(s.sellingPriceUsd || 0)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Custom Line Item Builder */}
              <div className="p-3 bg-indigo-50/60 border border-indigo-200 rounded-2xl space-y-2">
                <span className="text-xs font-bold text-indigo-950 block">Add Custom Line Item</span>
                <div className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="Item description"
                    className="col-span-5 px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs"
                  />
                  <input
                    type="number"
                    min="1"
                    value={customQty}
                    onChange={(e) => setCustomQty(e.target.value)}
                    placeholder="Qty"
                    className="col-span-2 px-2 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs text-center font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={customPrice}
                    onChange={(e) => setCustomPrice(e.target.value)}
                    placeholder="Price $"
                    className="col-span-3 px-2 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomLine}
                    className="col-span-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700"
                  >
                    Add
                  </button>
                </div>
              </div>

              {/* Line Items List */}
              {items.length > 0 && (
                <div className="space-y-1.5 p-2.5 bg-slate-50 border border-slate-200 rounded-2xl">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 bg-white p-2 rounded-xl border border-slate-200 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-slate-900 truncate block">{item.name}</span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {item.quantity} x {formatUsd(item.unitPriceUsd)}
                        </span>
                      </div>
                      <span className="font-mono font-black text-indigo-700">
                        {formatUsd(item.totalUsd)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setItems(items.filter((i) => i.id !== item.id))}
                        className="text-slate-400 hover:text-rose-600 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Discount (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={discountStr}
                    onChange={(e) => setDiscountStr(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    {docType === 'quotation' ? 'Valid For (Days)' : 'Due In (Days)'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={validDays}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValidDays(val);
                      const d = Math.max(1, parseInt(val, 10) || 1);
                      setDueDateStr(timestampToDateInputValue(Date.now() + d * 24 * 60 * 60 * 1000));
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1 mb-1">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{docType === 'quotation' ? 'Valid Until Date' : 'Expected Payment Date *'}</span>
                  </label>
                  <input
                    type="date"
                    value={dueDateStr}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setDueDateStr(nextDate);
                      const ts = dateInputValueToTimestamp(nextDate);
                      if (ts) {
                        const diffDays = Math.max(1, Math.ceil((ts - Date.now()) / (24 * 60 * 60 * 1000)));
                        setValidDays(String(diffDays));
                      }
                    }}
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Payment Terms / Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Pay via Cash USD or EcoCash"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </div>

              <div className="p-3 bg-indigo-900 text-white rounded-2xl flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider">Document Total</span>
                <span className="text-2xl font-black font-mono">{formatUsd(totalCents)}</span>
              </div>

              <button
                type="submit"
                disabled={items.length === 0 || !customerName.trim()}
                className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white font-black text-sm uppercase tracking-wider rounded-2xl border-b-4 border-emerald-700 flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                <span>Save & Download PDF {docType === 'quotation' ? 'Quotation' : 'Invoice'}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Convert Invoice -> Paid Sale Modal */}
      {payModalDoc && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-emerald-600" />
                <h3 className="font-black text-sm text-slate-900">
                  Convert {payModalDoc.docNumber} to Sale
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPayModalDoc(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">{payModalDoc.customerName}</span>
              <span className="font-mono font-black text-lg text-emerald-700">
                {formatUsd(payModalDoc.totalUsd)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['cash', 'ecocash', 'credit'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPayMethod(m)}
                  className={`py-2.5 rounded-xl text-xs font-bold border uppercase ${
                    payMethod === m
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {payMethod === 'credit' && (
              <div className="space-y-2.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Credit Customer Account *
                  </label>
                  <select
                    value={payDebtorId}
                    onChange={(e) => {
                      const dId = e.target.value;
                      setPayDebtorId(dId);
                      const deb = debtors.find((d) => d.id === dId);
                      if (deb?.expectedRepaymentDate) {
                        setPayRepayDateStr(timestampToDateInputValue(deb.expectedRepaymentDate));
                      }
                    }}
                    className="w-full px-3 py-2 border border-amber-300 rounded-xl text-xs bg-amber-50"
                  >
                    <option value="">-- Select customer --</option>
                    {debtors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    {t.expectedRepaymentDate} * <span className="text-rose-600">(Required)</span>
                  </label>
                  <input
                    type="date"
                    value={payRepayDateStr}
                    onChange={(e) => setPayRepayDateStr(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-amber-300 rounded-xl text-xs font-semibold bg-white"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleConfirmPaidSale}
              className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs uppercase tracking-wider rounded-2xl border-b-4 border-emerald-700 flex items-center justify-center gap-2"
            >
              <DollarSign className="w-4 h-4" />
              <span>Record Sale & Auto-Download Receipt</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
