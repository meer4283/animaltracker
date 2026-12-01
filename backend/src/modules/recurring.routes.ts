/**
 * Recurring payments: caretaker salary, rent, bills.
 * Mounted at /api/farm/recurring.
 */
import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, badRequest, notFound, type ValidatedRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { resolveHerd, type Permission } from '../services/access';
import { daysUntil, recordPayment, todayUtc } from '../services/recurring';
import { ownerCurrency } from '../services/linkedExpense';
import { z, id, date, optStr } from './common';

const router = express.Router();

const CATEGORIES = ['FEED', 'MEDICINE', 'VET', 'FUEL', 'LABOR', 'EQUIPMENT', 'SUPPLIES', 'UTILITIES', 'TRANSPORT', 'MAINTENANCE', 'ANIMAL_PURCHASE', 'HOUSEHOLD', 'OTHER'] as const;
const body = z.object({
  title: z.string().trim().min(1).max(191),
  category: z.enum(CATEGORIES).default('LABOR'),
  scope: z.enum(['FARM', 'HOUSE']).default('FARM'),
  amount: z.coerce.number().positive().max(1e10),
  payee: optStr(120),
  paidById: id.nullable().optional(),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']).default('MONTHLY'),
  nextDueDate: date,
  remindDaysBefore: z.coerce.number().int().min(0).max(30).default(1),
  autoRecord: z.boolean().default(false),
  active: z.boolean().default(true),
  notes: optStr(500),
});

/** Due dates are calendar days. */
const dateOnly = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

async function assertPayer(ownerId: number, paidById?: number | null) {
  if (!paidById || paidById === ownerId) return;
  const m = await prisma.teamMember.findUnique({ where: { ownerId_memberId: { ownerId, memberId: paidById } } });
  if (!m) throw badRequest('The payer must be the farm owner or a team member');
}

async function load(req: ValidatedRequest, perm: Permission) {
  const r = await prisma.recurringExpense.findUnique({ where: { id: Number(req.params.recurringId) } });
  if (!r) throw notFound('Recurring payment');
  await resolveHerd(req.user, r.ownerId, perm);
  return r;
}

const INCLUDE = { paidBy: { select: { id: true, name: true } } } as const;

async function view(r: Awaited<ReturnType<typeof prisma.recurringExpense.findUniqueOrThrow>> & { paidBy?: { id: number; name: string } | null }) {
  const payments = await prisma.expense.findMany({
    where: { sourceType: 'recurring_expense', sourceId: r.id },
    orderBy: { spentAt: 'desc' },
    take: 6,
    select: { id: true, amount: true, spentAt: true, description: true },
  });
  const days = daysUntil(r.nextDueDate);
  return {
    ...r,
    amount: Number(r.amount),
    daysUntilDue: days,
    isDue: r.active && days <= 0,
    isUpcoming: r.active && days > 0 && days <= Math.max(r.remindDaysBefore, 3),
    recentPayments: payments.map((p) => ({ ...p, amount: Number(p.amount) })),
  };
}

router.get(
  '/',
  validate({ query: z.object({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    const rows = await prisma.recurringExpense.findMany({ where: { ownerId }, orderBy: [{ active: 'desc' }, { nextDueDate: 'asc' }], include: INCLUDE });
    const items = await Promise.all(rows.map(view));
    res.json({
      items,
      currency: await ownerCurrency(ownerId),
      monthlyTotal: Math.round(
        rows
          .filter((r) => r.active)
          .reduce((s, r) => s + Number(r.amount) * (r.frequency === 'WEEKLY' ? 52 / 12 : r.frequency === 'MONTHLY' ? 1 : r.frequency === 'QUARTERLY' ? 1 / 3 : 1 / 12), 0) * 100,
      ) / 100,
      dueCount: items.filter((i) => i.isDue).length,
    });
  }),
);

router.post(
  '/',
  validate({ body: body.extend({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId: o, ...data } = req.body;
    const { ownerId } = await resolveHerd(req.user, o, 'edit');
    await assertPayer(ownerId, data.paidById);
    const r = await prisma.recurringExpense.create({
      data: { ...data, nextDueDate: dateOnly(data.nextDueDate), ownerId, createdBy: req.user.id },
      include: INCLUDE,
    });
    res.status(201).json({ recurring: await view(r) });
  }),
);

router.patch(
  '/:recurringId',
  validate({
    params: z.object({ recurringId: id }),
    body: body.partial().extend({ nextDueDate: date.optional() }),
  }),
  ah(async (req, res) => {
    const before = await load(req, 'edit');
    await assertPayer(before.ownerId, req.body.paidById);
    const data = { ...req.body, ...(req.body.nextDueDate && { nextDueDate: dateOnly(req.body.nextDueDate), remindedFor: null }) };
    const r = await prisma.recurringExpense.update({ where: { id: before.id }, data, include: INCLUDE });
    res.json({ recurring: await view(r) });
  }),
);

/** Stop the schedule. Payments already recorded stay in expenses. */
router.delete(
  '/:recurringId',
  validate({ params: z.object({ recurringId: id }) }),
  ah(async (req, res) => {
    const r = await load(req, 'manage');
    await prisma.recurringExpense.delete({ where: { id: r.id } });
    res.status(204).end();
  }),
);

/** Record this period's payment (optionally a different amount) and move to the next due date. */
router.post(
  '/:recurringId/pay',
  validate({
    params: z.object({ recurringId: id }),
    body: z.object({
      amount: z.coerce.number().positive().max(1e10).optional(),
      paidAt: date.optional(),
      paidById: id.nullable().optional(),
      note: optStr(120),
    }),
  }),
  ah(async (req, res) => {
    const r = await load(req, 'edit');
    if (!r.active) throw badRequest('This schedule is paused. Turn it back on to record a payment.');
    await assertPayer(r.ownerId, req.body.paidById);
    const { expense, schedule } = await recordPayment(r, { userId: req.user.id, ...req.body });
    // The reminder for this period is done.
    await prisma.notification.updateMany({
      where: { readAt: null, type: 'REMINDER', data: { path: '$.recurringId', equals: r.id } },
      data: { readAt: new Date() },
    });
    const full = await prisma.recurringExpense.findUniqueOrThrow({ where: { id: schedule.id }, include: INCLUDE });
    res.status(201).json({ expense: { ...expense, amount: Number(expense.amount) }, recurring: await view(full), today: todayUtc() });
  }),
);

export default router;
