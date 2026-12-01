/**
 * Flocks: birds (or other small stock) kept as one group rather than one
 * record per bird. Mounted at /api/flocks.
 *
 * The headcount moves with events:
 *   ADDED   +count   (purchase cost -> ANIMAL_PURCHASE expense)
 *   DIED    -count   (cause; a spike of deaths alerts the team)
 *   CULLED  -count
 *   SOLD    -count   (amount = sale income)
 *   EGGS    eggs collected (+ broken)
 *   FEED    feed taken from stock (cost from the stock's average price)
 *   NOTE
 */
import express from 'express';
import type { Flock, FlockEvent, FlockEventType } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma';
import { ah, badRequest, notFound, type ValidatedRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { farmFile, publicUrl, removeUpload } from '../middleware/upload';
import { resolveHerd, roleFor, can, type Permission } from '../services/access';
import { notifyHerd } from '../services/notify';
import { ownerCurrency, removeLinkedExpense, syncLinkedExpense } from '../services/linkedExpense';
import * as inv from '../services/inventory';
import { z, id, date, optStr, DAY } from './common';

const router = express.Router();

const SPECIES = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER'] as const;
const PURPOSES = ['LAYERS', 'BROILERS', 'BREEDERS', 'MIXED', 'OTHER'] as const;
const EVENT_TYPES = ['ADDED', 'DIED', 'SOLD', 'CULLED', 'EGGS', 'FEED', 'NOTE'] as const;
const REMOVES: FlockEventType[] = ['DIED', 'SOLD', 'CULLED'];

async function loadFlock(req: ValidatedRequest, perm: Permission) {
  const flock = await prisma.flock.findUnique({ where: { id: Number(req.params.flockId) } });
  if (!flock) throw notFound('Flock');
  await resolveHerd(req.user, flock.ownerId, perm);
  return flock;
}

/** Lock the flock row so two people recording deaths at once can't go below zero. */
async function lockFlock(tx: Tx, flockId: number) {
  await tx.$queryRaw`SELECT id FROM flocks WHERE id = ${flockId} FOR UPDATE`;
  return tx.flock.findUniqueOrThrow({ where: { id: flockId } });
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Headline numbers for a flock from its events. */
async function flockStats(flock: Flock) {
  const since30 = new Date(Date.now() - 30 * DAY);
  const since7 = new Date(Date.now() - 7 * DAY);
  const [totals, recent] = await Promise.all([
    prisma.flockEvent.groupBy({ by: ['type'], where: { flockId: flock.id }, _sum: { count: true, broken: true, amount: true, cost: true } }),
    prisma.flockEvent.findMany({
      where: { flockId: flock.id, occurredAt: { gte: since30 }, type: { in: ['EGGS', 'DIED', 'FEED'] } },
      select: { type: true, count: true, broken: true, cost: true, occurredAt: true },
    }),
  ]);
  const sum = (t: FlockEventType, k: 'count' | 'broken' | 'amount' | 'cost') => Number(totals.find((x) => x.type === t)?._sum[k] ?? 0);
  const today = dayKey(new Date());
  const eggs7 = recent.filter((e) => e.type === 'EGGS' && e.occurredAt >= since7).reduce((s, e) => s + (e.count ?? 0), 0);
  const eggsToday = recent.filter((e) => e.type === 'EGGS' && dayKey(e.occurredAt) === today).reduce((s, e) => s + (e.count ?? 0), 0);
  const deaths7 = recent.filter((e) => e.type === 'DIED' && e.occurredAt >= since7).reduce((s, e) => s + (e.count ?? 0), 0);
  // A flock that arrived 2 days ago has only 2 days of laying to average over.
  const daysOld = Math.floor((Date.now() - new Date(flock.startDate).getTime()) / DAY) + 1;
  const daysCounted = Math.max(1, Math.min(7, daysOld));
  const feedCost30 = recent.filter((e) => e.type === 'FEED').reduce((s, e) => s + Number(e.cost ?? 0), 0);
  // The opening count is itself an ADDED event.
  const added = sum('ADDED', 'count');
  const died = sum('DIED', 'count');
  return {
    birdsIn: added,
    died,
    culled: sum('CULLED', 'count'),
    sold: sum('SOLD', 'count'),
    mortalityPct: pct(died, added),
    deaths7d: deaths7,
    eggsTotal: sum('EGGS', 'count'),
    brokenTotal: sum('EGGS', 'broken'),
    eggsToday,
    eggs7d: eggs7,
    /** Eggs per bird per day over the last week (or since the flock started, if newer), as a %. */
    layRate7dPct: flock.currentCount > 0 ? pct(eggs7, flock.currentCount * daysCounted) : null,
    feedCost30d: inv.r2(feedCost30),
    salesTotal: inv.r2(sum('SOLD', 'amount')),
    purchaseTotal: inv.r2(sum('ADDED', 'amount')),
  };
}

function eventExpense(event: FlockEvent, flock: Flock, userId: number, db: Tx | typeof prisma = prisma) {
  return syncLinkedExpense(
    {
      sourceType: 'flock_event',
      sourceId: event.id,
      ownerId: flock.ownerId,
      amount: event.type === 'ADDED' && event.amount != null ? Number(event.amount) : null,
      category: 'ANIMAL_PURCHASE',
      description: `${event.count ?? ''} birds for ${flock.name}`.trim(),
      spentAt: event.occurredAt,
      flockId: flock.id,
      userId,
    },
    db,
  );
}

/** Many deaths in a day: tell the team (once a day per flock). */
async function checkMortality(flock: Flock) {
  const since = new Date(Date.now() - DAY);
  const agg = await prisma.flockEvent.aggregate({ where: { flockId: flock.id, type: 'DIED', occurredAt: { gte: since } }, _sum: { count: true } });
  const deaths = agg._sum.count ?? 0;
  const base = flock.currentCount + deaths;
  const threshold = Math.max(3, Math.ceil(base * 0.01));
  if (deaths < threshold) return;
  if (flock.mortalityAlertedAt && flock.mortalityAlertedAt > since) return;
  await prisma.flock.update({ where: { id: flock.id }, data: { mortalityAlertedAt: new Date() } });
  await notifyHerd({
    ownerId: flock.ownerId,
    type: 'HEALTH_ALERT',
    title: `${deaths} deaths in ${flock.name} today`,
    body: `${pct(deaths, base)}% of the flock in 24 hours. Check water, feed and temperature, isolate sick birds and call a vet if it continues.`,
    data: { screen: 'Flock', flockId: flock.id },
  });
}

const flockBody = z.object({
  name: z.string().trim().min(1).max(120),
  species: z.enum(SPECIES).default('POULTRY'),
  birdType: optStr(64),
  purpose: z.enum(PURPOSES).default('LAYERS'),
  housing: optStr(120),
  ageWeeksAtStart: z.coerce.number().int().min(0).max(520).nullable().optional(),
  notes: optStr(5000),
});

// ================================================================== flocks
router.get(
  '/',
  validate({ query: z.object({ ownerId: id.optional(), status: z.enum(['ACTIVE', 'CLOSED']).default('ACTIVE') }) }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    const flocks = await prisma.flock.findMany({ where: { ownerId, status: req.query.status }, orderBy: { createdAt: 'desc' } });
    const items = await Promise.all(flocks.map(async (f) => ({ ...f, stats: await flockStats(f) })));
    res.json({ items, currency: await ownerCurrency(ownerId) });
  }),
);

router.post(
  '/',
  validate({
    body: flockBody.extend({
      ownerId: id.optional(),
      startDate: date.default(() => new Date()),
      startCount: z.coerce.number().int().min(1).max(1_000_000),
      /** What the birds cost (recorded as an ANIMAL_PURCHASE expense). */
      purchaseCost: z.coerce.number().min(0).max(1e10).nullable().optional(),
    }),
  }),
  ah(async (req, res) => {
    const { ownerId: o, startCount, startDate, purchaseCost, ...data } = req.body;
    const { ownerId } = await resolveHerd(req.user, o, 'edit');
    const flock = await prisma.$transaction(async (tx) => {
      const f = await tx.flock.create({ data: { ...data, ownerId, startDate, startCount, currentCount: startCount, createdBy: req.user.id } });
      const ev = await tx.flockEvent.create({
        data: { flockId: f.id, type: 'ADDED', occurredAt: startDate, count: startCount, amount: purchaseCost ?? null, note: 'Opening count', createdBy: req.user.id },
      });
      await eventExpense(ev, f, req.user.id, tx);
      return f;
    });
    res.status(201).json({ flock: { ...flock, stats: await flockStats(flock) } });
  }),
);

router.get(
  '/:flockId',
  validate({ params: z.object({ flockId: id }) }),
  ah(async (req, res) => {
    const flock = await loadFlock(req, 'view');
    const role = await roleFor(req.user, flock.ownerId);
    const [events, eggRows, causes] = await Promise.all([
      prisma.flockEvent.findMany({
        where: { flockId: flock.id },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 150,
        include: { item: { select: { id: true, name: true, unit: true } }, creator: { select: { name: true } } },
      }),
      prisma.flockEvent.findMany({
        where: { flockId: flock.id, type: 'EGGS', occurredAt: { gte: new Date(Date.now() - 14 * DAY) } },
        select: { occurredAt: true, count: true, broken: true },
      }),
      prisma.flockEvent.groupBy({ by: ['cause'], where: { flockId: flock.id, type: 'DIED' }, _sum: { count: true } }),
    ]);
    // Last 14 days of eggs, one bar per day (zeros included).
    const daily = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.now() - (13 - i) * DAY);
      const key = dayKey(d);
      const rows = eggRows.filter((e) => dayKey(e.occurredAt) === key);
      return { date: key, eggs: rows.reduce((s, e) => s + (e.count ?? 0), 0), broken: rows.reduce((s, e) => s + (e.broken ?? 0), 0) };
    });
    res.json({
      flock,
      stats: await flockStats(flock),
      events: events.map((e) => ({ ...e, amount: e.amount != null ? Number(e.amount) : null, quantity: e.quantity != null ? Number(e.quantity) : null, cost: e.cost != null ? Number(e.cost) : null })),
      eggsDaily: daily,
      deathCauses: causes.map((c) => ({ cause: c.cause || 'Not recorded', count: c._sum.count ?? 0 })).sort((a, b) => b.count - a.count),
      currency: await ownerCurrency(flock.ownerId),
      permissions: { edit: !!role && can(role, 'edit'), manage: !!role && can(role, 'manage') },
    });
  }),
);

