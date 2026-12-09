/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Global App Footer rendered across Login/Signup and all Workspace views.
 */

import React, { useState } from 'react';
import { LegalDocsModal, LegalDocTab } from './LegalDocsModal';

interface AppFooterProps {
  variant?: 'light' | 'dark';
}

export const AppFooter: React.FC<AppFooterProps> = ({ variant = 'light' }) => {
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalDocTab>('terms');

  const openLegal = (tab: LegalDocTab) => {
    setLegalTab(tab);
    setLegalOpen(true);
  };

  const isDark = variant === 'dark';

  return (
    <>
      <footer
        id="app-global-footer"
        className={`w-full border-t px-4 py-4 text-center transition-colors ${
          isDark
            ? 'border-slate-800 bg-slate-950/60 text-slate-400'
            : 'border-slate-200 bg-white/90 text-slate-500'
        }`}
      >
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs">
          <div className="space-y-0.5 text-center sm:text-left">
            <p className={`font-bold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
              @2026 Comfort Pocket Ledger. All Rights Reserved
            </p>
            <p className={`text-[11px] font-medium ${isDark ? 'text-indigo-300' : 'text-indigo-700'}`}>
              Developed by Comfort Designs - +263772824132
            </p>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-bold">
            <button
              type="button"
              id="footer-terms-link"
              onClick={() => openLegal('terms')}
              className={`underline underline-offset-2 transition-colors ${
                isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-indigo-700'
              }`}
            >
              Terms of Use
            </button>
            <span aria-hidden="true" className="opacity-40">
              •
            </span>
            <button
              type="button"
              id="footer-privacy-link"
              onClick={() => openLegal('privacy')}
              className={`underline underline-offset-2 transition-colors ${
                isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-indigo-700'
              }`}
            >
              Privacy Policy
            </button>
          </div>
        </div>
      </footer>

      <LegalDocsModal
        isOpen={legalOpen}
        initialTab={legalTab}
        onClose={() => setLegalOpen(false)}
      />
    </>
  );
};
