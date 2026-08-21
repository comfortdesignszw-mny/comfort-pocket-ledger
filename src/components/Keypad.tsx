/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * High-contrast, thumb-friendly numeric keypad for fast outdoor entry.
 */

import React from 'react';
import { Delete } from 'lucide-react';

interface KeypadProps {
  value: string;
  onChange: (val: string) => void;
  onQuickPreset?: (amount: string) => void;
  presetAmounts?: string[];
}

export const Keypad: React.FC<KeypadProps> = ({
  value,
  onChange,
  onQuickPreset,
  presetAmounts = ['0.50', '1.00', '2.00', '5.00', '10.00', '20.00'],
}) => {
  const handleDigit = (digit: string) => {
    if (digit === '.') {
      if (value.includes('.')) return;
      if (value === '') {
        onChange('0.');
        return;
      }
    }
    
    // Max 2 decimal places
    if (value.includes('.')) {
      const decimals = value.split('.')[1];
      if (decimals && decimals.length >= 2) return;
    }
    
    // Prevent multiple leading zeroes
    if (value === '0' && digit !== '.') {
      onChange(digit);
      return;
    }

    if (value.length >= 8) return; // reasonable max
    onChange(value + digit);
  };

  const handleBackspace = () => {
    if (value.length <= 1) {
      onChange('');
    } else {
      onChange(value.slice(0, -1));
    }
  };

  const handleClear = () => {
    onChange('');
  };

  return (
    <div className="w-full select-none" id="numeric-keypad-container">
      {/* Quick Amount Presets (Standard market USD denominations) */}
      {presetAmounts && presetAmounts.length > 0 && (
        <div className="grid grid-cols-6 gap-1.5 mb-3" id="quick-preset-buttons">
          {presetAmounts.map((preset) => (
            <button
              key={preset}
              type="button"
              id={`preset-btn-${preset}`}
              onClick={() => {
                if (onQuickPreset) onQuickPreset(preset);
                else onChange(preset);
              }}
              className="py-2 px-1 bg-amber-50 active:bg-amber-200 border border-amber-300 text-amber-950 font-bold text-xs sm:text-sm rounded-lg text-center transition-colors shadow-xs active:scale-95 touch-manipulation"
            >
              ${preset}
            </button>
          ))}
        </div>
      )}

      {/* Numeric Grid */}
      <div className="grid grid-cols-3 gap-2" id="keypad-grid">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button
            key={d}
            type="button"
            id={`keypad-digit-${d}`}
            onClick={() => handleDigit(d)}
            className="h-14 bg-white active:bg-slate-200 border border-slate-300 text-slate-900 font-bold text-2xl rounded-xl flex items-center justify-center shadow-xs active:scale-95 transition-transform touch-manipulation"
          >
            {d}
          </button>
        ))}

        <button
          type="button"
          id="keypad-dot"
          onClick={() => handleDigit('.')}
          className="h-14 bg-slate-100 active:bg-slate-200 border border-slate-300 text-slate-900 font-bold text-2xl rounded-xl flex items-center justify-center shadow-xs active:scale-95 transition-transform touch-manipulation"
        >
          .
        </button>

        <button
          type="button"
          id="keypad-digit-0"
          onClick={() => handleDigit('0')}
          className="h-14 bg-white active:bg-slate-200 border border-slate-300 text-slate-900 font-bold text-2xl rounded-xl flex items-center justify-center shadow-xs active:scale-95 transition-transform touch-manipulation"
        >
          0
        </button>

        <button
          type="button"
          id="keypad-backspace"
          onClick={handleBackspace}
          onDoubleClick={handleClear}
          className="h-14 bg-rose-50 active:bg-rose-200 border border-rose-200 text-rose-700 font-bold text-lg rounded-xl flex items-center justify-center shadow-xs active:scale-95 transition-transform touch-manipulation"
          aria-label="Backspace"
        >
          <Delete className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
};