router.patch(
  '/:flockId',
  validate({ params: z.object({ flockId: id }), body: flockBody.partial().extend({ status: z.enum(['ACTIVE', 'CLOSED']).optional() }) }),
  ah(async (req, res) => {
    const before = await loadFlock(req, 'edit');
    const flock = await prisma.flock.update({ where: { id: before.id }, data: req.body });
    res.json({ flock: { ...flock, stats: await flockStats(flock) } });
  }),
);

router.delete(
  '/:flockId',
  validate({ params: z.object({ flockId: id }) }),
  ah(async (req, res) => {
    const flock = await loadFlock(req, 'manage');
    const events = await prisma.flockEvent.findMany({ where: { flockId: flock.id }, select: { id: true } });
    const ids = events.map((e) => e.id);
    await prisma.$transaction(async (tx) => {
      // Feed taken from stock goes back on the shelf.
      const movements = await tx.stockMovement.findMany({ where: { refType: 'flock_event', refId: { in: ids } } });
      if (movements.length) await inv.reverseMovements(tx, movements);
      await removeLinkedExpense('flock_event', ids, tx);
      await tx.flock.delete({ where: { id: flock.id } });
    });
    await removeUpload(flock.photoUrl);
    res.status(204).end();
  }),
);

router.post(
  '/:flockId/photo',
  ah(async (req, _res, next) => {
    const flock = await loadFlock(req, 'edit');
    req.uploadOwnerId = flock.ownerId;
    next();
  }),
  farmFile('items', 'photo'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest('Attach a photo (field "photo")');
    const flock = await loadFlock(req, 'edit');
    const updated = await prisma.flock.update({ where: { id: flock.id }, data: { photoUrl: publicUrl(req.file.path) } });
    await removeUpload(flock.photoUrl);
    res.json({ flock: updated });
  }),
);

