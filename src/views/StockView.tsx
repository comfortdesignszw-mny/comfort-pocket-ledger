/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Stock Tracker View (Optional / bonus feature from §3 schema)
 * Quick stall inventory counts for low-literacy market vendors.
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
} from 'lucide-react';
import { StockItem } from '../types';
import {
  getAllStockItems,
  saveStockItem,
  deleteStockItem,
} from '../db/storage';
import { formatDate } from '../utils/formatters';
import { Translations } from '../i18n/translations';

interface StockViewProps {
  t: Translations;
}

export const StockView: React.FC<StockViewProps> = ({ t }) => {
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemUnit, setItemUnit] = useState('units');
  const [itemQty, setItemQty] = useState('10');

  const stockItems = getAllStockItems();

  const handleAdjustQty = (item: StockItem, delta: number) => {
    const current = item.quantityOnHand || 0;
    const nextQty = Math.max(0, current + delta);
    saveStockItem({
      ...item,
      quantityOnHand: nextQty,
      lastRestockedAt: delta > 0 ? Date.now() : item.lastRestockedAt,
    });
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;

    saveStockItem({
      id: editingItem ? editingItem.id : undefined,
      name: itemName.trim(),
      unit: itemUnit.trim() || 'units',
      quantityOnHand: parseInt(itemQty, 10) || 0,
      lastRestockedAt: Date.now(),
    });

    setIsAddModalOpen(false);
    setEditingItem(null);
    setItemName('');
    setItemUnit('units');
    setItemQty('10');
  };

  const handleStartEdit = (item: StockItem) => {
    setEditingItem(item);
    setItemName(item.name);
    setItemUnit(item.unit);
    setItemQty((item.quantityOnHand || 0).toString());
    setIsAddModalOpen(true);
  };

  const handleDelete = (id: string) => {
    if (window.confirm('Remove this item from your stock tracker?')) {
      deleteStockItem(id);
    }
  };

  return (
    <div className="space-y-4 pb-12" id="stock-view-container">
      {/* Header & Add Button */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t.stockTracker}</h2>
          <p className="text-xs text-slate-500 font-medium">
            Keep count of crates, packets & bottles at your stall
          </p>
        </div>

        <button
          type="button"
          id="add-stock-item-btn"
          onClick={() => {
            setEditingItem(null);
            setItemName('');
            setItemUnit('units');
            setItemQty('10');
            setIsAddModalOpen(true);
          }}
          className="py-2.5 px-3.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
        >
          <PlusCircle className="w-4 h-4" />
          <span>{t.addItem}</span>
        </button>
      </div>

      {/* Stock Items List */}
      <div className="space-y-2.5" id="stock-items-list">
        {stockItems.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-3xl border border-dashed border-slate-300 space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
              <Package className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">No stock items added yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Tap "+ Add Stock Item" to track your fast-selling inventory.
              </p>
            </div>
          </div>
        ) : (
          stockItems.map((item) => {
            const isLow = (item.quantityOnHand || 0) <= 3;

            return (
              <div
                key={item.id}
                id={`stock-item-${item.id}`}
                className="p-3.5 bg-white border border-slate-200 rounded-2xl shadow-2xs flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold border shrink-0 ${
                      isLow
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}
                  >
                    <Package className="w-5 h-5" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900 text-sm truncate">
                        {item.name}
                      </span>
                      {isLow && (
                        <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                          Low Stock
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                      <span>{item.unit}</span>
                      {item.lastRestockedAt && (
                        <>
                          <span>•</span>
                          <span className="text-[11px]">
                            Restocked: {formatDate(item.lastRestockedAt)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Stepper Controls */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center bg-slate-100 border border-slate-200 rounded-xl p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => handleAdjustQty(item, -1)}
                      className="w-8 h-8 rounded-lg bg-white active:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-sm"
                      title="Decrease"
                    >
                      <Minus className="w-4 h-4" />
                    </button>

                    <span className="w-10 text-center font-mono font-black text-sm text-slate-900">
                      {item.quantityOnHand ?? 0}
                    </span>

                    <button
                      type="button"
                      onClick={() => handleAdjustQty(item, 1)}
                      className="w-8 h-8 rounded-lg bg-white active:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-sm"
                      title="Increase"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleStartEdit(item)}
                    className="p-2 text-slate-400 hover:text-slate-700 rounded-lg"
                    title="Edit item"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="p-2 text-slate-400 hover:text-rose-600 rounded-lg"
                    title="Delete item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Stock Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <Package className="w-5 h-5 text-slate-700" />
              {editingItem ? 'Edit Stock Item' : t.addItem}
            </h3>

            <form onSubmit={handleSaveItem} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Item Name *
                </label>
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Cooking Oil 2L, Tomatoes crate"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Unit Type
                  </label>
                  <input
                    type="text"
                    value={itemUnit}
                    onChange={(e) => setItemUnit(e.target.value)}
                    placeholder="e.g. crate, kg, packet"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Quantity
                  </label>
                  <input
                    type="number"
                    value={itemQty}
                    onChange={(e) => setItemQty(e.target.value)}
                    placeholder="10"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-sm"
                  />
                </div>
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
                  className="flex-1 py-2.5 bg-slate-900 text-white font-bold text-xs rounded-xl hover:bg-slate-800"
                >
                  Save Item
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
