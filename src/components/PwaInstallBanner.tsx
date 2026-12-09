/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * PWA Install Banner Component
 * Provides immediate one-tap installation prompt and iOS home screen guide.
 */

import React, { useState, useEffect } from 'react';
import { Download, X, Smartphone, Share, CheckCircle, WifiOff } from 'lucide-react';
import { usePwaInstall } from '../hooks/usePwaInstall';

interface PwaInstallBannerProps {
  onInstalled?: () => void;
}

export const PwaInstallBanner: React.FC<PwaInstallBannerProps> = ({ onInstalled }) => {
  const { isInstallable, isInstalled, isIOS, isDesktop, promptInstall } = usePwaInstall();
  const [isDismissed, setIsDismissed] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    const dismissed = sessionStorage.getItem('pwa_banner_dismissed') === 'true';
    setIsDismissed(dismissed);
  }, []);

  const handleDismiss = () => {
    setIsDismissed(true);
    sessionStorage.setItem('pwa_banner_dismissed', 'true');
  };

  const handleInstallClick = async () => {
    if (isIOS) {
      setShowIosGuide(true);
    } else {
      const success = await promptInstall();
      if (success && onInstalled) {
        onInstalled();
      }
    }
  };

  // If already running in standalone PWA or dismissed, don't show the banner
  if (isInstalled || isDismissed) {
    return null;
  }

  // If not installable and not iOS, don't show banner (unless in browser that supports install)
  if (!isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      <div
        className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-indigo-950 text-white px-3.5 py-2.5 sm:px-4 sm:py-3 border-b border-indigo-700/80 shadow-md relative z-20 flex items-center justify-between gap-2.5 transition-all"
        id="pwa-install-banner"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <img
            src="/icon-192.png"
            alt="PocketLedger 3D Icon"
            className="w-9 h-9 rounded-xl border border-indigo-400/40 shrink-0 shadow-xs object-cover bg-white"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black tracking-tight text-white truncate">
                {isDesktop ? 'Install Desktop App (PocketLedger)' : 'Install PocketLedger App'}
              </span>
              <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] px-1.5 py-0.2 rounded-full font-bold">
                Offline Native
              </span>
            </div>
            <p className="text-[10px] text-indigo-200 truncate">
              {isDesktop
                ? 'Launch in standalone desktop window with automatic cloud sync'
                : 'Instant 1-tap launch & automatic cloud sync'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            id="pwa-install-action-btn"
            onClick={handleInstallClick}
            className="bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white text-xs font-black px-3 py-1.5 rounded-xl shadow-xs flex items-center gap-1 border-b-2 border-emerald-700 active:translate-y-0.5 transition-all uppercase tracking-wide"
          >
            <Download className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Install</span>
          </button>

          <button
            type="button"
            id="pwa-dismiss-btn"
            onClick={handleDismiss}
            className="p-1.5 text-indigo-300 hover:text-white rounded-lg transition-colors"
            title="Dismiss banner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* iOS "Add to Home Screen" Instructions Modal */}
      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          id="ios-install-modal"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4 animate-in fade-in slide-in-from-bottom duration-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img
                  src="/icon-192.png"
                  alt="PocketLedger"
                  className="w-9 h-9 rounded-2xl border border-indigo-200 object-cover"
                />
                <div>
                  <h3 className="font-black text-slate-900 text-sm">Install on iPhone / iPad</h3>
                  <p className="text-[11px] text-slate-500">2 easy steps to add to home screen</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs text-slate-700">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div>
                  Tap the <strong className="text-indigo-900">Share</strong> button at the bottom of Safari (
                  <Share className="w-3.5 h-3.5 inline text-blue-600 -mt-0.5" />).
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div>
                  Scroll down and tap <strong className="text-indigo-900">"Add to Home Screen"</strong>.
                </div>
              </div>
            </div>

            <div className="p-3 bg-emerald-50 rounded-2xl border border-emerald-200 flex items-center gap-2 text-xs text-emerald-900">
              <WifiOff className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Launches in full-screen standalone mode with 100% offline access.</span>
            </div>

            <button
              type="button"
              id="ios-guide-done-btn"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs uppercase tracking-wider rounded-2xl transition-colors shadow-sm"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
