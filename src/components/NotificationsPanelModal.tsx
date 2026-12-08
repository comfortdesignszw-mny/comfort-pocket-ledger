/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Workspace Notifications Panel Modal (Admin & Supervisor)
 * - Displays unread & historical transaction alerts across the workspace
 * - Clicking a notification marks it read and opens full transaction details
 * - Supports Notification Sound toggle, Push Notification opt-in, and Mark All Read
 */

import React, { useState } from 'react';
import {
  X,
  Bell,
  BellRing,
  CheckCheck,
  Volume2,
  VolumeX,
  ArrowLeft,
  User,
  Clock,
  CreditCard,
  FileText,
  Package,
  Receipt,
} from 'lucide-react';
import type { Transaction, WorkspaceNotification } from '../types';
import {
  getWorkspaceNotifications,
  markNotificationReadLocal,
  markAllNotificationsReadLocal,
  isNotificationSoundEnabled,
  setNotificationSoundEnabled,
  getTransactionById,
} from '../db/storage';
import {
  apiMarkNotificationRead,
  apiMarkAllNotificationsRead,
  getAuthToken,
} from '../db/api';
import { formatUsd, formatDate, formatTime } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import type { Translations } from '../i18n/translations';

interface NotificationsPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  t: Translations;
  initialSelectedNotif?: WorkspaceNotification | null;
}

