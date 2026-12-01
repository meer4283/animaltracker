/**
 * Recurring payments (caretaker salary, rent, electricity...).
 * A schedule has a next due date. The owner (and whoever usually pays) gets a
 * reminder a few days before; paying records a normal expense and moves the
 * due date on by one period. With auto-record on, the expense is added by
 * itself on the due date.
 */
import type { RecurrenceFrequency, RecurringExpense } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { notify } from './notify';
import { ownerCurrency } from './linkedExpense';
import { r2 } from './inventory';

const DAY = 24 * 60 * 60 * 1000;

/** Today's date at 00:00 UTC (due dates are calendar dates). */
export const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

/** Next due date after `date`. Monthly keeps the day, clamped (31 Jan -> 28/29 Feb). */
export function advance(date: Date, freq: RecurrenceFrequency, anchorDay = date.getUTCDate()): Date {
  if (freq === 'WEEKLY') return new Date(date.getTime() + 7 * DAY);
  const months = freq === 'MONTHLY' ? 1 : freq === 'QUARTERLY' ? 3 : 12;
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(anchorDay, lastDay)));
}

export const daysUntil = (d: Date) => Math.round((d.getTime() - todayUtc().getTime()) / DAY);

const fmtMoney = (n: number, currency: string) => `${currency} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const fmtDay = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Record one payment as an expense and move the schedule on. */
export async function recordPayment(
  r: RecurringExpense,
  { userId, amount, paidAt, paidById, note }: { userId: number | null; amount?: number; paidAt?: Date; paidById?: number | null; note?: string | null },
) {
  const due = r.nextDueDate;
  const currency = await ownerCurrency(r.ownerId);
  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        ownerId: r.ownerId,
        category: r.category,
        scope: r.scope,
        amount: r2(amount ?? Number(r.amount)),
        currency,
        spentAt: paidAt ?? new Date(),
        description: `${r.title} (${fmtDay(due)})${note ? ` - ${note}` : ''}`.slice(0, 255),
        vendor: r.payee,
        sourceType: 'recurring_expense',
        sourceId: r.id,
        paidById: paidById ?? r.paidById ?? userId ?? r.ownerId,
        createdBy: userId,
      },
    });
    const schedule = await tx.recurringExpense.update({
      where: { id: r.id },
      data: { nextDueDate: advance(due, r.frequency), lastPaidAt: new Date(), remindedFor: null },
    });
    return { expense, schedule };
  });
}

/** Hourly: remind before due dates, and auto-record the ones set to do that. */
export async function processRecurringExpenses() {
  const today = todayUtc();
  // Look a week ahead (largest sensible reminder window) and filter per schedule.
  const due = await prisma.recurringExpense.findMany({
    where: { active: true, nextDueDate: { lte: new Date(today.getTime() + 31 * DAY) } },
    take: 500,
  });
  let handled = 0;
  for (const r of due) {
    const currency = await ownerCurrency(r.ownerId);
    const recipients = [...new Set([r.ownerId, r.paidById].filter((x): x is number => !!x))];

    if (r.autoRecord && r.nextDueDate <= today) {
      // Catch up at most a year of missed periods.
      let current = r;
      for (let i = 0; i < 12 && current.nextDueDate <= today; i++) {
        const { schedule } = await recordPayment(current, { userId: null, paidAt: current.nextDueDate });
        current = schedule;
      }
      for (const userId of recipients) {
        await notify({
          userId,
          type: 'REMINDER',
          title: `Recorded: ${r.title}`,
          body: `${fmtMoney(Number(r.amount), currency)} was added to expenses. Next due ${fmtDay(current.nextDueDate)}.`,
          data: { screen: 'Recurring', recurringId: r.id },
        });
      }
      handled++;
      continue;
    }

    const remindFrom = new Date(r.nextDueDate.getTime() - r.remindDaysBefore * DAY);
    const alreadyReminded = r.remindedFor && r.remindedFor.getTime() === r.nextDueDate.getTime();
    if (remindFrom > today || alreadyReminded) continue;
    const { count } = await prisma.recurringExpense.updateMany({
      where: { id: r.id, OR: [{ remindedFor: null }, { remindedFor: { not: r.nextDueDate } }] },
      data: { remindedFor: r.nextDueDate },
    });
    if (!count) continue;
    const days = daysUntil(r.nextDueDate);
    const when = days < 0 ? `was due ${fmtDay(r.nextDueDate)}` : days === 0 ? 'is due today' : `is due ${fmtDay(r.nextDueDate)}`;
    for (const userId of recipients) {
      await notify({
        userId,
        type: 'REMINDER',
        title: `${r.title} ${days <= 0 ? 'due' : 'coming up'}`,
        body: `${fmtMoney(Number(r.amount), currency)}${r.payee ? ` to ${r.payee}` : ''} ${when}. Open Farm → Expenses to record it.`,
        data: { screen: 'Recurring', recurringId: r.id },
      });
    }
    handled++;
  }
  return handled;
}