// ================================================================== events
const eventBody = z.object({
  type: z.enum(EVENT_TYPES),
  occurredAt: date.default(() => new Date()),
  count: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(),
  broken: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(),
  cause: optStr(191),
  amount: z.coerce.number().min(0).max(1e10).nullable().optional(),
  itemId: id.nullable().optional(),
  quantity: z.coerce.number().positive().max(1e7).nullable().optional(),
  note: optStr(500),
});

router.post(
  '/:flockId/events',
  validate({ params: z.object({ flockId: id }), body: eventBody }),
  ah(async (req, res) => {
    const flock = await loadFlock(req, 'edit');
    if (flock.status === 'CLOSED') throw badRequest('This flock is closed. Reopen it to record more.');
    const b = req.body;
    const count = b.count ?? 0;
    if (['ADDED', ...REMOVES].includes(b.type) && !(count > 0)) throw badRequest('Enter how many birds');
    if (b.type === 'EGGS' && !(count > 0) && !(b.broken && b.broken > 0)) throw badRequest('Enter the number of eggs');
    if (b.type === 'FEED' && (!b.itemId || !b.quantity)) throw badRequest('Choose the feed and how much was used');
    if (b.type === 'NOTE' && !b.note) throw badRequest('Write the note');
    if (b.itemId) {
      const item = await prisma.inventoryItem.findFirst({ where: { id: b.itemId, ownerId: flock.ownerId, archived: false } });
      if (!item) throw badRequest('That stock item is not on this farm');
    }

    const result = await prisma.$transaction(async (tx) => {
      const f = await lockFlock(tx, flock.id);
      if (REMOVES.includes(b.type) && count > f.currentCount) {
        throw badRequest(`The flock has ${f.currentCount} birds; you can't remove ${count}`);
      }
      let event = await tx.flockEvent.create({
        data: {
          flockId: f.id,
          type: b.type,
          occurredAt: b.occurredAt,
          count: b.count ?? null,
          broken: b.type === 'EGGS' ? b.broken ?? null : null,
          cause: b.cause ?? null,
          amount: ['ADDED', 'SOLD'].includes(b.type) ? b.amount ?? null : null,
          itemId: b.type === 'FEED' ? b.itemId ?? null : null,
          quantity: b.type === 'FEED' ? b.quantity ?? null : null,
          note: b.note ?? null,
          createdBy: req.user.id,
        },
      });
      let item = null;
      if (b.type === 'FEED' && b.itemId && b.quantity) {
        const used = await inv.useStock(tx, b.itemId, {
          lines: [{ quantity: b.quantity }],
          occurredAt: b.occurredAt,
          note: `Fed to ${f.name}`,
          userId: req.user.id,
          refType: 'flock_event',
          refId: event.id,
        });
        item = used.item;
        event = await tx.flockEvent.update({ where: { id: event.id }, data: { cost: used.cost } });
      }
      const delta = b.type === 'ADDED' ? count : REMOVES.includes(b.type) ? -count : 0;
      const updated = delta ? await tx.flock.update({ where: { id: f.id }, data: { currentCount: f.currentCount + delta } }) : f;
      if (b.type === 'ADDED') await eventExpense(event, updated, req.user.id, tx);
      return { event, flock: updated, item };
    });

    if (result.item) await inv.checkLowStock(result.item);
    if (b.type === 'DIED') await checkMortality(result.flock);
    res.status(201).json({ event: result.event, flock: { ...result.flock, stats: await flockStats(result.flock) } });
  }),
);

