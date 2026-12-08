/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Stock Tracker View with Barcode Scanner, Custom Low-Stock Thresholds & Auto-Restock
 * Supports camera barcode scanning, customized low-stock alert thresholds per product,
 * vibrant red restock highlighting, live quantity calculations, and fast restock updates.
 */

import React, { useState } from 'react';
import {
  Package,
  Plus,
  Minus,
  PlusCircle,
  Trash2,
  Edit2,
  Calendar,
  Sparkles,
  Camera,
  Barcode,
  Search,
  CheckCircle2,
  RefreshCw,
  TrendingUp,
  DollarSign,
  Layers,
  ArrowRight,
  AlertTriangle,
  PackageX,
  ShoppingCart,
  BellRing,
  Filter,
  Check,
  Lock,
} from 'lucide-react';
import { StockItem } from '../types';
import {
  getAllStockItems,
  saveStockItem,
  deleteStockItem,
  findStockItemByBarcode,
  restockStockItem,
  getActiveUser,
} from '../db/storage';
import { apiDeleteStockItem, getAuthToken } from '../db/api';
import { formatUsd, formatDate, parseToCents } from '../utils/formatters';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { Translations } from '../i18n/translations';
import { playSuccessChime } from '../utils/audio';

interface StockViewProps {
  t: Translations;
  onOpenSaleWithItem?: (item: StockItem) => void;
}

const COMMON_PRODUCT_SUGGESTIONS = [
  'Cooking Oil 2L (Pure Drop)',
  'Sugar 2kg (Gold Star)',
  'Rice 2kg (Mahatma)',
  'Flour 2kg (Gloria)',
  'Eggs (30-egg crate)',
  'Tomatoes (Wooden Crate)',
  'Mazoe Orange Crush 2L',
  'Bathing Soap (Geisha)',
  'Washing Powder 500g',
  'Econet Airtime $1 USD',
  'NetOne Airtime $1 USD',
  'Salt 1kg',
  'Potatoes (Pocket 15kg)',
  'Cabbage (Head)',
];

const COMMON_UNITS = ['units', 'bottles', 'packets', 'crates', 'kg', 'boxes', 'cards', 'cans', 'bundles'];

const THRESHOLD_PRESETS = [
  { label: '2 (Perishable/Fresh)', value: 2 },
  { label: '5 (Standard Good)', value: 5 },
  { label: '10 (High Demand)', value: 10 },
  { label: '20 (Fast Airtime/Snacks)', value: 20 },
];

