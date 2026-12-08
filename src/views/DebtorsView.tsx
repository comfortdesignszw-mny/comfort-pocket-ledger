/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Debtors Screen (Vanokwereta / Abakweledayo)
 * The differentiator feature: Customer credit ledger.
 * Sorted by highest balance owed first so vendor sees who owes the most at a glance.
 */

import React, { useState } from 'react';
import {
  Users,
  Search,
  UserPlus,
  Phone,
  ChevronRight,
  PlusCircle,
  Clock,
  Sparkles,
  ArrowUpRight,
  FileText,
} from 'lucide-react';
import { DebtorWithBalance } from '../types';
import { getAllDebtors, createDebtor } from '../db/storage';
import { generateDebtorsSummaryPdf } from '../utils/reportGenerator';
import { formatUsd, formatDate, formatShortDate } from '../utils/formatters';
import { DebtorDetailModal } from '../components/DebtorDetailModal';
import { Translations } from '../i18n/translations';

interface DebtorsViewProps {
  t: Translations;
}

export const DebtorsView: React.FC<DebtorsViewProps> = ({ t }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDebtor, setSelectedDebtor] = useState<DebtorWithBalance | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [addError, setAddError] = useState('');

  const allDebtors = getAllDebtors(); // Already sorted highest balance first by DAO

  const filteredDebtors = allDebtors.filter(
    (d) =>
      d.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.phoneNumber && d.phoneNumber.includes(searchQuery))
  );

  const totalOutstandingCreditCents = allDebtors.reduce(
    (acc, d) => acc + Math.max(0, d.balanceCents),
    0
  );

  const handleCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setAddError('Customer name is required');
      return;
    }

    const created = createDebtor(newName.trim(), newPhone.trim() || null);
    setIsAddModalOpen(false);
    setNewName('');
    setNewPhone('');
    setAddError('');
    // Open the new debtor right away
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
    <div className="space-y-4 pb-12" id="debtors-view-container">
      {/* Outstanding Credit Summary Card */}
      <div
        className="p-4 sm:p-5 rounded-3xl bg-amber-400 text-amber-950 border-4 border-amber-300 shadow-sm space-y-2"
        id="debtors-summary-banner"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-black uppercase tracking-wider text-amber-950">
            {t.outstandingCredit}
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-amber-950/15 text-amber-950 text-xs font-bold">
            {allDebtors.filter((d) => d.balanceCents > 0).length} active
          </span>
        </div>

        <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-amber-950">
          {formatUsd(totalOutstandingCreditCents)}
        </div>

        <p className="text-xs text-amber-950/90 font-medium">
          Computed live: total credit sales minus repayments received.
        </p>
      </div>

      {/* Action Bar: Search & + Add Customer */}
      <div className="flex gap-2 items-center" id="debtors-action-bar">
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

        <button
          type="button"
          id="export-debtors-pdf-btn"
          onClick={() => generateDebtorsSummaryPdf()}
          className="py-2.5 px-3 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 rounded-2xl text-xs font-bold flex items-center gap-1.5 shadow-2xs shrink-0 transition-colors"
          title="Download Debtors Ledger PDF"
        >
          <FileText className="w-4 h-4 text-indigo-600" />
          <span className="hidden xs:inline">PDF</span>
        </button>

        <button
          type="button"
          id="add-customer-btn"
          onClick={() => setIsAddModalOpen(true)}
          className="py-2.5 px-3.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-2xl text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm shrink-0 transition-colors border-b-2 border-indigo-800"
        >
          <UserPlus className="w-4 h-4" />
          <span>{t.addNewDebtor}</span>
        </button>
      </div>

      {/* Debtors List */}
      <div className="space-y-2.5" id="debtors-list">
        {filteredDebtors.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-3xl border border-dashed border-slate-300 space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">{t.noDebtorsFound}</p>
              <p className="text-xs text-slate-500 mt-1">
                Tap "+ Add New Customer" to register regulars who take goods on credit.
              </p>
            </div>
          </div>
        ) : (
          filteredDebtors.map((debtor) => {
            const hasDebt = debtor.balanceCents > 0;
            const isSettled = debtor.balanceCents === 0;
            const isOverpaid = debtor.balanceCents < 0;

            const borderAccent = hasDebt
              ? 'border-l-8 border-l-amber-500'
              : isSettled
              ? 'border-l-8 border-l-slate-300'
              : 'border-l-8 border-l-emerald-500';

            return (
              <div
                key={debtor.id}
                id={`debtor-row-${debtor.id}`}
                onClick={() => setSelectedDebtor(debtor)}
                className={`p-3.5 sm:p-4 bg-white border border-slate-200/90 hover:border-amber-300 rounded-2xl shadow-sm cursor-pointer transition-all flex items-center justify-between gap-3 active:bg-amber-50/40 ${borderAccent}`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-base border shrink-0 ${
                      hasDebt
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : isSettled
                        ? 'bg-slate-100 text-slate-600 border-slate-200'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {debtor.name.charAt(0).toUpperCase()}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm truncate">
                        {debtor.name}
                      </span>
                      {hasDebt && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                          Owes
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                      {debtor.phoneNumber ? (
                        <span className="flex items-center gap-0.5 text-slate-600 font-medium">
                          <Phone className="w-2.5 h-2.5 text-indigo-600" />
                          {debtor.phoneNumber}
                        </span>
                      ) : (
                        <span>No phone</span>
                      )}
                      <span>•</span>
                      <span className="text-[11px]">
                        Last: {formatShortDate(debtor.lastActivityAt)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 flex items-center gap-2">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">
                      Balance
                    </span>
                    <span
                      className={`font-mono font-black text-base sm:text-lg ${
                        hasDebt
                          ? 'text-amber-900'
                          : isSettled
                          ? 'text-slate-500'
                          : 'text-emerald-700'
                      }`}
                    >
                      {formatUsd(debtor.balanceCents)}
                    </span>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-300" />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Debtor Detail Modal */}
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
              <UserPlus className="w-5 h-5 text-amber-600" />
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
                  placeholder="e.g. Mai Panashe (Hairdresser)"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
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
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="submit-create-debtor-btn"
                  className="flex-1 py-2.5 bg-amber-600 text-white font-bold text-xs rounded-xl hover:bg-amber-700"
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