/** Undo a record: headcount, stock and cost go back. */
router.delete(
  '/:flockId/events/:eventId',
  validate({ params: z.object({ flockId: id, eventId: id }) }),
  ah(async (req, res) => {
    const flock = await loadFlock(req, 'edit');
    const updated = await prisma.$transaction(async (tx) => {
      const f = await lockFlock(tx, flock.id);
      const ev = await tx.flockEvent.findFirst({ where: { id: Number(req.params.eventId), flockId: f.id } });
      if (!ev) throw notFound('Flock record');
      if (ev.type === 'ADDED' && ev.note === 'Opening count') throw badRequest('The opening count can only be removed by deleting the flock');
      const count = ev.count ?? 0;
      const delta = ev.type === 'ADDED' ? -count : REMOVES.includes(ev.type) ? count : 0;
      if (f.currentCount + delta < 0) throw badRequest('Some of these birds were already sold or died; undo those first');
      const movements = await tx.stockMovement.findMany({ where: { refType: 'flock_event', refId: ev.id } });
      if (movements.length) await inv.reverseMovements(tx, movements);
      await removeLinkedExpense('flock_event', ev.id, tx);
      await tx.flockEvent.delete({ where: { id: ev.id } });
      return delta ? tx.flock.update({ where: { id: f.id }, data: { currentCount: f.currentCount + delta } }) : f;
    });
    res.json({ flock: { ...updated, stats: await flockStats(updated) } });
  }),
);

export default router;
