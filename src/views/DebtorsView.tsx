/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Customers & Credit Ledger View
 * - Register and browse all business customers
 * - Customers with credit purchases display credit due, phone, and Expected Repayment Date
 * - 1-tap warm reminders via WhatsApp & SMS/Text plus PDF statement exports
 */

import React, { useState } from 'react';
import {
  Users,
  Search,
  UserPlus,
  Phone,
  ChevronRight,
  Calendar,
  MessageCircle,
  MessageSquare,
  FileText,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { DebtorWithBalance } from '../types';
import { getAllDebtors, createDebtor, getActiveTenant, getAppSettings } from '../db/storage';
import { generateDebtorsSummaryPdf } from '../utils/reportGenerator';
import { formatUsd, formatShortDate } from '../utils/formatters';
import {
  buildCustomerReminderLinks,
  getRepaymentDateStatus,
  dateInputValueToTimestamp,
} from '../utils/customerReminders';
import { DebtorDetailModal } from '../components/DebtorDetailModal';
import { Translations } from '../i18n/translations';

interface DebtorsViewProps {
  t: Translations;
}

type CustomerFilter = 'all' | 'credit_due' | 'overdue' | 'settled';

export const DebtorsView: React.FC<DebtorsViewProps> = ({ t }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<CustomerFilter>('all');
  const [selectedDebtor, setSelectedDebtor] = useState<DebtorWithBalance | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRepayDate, setNewRepayDate] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [addError, setAddError] = useState('');

  const allCustomers = getAllDebtors();
  const tenant = getActiveTenant();
  const settings = getAppSettings();
  const bizName = tenant?.businessName || settings.businessName || 'our shop';

  const creditCustomers = allCustomers.filter((c) => c.balanceCents > 0);
  const overdueCustomers = creditCustomers.filter((c) => {
    const status = getRepaymentDateStatus(c.expectedRepaymentDate, c.balanceCents);
    return status?.isOverdue;
  });

  const filteredCustomers = allCustomers.filter((c) => {
    if (filterMode === 'credit_due' && c.balanceCents <= 0) return false;
    if (filterMode === 'settled' && c.balanceCents > 0) return false;
    if (filterMode === 'overdue') {
      const status = getRepaymentDateStatus(c.expectedRepaymentDate, c.balanceCents);
      if (!status?.isOverdue || c.balanceCents <= 0) return false;
    }
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.phoneNumber && c.phoneNumber.toLowerCase().includes(q)) ||
      (c.notes && c.notes.toLowerCase().includes(q))
    );
  });

  const totalOutstandingCreditCents = allCustomers.reduce(
    (acc, d) => acc + Math.max(0, d.balanceCents),
    0
  );

  const handleCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setAddError('Customer name is required');
      return;
    }

    const repayTs = dateInputValueToTimestamp(newRepayDate);
    const created = createDebtor(
      newName.trim(),
      newPhone.trim() || null,
      repayTs,
      newNotes.trim() || null
    );
    setIsAddModalOpen(false);
    setNewName('');
    setNewPhone('');
    setNewRepayDate('');
    setNewNotes('');
    setAddError('');

    const updatedList = getAllDebtors();
    const found = updatedList.find((d) => d.id === created.id);
    if (found) setSelectedDebtor(found);
  };

  const handleRefreshDebtorModal = () => {
    if (selectedDebtor) {
      const updated = getAllDebtors().find((d) => d.id === selectedDebtor.id);
      setSelectedDebtor(updated || null);
    }
  };

  return (
    <div className="space-y-4 pb-8" id="customers-view-container">
      {/* Top Overview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Total Outstanding Credit Banner */}
        <div
          className="lg:col-span-2 p-4 sm:p-5 rounded-3xl bg-amber-400 text-amber-950 border border-amber-300 shadow-xs space-y-2"
          id="debtors-summary-banner"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs font-black uppercase tracking-wider text-amber-950">
              {t.outstandingCredit}
            </span>
            <div className="flex items-center gap-1.5">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-950/15 text-amber-950 text-xs font-bold">
                {creditCustomers.length} owing credit
              </span>
              {overdueCustomers.length > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-xs font-bold">
                  {overdueCustomers.length} overdue
                </span>
              )}
            </div>
          </div>

          <div className="text-3xl sm:text-4xl font-black font-mono tabular-nums tracking-tight text-amber-950">
            {formatUsd(totalOutstandingCreditCents)}
          </div>

          <p className="text-xs text-amber-950/90 font-medium">
            All customers appear here. Credit purchases update balances live and settle into daily sales upon repayment.
          </p>
        </div>

        {/* Customer Directory Count & Quick Add Card */}
        <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200 shadow-xs flex flex-col justify-between gap-3">
          <div>
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 block">
              Customer Directory
            </span>
            <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-0.5">
              {allCustomers.length}{' '}
              <span className="text-xs font-sans font-bold text-slate-500">
                {allCustomers.length === 1 ? 'Customer' : 'Customers'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Track phone numbers, repayment due dates, and send warm reminders.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              id="add-customer-btn"
              onClick={() => setIsAddModalOpen(true)}
              className="flex-1 py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>{t.addNewDebtor}</span>
            </button>
            <button
              type="button"
              id="export-debtors-pdf-btn"
              onClick={() => generateDebtorsSummaryPdf()}
              className="py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
              title="Download Customers Ledger PDF"
            >
              <FileText className="w-4 h-4 text-indigo-600" />
              <span>PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filter Tabs + Search Bar */}
      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center" id="debtors-action-bar">
        <div className="flex gap-1 p-1 bg-slate-100 rounded-2xl border border-slate-200 overflow-x-auto">
          {(
            [
              { id: 'all', label: `All (${allCustomers.length})` },
              { id: 'credit_due', label: `Credit Due (${creditCustomers.length})` },
              { id: 'overdue', label: `Overdue (${overdueCustomers.length})` },
              { id: 'settled', label: `Settled (${allCustomers.length - creditCustomers.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              id={`customer-filter-${tab.id}`}
              onClick={() => setFilterMode(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
                filterMode === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            id="debtor-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.searchDebtor}
            className="w-full pl-9 pr-3.5 py-2.5 bg-white border border-slate-200 rounded-2xl text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 shadow-2xs"
          />
        </div>
      </div>

      {/* Customers List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3" id="debtors-list">
        {filteredCustomers.length === 0 ? (
          <div className="md:col-span-2 p-8 text-center bg-white rounded-3xl border border-dashed border-slate-300 space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">{t.noDebtorsFound}</p>
              <p className="text-xs text-slate-500 mt-1">
                Tap &ldquo;{t.addNewDebtor}&rdquo; to register customers and track credit balances &amp; repayment dates.
              </p>
            </div>
          </div>
        ) : (
          filteredCustomers.map((customer) => {
            const hasDebt = customer.balanceCents > 0;
            const isSettled = customer.balanceCents === 0;
            const dueStatus = getRepaymentDateStatus(
              customer.expectedRepaymentDate,
              customer.balanceCents
            );
            const { whatsappHref, smsHref } = buildCustomerReminderLinks(customer, bizName);

            return (
              <div
                key={customer.id}
                id={`debtor-row-${customer.id}`}
                onClick={() => setSelectedDebtor(customer)}
                className={`p-4 bg-white border rounded-2xl shadow-2xs cursor-pointer transition-all flex flex-col justify-between gap-3 ${
                  dueStatus?.isOverdue
                    ? 'border-rose-300 hover:border-rose-400 bg-rose-50/20'
                    : hasDebt
                    ? 'border-amber-300 hover:border-amber-400'
                    : 'border-slate-200 hover:border-indigo-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-base border shrink-0 ${
                        dueStatus?.isOverdue
                          ? 'bg-rose-100 text-rose-800 border-rose-200'
                          : hasDebt
                          ? 'bg-amber-50 text-amber-900 border-amber-200'
                          : isSettled
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {customer.name.charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-900 text-sm truncate">
                          {customer.name}
                        </span>
                        {hasDebt ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                            Credit Due
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold flex items-center gap-0.5">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            Settled
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                        {customer.phoneNumber ? (
                          <span className="flex items-center gap-1 text-slate-700 font-medium">
                            <Phone className="w-3 h-3 text-indigo-600" />
                            {customer.phoneNumber}
                          </span>
                        ) : (
                          <span className="text-slate-400">No phone</span>
                        )}
                        <span>•</span>
                        <span className="text-[11px]">
                          Last: {formatShortDate(customer.lastActivityAt)}
                        </span>
                      </div>

                      {dueStatus && (
                        <div
                          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-lg ${
                            dueStatus.isOverdue
                              ? 'bg-rose-100 text-rose-800'
                              : dueStatus.isDueToday
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-700'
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
                  </div>

                  <div className="text-right shrink-0 flex items-center gap-1.5">
                    <div>
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">
                        Balance
                      </span>
                      <span
                        className={`font-mono tabular-nums font-black text-base sm:text-lg ${
                          dueStatus?.isOverdue
                            ? 'text-rose-700'
                            : hasDebt
                            ? 'text-amber-900'
                            : isSettled
                            ? 'text-slate-500'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatUsd(customer.balanceCents)}
                      </span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>
                </div>

                {/* Quick Reminder Actions on Customers owing credit */}
                {hasDebt && (
                  <div
                    className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[11px] font-semibold text-slate-500">
                      Send friendly reminder:
                    </span>
                    <div className="flex items-center gap-1.5">
                      {whatsappHref ? (
                        <a
                          href={whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors"
                        >
                          <MessageCircle className="w-3 h-3" />
                          <span>WhatsApp</span>
                        </a>
                      ) : null}

                      {smsHref ? (
                        <a
                          href={smsHref}
                          className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors"
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>SMS</span>
                        </a>
                      ) : null}

                      {!whatsappHref && !smsHref && (
                        <button
                          type="button"
                          onClick={() => setSelectedDebtor(customer)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold"
                        >
                          Add Phone / Copy Text
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Customer Detail Modal */}
      {selectedDebtor && (
        <DebtorDetailModal
          debtor={selectedDebtor}
          isOpen={!!selectedDebtor}
          onClose={() => setSelectedDebtor(null)}
          t={t}
          onRefresh={handleRefreshDebtorModal}
        />
      )}

      {/* Add New Customer Modal */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          id="add-debtor-modal-backdrop"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-indigo-600" />
              {t.addNewDebtor}
            </h3>

            {addError && (
              <div className="p-2.5 bg-rose-100 border border-rose-300 text-rose-800 text-xs rounded-xl font-semibold">
                {addError}
              </div>
            )}

            <form onSubmit={handleCreateCustomer} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.debtorName} *
                </label>
                <input
                  type="text"
                  id="create-debtor-name-input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Mai Panashe"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.phoneNumberOptional}
                </label>
                <input
                  type="tel"
                  id="create-debtor-phone-input"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="e.g. +263 77 123 4567"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.expectedRepaymentDate} (Optional)
                </label>
                <input
                  type="date"
                  id="create-debtor-repay-date-input"
                  value={newRepayDate}
                  onChange={(e) => setNewRepayDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  id="create-debtor-notes-input"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="e.g. Stall 14 regular buyer"
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  id="submit-create-debtor-btn"
                  className="flex-1 py-2.5 bg-indigo-600 text-white font-bold text-xs rounded-xl hover:bg-indigo-700"
                >
                  Save Customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
