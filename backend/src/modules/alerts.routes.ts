import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, notFound, badRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { ownerIdsWith, assertAnimalAccess, resolveHerd, type Actor } from '../services/access';
import { acceptRoutine, routineSuggestions } from '../services/routine';
import { z, id, date, optStr, pagination, pageArgs, pageMeta } from './common';

// Mounted at /api  (dashboard, cross-animal doses, notifications, reminders)
const router = express.Router();
const HOUR = 3600 * 1000;

// ---------- Dashboard ----------
router.get(
  '/dashboard',
  ah(async (req, res) => {
    const userId = req.user.id;
    // Own herd + herds shared with me.
    const herd = { in: await ownerIdsWith(req.user, 'view') };
    const now = new Date();
    const endOfWindow = new Date(now.getTime() + 24 * HOUR);
    const ownDose = { medication: { status: 'ACTIVE' as const, animal: { ownerId: herd, status: 'ACTIVE' as const } } };

    const weekStart = new Date(now);
    weekStart.setUTCHours(0, 0, 0, 0);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);

    const [bySpecies, byStatus, dueDoses, overdueDoses, unread, reminders, recent, pregnant, weekDoses] = await Promise.all([
      prisma.animal.groupBy({ by: ['species'], where: { ownerId: herd, status: 'ACTIVE' }, _count: true }),
      prisma.animal.groupBy({ by: ['status'], where: { ownerId: herd }, _count: true }),
      prisma.medicationDose.findMany({
        where: { ...ownDose, status: 'PENDING', scheduledAt: { gte: now, lte: endOfWindow } },
        orderBy: { scheduledAt: 'asc' },
        take: 20,
        include: { medication: { select: { id: true, name: true, dosage: true, animal: { select: { id: true, name: true, profilePhotoUrl: true } } } } },
      }),
      prisma.medicationDose.findMany({
        where: { ...ownDose, status: { in: ['PENDING', 'MISSED'] }, scheduledAt: { lt: now, gte: new Date(now.getTime() - 48 * HOUR) } },
        orderBy: { scheduledAt: 'asc' },
        take: 20,
        include: { medication: { select: { id: true, name: true, dosage: true, animal: { select: { id: true, name: true, profilePhotoUrl: true } } } } },
      }),
      prisma.notification.count({ where: { userId, readAt: null } }),
      prisma.reminder.findMany({
        where: { userId, status: { in: ['PENDING', 'SENT'] }, dueAt: { lte: new Date(now.getTime() + 7 * 24 * HOUR) } },
        orderBy: { dueAt: 'asc' },
        take: 10,
        include: { animal: { select: { id: true, name: true } } },
      }),
      prisma.activity.findMany({
        where: { animal: { ownerId: herd } },
        orderBy: { occurredAt: 'desc' },
        take: 10,
        include: { animal: { select: { id: true, name: true, profilePhotoUrl: true } } },
      }),
      prisma.reproductionRecord.findMany({
        where: {
          animal: { ownerId: herd, status: 'ACTIVE' },
          expectedDueDate: { gte: now, lte: new Date(now.getTime() + 30 * 24 * HOUR) },
          pregnancyResult: { not: 'NEGATIVE' },
        },
        orderBy: { expectedDueDate: 'asc' },
        include: { animal: { select: { id: true, name: true } } },
      }),
      prisma.medicationDose.findMany({
        where: { medication: { animal: { ownerId: herd } }, scheduledAt: { gte: weekStart, lte: now } },
        select: { scheduledAt: true, status: true },
      }),
    ]);

    // Dose adherence per day for the last 7 days (drives the stacked bar chart).
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart);
      d.setUTCDate(d.getUTCDate() + i);
      return { date: d.toISOString().slice(0, 10), taken: 0, skipped: 0, missed: 0, pending: 0 };
    });
    for (const dose of weekDoses) {
      const day = days.find((x) => x.date === dose.scheduledAt.toISOString().slice(0, 10));
      if (day) day[dose.status.toLowerCase() as 'taken' | 'skipped' | 'missed' | 'pending'] += 1;
    }
    const todays = days[days.length - 1];

    res.json({
      doseStats: {
        days,
        today: { ...todays, total: todays.taken + todays.skipped + todays.missed + todays.pending + dueDoses.filter((x) => x.scheduledAt.toISOString().slice(0, 10) === todays.date).length },
      },
      totals: {
        active: bySpecies.reduce((s, r) => s + r._count, 0),
        byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count])),
        bySpecies: Object.fromEntries(bySpecies.map((r) => [r.species, r._count])),
      },
      dueDoses,
      overdueDoses,
      unreadNotifications: unread,
      reminders,
      upcomingBirths: pregnant,
      recentActivity: recent,
    });
  }),
);

// ---------- Upcoming doses (used by the app to schedule local notifications) ----------
router.get(
  '/doses/upcoming',
  validate({ query: z.object({ hours: z.coerce.number().int().min(1).max(24 * 14).default(72) }) }),
  ah(async (req, res) => {
    const now = new Date();
    const herd = { in: await ownerIdsWith(req.user, 'view') };
    const items = await prisma.medicationDose.findMany({
      where: {
        status: 'PENDING',
        scheduledAt: { gte: now, lte: new Date(now.getTime() + req.query.hours * HOUR) },
        medication: { status: 'ACTIVE', alertsEnabled: true, animal: { ownerId: herd, status: 'ACTIVE' } },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 200,
      include: { medication: { select: { id: true, name: true, dosage: true, route: true, animal: { select: { id: true, name: true } } } } },
    });
    res.json({ items });
  }),
);

// ---------- Notifications ----------
router.get(
  '/notifications',
  validate({ query: pagination.extend({ unread: z.enum(['true', 'false']).optional() }) }),
  ah(async (req, res) => {
    const where = { userId: req.user.id, ...(req.query.unread === 'true' && { readAt: null }) };
    const [items, total, unread] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(req.query),
        include: { animal: { select: { id: true, name: true } } },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId: req.user.id, readAt: null } }),
    ]);
    res.json({ items, unread, meta: pageMeta(req.query, total) });
  }),
);

