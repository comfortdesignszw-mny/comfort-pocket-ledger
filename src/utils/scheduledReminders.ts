/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Scheduled & Due-Date Push/In-App Notification Engine
 *
 * Rules implemented:
 * 1. End-of-Day Sales Report Reminder (ALL roles: Sales Rep, Supervisor, Admin):
 *    - Triggers daily from 17:00 local time onward reminding staff to log all today's
 *      sales and compile/download their daily sales report. Stops for the day once acknowledged.
 * 2. Monthly Sales, Expense & Profit Report Reminder (ALL roles):
 *    - Triggers on the last day of the month (from 09:00 local time) OR on days 1-3
 *      of the new month (from 08:00 local time) for the closing/closed billing month.
 *      Stops for that billing month once acknowledged.
 * 3. Customer Credit Due Reminder (08:00hrs on Expected Repayment Date + Overdue):
 *    - Triggers starting 08:00 local time on the customer's mandatory Expected Repayment Date.
 *    - Persists & re-alerts across morning/daytime intervals throughout due/overdue dates
 *      UNTIL the customer's balance is marked paid (`balanceCents <= 0`).
 * 4. Invoice Due Reminder (Admin ONLY, 08:00hrs on Due Date):
 *    - Triggers starting 08:00 local time on unpaid invoices' due dates (`dueOrValidUntil`).
 *    - Includes pre-filled warm WhatsApp/SMS reminder message for the client.
 *    - Stops automatically when Admin sends the reminder message (`reminderSentAt` set)
 *      OR marks the invoice as Paid (`status === 'paid'`).
 */

import type {
  DebtorWithBalance,
  InvoiceQuote,
  StaffUser,
  Tenant,
  WorkspaceNotification,
} from '../types';
import { formatUsd } from './formatters';
import {
  buildCustomerReminderLinks,
  buildInvoiceReminderLinks,
  formatLocalDateKey,
  getDayMorningTimestamp,
} from './customerReminders';

interface ReminderTrackerState {
  /** Report cycle IDs acknowledged / read by user (e.g. eod_2026-12-09, monthly_2026-12) */
  acknowledgedCycles: Record<string, number>;
  /** Push/chime alert slots already emitted so we don't spam every 60s (slotKey -> timestamp) */
  alertedSlots: Record<string, number>;
}

const DEFAULT_STATE: ReminderTrackerState = {
  acknowledgedCycles: {},
  alertedSlots: {},
};

function trackerStorageKey(tenantId: string, userId: string): string {
  return `pocket_ledger_reminders_${tenantId}_${userId}`;
}

export function loadReminderState(tenantId: string, userId: string): ReminderTrackerState {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_STATE };
  try {
    const raw = localStorage.getItem(trackerStorageKey(tenantId, userId));
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<ReminderTrackerState>;
    return {
      acknowledgedCycles: parsed.acknowledgedCycles || {},
      alertedSlots: parsed.alertedSlots || {},
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveReminderState(
  tenantId: string,
  userId: string,
  state: ReminderTrackerState
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Keep tracker compact by trimming oldest entries if oversized
    const ackEntries = Object.entries(state.acknowledgedCycles).slice(-60);
    const slotEntries = Object.entries(state.alertedSlots).slice(-120);
    localStorage.setItem(
      trackerStorageKey(tenantId, userId),
      JSON.stringify({
        acknowledgedCycles: Object.fromEntries(ackEntries),
        alertedSlots: Object.fromEntries(slotEntries),
      })
    );
  } catch {
    // ignore quota issues
  }
}

export function acknowledgeReminderCycle(
  tenantId: string,
  userId: string,
  cycleKey: string
): void {
  const state = loadReminderState(tenantId, userId);
  state.acknowledgedCycles[cycleKey] = Date.now();
  saveReminderState(tenantId, userId, state);
}

/**
 * Resolves whether a monthly report reminder window is active.
 * Fires on the last day of the month from 09:00+, OR days 1-3 of the new month from 08:00+.
 */
export function getActiveMonthlyWindow(nowMs: number): {
  cycleKey: string;
  monthLabel: string;
  scheduledAtMs: number;
} | null {
  const now = new Date(nowMs);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const isLastDayOfMonth = tomorrow.getDate() === 1;

  if (isLastDayOfMonth && now.getHours() >= 9) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const monthLabel = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return {
      cycleKey: `monthly_${y}-${m}`,
      monthLabel,
      scheduledAtMs: new Date(y, now.getMonth(), now.getDate(), 9, 0, 0, 0).getTime(),
    };
  }

  if (now.getDate() <= 3 && now.getHours() >= 8) {
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const y = prevMonthDate.getFullYear();
    const m = String(prevMonthDate.getMonth() + 1).padStart(2, '0');
    const monthLabel = prevMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return {
      cycleKey: `monthly_${y}-${m}`,
      monthLabel,
      scheduledAtMs: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 0, 0, 0).getTime(),
    };
  }

  return null;
}

/**
 * Pure computation of active local scheduled/due notifications for the active user + workspace.
 */
