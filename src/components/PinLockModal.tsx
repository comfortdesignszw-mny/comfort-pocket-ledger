/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * 4-Digit Local PIN Lock Screen Modal.
 * Offline security gate with SHA-256 local verification.
 */

import React, { useState } from 'react';
import { Lock, Unlock, Delete, AlertCircle } from 'lucide-react';
import { hashPin } from '../utils/formatters';
import { Translations } from '../i18n/translations';

interface PinLockModalProps {
  storedPinHash: string;
  onSuccess: () => void;
  t: Translations;
}

export const PinLockModal: React.FC<PinLockModalProps> = ({
  storedPinHash,
  onSuccess,
  t,
}) => {
  const [pin, setPin] = useState('');
  const [hasError, setHasError] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  const handleDigit = async (digit: string) => {
    if (pin.length >= 4) return;
    const newPin = pin + digit;
    setPin(newPin);
    setHasError(false);

    if (newPin.length === 4) {
      setIsVerifying(true);
      const computedHash = await hashPin(newPin);
      setIsVerifying(false);

      if (computedHash === storedPinHash) {
        onSuccess();
      } else {
        setHasError(true);
        setTimeout(() => {
          setPin('');
        }, 500);
      }
    }
  };

  const handleBackspace = () => {
    setPin((prev) => prev.slice(0, -1));
    setHasError(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900 flex items-center justify-center p-4"
      id="pin-lock-overlay"
    >
      <div className="w-full max-w-sm bg-slate-800 rounded-3xl p-6 border border-slate-700 shadow-2xl text-center space-y-6">
        {/* Header Icon */}
        <div className="mx-auto w-16 h-16 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
          <Lock className="w-8 h-8" />
        </div>

        <div>
          <h2 className="text-xl font-bold text-white">{t.appName}</h2>
          <p className="text-xs text-slate-400 mt-1">{t.enterPin}</p>
        </div>

        {/* 4-Digit Dots */}
        <div className="flex justify-center gap-4 py-2" id="pin-dots">
          {[0, 1, 2, 3].map((index) => {
            const isFilled = pin.length > index;
            return (
              <div
                key={index}
                className={`w-4 h-4 rounded-full transition-all ${
                  hasError
                    ? 'bg-rose-500 ring-2 ring-rose-300'
                    : isFilled
                    ? 'bg-amber-400 scale-110 shadow-sm'
                    : 'bg-slate-700'
                }`}
              />
            );
          })}
        </div>

        {hasError && (
          <div className="text-rose-400 text-xs font-semibold flex items-center justify-center gap-1">
            <AlertCircle className="w-4 h-4" />
            <span>{t.pinIncorrect}</span>
          </div>
        )}

        {/* Keypad */}
        <div className="grid grid-cols-3 gap-3 pt-2" id="pin-keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              id={`pin-btn-${digit}`}
              onClick={() => handleDigit(digit)}
              className="h-16 bg-slate-700 active:bg-slate-600 border border-slate-600 text-white font-bold text-2xl rounded-2xl flex items-center justify-center active:scale-95 transition-transform"
            >
              {digit}
            </button>
          ))}

          <div />

          <button
            type="button"
            id="pin-btn-0"
            onClick={() => handleDigit('0')}
            className="h-16 bg-slate-700 active:bg-slate-600 border border-slate-600 text-white font-bold text-2xl rounded-2xl flex items-center justify-center active:scale-95 transition-transform"
          >
            0
          </button>

          <button
            type="button"
            id="pin-btn-backspace"
            onClick={handleBackspace}
            className="h-16 bg-slate-700/50 active:bg-slate-600 text-slate-300 font-bold text-lg rounded-2xl flex items-center justify-center active:scale-95 transition-transform"
          >
            <Delete className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
};
