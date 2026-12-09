/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Notifications & Scheduled Reminders Panel Modal (All Roles + RBAC Scoped)
 * - Sales Rep: End-of-Day & Monthly report alerts + 08:00hrs customer credit due reminders
 * - Supervisor: Workspace transaction alerts + report & customer credit due reminders
 * - Admin: Full workspace transaction alerts + EOD/Monthly + customer credit due + 08:00hrs Invoice due reminders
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
  Calendar,
  FileBarChart2,
  MessageCircle,
  MessageSquare,
  Copy,
  Check,
  CheckCircle2,
  Phone,
} from 'lucide-react';
import type { Transaction, WorkspaceNotification } from '../types';
import {
  markNotificationReadLocal,
  markAllNotificationsReadLocal,
  isNotificationSoundEnabled,
  setNotificationSoundEnabled,
  getTransactionById,
  getActiveUser,
} from '../db/storage';
import {
  apiMarkNotificationRead,
  apiMarkAllNotificationsRead,
} from '../db/api';
import { formatUsd, formatDate, formatTime } from '../utils/formatters';
import { generateSaleReceiptPdf } from '../utils/receiptGenerator';
import type { Translations } from '../i18n/translations';

interface NotificationsPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  t: Translations;
  notifications: WorkspaceNotification[];
  initialSelectedNotif?: WorkspaceNotification | null;
  onOpenDailyReport: (cycleKey?: string) => void;
  onOpenMonthlyReport: (cycleKey?: string) => void;
  onOpenInvoices: () => void;
  onMarkCustomerCreditPaid: (customerId: string, customerName: string, balanceCents: number) => void;
  onMarkInvoiceReminderSent: (invoiceId: string, invoiceNumber: string) => void;
  onAckReminderCycle: (cycleKey: string) => void;
}

function eventBadgeStyle(
  eventType: WorkspaceNotification['eventType'],
  isOverdue?: boolean
): {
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
    case 'eod_report_reminder':
      return { label: 'DAILY REPORT', classes: 'bg-indigo-600 text-white border-indigo-700' };
    case 'monthly_report_reminder':
      return { label: 'MONTHLY REPORT', classes: 'bg-violet-600 text-white border-violet-700' };
    case 'customer_credit_due':
      return isOverdue
        ? { label: 'CREDIT OVERDUE', classes: 'bg-rose-600 text-white border-rose-700' }
        : { label: 'CREDIT DUE 08:00', classes: 'bg-amber-500 text-amber-950 border-amber-600' };
    case 'invoice_due':
      return isOverdue
        ? { label: 'INVOICE OVERDUE', classes: 'bg-rose-600 text-white border-rose-700' }
        : { label: 'INVOICE DUE 08:00', classes: 'bg-indigo-600 text-white border-indigo-700' };
    default:
      return { label: 'SALE', classes: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
  }
}