export function computeScheduledNotifications(params: {
  tenant: Tenant;
  user: StaffUser;
  debtors: DebtorWithBalance[];
  invoicesQuotes: InvoiceQuote[];
  nowMs?: number;
  trackerState?: ReminderTrackerState;
}): {
  notifications: WorkspaceNotification[];
  alertSlotKeys: Map<string, string>;
} {
  const { tenant, user, debtors, invoicesQuotes } = params;
  const nowMs = params.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const tracker = params.trackerState || loadReminderState(tenant.id, user.id);

  const todayKey = formatLocalDateKey(nowMs);
  // Slot bucket allows repeating 08:00 morning reminders throughout the day (08:00, 12:00, 16:00, 20:00)
  // while still unpaid / unsent, without firing every minute.
  const daytimeSlot = Math.max(0, Math.floor((now.getHours() - 8) / 4));

  const notifications: WorkspaceNotification[] = [];
  const alertSlotKeys = new Map<string, string>();

  // 1. End-of-Day Sales Report Reminder (ALL users, >= 17:00 local time)
  if (now.getHours() >= 17) {
    const eodCycleKey = `eod_${todayKey}`;
    const isAck = Boolean(tracker.acknowledgedCycles[eodCycleKey]);
    const eodId = `rem_${eodCycleKey}`;
    const eodTime = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0, 0, 0).getTime();

    notifications.push({
      id: eodId,
      tenantId: tenant.id,
      txId: eodId,
      eventType: 'eod_report_reminder',
      title: 'End-of-Day Sales Report Reminder',
      message:
        'Please log all remaining sales for today and compile/download your End-of-Day Sales Report.',
      actorUserId: user.id,
      actorName: user.displayName,
      amountUsd: 0,
      paymentMethod: null,
      details: {
        cycleKey: eodCycleKey,
        createdAt: eodTime,
      },
      isRead: isAck,
      isLocalReminder: true,
      createdAt: eodTime,
    });

    if (!isAck) {
      alertSlotKeys.set(eodId, `${eodId}_slot`);
    }
  }

  // 2. Monthly Sales, Expense & Profit Report Reminder (ALL users)
  const monthlyWindow = getActiveMonthlyWindow(nowMs);
  if (monthlyWindow) {
    const isAck = Boolean(tracker.acknowledgedCycles[monthlyWindow.cycleKey]);
    const mId = `rem_${monthlyWindow.cycleKey}`;
    notifications.push({
      id: mId,
      tenantId: tenant.id,
      txId: mId,
      eventType: 'monthly_report_reminder',
      title: `Monthly Sales & Expense Report (${monthlyWindow.monthLabel})`,
      message: `Reminder to download your ${monthlyWindow.monthLabel} Sales, Expense, and Profit Report (PDF / CSV).`,
      actorUserId: user.id,
      actorName: user.displayName,
      amountUsd: 0,
      paymentMethod: null,
      details: {
        cycleKey: monthlyWindow.cycleKey,
        createdAt: monthlyWindow.scheduledAtMs,
      },
      isRead: isAck,
      isLocalReminder: true,
      createdAt: monthlyWindow.scheduledAtMs,
    });

    if (!isAck) {
      alertSlotKeys.set(mId, `${mId}_slot`);
    }
  }

  // 3. Customer Credit Payment Due (08:00hrs on Expected Repayment Date + Overdue while balance > 0)
  // Stops ONLY when balanceCents <= 0 (user responds & marks paid / records full repayment)
  for (const debtor of debtors) {
    if (debtor.balanceCents <= 0 || !debtor.expectedRepaymentDate) continue;

    const dueMorning8am = getDayMorningTimestamp(debtor.expectedRepaymentDate, 8);
    if (nowMs < dueMorning8am) continue;

    const dueKey = formatLocalDateKey(debtor.expectedRepaymentDate);
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dueStart = new Date(
      new Date(debtor.expectedRepaymentDate).getFullYear(),
      new Date(debtor.expectedRepaymentDate).getMonth(),
      new Date(debtor.expectedRepaymentDate).getDate()
    ).getTime();
    const isOverdue = dueStart < todayStart;

    const links = buildCustomerReminderLinks(debtor, tenant.businessName);
    const nId = `rem_credit_${debtor.id}`;
    const dueLabel = new Date(debtor.expectedRepaymentDate).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    notifications.push({
      id: nId,
      tenantId: tenant.id,
      txId: debtor.id,
      eventType: 'customer_credit_due',
      title: isOverdue
        ? `Overdue Credit: ${debtor.name}`
        : `Credit Due Today (08:00): ${debtor.name}`,
      message: `${debtor.name} owes ${formatUsd(debtor.balanceCents)} (due ${dueLabel}). Collect payment & mark paid or send a warm reminder.`,
      actorUserId: user.id,
      actorName: tenant.businessName,
      amountUsd: debtor.balanceCents,
      paymentMethod: 'credit',
      details: {
        customerId: debtor.id,
        customerName: debtor.name,
        customerPhone: debtor.phoneNumber || null,
        expectedRepaymentDate: debtor.expectedRepaymentDate,
        isOverdue,
        reminderMessage: links.message,
        whatsappHref: links.whatsappHref,
        smsHref: links.smsHref,
        createdAt: dueMorning8am,
      },
      // Remains unread & active until marked as Paid (balanceCents <= 0)!
      isRead: false,
      isLocalReminder: true,
      createdAt: dueMorning8am,
    });

    // Trigger morning 08:00+ alert slots throughout due & overdue days while unpaid
    if (now.getHours() >= 8) {
      alertSlotKeys.set(nId, `${nId}_${todayKey}_slot_${daytimeSlot}`);
    } else if (dueKey < todayKey) {
      alertSlotKeys.set(nId, `${nId}_${todayKey}_early`);
    }
  }

  // 4. Invoice Due Reminder for ADMIN ONLY (08:00hrs on Due Date)
  // Stops when Admin sends reminder to customer (reminderSentAt != null) OR marks invoice as Paid
  if (user.role === 'admin') {
    for (const inv of invoicesQuotes) {
      if (inv.docType !== 'invoice') continue;
      if (inv.status === 'paid') continue;
      if (inv.reminderSentAt) continue;
      if (!inv.dueOrValidUntil) continue;

      const dueMorning8am = getDayMorningTimestamp(inv.dueOrValidUntil, 8);
      if (nowMs < dueMorning8am) continue;

      const dueKey = formatLocalDateKey(inv.dueOrValidUntil);
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const dueStart = new Date(
        new Date(inv.dueOrValidUntil).getFullYear(),
        new Date(inv.dueOrValidUntil).getMonth(),
        new Date(inv.dueOrValidUntil).getDate()
      ).getTime();
      const isOverdue = dueStart < todayStart;

      const links = buildInvoiceReminderLinks(inv, tenant.businessName);
      const nId = `rem_invoice_${inv.id}`;
      const dueLabel = new Date(inv.dueOrValidUntil).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });

      notifications.push({
        id: nId,
        tenantId: tenant.id,
        txId: inv.id,
        eventType: 'invoice_due',
        title: isOverdue
          ? `Overdue Invoice ${inv.docNumber} — ${inv.customerName}`
          : `Invoice Due Today (08:00): ${inv.docNumber}`,
        message: `Invoice ${inv.docNumber} for ${inv.customerName} (${formatUsd(inv.totalUsd)}) is due ${dueLabel}. Send reminder to client or mark as paid.`,
        actorUserId: user.id,
        actorName: tenant.businessName,
        amountUsd: inv.totalUsd,
        paymentMethod: null,
        details: {
          invoiceId: inv.id,
          invoiceNumber: inv.docNumber,
          customerId: inv.customerId || null,
          customerName: inv.customerName,
          customerPhone: inv.customerPhone || null,
          dueOrValidUntil: inv.dueOrValidUntil,
          reminderSentAt: inv.reminderSentAt || null,
          isOverdue,
          reminderMessage: links.message,
          whatsappHref: links.whatsappHref,
          smsHref: links.smsHref,
          createdAt: dueMorning8am,
        },
        isRead: false,
        isLocalReminder: true,
        createdAt: dueMorning8am,
      });

      if (now.getHours() >= 8) {
        alertSlotKeys.set(nId, `${nId}_${todayKey}_slot_${daytimeSlot}`);
      } else if (dueKey < todayKey) {
        alertSlotKeys.set(nId, `${nId}_${todayKey}_early`);
      }
    }
  }

  notifications.sort((a, b) => b.createdAt - a.createdAt);
  return { notifications, alertSlotKeys };
}

