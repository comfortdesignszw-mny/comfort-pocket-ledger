/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Individual Transaction Ledger Row Component with RBAC Controls
 * - Sales Rep: Immutable (Receipt download only, no edit/reverse/delete)
 * - Supervisor: Read-only + Reverse Sale + Request Edit (requires Admin Approval)
 * - Admin: Full Edit, Reverse, Delete, and Receipt download
 */

import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Trash2,
  Edit2,
  Users,
  MoreVertical,
  FileText,
  Download,
  CheckCircle2,
  RotateCcw,
  Lock,
  UserCheck,
} from 'lucide-react';
import { Transaction, DebtorWithBalance, UserRole } from '../types';
import { formatUsd, formatTime, formatDate } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';

interface TransactionItemProps {
  transaction: Transaction;
  debtorsMap: Map<string, DebtorWithBalance>;
  userRole?: UserRole;
  onEdit: (tx: Transaction) => void;
  onReverse?: (tx: Transaction, reason: string) => void | Promise<void>;
  onDelete: (id: string) => void;
  showDate?: boolean;
}

export const TransactionItem: React.FC<TransactionItemProps> = ({
  transaction,
  debtorsMap,
  userRole = 'admin',
  onEdit,
  onReverse,
  onDelete,
  showDate = false,
}) => {
  const [showActions, setShowActions] = useState(false);
  const [isDownloaded, setIsDownloaded] = useState(false);
  const [isReversingPrompt, setIsReversingPrompt] = useState(false);
  const [reverseReason, setReverseReason] = useState('');
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  const isSale = transaction.type === 'sale';
  const isReversed = Boolean(transaction.isReversed);
  const debtor = transaction.debtorId ? debtorsMap.get(transaction.debtorId) : null;

  const isSalesRep = userRole === 'sales_rep';
  const isSupervisor = userRole === 'supervisor';
  const isAdmin = userRole === 'admin';

  const handleDownloadReceipt = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    generateSaleReceiptPdf(transaction, undefined, debtor);
    setIsDownloaded(true);
    setTimeout(() => setIsDownloaded(false), 2500);
  };

  const handleConfirmReverse = async () => {
    if (!onReverse) return;
    await onReverse(transaction, reverseReason.trim() || 'Customer return / Entry error');
    setIsReversingPrompt(false);
    setReverseReason('');
    setShowActions(false);
  };

  const isCredit = transaction.paymentMethod === 'credit';
  const borderAccent = isReversed
    ? 'border-l-8 border-l-slate-400 opacity-75'
    : isSale
    ? isCredit
      ? 'border-l-8 border-l-amber-500'
      : 'border-l-8 border-l-emerald-500'
    : 'border-l-8 border-l-rose-500';

  return (
    <div
      className={`p-3.5 sm:p-4 bg-white border border-slate-200/90 rounded-2xl shadow-sm hover:border-slate-300 transition-all ${borderAccent} ${
        showActions ? 'ring-2 ring-indigo-600' : ''
      }`}
      id={`transaction-row-${transaction.id}`}
    >
      <div className="flex items-center justify-between gap-3">
        {/* Type Icon + Description */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              isReversed
                ? 'bg-slate-100 text-slate-500 border-slate-300'
                : isSale
                ? isCredit
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-rose-50 text-rose-700 border-rose-200'
            }`}
          >
            {isReversed ? (
              <RotateCcw className="w-5 h-5" />
            ) : isSale ? (
              <ArrowDownLeft className="w-5 h-5 stroke-[2.5]" />
            ) : (
              <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`font-bold text-sm truncate ${
                  isReversed ? 'line-through text-slate-500' : 'text-slate-900'
                }`}
              >
                {transaction.description || (isSale ? 'Sale' : transaction.category || 'Expense')}
              </span>

              {isReversed ? (
                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black uppercase">
                  REVERSED
                </span>
              ) : isSale ? (
                transaction.paymentMethod === 'credit' ? (
                  <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                    <Users className="w-2.5 h-2.5" />
                    On Credit
                  </span>
                ) : transaction.paymentMethod === 'ecocash' ? (
                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold">
                    EcoCash
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    Cash
                  </span>
                )
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                  {transaction.category || 'Expense'}
                </span>
              )}

              {transaction.items && transaction.items.length > 1 && (
                <span className="px-1.5 py-0.2 bg-slate-100 text-slate-700 text-[10px] font-bold rounded-md border border-slate-200">
                  {transaction.items.length} items
                </span>
              )}
            </div>

            {/* Subtitle with Debtor / Staff / Reversal / Time */}
            <div className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
              {transaction.createdByName && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-800 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200">
                  <UserCheck className="w-2.5 h-2.5" />
                  {transaction.createdByName}
                </span>
              )}
              {debtor && (
                <span className="font-semibold text-amber-900 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                  {debtor.name} (Credit)
                </span>
              )}
              {isReversed && transaction.reversedReason && (
                <span className="text-[11px] font-semibold text-rose-700">
                  Reason: {transaction.reversedReason}
                  {transaction.reversedByName ? ` (${transaction.reversedByName})` : ''}
                </span>
              )}
              {!isReversed && transaction.notes && (
                <span className="italic text-slate-500 truncate max-w-[140px]">
                  "{transaction.notes}"
                </span>
              )}
              <span>•</span>
              <span className="text-[11px]">
                {showDate ? `${formatDate(transaction.createdAt)} ` : ''}
                {formatTime(transaction.createdAt)}
              </span>
            </div>
          </div>
        </div>

        {/* Amount + Quick Receipt Button */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isSale && (
            <button
              type="button"
              id={`download-receipt-quick-btn-${transaction.id}`}
              onClick={handleDownloadReceipt}
              className={`p-1.5 sm:px-2 sm:py-1 rounded-xl text-xs font-bold border flex items-center gap-1 transition-all ${
                isDownloaded
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  : 'bg-slate-50 hover:bg-indigo-50 text-indigo-700 hover:text-indigo-900 border-slate-200 hover:border-indigo-300'
              }`}
              title="Download Sale Receipt (PDF)"
            >
              {isDownloaded ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="hidden sm:inline text-[11px]">Downloaded</span>
                </>
              ) : (
                <>
                  <FileText className="w-3.5 h-3.5 text-indigo-600" />
                  <span className="hidden sm:inline text-[11px]">Receipt</span>
                </>
              )}
            </button>
          )}

          <div className="text-right">
            <div
              className={`font-mono font-black text-base sm:text-lg leading-tight ${
                isReversed
                  ? 'line-through text-slate-400'
                  : isSale
                  ? isCredit
                    ? 'text-amber-800'
                    : 'text-emerald-700'
                  : 'text-rose-700'
              }`}
            >
              {isSale ? (isCredit ? '🤝 ' : '+') : '-'}
              {formatUsd(transaction.amountUsd)}
            </div>
            {isCredit && !isReversed && (
              <span className="text-[9px] font-bold text-amber-700 block uppercase tracking-wider">
                Credit A/C
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setShowActions(!showActions);
              setIsReversingPrompt(false);
              setIsConfirmingDelete(false);
            }}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
            title="Options"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Expanded quick action bar (Strictly RBAC Controlled) */}
      {showActions && (
        <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-2 animate-in fade-in duration-100">
          <div className="flex items-center justify-end gap-2 flex-wrap">
            {isSalesRep && (
              <span className="mr-auto text-[10px] font-bold text-slate-500 flex items-center gap-1">
                <Lock className="w-3 h-3" />
                Immutable (Sales Rep)
              </span>
            )}

            {isSale && (
              <button
                type="button"
                id={`download-receipt-menu-btn-${transaction.id}`}
                onClick={handleDownloadReceipt}
                className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold rounded-lg flex items-center gap-1 border border-indigo-200"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                <span>{isDownloaded ? 'Downloaded .PDF' : 'Download Receipt (.PDF)'}</span>
              </button>
            )}

            {/* Supervisor: Request Edit (needs Admin Approval) & Reverse Sale */}
            {isSupervisor && !isReversed && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowActions(false);
                    onEdit(transaction);
                  }}
                  className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold rounded-lg flex items-center gap-1"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Request Edit (Admin Approval)</span>
                </button>

                {onReverse && (
                  <button
                    type="button"
                    onClick={() => setIsReversingPrompt(!isReversingPrompt)}
                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-lg flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reverse Sale</span>
                  </button>
                )}
              </>
            )}

            {/* Admin: Direct Edit, Reverse, and Delete */}
            {isAdmin && (
              <>
                {!isReversed && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowActions(false);
                      onEdit(transaction);
                    }}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg flex items-center gap-1"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}

                {!isReversed && onReverse && (
                  <button
                    type="button"
                    onClick={() => setIsReversingPrompt(!isReversingPrompt)}
                    className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold rounded-lg flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reverse</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(!isConfirmingDelete)}
                  className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>

          {/* Inline Reverse Confirmation */}
          {isReversingPrompt && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2 text-xs">
              <label className="font-bold text-rose-950 block">
                Reversal Reason (restores stock & voids amount):
              </label>
              <input
                type="text"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g. Customer returned items / Duplicate entry"
                className="w-full px-2.5 py-1.5 bg-white border border-rose-300 rounded-lg text-xs text-slate-900"
              />
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setIsReversingPrompt(false)}
                  className="px-3 py-1 bg-white border border-slate-300 rounded-lg font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmReverse}
                  className="px-3 py-1 bg-rose-600 text-white rounded-lg font-bold hover:bg-rose-700"
                >
                  Confirm Reversal
                </button>
              </div>
            </div>
          )}

          {/* Inline Delete Confirmation (Admin Only) */}
          {isConfirmingDelete && isAdmin && (
            <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-xl flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-rose-950">Permanently remove this record?</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(false)}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowActions(false);
                    onDelete(transaction.id);
                  }}
                  className="px-2.5 py-1 bg-rose-600 text-white rounded-lg font-bold hover:bg-rose-700"
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
