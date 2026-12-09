/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Terms of Use & Privacy Policy Modal
 * Covers all application capabilities: multi-tenant workspaces, RBAC,
 * offline local cache & D1 cloud sync, POS/invoices, customer credits & reminders,
 * notifications, branding uploads, and workspace deletion.
 */

import React, { useState } from 'react';
import { X, ShieldCheck, FileText, Scale } from 'lucide-react';

export type LegalDocTab = 'terms' | 'privacy';

interface LegalDocsModalProps {
  isOpen: boolean;
  initialTab?: LegalDocTab;
  onClose: () => void;
}

export const LegalDocsModal: React.FC<LegalDocsModalProps> = ({
  isOpen,
  initialTab = 'terms',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<LegalDocTab>(initialTab);

  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      id="legal-docs-modal-backdrop"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white w-full max-w-3xl max-h-[88vh] rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="font-black text-sm sm:text-base tracking-tight truncate">
                Comfort Pocket Ledger — Legal Documentation
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Effective Year: 2026 • Developed by Comfort Designs
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            id="close-legal-modal-btn"
            className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Close legal documentation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Switcher */}
        <div className="px-5 pt-3 pb-2 bg-slate-50 border-b border-slate-200 flex gap-2">
          <button
            type="button"
            id="legal-tab-terms"
            onClick={() => setActiveTab('terms')}
            className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
              activeTab === 'terms'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Terms of Use</span>
          </button>

          <button
            type="button"
            id="legal-tab-privacy"
            onClick={() => setActiveTab('privacy')}
            className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
              activeTab === 'privacy'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Privacy Policy</span>
          </button>
        </div>

        {/* Document Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs sm:text-sm text-slate-700 leading-relaxed">
          {activeTab === 'terms' ? (
            <>
              <div>
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  Terms of Use — Comfort Pocket Ledger
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Last Updated: 2026 • Comfort Designs (+263772824132)
                </p>
              </div>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">1. Acceptance of Terms</h4>
                <p>
                  By creating a business workspace, signing in as an Administrator, Supervisor, or Sales Representative, or installing Comfort Pocket Ledger as a Web or Progressive Web App (PWA), you agree to comply with these Terms of Use on behalf of yourself and the organization you represent.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">2. Multi-Tenant Workspaces & Role-Based Access Control</h4>
                <p>
                  Each business organization is provisioned with an isolated Tenant Workspace and unique Workspace Code. Administrators are solely responsible for provisioning staff credentials, safeguarding temporary and personal 4-digit PINs, assigning roles (Sales Rep, Supervisor, Admin), approving or rejecting transaction edit requests, and auditing activity inside their workspace.
                </p>
                <p>
                  Sales Representative sales and expenses are immutable once recorded; Supervisors may reverse entries or propose edits subject to Administrator approval; Administrators hold full governance over staff, business profile details, inventory, exports, and workspace lifecycle.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">3. Offline Operation & Automatic Cloud Synchronization</h4>
                <p>
                  Comfort Pocket Ledger stores pending transactions, inventory adjustments, customer balances, receipts, and invoices locally in browser storage when offline and automatically synchronizes with the Cloudflare D1 backend upon network reconnection. Users are responsible for maintaining accurate records and allowing periodic online synchronization so shared team devices remain aligned.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">4. Receipts, Invoices, Quotations & Reports</h4>
                <p>
                  The application generates itemized PDF sales receipts, invoices, quotations, customer statements, and CSV/PDF summary reports carrying the workspace&apos;s configured company logo, business name, phone, email, and address. You warrant that uploaded company logos and business details are authorized for your commercial use and that tax, regulatory, and statutory compliance remains your organization&apos;s responsibility.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">5. Customer Credit Records & WhatsApp / SMS Reminders</h4>
                <p>
                  Credit sales accrue solely to customer credit balances and credit daily sales upon repayment collection. When sending credit repayment reminders via WhatsApp or SMS, staff and business owners agree to obtain customer consent and send polite, accurate balance notices without spam or harassment.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">6. Permanent Workspace Deletion</h4>
                <p>
                  Administrators may permanently delete their entire Company Workspace from Settings. Deleting a workspace irrecoverably removes the organization profile, all staff user accounts, transactions, edit requests, customers, credit repayments, stock inventory, invoices, quotations, notifications, and audit logs. Export backups in Summary &amp; Reports before confirming deletion.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">7. Limitation of Liability & Support</h4>
                <p>
                  Comfort Pocket Ledger is provided &ldquo;as is&rdquo; by Comfort Designs. While we engineer multi-tenant isolation, cryptographic PIN hashing, and redundant offline-sync storage, Comfort Designs is not liable for indirect commercial losses, forgotten PINs, unauthorized staff PIN sharing, or unbacked-up data loss after explicit workspace deletion. Support inquiries: Comfort Designs (+263772824132).
                </p>
              </section>
            </>
          ) : (
            <>
              <div>
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  Privacy Policy — Comfort Pocket Ledger
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Last Updated: 2026 • Comfort Designs (+263772824132)
                </p>
              </div>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">1. Information Collected & Processed</h4>
                <p>
                  To operate your multi-tenant bookkeeping and point-of-sale workspace, the application processes: (a) Business profile records (company name, address, city, phone/WhatsApp, email, and uploaded logo image); (b) Staff account credentials (username, display name, role, and salted PBKDF2-SHA256 PIN hashes — plaintext PINs are never stored); (c) Commercial ledger data (sales, expenses, itemized products, inventory stock levels &amp; barcodes, invoices, quotations, audit trails, and supervisor alerts); and (d) Customer directory entries (names, phone numbers, credit purchases, repayments, notes, and expected repayment dates).
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">2. Strict Multi-Tenant Data Isolation</h4>
                <p>
                  All business records are partitioned by tenant workspace ID both on the client device (tenant-namespaced offline storage) and inside the server Cloudflare D1 SQL database. No business workspace can view, query, edit, or export data belonging to another organization. Within a workspace, access is governed strictly by RBAC (Sales Reps see only their own sales logs and view-only inventory; Supervisors and Admins access workspace-wide records and notifications).
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">3. Offline Storage, Cookies & Security</h4>
                <p>
                  For offline continuity on mobile and desktop browsers/PWAs, workspace caches and salted offline PIN verifiers are stored locally on your device. Active API authentication uses short-lived in-memory Bearer tokens paired with an HttpOnly, SameSite-protected session refresh cookie. We do not sell, rent, or share workspace or customer data with third-party advertisers or data brokers.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">4. Device Permissions (Camera & Notifications)</h4>
                <p>
                  Camera access is requested solely when you initiate product barcode scanning and runs locally on your device without uploading video feeds. Browser notifications and alert sounds are triggered locally when workspace transactions sync to Supervisor or Admin accounts. WhatsApp and SMS reminder buttons launch your device&apos;s messaging app only when explicitly tapped by a user.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">5. Data Export, Retention & Complete Deletion</h4>
                <p>
                  You retain full ownership of your business records and may export complete ledger archives, daily reports, customer statements, invoices, and receipts in PDF, CSV, or JSON format at any time via Summary &amp; Reports. When an Administrator executes &ldquo;Reset / Delete Company Workspace&rdquo; in Settings, all server D1 rows and local device caches for that tenant are permanently deleted.
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="font-black text-slate-900">6. Contact Developer</h4>
                <p>
                  For privacy questions, data assistance, or enterprise support, contact Comfort Designs at +263772824132.
                </p>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <span className="text-[11px] font-semibold text-slate-500">
            @2026 Comfort Pocket Ledger. All Rights Reserved
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black uppercase tracking-wider"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
