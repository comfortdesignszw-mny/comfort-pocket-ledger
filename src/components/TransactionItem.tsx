/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Individual Transaction Ledger Row Component
 * High contrast, large touch target (≥48px), clear USD formatting.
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
} from 'lucide-react';
import { Transaction, DebtorWithBalance } from '../types';
import { formatUsd, formatTime, formatDate } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';

interface TransactionItemProps {
  transaction: Transaction;
  debtorsMap: Map<string, DebtorWithBalance>;
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => void;
  showDate?: boolean;
}

export const TransactionItem: React.FC<TransactionItemProps> = ({
  transaction,
  debtorsMap,
  onEdit,
  onDelete,
  showDate = false,
}) => {
  const [showActions, setShowActions] = useState(false);
  const [isDownloaded, setIsDownloaded] = useState(false);
  const isSale = transaction.type === 'sale';
  const debtor = transaction.debtorId ? debtorsMap.get(transaction.debtorId) : null;

  const handleDownloadReceipt = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    generateSaleReceiptPdf(transaction, undefined, debtor);
    setIsDownloaded(true);
    setTimeout(() => setIsDownloaded(false), 2500);
  };

  const isCredit = transaction.paymentMethod === 'credit';
  const borderAccent = isSale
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
              isSale
                ? isCredit
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-rose-50 text-rose-700 border-rose-200'
            }`}
          >
            {isSale ? (
              <ArrowDownLeft className="w-5 h-5 stroke-[2.5]" />
            ) : (
              <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-bold text-slate-900 text-sm truncate">
                {transaction.description || (isSale ? 'Sale' : transaction.category || 'Expense')}
              </span>

              {/* Badges for payment method / category */}
              {isSale ? (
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

            {/* Subtitle with Debtor / Notes / Time */}
            <div className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
              {debtor && (
                <span className="font-semibold text-amber-900 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                  {debtor.name} (Credit)
                </span>
              )}
              {transaction.notes && (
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

        {/* Amount + Action Toggle + Quick Receipt Button for Sales */}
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
                isSale
                  ? isCredit
                    ? 'text-amber-800'
                    : 'text-emerald-700'
                  : 'text-rose-700'
              }`}
            >
              {isSale ? (isCredit ? '🤝 ' : '+') : '-'}
              {formatUsd(transaction.amountUsd)}
            </div>
            {isCredit && (
              <span className="text-[9px] font-bold text-amber-700 block uppercase tracking-wider">
                Credit A/C
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowActions(!showActions)}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
            title="Options"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Expanded quick action bar */}
      {showActions && (
        <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-end gap-2 flex-wrap animate-in fade-in duration-100">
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

          <button
            type="button"
            onClick={() => {
              setShowActions(false);
              onEdit(transaction);
            }}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg flex items-center gap-1"
          >
            <Edit2 className="w-3.5 h-3.5" />
            Edit
          </button>

          <button
            type="button"
            onClick={() => {
              setShowActions(false);
              if (window.confirm('Delete this transaction from your records?')) {
                onDelete(transaction.id);
              }
            }}
            className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
        </div>
      )}
    </div>
  );
};