/**
 * Evaluates scheduled reminders and claims ONLY newly triggered push/chime alerts
 * so sound + push notifications fire at 08:00hrs / EOD / Monthly without duplicate loops.
 */
export function evaluateAndClaimDueReminders(params: {
  tenant: Tenant;
  user: StaffUser;
  debtors: DebtorWithBalance[];
  invoicesQuotes: InvoiceQuote[];
  nowMs?: number;
}): {
  activeReminders: WorkspaceNotification[];
  newlyTriggered: WorkspaceNotification[];
} {
  const { tenant, user } = params;
  const state = loadReminderState(tenant.id, user.id);
  const { notifications, alertSlotKeys } = computeScheduledNotifications({
    ...params,
    trackerState: state,
  });

  const newlyTriggered: WorkspaceNotification[] = [];
  let changed = false;
  const nowTs = params.nowMs ?? Date.now();

  for (const notif of notifications) {
    const slotKey = alertSlotKeys.get(notif.id);
    if (!slotKey) continue;
    if (!state.alertedSlots[slotKey]) {
      state.alertedSlots[slotKey] = nowTs;
      newlyTriggered.push(notif);
      changed = true;
    }
  }

  if (changed) {
    saveReminderState(tenant.id, user.id, state);
  }

  return {
    activeReminders: notifications,
    newlyTriggered,
  };
}