router.post(
  '/notifications/read-all',
  ah(async (req, res) => {
    await prisma.notification.updateMany({ where: { userId: req.user.id, readAt: null }, data: { readAt: new Date() } });
    res.status(204).end();
  }),
);

router.post(
  '/notifications/:notificationId/read',
  validate({ params: z.object({ notificationId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.notification.updateMany({
      where: { id: req.params.notificationId, userId: req.user.id },
      data: { readAt: new Date() },
    });
    if (!count) throw notFound('Notification');
    res.status(204).end();
  }),
);

// ---------- Reminders ----------
const reminderBody = z.object({
  animalId: id.nullable().optional(),
  type: z.enum(['VACCINATION', 'DEWORMING', 'WEIGH_IN', 'VET_VISIT', 'PREGNANCY_DUE', 'HEAT_CHECK', 'CUSTOM']).default('CUSTOM'),
  title: z.string().trim().min(1).max(191),
  message: optStr(500),
  dueAt: date,
  repeatDays: z.coerce.number().int().min(1).max(365).nullable().optional(),
});

async function assertAnimal(user: Actor, animalId?: number | null) {
  if (!animalId) return;
  try {
    await assertAnimalAccess(user, animalId, 'view');
  } catch {
    throw badRequest('animalId does not reference an animal you can access');
  }
}

router.get(
  '/reminders',
  validate({
    query: z.object({
      status: z.enum(['PENDING', 'SENT', 'DONE', 'DISMISSED', 'OPEN']).default('OPEN'),
      animalId: id.optional(),
    }),
  }),
  ah(async (req, res) => {
    const { status, animalId } = req.query;
    const items = await prisma.reminder.findMany({
      where: {
        userId: req.user.id,
        ...(animalId && { animalId }),
        status: status === 'OPEN' ? { in: ['PENDING', 'SENT'] } : status,
      },
      orderBy: { dueAt: 'asc' },
      include: { animal: { select: { id: true, name: true } } },
    });
    res.json({ items });
  }),
);

router.post(
  '/reminders',
  validate({ body: reminderBody }),
  ah(async (req, res) => {
    await assertAnimal(req.user, req.body.animalId);
    const reminder = await prisma.reminder.create({ data: { ...req.body, userId: req.user.id } });
    res.status(201).json({ reminder });
  }),
);

router.patch(
  '/reminders/:reminderId',
  validate({
    params: z.object({ reminderId: id }),
    body: reminderBody.partial().extend({ status: z.enum(['PENDING', 'DONE', 'DISMISSED']).optional() }),
  }),
  ah(async (req, res) => {
    const existing = await prisma.reminder.findFirst({ where: { id: req.params.reminderId, userId: req.user.id } });
    if (!existing) throw notFound('Reminder');
    await assertAnimal(req.user, req.body.animalId);
    // "Done" on a repeating reminder before it rang = done for this time: move it to the next occurrence.
    if (req.body.status === 'DONE' && existing.status === 'PENDING' && existing.repeatDays) {
      const step = existing.repeatDays * 24 * HOUR;
      let next = existing.dueAt.getTime() + step;
      while (next <= Date.now()) next += step;
      const reminder = await prisma.reminder.update({ where: { id: existing.id }, data: { ...req.body, status: 'PENDING', dueAt: new Date(next) } });
      return void res.json({ reminder, rolledOver: true });
    }
    const reminder = await prisma.reminder.update({ where: { id: existing.id }, data: req.body });
    res.json({ reminder });
  }),
);

router.delete(
  '/reminders/:reminderId',
  validate({ params: z.object({ reminderId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.reminder.deleteMany({ where: { id: req.params.reminderId, userId: req.user.id } });
    if (!count) throw notFound('Reminder');
    res.status(204).end();
  }),
);

/**
 * Smart daily routine: alarm times worked out from the animals, flocks,
 * sunrise/sunset and the heat or cold forecast (refined by the AI expert and
 * the farm's knowledge base when AI is configured).
 * ?ownerId= another farm you belong to, ?tz= the phone's timezone (used when
 * the farm has no location), ?ai=false for the rule-based plan only.
 */
router.get(
  '/reminders/suggestions',
  validate({ query: z.object({ ownerId: id.optional(), tz: z.string().max(64).optional(), ai: z.enum(['true', 'false']).optional() }) }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId ?? null, 'view');
    const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: { language: true } });
    res.json(await routineSuggestions({ userId: req.user.id, ownerId, deviceTz: req.query.tz, useAi: req.query.ai !== 'false', language: me?.language }));
  }),
);

/** Turn suggestions into daily (or weekly) alarms; accepting a key again moves its alarm. */
router.post(
  '/reminders/suggestions/accept',
  validate({
    body: z.object({
      timezone: z.string().max(64),
      items: z
        .array(
          z.object({
            key: z.string().trim().regex(/^[a-z0-9-]{1,60}$/),
            title: z.string().trim().min(1).max(191),
            message: z.string().trim().max(500).optional().default(''),
            time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
            repeatDays: z.union([z.literal(1), z.literal(7)]).default(1),
          }),
        )
        .min(1)
        .max(15),
    }),
  }),
  ah(async (req, res) => {
    const items = await acceptRoutine(req.user.id, req.body.timezone, req.body.items);
    res.status(201).json({ items });
  }),
);

export default router;