function eventBadgeStyle(eventType: WorkspaceNotification['eventType']): {
  label: string;
  classes: string;
} {
  switch (eventType) {
    case 'credit_sale':
      return { label: 'CREDIT SALE', classes: 'bg-amber-100 text-amber-900 border-amber-200' };
    case 'expense':
      return { label: 'EXPENSE', classes: 'bg-rose-100 text-rose-800 border-rose-200' };
    case 'debt_repayment':
      return { label: 'REPAYMENT', classes: 'bg-indigo-100 text-indigo-800 border-indigo-200' };
    case 'reversal':
      return { label: 'REVERSAL', classes: 'bg-rose-600 text-white border-rose-700' };
    case 'edit_request':
      return { label: 'EDIT REQ', classes: 'bg-amber-500 text-white border-amber-600' };
    default:
      return { label: 'SALE', classes: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
  }
}

export const NotificationsPanelModal: React.FC<NotificationsPanelModalProps> = ({
  isOpen,
  onClose,
  t,
  initialSelectedNotif = null,
}) => {
  const [selectedNotif, setSelectedNotif] = useState<WorkspaceNotification | null>(
    initialSelectedNotif
  );
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() =>
    isNotificationSoundEnabled()
  );
  const [pushPerm, setPushPerm] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'denied'
  );

  React.useEffect(() => {
    if (isOpen && initialSelectedNotif) {
      setSelectedNotif(initialSelectedNotif);
    } else if (!isOpen) {
      setSelectedNotif(null);
    }
  }, [isOpen, initialSelectedNotif]);

  if (!isOpen) return null;

  const notifications = getWorkspaceNotifications();
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleOpenDetail = (notif: WorkspaceNotification) => {
    if (!notif.isRead) {
      markNotificationReadLocal(notif.id);
      if (getAuthToken() && navigator.onLine) {
        void apiMarkNotificationRead(notif.id).catch(() => {});
      }
    }
    setSelectedNotif({ ...notif, isRead: true });
  };

  const handleMarkAllRead = () => {
    markAllNotificationsReadLocal();
    if (getAuthToken() && navigator.onLine) {
      void apiMarkAllNotificationsRead().catch(() => {});
    }
    if (selectedNotif) {
      setSelectedNotif({ ...selectedNotif, isRead: true });
    }
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabledState(next);
    setNotificationSoundEnabled(next);
  };

  const handleEnablePush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setPushPerm(result);
    } catch {
      // ignore
    }
  };

  const handleDownloadNotifReceipt = (notif: WorkspaceNotification) => {
    const existing = notif.txId ? getTransactionById(notif.txId) : undefined;
    if (existing) {
      generateSaleReceiptPdf(existing);
      return;
    }
    const syntheticTx: Transaction = {
      id: notif.txId || notif.id,
      tenantId: notif.tenantId,
      createdByUserId: notif.actorUserId,
      createdByName: notif.actorName,
      type: notif.eventType === 'expense' ? 'expense' : 'sale',
      amountUsd: notif.amountUsd,
      description: notif.details?.description || notif.title,
      category: notif.details?.category || null,
      paymentMethod:
        (notif.paymentMethod as Transaction['paymentMethod']) ||
        (notif.eventType === 'credit_sale' ? 'credit' : 'cash'),
      debtorId: notif.details?.debtorId || null,
      items: notif.details?.items || [],
      notes: notif.details?.notes || null,
      createdAt: notif.details?.createdAt || notif.createdAt,
    };
    generateSaleReceiptPdf(syntheticTx);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      id="notifications-modal-backdrop"
    >
      <div
        className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden border border-slate-200 animate-in fade-in slide-in-from-bottom duration-200"
        id="notifications-modal"
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-200 bg-indigo-600 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {selectedNotif ? (
              <button
                type="button"
                onClick={() => setSelectedNotif(null)}
                className="p-1.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white"
                title="Back to Notifications"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-2xl bg-indigo-700 flex items-center justify-center">
                <Bell className="w-5 h-5" />
              </div>
            )}
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black uppercase tracking-tight">
                  {selectedNotif ? 'Transaction Alert Details' : t.notifications}
                </h2>
                {!selectedNotif && unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                    {unreadCount} New
                  </span>
                )}
              </div>
              <p className="text-[11px] text-indigo-100">
                Real-time workspace activity across all staff
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleSound}
              className="p-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-indigo-100 hover:text-white"
              title={soundEnabled ? 'Mute alert sounds' : 'Enable alert sounds'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              id="close-notifications-btn"
              onClick={onClose}
              className="p-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Push Notification Opt-in Banner & Mark All Read */}
        {!selectedNotif && (
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
            {typeof window !== 'undefined' &&
            'Notification' in window &&
            pushPerm !== 'granted' ? (
              <button
                type="button"
                onClick={handleEnablePush}
                className="px-2.5 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-800 rounded-xl text-[11px] font-bold flex items-center gap-1"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Enable Device Push Alerts</span>
              </button>
            ) : (
              <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                <BellRing className="w-3.5 h-3.5" /> Alerts active
              </span>
            )}

            {unreadCount > 0 && (
              <button
                type="button"
                id="mark-all-notifications-read-btn"
                onClick={handleMarkAllRead}
                className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-xl text-[11px] font-bold flex items-center gap-1"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Mark All Read</span>
              </button>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {selectedNotif ? (
            <div className="space-y-4" id="notification-detail-view">
              {/* Top Summary Card */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-black px-2 py-0.5 rounded-full border uppercase ${
                      eventBadgeStyle(selectedNotif.eventType).classes
                    }`}
                  >
                    {eventBadgeStyle(selectedNotif.eventType).label}
                  </span>
                  <span className="text-xl font-black font-mono text-slate-900">
                    {formatUsd(selectedNotif.amountUsd)}
                  </span>
                </div>

                <h3 className="text-sm font-black text-slate-900">{selectedNotif.title}</h3>
                <p className="text-xs text-slate-700 leading-relaxed">{selectedNotif.message}</p>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                  <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                    <User className="w-3 h-3" /> Recorded By
                  </span>
                  <span className="font-bold text-slate-900 block mt-0.5">
                    {selectedNotif.actorName}
                  </span>
                </div>

                <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                  <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Date & Time
                  </span>
                  <span className="font-bold text-slate-900 block mt-0.5">
                    {formatDate(selectedNotif.createdAt)} • {formatTime(selectedNotif.createdAt)}
                  </span>
                </div>

                {(selectedNotif.paymentMethod || selectedNotif.details?.category) && (
                  <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                    <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                      <CreditCard className="w-3 h-3" /> Channel / Category
                    </span>
                    <span className="font-bold text-slate-900 uppercase block mt-0.5">
                      {selectedNotif.details?.category || selectedNotif.paymentMethod}
                    </span>
                  </div>
                )}

                {selectedNotif.details?.debtorName && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl">
                    <span className="text-[10px] uppercase font-bold text-amber-800 flex items-center gap-1">
                      <User className="w-3 h-3" /> Customer
                    </span>
                    <span className="font-bold text-amber-950 block mt-0.5">
                      {selectedNotif.details.debtorName}
                    </span>
                  </div>
                )}
              </div>

              {/* Notes / Reversal Reason */}
              {(selectedNotif.details?.notes || selectedNotif.details?.reason) && (
                <div className="p-3 bg-white border border-slate-200 rounded-2xl text-xs space-y-1">
                  <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                    <FileText className="w-3 h-3" /> Notes / Reason
                  </span>
                  <p className="text-slate-700 font-medium">
                    {selectedNotif.details.reason || selectedNotif.details.notes}
                  </p>
                </div>
              )}

              {/* Itemized Products */}
              {selectedNotif.details?.items && selectedNotif.details.items.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
                  <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                    <Package className="w-3 h-3" /> Itemized Products ({selectedNotif.details.items.length})
                  </span>
                  <div className="space-y-1.5">
                    {selectedNotif.details.items.map((item, idx) => (
                      <div
                        key={item.id || idx}
                        className="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-b-0"
                      >
                        <div>
                          <span className="font-bold text-slate-800">{item.name}</span>
                          <span className="text-[11px] text-slate-500 ml-1.5">
                            ({item.quantity} × {formatUsd(item.unitPriceUsd)})
                          </span>
                        </div>
                        <span className="font-mono font-bold text-slate-900">
                          {formatUsd(item.totalUsd)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Receipt download action for sales */}
              {(selectedNotif.eventType === 'sale' ||
                selectedNotif.eventType === 'credit_sale') && (
                <button
                  type="button"
                  onClick={() => handleDownloadNotifReceipt(selectedNotif)}
                  className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  <Receipt className="w-4 h-4" />
                  <span>Download Receipt PDF</span>
                </button>
              )}
            </div>
          ) : notifications.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
                <Bell className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-700">{t.noNotifications}</p>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                When any staff member records a sale, credit sale, expense, repayment, or reversal, an alert appears here automatically.
              </p>
            </div>
          ) : (
            notifications.map((notif) => {
              const badge = eventBadgeStyle(notif.eventType);
              return (
                <button
                  key={notif.id}
                  type="button"
                  id={`notification-row-${notif.id}`}
                  onClick={() => handleOpenDetail(notif)}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-all flex items-start gap-3 ${
                    notif.isRead
                      ? 'bg-white border-slate-200 hover:bg-slate-50'
                      : 'bg-indigo-50/70 border-indigo-300 hover:bg-indigo-100/70 shadow-2xs'
                  }`}
                >
                  <div className="mt-1 shrink-0">
                    {!notif.isRead ? (
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-600 block ring-2 ring-rose-200" />
                    ) : (
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-300 block" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[9px] font-black px-1.5 py-0.5 rounded border uppercase ${badge.classes}`}
                        >
                          {badge.label}
                        </span>
                        <span className="text-[11px] font-bold text-slate-600">
                          {notif.actorName}
                        </span>
                      </div>
                      <span className="font-mono font-black text-xs text-slate-900 shrink-0">
                        {formatUsd(notif.amountUsd)}
                      </span>
                    </div>

                    <p className="text-xs font-bold text-slate-900 truncate">{notif.title}</p>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{notif.message}</p>
                    <span className="text-[10px] text-slate-400 block">
                      {formatDate(notif.createdAt)} at {formatTime(notif.createdAt)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