export const NotificationsPanelModal: React.FC<NotificationsPanelModalProps> = ({
  isOpen,
  onClose,
  t,
  notifications,
  initialSelectedNotif = null,
  onOpenDailyReport,
  onOpenMonthlyReport,
  onOpenInvoices,
  onMarkCustomerCreditPaid,
  onMarkInvoiceReminderSent,
  onAckReminderCycle,
}) => {
  const [selectedNotif, setSelectedNotif] = useState<WorkspaceNotification | null>(
    initialSelectedNotif
  );
  const [confirmingPaidId, setConfirmingPaidId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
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
      setConfirmingPaidId(null);
    }
  }, [isOpen, initialSelectedNotif]);

  if (!isOpen) return null;

  const activeUser = getActiveUser();
  const isStaffLeader = activeUser?.role === 'admin' || activeUser?.role === 'supervisor';
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleOpenDetail = (notif: WorkspaceNotification) => {
    if (!notif.isLocalReminder && !notif.isRead) {
      markNotificationReadLocal(notif.id);
      void apiMarkNotificationRead(notif.id).catch(() => {});
      setSelectedNotif({ ...notif, isRead: true });
      return;
    }

    if (
      (notif.eventType === 'eod_report_reminder' ||
        notif.eventType === 'monthly_report_reminder') &&
      notif.details?.cycleKey
    ) {
      onAckReminderCycle(notif.details.cycleKey);
      setSelectedNotif({ ...notif, isRead: true });
      return;
    }

    // customer_credit_due & invoice_due remain active/unread until explicitly paid or sent!
    setConfirmingPaidId(null);
    setSelectedNotif(notif);
  };

  const handleMarkAllRead = () => {
    if (isStaffLeader) {
      markAllNotificationsReadLocal();
      void apiMarkAllNotificationsRead().catch(() => {});
    }
    notifications.forEach((n) => {
      if (
        (n.eventType === 'eod_report_reminder' || n.eventType === 'monthly_report_reminder') &&
        n.details?.cycleKey
      ) {
        onAckReminderCycle(n.details.cycleKey);
      }
    });
    if (
      selectedNotif &&
      selectedNotif.eventType !== 'customer_credit_due' &&
      selectedNotif.eventType !== 'invoice_due'
    ) {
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

  const handleCopyReminderText = async (
    notifId: string,
    message: string,
    invoiceMeta?: { invoiceId: string; invoiceNumber: string }
  ) => {
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      // ignore clipboard restrictions
    }
    setCopiedMsgId(notifId);
    setTimeout(() => setCopiedMsgId(null), 2200);
    if (invoiceMeta) {
      onMarkInvoiceReminderSent(invoiceMeta.invoiceId, invoiceMeta.invoiceNumber);
      setSelectedNotif(null);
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
                  {selectedNotif ? 'Notification Details' : t.notifications}
                </h2>
                {!selectedNotif && unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                    {unreadCount} Active
                  </span>
                )}
              </div>
              <p className="text-[11px] text-indigo-100">
                {isStaffLeader
                  ? 'Live transactions, report schedules & 08:00 payment due reminders'
                  : 'Daily/monthly report alerts & customer credit due reminders'}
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
                id="enable-device-push-btn"
                onClick={handleEnablePush}
                className="px-2.5 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-800 rounded-xl text-[11px] font-bold flex items-center gap-1"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Enable Push Notifications</span>
              </button>
            ) : (
              <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                <BellRing className="w-3.5 h-3.5" /> Push alerts active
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
                <span>Mark Alerts Read</span>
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
                      eventBadgeStyle(selectedNotif.eventType, selectedNotif.details?.isOverdue).classes
                    }`}
                  >
                    {eventBadgeStyle(selectedNotif.eventType, selectedNotif.details?.isOverdue).label}
                  </span>
                  {selectedNotif.amountUsd > 0 && (
                    <span className="text-xl font-black font-mono text-slate-900">
                      {formatUsd(selectedNotif.amountUsd)}
                    </span>
                  )}
                </div>

                <h3 className="text-sm font-black text-slate-900">{selectedNotif.title}</h3>
                <p className="text-xs text-slate-700 leading-relaxed">{selectedNotif.message}</p>
              </div>

              {/* Action Cards for Scheduled / Due Reminders */}
              {selectedNotif.eventType === 'eod_report_reminder' && (
                <div className="p-3.5 bg-indigo-50 border border-indigo-200 rounded-2xl space-y-3">
                  <p className="text-xs text-indigo-950 font-medium">
                    Double-check that all cash, EcoCash, and credit sales for today have been recorded, then compile your daily report.
                  </p>
                  <button
                    type="button"
                    id="notif-action-compile-daily-btn"
                    onClick={() => {
                      onOpenDailyReport(selectedNotif.details?.cycleKey);
                      onClose();
                    }}
                    className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm"
                  >
                    <FileBarChart2 className="w-4 h-4" />
                    <span>Open & Compile Daily Sales Report</span>
                  </button>
                </div>
              )}

              {selectedNotif.eventType === 'monthly_report_reminder' && (
                <div className="p-3.5 bg-violet-50 border border-violet-200 rounded-2xl space-y-3">
                  <p className="text-xs text-violet-950 font-medium">
                    Export your monthly Sales, Expenses, and Profit summary as a branded PDF or CSV spreadsheet.
                  </p>
                  <button
                    type="button"
                    id="notif-action-open-monthly-btn"
                    onClick={() => {
                      onOpenMonthlyReport(selectedNotif.details?.cycleKey);
                      onClose();
                    }}
                    className="w-full py-3 px-4 bg-violet-600 hover:bg-violet-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm"
                  >
                    <FileBarChart2 className="w-4 h-4" />
                    <span>Open Monthly Report (PDF / CSV)</span>
                  </button>
                </div>
              )}

              {selectedNotif.eventType === 'customer_credit_due' &&
                selectedNotif.details?.customerId && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                        <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                          <User className="w-3 h-3" /> Customer
                        </span>
                        <span className="font-bold text-slate-900 block mt-0.5">
                          {selectedNotif.details.customerName}
                        </span>
                      </div>
                      <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                        <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                          <Calendar className="w-3 h-3" /> Expected Repayment
                        </span>
                        <span className="font-bold text-slate-900 block mt-0.5">
                          {selectedNotif.details.expectedRepaymentDate
                            ? formatDate(selectedNotif.details.expectedRepaymentDate)
                            : 'Due Today'}
                        </span>
                      </div>
                      {selectedNotif.details.customerPhone && (
                        <div className="col-span-2 p-3 bg-white border border-slate-200 rounded-2xl flex items-center gap-2">
                          <Phone className="w-3.5 h-3.5 text-slate-500" />
                          <span className="font-bold text-slate-900">
                            {selectedNotif.details.customerPhone}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Mark Customer Credit Paid CTA (stops reminders!) */}
                    {confirmingPaidId === selectedNotif.id ? (
                      <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-2xl space-y-2.5">
                        <p className="text-xs font-bold text-emerald-950">
                          Confirm full payment of {formatUsd(selectedNotif.amountUsd)} received from{' '}
                          {selectedNotif.details.customerName}? This credits today&apos;s collected sales and stops this reminder.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmingPaidId(null)}
                            className="py-2 px-3 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            id="confirm-credit-reminder-paid-btn"
                            onClick={() => {
                              onMarkCustomerCreditPaid(
                                selectedNotif.details.customerId!,
                                selectedNotif.details.customerName || 'Customer',
                                selectedNotif.amountUsd
                              );
                              setConfirmingPaidId(null);
                              setSelectedNotif(null);
                            }}
                            className="py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase"
                          >
                            Confirm Paid
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        id="mark-credit-reminder-paid-btn"
                        onClick={() => setConfirmingPaidId(selectedNotif.id)}
                        className="w-full py-3 px-4 bg-emerald-500 hover:bg-emerald-600 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 border-b-4 border-emerald-700 shadow-sm"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Mark Credit as Paid ({formatUsd(selectedNotif.amountUsd)})</span>
                      </button>
                    )}

                    {/* Warm Reminder Shortcuts */}
                    {selectedNotif.details.reminderMessage && (
                      <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-2xl space-y-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-amber-900 block">
                          Send Friendly Payment Reminder to Customer
                        </span>
                        <p className="text-[11px] text-slate-700 bg-white p-2.5 rounded-xl border border-amber-200/80 italic">
                          &ldquo;{selectedNotif.details.reminderMessage}&rdquo;
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {selectedNotif.details.whatsappHref && (
                            <a
                              href={selectedNotif.details.whatsappHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>{t.remindWhatsapp}</span>
                            </a>
                          )}
                          {selectedNotif.details.smsHref && (
                            <a
                              href={selectedNotif.details.smsHref}
                              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>{t.remindSms}</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyReminderText(
                                selectedNotif.id,
                                selectedNotif.details.reminderMessage || ''
                              )
                            }
                            className="px-3 py-1.5 bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            {copiedMsgId === selectedNotif.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedMsgId === selectedNotif.id ? 'Copied' : 'Copy Message'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {selectedNotif.eventType === 'invoice_due' &&
                selectedNotif.details?.invoiceId && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                        <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                          <FileText className="w-3 h-3" /> Invoice
                        </span>
                        <span className="font-mono font-black text-slate-900 block mt-0.5">
                          {selectedNotif.details.invoiceNumber}
                        </span>
                      </div>
                      <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                        <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                          <User className="w-3 h-3" /> Client
                        </span>
                        <span className="font-bold text-slate-900 block mt-0.5">
                          {selectedNotif.details.customerName}
                        </span>
                      </div>
                      <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                        <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                          <Calendar className="w-3 h-3" /> Due Date
                        </span>
                        <span className="font-bold text-slate-900 block mt-0.5">
                          {selectedNotif.details.dueOrValidUntil
                            ? formatDate(selectedNotif.details.dueOrValidUntil)
                            : 'Due Today'}
                        </span>
                      </div>
                      <div className="p-3 bg-white border border-slate-200 rounded-2xl">
                        <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                          <Phone className="w-3 h-3" /> Phone
                        </span>
                        <span className="font-bold text-slate-900 block mt-0.5">
                          {selectedNotif.details.customerPhone || 'Not provided'}
                        </span>
                      </div>
                    </div>

                    {selectedNotif.details.reminderMessage && (
                      <div className="p-3.5 bg-indigo-50 border border-indigo-200 rounded-2xl space-y-2.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-indigo-950 block">
                          Client Invoice Payment Reminder (Stops Reminder Once Sent)
                        </span>
                        <p className="text-[11px] text-slate-700 bg-white p-2.5 rounded-xl border border-indigo-200 italic">
                          &ldquo;{selectedNotif.details.reminderMessage}&rdquo;
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {selectedNotif.details.whatsappHref && (
                            <a
                              href={selectedNotif.details.whatsappHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              id="notif-send-invoice-whatsapp-btn"
                              onClick={() => {
                                onMarkInvoiceReminderSent(
                                  selectedNotif.details.invoiceId!,
                                  selectedNotif.details.invoiceNumber || ''
                                );
                                setSelectedNotif(null);
                              }}
                              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Send WhatsApp Reminder</span>
                            </a>
                          )}
                          {selectedNotif.details.smsHref && (
                            <a
                              href={selectedNotif.details.smsHref}
                              id="notif-send-invoice-sms-btn"
                              onClick={() => {
                                onMarkInvoiceReminderSent(
                                  selectedNotif.details.invoiceId!,
                                  selectedNotif.details.invoiceNumber || ''
                                );
                                setSelectedNotif(null);
                              }}
                              className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Send SMS Reminder</span>
                            </a>
                          )}
                          <button
                            type="button"
                            id="notif-copy-invoice-reminder-btn"
                            onClick={() =>
                              void handleCopyReminderText(
                                selectedNotif.id,
                                selectedNotif.details.reminderMessage || '',
                                {
                                  invoiceId: selectedNotif.details.invoiceId!,
                                  invoiceNumber: selectedNotif.details.invoiceNumber || '',
                                }
                              )
                            }
                            className="px-3 py-2 bg-white hover:bg-indigo-100 border border-indigo-300 text-indigo-950 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy Message &amp; Stop Alert</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      id="notif-open-invoices-btn"
                      onClick={() => {
                        onOpenInvoices();
                        onClose();
                      }}
                      className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Open Invoices to Mark Paid</span>
                    </button>
                  </div>
                )}

              {/* Standard Transaction Metadata Grid for server notifications */}
              {!selectedNotif.isLocalReminder && (
                <>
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
                </>
              )}
            </div>
          ) : notifications.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
                <Bell className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-700">{t.noNotifications}</p>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                {isStaffLeader
                  ? 'Daily report reminders, monthly report alerts, due credit & invoice reminders, and workspace transactions appear here.'
                  : 'End-of-day report reminders, monthly report alerts, and customer credit due notifications appear here.'}
              </p>
            </div>
          ) : (
            notifications.map((notif) => {
              const badge = eventBadgeStyle(notif.eventType, notif.details?.isOverdue);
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
                      {notif.amountUsd > 0 && (
                        <span className="font-mono font-black text-xs text-slate-900 shrink-0">
                          {formatUsd(notif.amountUsd)}
                        </span>
                      )}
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
