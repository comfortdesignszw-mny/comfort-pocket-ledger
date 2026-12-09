/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Detailed Customer & Credit Ledger Modal:
 * - Computed live running balance & Expected Repayment Date editor
 * - Editable Customer name, phone, expected repayment date & notes
 * - Full chronological ledger of credit sales & repayments
 * - "+ Record Payment" keypad workflow
 * - 1-tap warm WhatsApp (`wa.me`) and SMS (`sms:`) reminders + Copy fallback
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  Phone,
  PlusCircle,
  Clock,
  ArrowDownLeft,
  ArrowUpRight,
  Share2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  MessageCircle,
  FileText,
  Calendar,
  Edit2,
  AlertTriangle,
} from 'lucide-react';
import { DebtorWithBalance, Transaction } from '../types';
import {
  getDebtorHistory,
  recordDebtorPayment,
  deleteDebtorPayment,
  deleteDebtor,
  updateDebtor,
  getAppSettings,
  getActiveTenant,
  getActiveUser,
} from '../db/storage';
import { formatUsd, formatDate, formatTime, parseToCents } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import { generateSingleDebtorStatementPdf } from '../utils/reportGenerator';
import {
  buildCustomerReminderLinks,
  getRepaymentDateStatus,
  timestampToDateInputValue,
  dateInputValueToTimestamp,
} from '../utils/customerReminders';
import { Keypad } from './Keypad';
import { Translations } from '../i18n/translations';

interface DebtorDetailModalProps {
  debtor: DebtorWithBalance | null;
  isOpen: boolean;
  onClose: () => void;
  t: Translations;
  onRefresh?: () => void;
}

