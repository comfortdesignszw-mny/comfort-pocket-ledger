/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Barcode & QR Code Scanner Modal
 * Uses html5-qrcode for fast, responsive live camera scanning.
 * Includes manual barcode input, sample demo barcodes, and flashlight toggle.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  X,
  Camera,
  Flashlight,
  FlashlightOff,
  Keyboard,
  RotateCcw,
  Sparkles,
  AlertCircle,
  Package,
  Check,
  Upload,
} from 'lucide-react';
import { playBarcodeBeep } from '../utils/audio';
import { getAllStockItems } from '../db/storage';

interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (barcode: string) => void;
  title?: string;
  subtitle?: string;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  isOpen,
  onClose,
  onScan,
  title = 'Scan Barcode',
  subtitle = 'Point camera at product barcode',
}) => {
  const [manualCode, setManualCode] = useState('');
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const [activeTab, setActiveTab] = useState<'camera' | 'manual'>('camera');
  
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isScanningRef = useRef(false);

  // Available stock items for quick test barcodes
  const stockItemsWithBarcodes = getAllStockItems().filter((item) => item.barcode);

  const startCamera = async () => {
    setCameraError(null);
    setIsCameraActive(false);

    try {
      // Ensure any existing scanner is stopped first
      if (scannerRef.current) {
        if (isScanningRef.current) {
          await scannerRef.current.stop().catch(() => {});
          isScanningRef.current = false;
        }
        await scannerRef.current.clear().catch(() => {});
      }

      const html5QrCode = new Html5Qrcode('barcode-reader-viewport', {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.DATA_MATRIX,
        ],
        verbose: false,
      });

      scannerRef.current = html5QrCode;

      const qrConfig = {
        fps: 15,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
          return {
            width: Math.floor(minEdge * 0.8),
            height: Math.floor(minEdge * 0.55),
          };
        },
        aspectRatio: 1.3333,
      };

      await html5QrCode.start(
        { facingMode: 'environment' },
        qrConfig,
        (decodedText) => {
          if (!isScanningRef.current) return;
          handleSuccessfulScan(decodedText);
        },
        () => {
          // Frame error callback - silent to prevent log spam
        }
      );

      isScanningRef.current = true;
      setIsCameraActive(true);

      // Check if torch/flashlight capability is available
      try {
        const capabilities = html5QrCode.getRunningTrackCapabilities();
        if (capabilities && 'torch' in capabilities) {
          setTorchSupported(true);
        }
      } catch {
        setTorchSupported(false);
      }
    } catch (err: any) {
      console.warn('Camera start error:', err);
      setIsCameraActive(false);
      isScanningRef.current = false;
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Camera permission was denied. Please allow camera access in browser settings or use manual code entry.'
          : 'Unable to start camera. You can type or tap a sample barcode below.';
      setCameraError(msg);
    }
  };

  const stopCamera = async () => {
    if (scannerRef.current && isScanningRef.current) {
      try {
        await scannerRef.current.stop();
      } catch (err) {
        console.warn('Error stopping camera:', err);
      } finally {
        isScanningRef.current = false;
        setIsCameraActive(false);
      }
    }
  };

  const toggleTorch = async () => {
    if (!scannerRef.current || !isScanningRef.current) return;
    try {
      const nextTorch = !isTorchOn;
      await scannerRef.current.applyVideoConstraints({
        advanced: [{ torch: nextTorch } as any],
      });
      setIsTorchOn(nextTorch);
    } catch (err) {
      console.warn('Torch toggle error:', err);
    }
  };

  const handleSuccessfulScan = (code: string) => {
    const cleanCode = code.trim();
    if (!cleanCode) return;
    playBarcodeBeep();
    stopCamera();
    onScan(cleanCode);
    onClose();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      let scanner = scannerRef.current;
      if (!scanner) {
        scanner = new Html5Qrcode('barcode-reader-viewport', false);
        scannerRef.current = scanner;
      }

      const result = await scanner.scanFile(file, true);
      if (result) {
        handleSuccessfulScan(result);
      }
    } catch (err: any) {
      setCameraError('No readable barcode found in image. Please try another photo or enter manually.');
    }
  };

  useEffect(() => {
    if (isOpen) {
      // Small timeout to allow modal animation to mount DOM element
      const timer = setTimeout(() => {
        startCamera();
      }, 150);
      return () => {
        clearTimeout(timer);
        stopCamera();
      };
    } else {
      stopCamera();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col justify-between sm:items-center sm:justify-center p-0 sm:p-4 overflow-y-auto"
      id="barcode-scanner-modal-backdrop"
    >
      <div
        className="bg-slate-900 text-white w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-slate-700 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in slide-in-from-bottom-6 duration-200"
        id="barcode-scanner-dialog"
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-600/30 text-indigo-400 border border-indigo-500/40 flex items-center justify-center">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white">{title}</h3>
              <p className="text-[11px] text-slate-400">{subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {torchSupported && isCameraActive && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`p-2 rounded-xl border transition-colors ${
                  isTorchOn
                    ? 'bg-amber-400 text-slate-900 border-amber-300'
                    : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                }`}
                title="Toggle Torch/Flash"
              >
                {isTorchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
              </button>
            )}

            <button
              type="button"
              id="close-barcode-scanner-btn"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Switch Tabs */}
        <div className="px-4 pt-3 flex gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('camera');
              startCamera();
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'camera'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Camera Scanner</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('manual');
              stopCamera();
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'manual'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>Manual Code Entry</span>
          </button>
        </div>

        {/* Viewport & Content Body */}
        <div className="p-4 flex-1 overflow-y-auto space-y-3">
          {activeTab === 'camera' && (
            <div className="space-y-3">
              {/* Camera Scanner Container */}
              <div className="relative rounded-2xl overflow-hidden bg-black border border-slate-700 aspect-4/3 flex items-center justify-center">
                {/* Scanner Target Box Container */}
                <div
                  id="barcode-reader-viewport"
                  className="w-full h-full min-h-[220px]"
                ></div>

                {/* Animated Laser Overlay */}
                {isCameraActive && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6">
                    <div className="w-64 h-36 border-2 border-indigo-400/80 rounded-xl relative overflow-hidden shadow-[0_0_20px_rgba(99,102,241,0.3)]">
                      {/* Laser red scan line */}
                      <div className="absolute left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-rose-500 to-transparent shadow-[0_0_8px_#f43f5e] animate-bounce duration-1000"></div>
                      
                      {/* Target corner marks */}
                      <div className="absolute top-1 left-1 w-3 h-3 border-t-2 border-l-2 border-white"></div>
                      <div className="absolute top-1 right-1 w-3 h-3 border-t-2 border-r-2 border-white"></div>
                      <div className="absolute bottom-1 left-1 w-3 h-3 border-b-2 border-l-2 border-white"></div>
                      <div className="absolute bottom-1 right-1 w-3 h-3 border-b-2 border-r-2 border-white"></div>
                    </div>
                    <p className="text-[11px] text-white/90 font-medium bg-black/60 px-3 py-1 rounded-full mt-3 backdrop-blur-xs">
                      Align barcode inside red guide line
                    </p>
                  </div>
                )}

                {/* Camera Error / Fallback State */}
                {cameraError && (
                  <div className="absolute inset-0 bg-slate-900/95 p-4 flex flex-col items-center justify-center text-center space-y-2.5">
                    <AlertCircle className="w-8 h-8 text-amber-400" />
                    <p className="text-xs text-slate-300 max-w-xs">{cameraError}</p>
                    <button
                      type="button"
                      onClick={startCamera}
                      className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-xl text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry Camera</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Upload image or photo option */}
              <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                <span>Or scan from a photo:</span>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-indigo-400 hover:text-indigo-300 font-bold flex items-center gap-1 underline"
                >
                  <Upload className="w-3.5 h-3.5" /> Upload Image
                </button>
              </div>
            </div>
          )}

          {activeTab === 'manual' && (
            <div className="space-y-3 p-3 bg-slate-800/60 border border-slate-700/60 rounded-2xl">
              <label className="text-xs font-bold text-slate-300 block">
                Type or Paste Barcode / SKU Number
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  id="manual-barcode-input"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="e.g. 600100000001"
                  className="flex-1 px-3.5 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && manualCode.trim()) {
                      e.preventDefault();
                      handleSuccessfulScan(manualCode);
                    }
                  }}
                />
                <button
                  type="button"
                  id="submit-manual-barcode-btn"
                  onClick={() => {
                    if (manualCode.trim()) {
                      handleSuccessfulScan(manualCode);
                    }
                  }}
                  disabled={!manualCode.trim()}
                  className="px-4 py-2.5 bg-indigo-600 disabled:opacity-40 text-white font-bold text-xs rounded-xl hover:bg-indigo-500 transition-colors shrink-0"
                >
                  Apply
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Compatible with external USB & Bluetooth laser barcode handheld scanners.
              </p>
            </div>
          )}

          {/* Quick 1-Tap Sample Barcodes (Convenient for testing in simulator/web preview) */}
          <div className="space-y-2 pt-2 border-t border-slate-800" id="test-barcodes-section">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-300 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Quick Test Barcodes
              </span>
              <span className="text-[10px] text-slate-500">Tap to simulate scan</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {stockItemsWithBarcodes.slice(0, 4).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  id={`test-barcode-${item.barcode}`}
                  onClick={() => handleSuccessfulScan(item.barcode!)}
                  className="p-2 bg-slate-800/80 hover:bg-indigo-950/70 border border-slate-700/80 hover:border-indigo-500/50 rounded-xl text-left flex items-center justify-between gap-2 transition-colors group"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-200 group-hover:text-white truncate">
                      {item.name}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 group-hover:text-indigo-300 truncate">
                      Code: {item.barcode} ({item.quantityOnHand ?? 0} {item.unit})
                    </div>
                  </div>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-700 text-indigo-300 group-hover:bg-indigo-600 group-hover:text-white shrink-0">
                    Scan
                  </span>
                </button>
              ))}

              {/* Sample New Product Barcode */}
              <button
                type="button"
                id="test-barcode-new-product"
                onClick={() => handleSuccessfulScan(`600${Math.floor(100000000 + Math.random() * 900000000)}`)}
                className="p-2 bg-slate-800/80 hover:bg-emerald-950/70 border border-slate-700/80 hover:border-emerald-500/50 rounded-xl text-left flex items-center justify-between gap-2 transition-colors group"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-emerald-400 group-hover:text-emerald-300 truncate">
                    + Scan New (Unregistered) Item
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 group-hover:text-emerald-200 truncate">
                    Random new barcode test
                  </div>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-900/60 text-emerald-300 group-hover:bg-emerald-600 group-hover:text-white shrink-0">
                  New
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 bg-slate-950 border-t border-slate-800 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl transition-colors"
          >
            Close Scanner
          </button>
        </div>
      </div>
    </div>
  );
};
