/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Detailed Customer / Debtor Ledger Modal:
 * - Computed live running balance
 * - Full chronological ledger of credit sales & repayments
 * - "+ Record Payment" keypad workflow
 * - Offline SMS / WhatsApp polite balance reminder copy
 */

import React, { useState } from 'react';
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
  FileText,
} from 'lucide-react';
import { DebtorWithBalance, Transaction } from '../types';
import {
  getDebtorHistory,
  recordDebtorPayment,
  deleteDebtorPayment,
  deleteDebtor,
  getAppSettings,
  getActiveUser,
} from '../db/storage';
import { formatUsd, formatDate, formatTime, parseToCents } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import { generateSingleDebtorStatementPdf } from '../utils/reportGenerator';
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

  if (!isOpen || !debtor) return null;

  const history = getDebtorHistory(debtor.id);
  const settings = getAppSettings();
  const activeUser = getActiveUser();
  const isAdmin = activeUser?.role === 'admin';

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
    const formattedBal = formatUsd(debtor.balanceCents);
    const businessName = settings.businessName || "Tendai's Stall";
    const text = `Salibonani / Maswera sei ${debtor.name}. This is a friendly reminder from ${businessName} that your current credit balance is ${formattedBal}. Thank you for your support!`;

    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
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
        className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[85vh] overflow-hidden border border-slate-200 animate-in fade-in slide-in-from-bottom duration-200"
        id="debtor-detail-modal"
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-900 font-black text-lg flex items-center justify-center border border-amber-300">
              {debtor.name.charAt(0).toUpperCase()}
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 leading-tight">{debtor.name}</h2>
              {debtor.phoneNumber ? (
                <a
                  href={`tel:${debtor.phoneNumber}`}
                  className="text-xs text-amber-800 font-semibold flex items-center gap-1 hover:underline"
                >
                  <Phone className="w-3 h-3" />
                  {debtor.phoneNumber}
                </a>
              ) : (
                <span className="text-xs text-slate-400">No phone saved</span>
              )}
            </div>
          </div>

          <button
            type="button"
            id="close-debtor-detail-btn"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-full transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Balance Highlight Card */}
        <div className="p-4 bg-gradient-to-br from-amber-50 to-amber-100/60 border-b border-amber-200">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-amber-900 uppercase tracking-wider block">
                {t.currentBalance}
              </span>
              <div className="text-3xl sm:text-4xl font-black text-amber-950 font-mono">
                {formatUsd(debtor.balanceCents)}
              </div>
            </div>

            <button
              type="button"
              id="record-payment-open-btn"
              onClick={() => setIsRecordingPayment(!isRecordingPayment)}
              className="py-2.5 px-4 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-2xl shadow-sm flex items-center gap-1.5 transition-transform active:scale-95 touch-manipulation border-b-2 border-emerald-700"
            >
              <PlusCircle className="w-4 h-4" />
              {t.recordPayment}
            </button>
          </div>

          {/* Sub totals */}
          <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-amber-200/60 text-xs">
            <div>
              <span className="text-slate-600 block">Total Credit Taken:</span>
              <span className="font-bold text-slate-900 font-mono">
                {formatUsd(debtor.totalCreditCents)}
              </span>
            </div>
            <div>
              <span className="text-slate-600 block">Total Repaid to Date:</span>
              <span className="font-bold text-emerald-700 font-mono">
                {formatUsd(debtor.totalPaidCents)}
              </span>
            </div>
          </div>
        </div>

        {/* Body Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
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

              {/* Amount Display */}
              <div className="p-3 bg-white border border-emerald-300 rounded-xl text-center">
                <span className="text-[10px] uppercase font-bold text-slate-500">
                  Repayment Amount (USD)
                </span>
                <div className="text-3xl font-black font-mono text-emerald-900">
                  ${paymentAmountStr || '0.00'}
                </div>
              </div>

              {/* Keypad */}
              <Keypad
                value={paymentAmountStr}
                onChange={setPaymentAmountStr}
                presetAmounts={[
                  '0.50',
                  '1.00',
                  '2.00',
                  '5.00',
                  (debtor.balanceCents / 100 > 0 ? (debtor.balanceCents / 100).toFixed(2) : '10.00'),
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
                Confirm Repayment
              </button>
            </div>
          )}

          {/* WhatsApp / SMS Reminder & Account Statement PDF */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2 flex-wrap text-xs">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-slate-600" />
              <span className="text-slate-700 font-medium">
                {t.remindViaSms}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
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

              <button
                type="button"
                id="copy-reminder-btn"
                onClick={handleCopyReminder}
                className="px-3 py-1.5 bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 active:bg-slate-200 font-bold rounded-lg flex items-center gap-1.5 transition-colors shadow-2xs"
              >
                {copiedReminder ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied text!</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-3.5 h-3.5 text-slate-600" />
                    <span>Copy Reminder Text</span>
                  </>
                )}
              </button>
            </div>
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

          {/* Delete Debtor Safety Section (Admin Only) */}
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