export const DebtorDetailModal: React.FC<DebtorDetailModalProps> = ({
  debtor,
  isOpen,
  onClose,
  t,
  onRefresh,
}) => {
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);
  const [paymentAmountStr, setPaymentAmountStr] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [copiedReminder, setCopiedReminder] = useState(false);
  const [confirmDeleteDebtor, setConfirmDeleteDebtor] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRepayDate, setEditRepayDate] = useState('');
  const [editNotes, setEditNotes] = useState('');

  useEffect(() => {
    if (debtor) {
      setEditName(debtor.name);
      setEditPhone(debtor.phoneNumber || '');
      setEditRepayDate(timestampToDateInputValue(debtor.expectedRepaymentDate));
      setEditNotes(debtor.notes || '');
      setIsEditingProfile(false);
    }
  }, [debtor?.id]);

  if (!isOpen || !debtor) return null;

  const history = getDebtorHistory(debtor.id);
  const settings = getAppSettings();
  const tenant = getActiveTenant();
  const activeUser = getActiveUser();
  const isAdmin = activeUser?.role === 'admin';
  const bizName = tenant?.businessName || settings.businessName || 'our shop';

  const dueStatus = getRepaymentDateStatus(debtor.expectedRepaymentDate, debtor.balanceCents);
  const { message: reminderMessage, whatsappHref, smsHref } = buildCustomerReminderLinks(
    debtor,
    bizName
  );

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) {
      setErrorMessage('Customer name is required');
      return;
    }
    const repayTs = dateInputValueToTimestamp(editRepayDate);
    updateDebtor(
      debtor.id,
      editName.trim(),
      editPhone.trim() || null,
      repayTs,
      editNotes.trim() || null
    );
    setIsEditingProfile(false);
    setErrorMessage('');
    if (onRefresh) onRefresh();
  };

  const handleSavePayment = () => {
    setErrorMessage('');
    const cents = parseToCents(paymentAmountStr);
    if (cents <= 0) {
      setErrorMessage('Please enter a valid repayment amount');
      return;
    }

    recordDebtorPayment(debtor.id, cents, paymentNotes || 'Cash repayment');
    setPaymentAmountStr('');
    setPaymentNotes('');
    setIsRecordingPayment(false);
    if (onRefresh) onRefresh();
  };

  const handleDeletePayment = (paymentId: string) => {
    if (!isAdmin) return;
    deleteDebtorPayment(paymentId);
    if (onRefresh) onRefresh();
  };

  const handleDeleteEntireDebtor = () => {
    deleteDebtor(debtor.id);
    if (onRefresh) onRefresh();
    onClose();
  };

  const handleCopyReminder = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(reminderMessage);
      setCopiedReminder(true);
      setTimeout(() => setCopiedReminder(false), 3000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      id="debtor-detail-backdrop"
    >
      <div
        className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[88vh] overflow-hidden border border-slate-200 animate-in fade-in slide-in-from-bottom duration-200"
        id="debtor-detail-modal"
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-900 font-black text-lg flex items-center justify-center border border-amber-300 shrink-0">
              {debtor.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900 leading-tight truncate">
                {debtor.name}
              </h2>
              <div className="flex items-center gap-2 flex-wrap">
                {debtor.phoneNumber ? (
                  <a
                    href={`tel:${debtor.phoneNumber}`}
                    className="text-xs text-indigo-700 font-semibold flex items-center gap-1 hover:underline"
                  >
                    <Phone className="w-3 h-3" />
                    {debtor.phoneNumber}
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">No phone saved</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              id="edit-customer-profile-btn"
              onClick={() => setIsEditingProfile(!isEditingProfile)}
              className="p-2 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-full transition-colors"
              title="Edit customer details & expected repayment date"
            >
              <Edit2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              id="close-debtor-detail-btn"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-full transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Balance Highlight Card */}
        <div className="p-4 bg-gradient-to-br from-amber-50 to-amber-100/60 border-b border-amber-200">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-bold text-amber-900 uppercase tracking-wider block">
                {t.currentBalance}
              </span>
              <div className="text-3xl sm:text-4xl font-black text-amber-950 font-mono tabular-nums">
                {formatUsd(debtor.balanceCents)}
              </div>
              {dueStatus && (
                <div
                  className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-lg mt-1 ${
                    dueStatus.isOverdue
                      ? 'bg-rose-600 text-white'
                      : dueStatus.isDueToday
                      ? 'bg-amber-300 text-amber-950'
                      : 'bg-white/80 text-slate-800 border border-amber-300'
                  }`}
                >
                  {dueStatus.isOverdue ? (
                    <AlertTriangle className="w-3 h-3" />
                  ) : (
                    <Calendar className="w-3 h-3" />
                  )}
                  <span>{dueStatus.label}</span>
                </div>
              )}
            </div>

            <button
              type="button"
              id="record-payment-open-btn"
              onClick={() => setIsRecordingPayment(!isRecordingPayment)}
              className="py-2.5 px-4 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-2xl shadow-sm flex items-center gap-1.5 transition-transform active:scale-95 touch-manipulation border-b-2 border-emerald-700 shrink-0"
            >
              <PlusCircle className="w-4 h-4" />
              {t.recordPayment}
            </button>
          </div>

          {/* Sub totals */}
          <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-amber-200/60 text-xs">
            <div>
              <span className="text-slate-600 block">Total Credit Taken:</span>
              <span className="font-bold text-slate-900 font-mono tabular-nums">
                {formatUsd(debtor.totalCreditCents)}
              </span>
            </div>
            <div>
              <span className="text-slate-600 block">Total Repaid to Date:</span>
              <span className="font-bold text-emerald-700 font-mono tabular-nums">
                {formatUsd(debtor.totalPaidCents)}
              </span>
            </div>
          </div>
        </div>

        {/* Body Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {/* Edit Customer Profile & Expected Repayment Date Drawer */}
          {isEditingProfile && (
            <form
              onSubmit={handleSaveProfile}
              className="p-3.5 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-2.5 animate-in fade-in duration-150"
              id="edit-customer-profile-form"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-indigo-950 uppercase tracking-wider">
                  Update Customer Details
                </span>
                <button
                  type="button"
                  onClick={() => setIsEditingProfile(false)}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-0.5">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-0.5">
                    Phone / WhatsApp
                  </label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="+263 77..."
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-0.5">
                    {t.expectedRepaymentDate}
                  </label>
                  <input
                    type="date"
                    id="edit-customer-repay-date-input"
                    value={editRepayDate}
                    onChange={(e) => setEditRepayDate(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-0.5">
                    Customer Notes
                  </label>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Optional notes"
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
              </div>
              <button
                type="submit"
                id="save-customer-profile-btn"
                className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black"
              >
                Save Customer Changes
              </button>
            </form>
          )}

          {/* Quick Record Payment Drawer */}
          {isRecordingPayment && (
            <div
              className="p-4 bg-emerald-50 border-2 border-emerald-300 rounded-2xl space-y-3 animate-in fade-in duration-150"
              id="record-payment-drawer"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-emerald-950 text-sm flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Log Repayment from {debtor.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setIsRecordingPayment(false)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>

              <div className="p-3 bg-white border border-emerald-300 rounded-xl text-center">
                <span className="text-[10px] uppercase font-bold text-slate-500">
                  Repayment Amount (USD)
                </span>
                <div className="text-3xl font-black font-mono text-emerald-900">
                  ${paymentAmountStr || '0.00'}
                </div>
              </div>

              <Keypad
                value={paymentAmountStr}
                onChange={setPaymentAmountStr}
                presetAmounts={[
                  '0.50',
                  '1.00',
                  '2.00',
                  '5.00',
                  debtor.balanceCents / 100 > 0 ? (debtor.balanceCents / 100).toFixed(2) : '10.00',
                ]}
              />

              {errorMessage && (
                <div className="p-2 bg-rose-100 border border-rose-300 text-rose-800 text-xs rounded-lg flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <input
                type="text"
                value={paymentNotes}
                onChange={(e) => setPaymentNotes(e.target.value)}
                placeholder="Notes (e.g. Paid in cash at stall, EcoCash ref)"
                className="w-full px-3 py-2 text-xs bg-white border border-emerald-300 rounded-lg text-slate-900"
              />

              <button
                type="button"
                id="submit-payment-btn"
                onClick={handleSavePayment}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl shadow-xs transition-colors"
              >
                Confirm Repayment (Credits Daily Sales)
              </button>
            </div>
          )}

          {/* Warm WhatsApp & SMS Reminders + Account Statement PDF */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <span>Warm Balance Reminder &amp; Statement</span>
              </div>
              <button
                type="button"
                id="download-debtor-statement-pdf-btn"
                onClick={() => generateSingleDebtorStatementPdf(debtor.id)}
                className="px-2.5 py-1.5 bg-indigo-50 border border-indigo-200 text-indigo-800 hover:bg-indigo-100 font-bold rounded-lg flex items-center gap-1 transition-colors"
                title="Download Customer Account Statement PDF"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Statement PDF</span>
              </button>
            </div>

            <p className="text-[11px] text-slate-600 bg-white p-2.5 rounded-xl border border-slate-200 italic leading-relaxed">
              &ldquo;{reminderMessage}&rdquo;
            </p>

            <div className="flex items-center gap-2 flex-wrap">
              {whatsappHref ? (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  id="remind-whatsapp-link"
                  className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-2xs transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>{t.remindWhatsapp}</span>
                </a>
              ) : null}

              {smsHref ? (
                <a
                  href={smsHref}
                  id="remind-sms-link"
                  className="flex-1 py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-2xs transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{t.remindSms}</span>
                </a>
              ) : null}

              <button
                type="button"
                id="copy-reminder-btn"
                onClick={handleCopyReminder}
                className="py-2 px-3 bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 font-bold rounded-xl flex items-center gap-1.5 transition-colors shadow-2xs"
              >
                {copiedReminder ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-3.5 h-3.5 text-slate-600" />
                    <span>Copy Text</span>
                  </>
                )}
              </button>
            </div>

            {!debtor.phoneNumber && (
              <p className="text-[11px] text-amber-800 font-semibold">
                Add a phone / WhatsApp number via the Edit button above to send direct WhatsApp or SMS messages.
              </p>
            )}
          </div>

          {/* Chronological Ledger History */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              {t.paymentHistory} ({history.combinedHistory.length})
            </h3>

            {history.combinedHistory.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                No credit sales or payments recorded yet.
              </div>
            ) : (
              <div className="space-y-2" id="debtor-history-list">
                {history.combinedHistory.map((item) => (
                  <div
                    key={item.id}
                    className={`p-3 rounded-xl border flex items-center justify-between text-xs transition-colors ${
                      item.type === 'credit_sale'
                        ? 'bg-amber-50/50 border-amber-200 text-amber-950'
                        : 'bg-emerald-50/50 border-emerald-200 text-emerald-950'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`p-1.5 rounded-lg ${
                          item.type === 'credit_sale'
                            ? 'bg-amber-200 text-amber-900'
                            : 'bg-emerald-200 text-emerald-900'
                        }`}
                      >
                        {item.type === 'credit_sale' ? (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                        )}
                      </span>
                      <div>
                        <div className="font-bold text-slate-900">
                          {item.type === 'credit_sale' ? 'Credit Sale' : 'Repayment Received'}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {item.description}
                          {item.notes ? ` • ${item.notes}` : ''}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {formatDate(item.createdAt)} at {formatTime(item.createdAt)}
                        </div>
                      </div>
                    </div>

                    <div className="text-right flex items-center gap-2">
                      <div
                        className={`font-mono font-bold text-sm ${
                          item.type === 'credit_sale' ? 'text-amber-800' : 'text-emerald-700'
                        }`}
                      >
                        {item.type === 'credit_sale' ? '+' : '-'}
                        {formatUsd(item.amountUsd)}
                      </div>

                      {item.type === 'credit_sale' && (
                        <button
                          type="button"
                          onClick={() => {
                            const tx: Transaction = {
                              id: item.id,
                              type: 'sale',
                              amountUsd: item.amountUsd,
                              description: item.description,
                              category: null,
                              paymentMethod: 'credit',
                              debtorId: debtor.id,
                              notes: item.notes,
                              createdAt: item.createdAt,
                            };
                            generateSaleReceiptPdf(tx, undefined, debtor);
                          }}
                          className="p-1 text-indigo-600 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 rounded-md transition-colors"
                          title="Download Credit Sale Receipt (.PDF)"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {item.type === 'payment' && isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleDeletePayment(item.id)}
                          className="text-slate-400 hover:text-rose-600 p-1"
                          title="Delete payment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Delete Customer Safety Section (Admin Only) */}
          {isAdmin && (
            <div className="pt-4 border-t border-slate-200">
              {confirmDeleteDebtor ? (
                <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl space-y-2 text-xs">
                  <p className="text-rose-900 font-semibold">
                    Delete {debtor.name} from customer list? Their past sales records will be preserved in your general ledger.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDebtor(false)}
                      className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-700 font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      id="confirm-delete-debtor-btn"
                      onClick={handleDeleteEntireDebtor}
                      className="px-3 py-1.5 bg-rose-600 text-white rounded-lg font-bold hover:bg-rose-700"
                    >
                      Yes, Delete Customer
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  id="delete-debtor-prompt-btn"
                  onClick={() => setConfirmDeleteDebtor(true)}
                  className="text-xs text-rose-600 hover:text-rose-800 flex items-center gap-1 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove this customer profile
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="py-2 px-5 bg-slate-900 text-white font-bold text-xs rounded-xl hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