export const StockView: React.FC<StockViewProps> = ({ t, onOpenSaleWithItem }) => {
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'low_stock'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Auto-Restock Modal state
  const [restockTargetItem, setRestockTargetItem] = useState<StockItem | null>(null);
  const [restockQtyToAdd, setRestockQtyToAdd] = useState('10');
  const [restockCostPrice, setRestockCostPrice] = useState('');
  const [restockSellingPrice, setRestockSellingPrice] = useState('');

  // Add / Edit Form state
  const [itemName, setItemName] = useState('');
  const [itemBarcode, setItemBarcode] = useState('');
  const [itemUnit, setItemUnit] = useState('units');
  const [itemQty, setItemQty] = useState('10');
  const [itemCostPrice, setItemCostPrice] = useState('');
  const [itemSellingPrice, setItemSellingPrice] = useState('');
  const [itemCategory, setItemCategory] = useState('Stock/Restock');
  const [itemLowStockThreshold, setItemLowStockThreshold] = useState('5');
  const [isScannedBadge, setIsScannedBadge] = useState(false);

  const activeUser = getActiveUser();
  const canManageStock = activeUser?.role === 'admin' || activeUser?.role === 'supervisor';
  const stockItems = getAllStockItems();

  // Helper to get threshold for an item (defaults to 5 if not specified)
  const getItemThreshold = (item: StockItem): number => {
    if (item.lowStockThreshold !== undefined && item.lowStockThreshold !== null) {
      return item.lowStockThreshold;
    }
    return 5;
  };

  // Identify low stock and out of stock items
  const lowStockItems = stockItems.filter((item) => {
    const qty = item.quantityOnHand || 0;
    const threshold = getItemThreshold(item);
    return qty <= threshold;
  });

  const outOfStockCount = stockItems.filter((item) => (item.quantityOnHand || 0) <= 0).length;

  // Filter items by search query and low stock filter tab
  const filteredItems = stockItems.filter((item) => {
    const threshold = getItemThreshold(item);
    const qty = item.quantityOnHand || 0;
    const isLow = qty <= threshold;

    if (filterMode === 'low_stock' && !isLow) {
      return false;
    }

    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      (item.barcode && item.barcode.toLowerCase().includes(q)) ||
      item.unit.toLowerCase().includes(q)
    );
  });

  // Handle barcode scanned from scanner
  const handleBarcodeScanned = (scannedCode: string) => {
    const matchedItem = findStockItemByBarcode(scannedCode);
    if (!canManageStock) {
      if (matchedItem && onOpenSaleWithItem) {
        onOpenSaleWithItem(matchedItem);
      }
      return;
    }

    if (matchedItem) {
      // EXISTING ITEM FOUND -> Open Auto-Restock modal
      setRestockTargetItem(matchedItem);
      setRestockQtyToAdd('10');
      setRestockCostPrice(matchedItem.costPriceUsd ? (matchedItem.costPriceUsd / 100).toFixed(2) : '');
      setRestockSellingPrice(matchedItem.sellingPriceUsd ? (matchedItem.sellingPriceUsd / 100).toFixed(2) : '');
    } else {
      // NEW ITEM -> Open Add Item modal with barcode prefilled
      setEditingItem(null);
      setItemName('');
      setItemBarcode(scannedCode);
      setItemUnit('units');
      setItemQty('10');
      setItemCostPrice('');
      setItemSellingPrice('');
      setItemCategory('Stock/Restock');
      setItemLowStockThreshold('5');
      setIsScannedBadge(true);
      setIsAddModalOpen(true);
    }
  };

  const handleAdjustQty = (item: StockItem, delta: number) => {
    if (!canManageStock) return;
    const current = item.quantityOnHand || 0;
    const nextQty = Math.max(0, current + delta);
    saveStockItem({
      ...item,
      quantityOnHand: nextQty,
      lastRestockedAt: delta > 0 ? Date.now() : item.lastRestockedAt,
    });
  };

  const handleConfirmRestock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTargetItem) return;

    const qtyToAdd = parseInt(restockQtyToAdd, 10) || 0;
    const costCents = restockCostPrice ? parseToCents(restockCostPrice) : restockTargetItem.costPriceUsd;
    const sellingCents = restockSellingPrice ? parseToCents(restockSellingPrice) : restockTargetItem.sellingPriceUsd;

    restockStockItem(restockTargetItem.id, qtyToAdd, costCents, sellingCents);
    playSuccessChime();
    setRestockTargetItem(null);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;

    const parsedThreshold = parseInt(itemLowStockThreshold, 10);
    const validThreshold = Number.isNaN(parsedThreshold) ? 5 : Math.max(0, parsedThreshold);

    saveStockItem({
      id: editingItem ? editingItem.id : undefined,
      name: itemName.trim(),
      barcode: itemBarcode.trim() || null,
      unit: itemUnit.trim() || 'units',
      quantityOnHand: parseInt(itemQty, 10) || 0,
      lowStockThreshold: validThreshold,
      costPriceUsd: itemCostPrice ? parseToCents(itemCostPrice) : null,
      sellingPriceUsd: itemSellingPrice ? parseToCents(itemSellingPrice) : null,
      category: itemCategory || 'Stock/Restock',
      lastRestockedAt: Date.now(),
    });

    playSuccessChime();
    setIsAddModalOpen(false);
    setEditingItem(null);
    setItemName('');
    setItemBarcode('');
    setItemUnit('units');
    setItemQty('10');
    setItemCostPrice('');
    setItemSellingPrice('');
    setItemLowStockThreshold('5');
    setIsScannedBadge(false);
  };

  const handleStartEdit = (item: StockItem) => {
    setEditingItem(item);
    setItemName(item.name);
    setItemBarcode(item.barcode || '');
    setItemUnit(item.unit);
    setItemQty((item.quantityOnHand || 0).toString());
    setItemCostPrice(item.costPriceUsd ? (item.costPriceUsd / 100).toFixed(2) : '');
    setItemSellingPrice(item.sellingPriceUsd ? (item.sellingPriceUsd / 100).toFixed(2) : '');
    setItemCategory(item.category || 'Stock/Restock');
    setItemLowStockThreshold(
      item.lowStockThreshold !== undefined && item.lowStockThreshold !== null
        ? item.lowStockThreshold.toString()
        : '5'
    );
    setIsScannedBadge(false);
    setIsAddModalOpen(true);
  };

  const handleDelete = (id: string) => {
    if (!canManageStock) return;
    deleteStockItem(id);
    if (getAuthToken() && navigator.onLine) {
      void apiDeleteStockItem(id).catch(() => {});
    }
    setConfirmDeleteId(null);
  };

  // Calculate stock summary totals
  const totalStockUnits = stockItems.reduce((acc, i) => acc + (i.quantityOnHand || 0), 0);
  const totalEstimatedValueCents = stockItems.reduce(
    (acc, i) => acc + (i.quantityOnHand || 0) * (i.sellingPriceUsd || 0),
    0
  );

  return (
    <div className="space-y-4 pb-12" id="stock-view-container">
      {/* Header & Quick Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t.stockTracker}</h2>
          <p className="text-xs text-slate-500 font-medium">
            Scan barcodes, track custom low-stock thresholds, and restock goods offline
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canManageStock ? (
            <>
              {/* Scan Barcode Button */}
              <button
                type="button"
                id="scan-stock-barcode-btn"
                onClick={() => setIsScannerOpen(true)}
                className="flex-1 sm:flex-none py-2.5 px-3.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>{t.scanBarcode}</span>
              </button>

              {/* Add Stock Item Button */}
              <button
                type="button"
                id="add-stock-item-btn"
                onClick={() => {
                  setEditingItem(null);
                  setItemName('');
                  setItemBarcode('');
                  setItemUnit('units');
                  setItemQty('10');
                  setItemCostPrice('');
                  setItemSellingPrice('');
                  setItemLowStockThreshold('5');
                  setIsScannedBadge(false);
                  setIsAddModalOpen(true);
                }}
                className="flex-1 sm:flex-none py-2.5 px-3.5 bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
              >
                <PlusCircle className="w-4 h-4" />
                <span>{t.addItem}</span>
              </button>
            </>
          ) : (
            <span
              id="stock-view-only-badge"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold"
            >
              <Lock className="w-3.5 h-3.5 text-amber-700" />
              <span>{t.viewOnlyInventory}</span>
            </span>
          )}
        </div>
      </div>

      {/* Stock Value & Quick Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            Total Inventory
          </span>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-lg font-black text-slate-900">{totalStockUnits}</span>
            <span className="text-xs text-slate-500 font-medium">units ({stockItems.length} products)</span>
          </div>
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            Est. Retail Value
          </span>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-lg font-black text-emerald-700">
              {formatUsd(totalEstimatedValueCents)}
            </span>
          </div>
        </div>

        {/* Low Stock Attention Card */}
        <div
          onClick={() => setFilterMode((prev) => (prev === 'low_stock' ? 'all' : 'low_stock'))}
          className={`col-span-2 sm:col-span-1 p-3 rounded-2xl border transition-all cursor-pointer shadow-2xs ${
            lowStockItems.length > 0
              ? 'bg-rose-50/80 border-rose-300 hover:border-rose-400 text-rose-950'
              : 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider block">
              {lowStockItems.length > 0 ? '⚠️ Needs Restocking' : '✅ Stock Status'}
            </span>
            {lowStockItems.length > 0 && (
              <span className="text-[10px] font-bold bg-rose-200 text-rose-800 px-1.5 py-0.2 rounded-full">
                {filterMode === 'low_stock' ? 'Showing' : 'Tap to filter'}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span
              className={`text-lg font-black ${
                lowStockItems.length > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {lowStockItems.length} {lowStockItems.length === 1 ? 'Product' : 'Products'}
            </span>
            <span className="text-xs font-medium opacity-80">
              {lowStockItems.length > 0
                ? `below alert level${outOfStockCount > 0 ? ` (${outOfStockCount} out of stock)` : ''}`
                : 'all products healthy'}
            </span>
          </div>
        </div>
      </div>

      {/* FILTER TABS & SEARCH BAR */}
      <div className="space-y-2">
        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100/90 rounded-2xl border border-slate-200">
          <button
            type="button"
            id="filter-all-stock-btn"
            onClick={() => setFilterMode('all')}
            className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
              filterMode === 'all'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>All Products ({stockItems.length})</span>
          </button>

          <button
            type="button"
            id="filter-low-stock-btn"
            onClick={() => setFilterMode('low_stock')}
            className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
              filterMode === 'low_stock'
                ? 'bg-rose-600 text-white shadow-xs'
                : lowStockItems.length > 0
                ? 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Needs Restock ({lowStockItems.length})</span>
          </button>
        </div>

        {/* Search Filter Bar */}
        {stockItems.length > 0 && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              id="stock-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search stock by product name, unit, or barcode..."
              className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 shadow-2xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 hover:text-slate-700"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {/* Stock Items List */}
      <div className="space-y-2.5" id="stock-items-list">
        {filteredItems.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-3xl border border-dashed border-slate-300 space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
              {filterMode === 'low_stock' ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-500" />
              ) : (
                <Package className="w-6 h-6" />
              )}
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">
                {filterMode === 'low_stock'
                  ? 'Great news! No products are currently below their low stock threshold.'
                  : searchQuery
                  ? 'No stock items match your search'
                  : 'No stock items added yet'}
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                {filterMode === 'low_stock'
                  ? 'All items in your stall inventory have sufficient quantities on hand.'
                  : 'Tap "Scan Barcode" with your camera or "+ Add Stock Item" to track your stall goods.'}
              </p>
            </div>
            <div className="flex justify-center gap-2 pt-1">
              {filterMode === 'low_stock' ? (
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className="py-2 px-3.5 bg-slate-900 text-white hover:bg-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  View All Products
                </button>
              ) : canManageStock ? (
                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  className="py-2 px-3.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5" /> Scan Barcode
                </button>
              ) : (
                <span className="text-[11px] font-semibold text-slate-400">
                  Ask your Supervisor or Admin to add stock items.
                </span>
              )}
            </div>
          </div>
        ) : (
          filteredItems.map((item) => {
            const threshold = getItemThreshold(item);
            const currentQty = item.quantityOnHand || 0;
            const isOutOfStock = currentQty <= 0;
            const isLow = currentQty <= threshold;

            return (
              <div
                key={item.id}
                id={`stock-item-${item.id}`}
                className={`p-3.5 rounded-2xl shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                  isOutOfStock
                    ? 'bg-rose-50/90 border-2 border-rose-500 ring-2 ring-rose-200'
                    : isLow
                    ? 'bg-rose-50/50 border-2 border-rose-400 hover:border-rose-500'
                    : 'bg-white border border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {/* Icon Indicator with Red Accent when Low Stock */}
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold border shrink-0 mt-0.5 transition-colors ${
                      isOutOfStock
                        ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
                        : isLow
                        ? 'bg-rose-500 text-white border-rose-600'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}
                  >
                    {isOutOfStock ? (
                      <PackageX className="w-5 h-5" />
                    ) : isLow ? (
                      <AlertTriangle className="w-5 h-5 stroke-[2.5]" />
                    ) : (
                      <Package className="w-5 h-5" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    {/* Title & Low Stock Alert Badges */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`font-bold text-sm truncate ${
                          isLow ? 'text-rose-950 font-black' : 'text-slate-900'
                        }`}
                      >
                        {item.name}
                      </span>

                      {isOutOfStock ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-xs animate-pulse">
                          <PackageX className="w-3 h-3" />
                          Out of Stock! (0 {item.unit})
                        </span>
                      ) : isLow ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-xs">
                          <AlertTriangle className="w-3 h-3" />
                          Low Stock: {currentQty} left (Alert at ≤{threshold})
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.2 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                          In Stock ({currentQty} {item.unit})
                        </span>
                      )}
                    </div>

                    {/* Metadata chips */}
                    <div className="flex items-center gap-2 flex-wrap text-xs">
                      {item.barcode && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] bg-slate-100 px-1.5 py-0.5 rounded text-slate-700 font-semibold border border-slate-200">
                          <Barcode className="w-3 h-3 text-slate-500" />
                          {item.barcode}
                        </span>
                      )}

                      {item.sellingPriceUsd && (
                        <span className="font-bold text-emerald-700">
                          Price: {formatUsd(item.sellingPriceUsd)}
                        </span>
                      )}

                      {item.costPriceUsd && (
                        <span className="text-slate-400 text-[11px]">
                          (Cost: {formatUsd(item.costPriceUsd)})
                        </span>
                      )}

                      {/* Custom Low Stock Threshold Tag */}
                      <span
                        className={`text-[11px] font-semibold px-1.5 py-0.5 rounded flex items-center gap-1 ${
                          isLow
                            ? 'bg-rose-200/90 text-rose-900 border border-rose-300 font-bold'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                        title="Custom Low-Stock Alert Threshold for this product"
                      >
                        <BellRing className="w-3 h-3 text-slate-500" />
                        Min Alert: ≤{threshold} {item.unit}
                      </span>

                      {item.lastRestockedAt && (
                        <span className="text-[11px] text-slate-400">
                          • Restocked {formatDate(item.lastRestockedAt)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Controls: Stepper, Quick Restock, Direct Sell, Edit, Delete */}
                <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                  {/* Quick Sell direct button if available */}
                  {onOpenSaleWithItem && (
                    <button
                      type="button"
                      onClick={() => onOpenSaleWithItem(item)}
                      className="py-1.5 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl flex items-center gap-1 transition-colors border border-emerald-200"
                      title="Sell this stock product"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>Sell</span>
                    </button>
                  )}

                  {/* Restock & CRUD Controls (Supervisor & Admin Only) */}
                  {canManageStock ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setRestockTargetItem(item);
                          setRestockQtyToAdd('10');
                          setRestockCostPrice(item.costPriceUsd ? (item.costPriceUsd / 100).toFixed(2) : '');
                          setRestockSellingPrice(item.sellingPriceUsd ? (item.sellingPriceUsd / 100).toFixed(2) : '');
                        }}
                        className={`py-1.5 px-2.5 text-xs font-bold rounded-xl flex items-center gap-1 transition-colors shadow-xs ${
                          isLow
                            ? 'bg-rose-600 hover:bg-rose-700 text-white font-black'
                            : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700'
                        }`}
                        title="Auto Restock this item"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>+ Restock</span>
                      </button>

                      {/* Stepper Count (Red background when Low) */}
                      <div
                        className={`flex items-center border rounded-xl p-1 gap-1 ${
                          isLow
                            ? 'bg-rose-100/80 border-rose-300'
                            : 'bg-slate-100 border-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleAdjustQty(item, -1)}
                          className="w-7 h-7 rounded-lg bg-white active:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-sm"
                          title="Decrease Quantity"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>

                        <span
                          className={`w-10 text-center font-mono text-xs sm:text-sm ${
                            isLow ? 'font-black text-rose-800' : 'font-black text-slate-900'
                          }`}
                        >
                          {currentQty}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleAdjustQty(item, 1)}
                          className="w-7 h-7 rounded-lg bg-white active:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-sm"
                          title="Increase Quantity"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleStartEdit(item)}
                        className="p-2 text-slate-400 hover:text-slate-700 rounded-lg"
                        title="Edit item & alert threshold"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>

                      {confirmDeleteId === item.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDelete(item.id)}
                            className="px-2 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-1 bg-slate-100 text-slate-600 rounded-lg text-[10px] font-bold"
                          >
                            ✕
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="p-2 text-slate-400 hover:text-rose-600 rounded-lg"
                          title="Delete item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  ) : (
                    <span
                      className={`px-2.5 py-1 rounded-xl border font-mono text-xs font-black ${
                        isLow
                          ? 'bg-rose-100 border-rose-300 text-rose-800'
                          : 'bg-slate-100 border-slate-200 text-slate-700'
                      }`}
                    >
                      {currentQty} {item.unit}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 1. AUTO-RESTOCK & QUANTITY CALCULATION MODAL */}
      {/* ------------------------------------------------------------- */}
      {canManageStock && restockTargetItem && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          id="auto-restock-modal-backdrop"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-bold">
                  <RefreshCw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {t.autoRestock}
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Auto-matched & quantity recalculation
                  </span>
                </div>
              </div>
            </div>

            {/* Matched Product Banner */}
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-indigo-950 truncate">
                  {restockTargetItem.name}
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-200/80 text-indigo-900">
                  {restockTargetItem.unit}
                </span>
              </div>
              <div className="flex items-center justify-between text-[10px] text-indigo-700">
                {restockTargetItem.barcode && (
                  <div className="font-mono flex items-center gap-1">
                    <Barcode className="w-3 h-3" />
                    Code: {restockTargetItem.barcode}
                  </div>
                )}
                <div className="font-semibold">
                  Low-stock threshold: ≤{getItemThreshold(restockTargetItem)} {restockTargetItem.unit}
                </div>
              </div>
            </div>

            <form onSubmit={handleConfirmRestock} className="space-y-3.5">
              {/* Live Quantity Math Calculator */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>{t.currentStock}:</span>
                  <span className="font-mono font-bold text-slate-900">
                    {restockTargetItem.quantityOnHand || 0} {restockTargetItem.unit}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>+ {t.restockQuantity}:</span>
                  <span className="font-mono font-bold text-indigo-600">
                    +{parseInt(restockQtyToAdd, 10) || 0} {restockTargetItem.unit}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs font-bold text-slate-900">
                  <span>{t.newStockTotal}:</span>
                  <span className="font-mono text-sm text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200 flex items-center gap-1">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    {(restockTargetItem.quantityOnHand || 0) + (parseInt(restockQtyToAdd, 10) || 0)}{' '}
                    {restockTargetItem.unit}
                  </span>
                </div>
              </div>

              {/* Restock Quantity Input & Quick Pill Adders */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Incoming Restock Quantity *
                </label>
                <div className="flex gap-1.5 items-center">
                  <button
                    type="button"
                    onClick={() => {
                      const cur = parseInt(restockQtyToAdd, 10) || 0;
                      setRestockQtyToAdd(Math.max(1, cur - 5).toString());
                    }}
                    className="p-2.5 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold text-slate-700"
                  >
                    -5
                  </button>
                  <input
                    type="number"
                    id="restock-qty-input"
                    value={restockQtyToAdd}
                    onChange={(e) => setRestockQtyToAdd(e.target.value)}
                    placeholder="10"
                    min="1"
                    className="flex-1 px-3.5 py-2.5 border border-slate-300 rounded-xl text-center font-mono font-black text-slate-900 text-base focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cur = parseInt(restockQtyToAdd, 10) || 0;
                      setRestockQtyToAdd((cur + 5).toString());
                    }}
                    className="p-2.5 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold text-slate-700"
                  >
                    +5
                  </button>
                </div>

                {/* Quick Add Pills */}
                <div className="flex gap-1 mt-1.5">
                  {[10, 20, 50, 100].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRestockQtyToAdd(val.toString())}
                      className="flex-1 py-1 rounded-lg bg-slate-100 hover:bg-indigo-100 hover:text-indigo-700 text-[11px] font-bold text-slate-600 transition-colors"
                    >
                      +{val}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional: Updated Price fields */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Cost Price ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={restockCostPrice}
                    onChange={(e) => setRestockCostPrice(e.target.value)}
                    placeholder="e.g. 3.50"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Selling Price ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={restockSellingPrice}
                    onChange={(e) => setRestockSellingPrice(e.target.value)}
                    placeholder="e.g. 4.50"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRestockTargetItem(null)}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200 transition-colors"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  id="confirm-restock-btn"
                  className="flex-2 py-2.5 bg-indigo-600 text-white font-bold text-xs rounded-xl hover:bg-indigo-700 transition-colors flex items-center justify-center gap-1.5 shadow-xs"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    Confirm (+{parseInt(restockQtyToAdd, 10) || 0} {restockTargetItem.unit})
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 2. ADD / EDIT STOCK ITEM MODAL WITH CUSTOM LOW-STOCK THRESHOLD */}
      {/* ------------------------------------------------------------- */}
      {canManageStock && isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          id="add-stock-modal-backdrop"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4 my-8 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Package className="w-5 h-5 text-slate-700" />
                {editingItem ? 'Edit Stock Product' : t.addItem}
              </h3>

              {/* Scanner Trigger inside Add Modal */}
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="py-1.5 px-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors"
                title="Scan Barcode with camera"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan</span>
              </button>
            </div>

            {isScannedBadge && itemBarcode && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Barcode scanned: {itemBarcode}. Enter product details below.</span>
              </div>
            )}

            <form onSubmit={handleSaveItem} className="space-y-3">
              {/* Product Name */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  id="stock-item-name-input"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Cooking Oil 2L, Sugar 2kg"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  autoFocus
                />

                {/* Common Product Suggestions */}
                {!editingItem && (
                  <div className="flex flex-wrap gap-1 mt-1.5 max-h-20 overflow-y-auto">
                    {COMMON_PRODUCT_SUGGESTIONS.slice(0, 6).map((suggested) => (
                      <button
                        key={suggested}
                        type="button"
                        onClick={() => setItemName(suggested)}
                        className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors"
                      >
                        + {suggested.split(' ')[0]}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Barcode Field (Optional / Scanned) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                    <Barcode className="w-3.5 h-3.5 text-slate-500" />
                    Barcode / SKU Number
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsScannerOpen(true)}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800"
                  >
                    Scan with Camera
                  </button>
                </div>
                <input
                  type="text"
                  id="stock-barcode-input"
                  value={itemBarcode}
                  onChange={(e) => setItemBarcode(e.target.value)}
                  placeholder="e.g. 600100000001 (or leave blank)"
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              {/* Unit Type & Initial Quantity */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Unit Type
                  </label>
                  <input
                    type="text"
                    id="stock-unit-input"
                    value={itemUnit}
                    onChange={(e) => setItemUnit(e.target.value)}
                    placeholder="units, bottles, kg"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 text-xs"
                  />
                  {/* Quick Unit Chips */}
                  <div className="flex flex-wrap gap-1 mt-1">
                    {COMMON_UNITS.slice(0, 4).map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setItemUnit(u)}
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                          itemUnit === u ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Quantity In Stock *
                  </label>
                  <input
                    type="number"
                    id="stock-qty-input"
                    value={itemQty}
                    onChange={(e) => setItemQty(e.target.value)}
                    placeholder="10"
                    min="0"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-sm"
                  />
                </div>
              </div>

              {/* CUSTOM LOW-STOCK ALERT THRESHOLD FIELD */}
              <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-2xl space-y-2" id="custom-threshold-input-section">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black text-rose-950 flex items-center gap-1.5">
                    <BellRing className="w-3.5 h-3.5 text-rose-600" />
                    <span>Low Stock Alert Level (Threshold) *</span>
                  </label>
                </div>
                
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    id="stock-threshold-input"
                    value={itemLowStockThreshold}
                    onChange={(e) => setItemLowStockThreshold(e.target.value)}
                    placeholder="5"
                    min="0"
                    className="w-20 px-3 py-1.5 bg-white border border-rose-300 rounded-xl text-slate-900 font-mono font-black text-sm text-center focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                  <span className="text-xs text-rose-900 font-medium">
                    Warn in red when stock is ≤ {itemLowStockThreshold || '0'} {itemUnit}
                  </span>
                </div>

                {/* Quick Priority Preset Chips */}
                <div className="space-y-1 pt-1">
                  <span className="text-[10px] font-bold text-rose-800 uppercase tracking-wider block">
                    Product Priority Presets:
                  </span>
                  <div className="grid grid-cols-2 gap-1">
                    {THRESHOLD_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => setItemLowStockThreshold(preset.value.toString())}
                        className={`text-[10px] font-bold py-1 px-1.5 rounded-lg border text-left truncate transition-colors ${
                          itemLowStockThreshold === preset.value.toString()
                            ? 'bg-rose-600 text-white border-rose-700'
                            : 'bg-white text-rose-900 border-rose-200 hover:bg-rose-100'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[10px] text-rose-700 leading-tight">
                  Set how low this specific item can get before highlighting in red for re-ordering.
                </p>
              </div>

              {/* Cost Price & Selling Price */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Cost Price ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    id="stock-cost-price-input"
                    value={itemCostPrice}
                    onChange={(e) => setItemCostPrice(e.target.value)}
                    placeholder="e.g. 3.80"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 text-xs"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Selling Price ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    id="stock-selling-price-input"
                    value={itemSellingPrice}
                    onChange={(e) => setItemSellingPrice(e.target.value)}
                    placeholder="e.g. 4.50"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 font-bold text-xs"
                  />
                </div>
              </div>

              {/* Form Buttons */}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setEditingItem(null);
                  }}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200 transition-colors"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  id="save-stock-item-btn"
                  className="flex-1 py-2.5 bg-slate-900 text-white font-bold text-xs rounded-xl hover:bg-slate-800 transition-colors"
                >
                  {editingItem ? 'Update Product' : 'Save Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 3. CAMERA BARCODE SCANNER MODAL */}
      {/* ------------------------------------------------------------- */}
      {canManageStock && (
        <BarcodeScannerModal
          isOpen={isScannerOpen}
          onClose={() => setIsScannerOpen(false)}
          onScan={handleBarcodeScanned}
          title="Scan Stock Barcode"
          subtitle="Point camera at product barcode to add or auto-restock"
        />
      )}
    </div>
  );
};
