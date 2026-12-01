import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, notFound } from '../lib/errors';
import { validate } from '../middleware/validate';
import { publishEvent } from '../lib/rabbitmq';
import { logActivity, removeActivitiesFor } from '../services/activity';
import { z, id, date, optStr, DAY } from './common';

// Mounted at /api/animals/:animalId/weights (loadAnimal already applied)
const router = express.Router({ mergeParams: true });

/** Keep animals.current_weight_kg in sync with the latest weigh-in. */
async function syncCurrentWeight(animalId: number) {
  const latest = await prisma.weightRecord.findFirst({ where: { animalId }, orderBy: { recordedAt: 'desc' } });
  await prisma.animal.update({ where: { id: animalId }, data: { currentWeightKg: latest?.weightKg ?? null } });
  return latest;
}

router.get(
  '/',
  validate({ query: z.object({ from: date.optional(), to: date.optional() }) }),
  ah(async (req, res) => {
    const items = await prisma.weightRecord.findMany({
      where: {
        animalId: req.animal.id,
        recordedAt: { ...(req.query.from && { gte: req.query.from }), ...(req.query.to && { lte: req.query.to }) },
      },
      orderBy: { recordedAt: 'asc' },
    });
    res.json({ items });
  }),
);

/**
 * Month-wise growth: last weight of each month, change vs previous month,
 * average daily gain (ADG). Months without a weigh-in are reported as gaps so
 * the chart can show them.
 */
router.get(
  '/growth',
  ah(async (req, res) => {
    const a = req.animal;
    const records = await prisma.weightRecord.findMany({ where: { animalId: a.id }, orderBy: { recordedAt: 'asc' } });
    if (!records.length) return res.json({ months: [], summary: null });

    const byMonth = new Map<string, { month: string; count: number; minKg: number; maxKg: number; records: typeof records }>();
    for (const r of records) {
      const key = r.recordedAt.toISOString().slice(0, 7); // YYYY-MM
      const m = byMonth.get(key) || { month: key, count: 0, minKg: Infinity, maxKg: -Infinity, records: [] };
      m.count += 1;
      m.minKg = Math.min(m.minKg, r.weightKg);
      m.maxKg = Math.max(m.maxKg, r.weightKg);
      m.records.push(r);
      byMonth.set(key, m);
    }

    // Fill every month between first and last record.
    const first = records[0].recordedAt;
    const last = records[records.length - 1].recordedAt;
    type MonthRow = { month: string; weightKg: number | null; minKg?: number; maxKg?: number; weighIns: number; changeKg: number | null; changePct: number | null; avgDailyGainKg: number | null };
    const months: MonthRow[] = [];
    let prev: (typeof records)[number] | null = null;
    for (let y = first.getUTCFullYear(), mo = first.getUTCMonth(); y < last.getUTCFullYear() || (y === last.getUTCFullYear() && mo <= last.getUTCMonth()); ) {
      const key = `${y}-${String(mo + 1).padStart(2, '0')}`;
      const m = byMonth.get(key);
      if (m) {
        const end = m.records[m.records.length - 1];
        const change = prev ? end.weightKg - prev.weightKg : null;
        const prevKg = prev ? prev.weightKg : 1;
        const days = prev ? Math.max(1, (end.recordedAt.getTime() - prev.recordedAt.getTime()) / DAY) : 1;
        months.push({
          month: key,
          weightKg: end.weightKg,
          minKg: m.minKg,
          maxKg: m.maxKg,
          weighIns: m.count,
          changeKg: change == null ? null : +change.toFixed(2),
          changePct: change == null ? null : +((change / prevKg) * 100).toFixed(1),
          avgDailyGainKg: change == null ? null : +(change / days).toFixed(3),
        });
        prev = end;
      } else {
        months.push({ month: key, weightKg: null, weighIns: 0, changeKg: null, changePct: null, avgDailyGainKg: null });
      }
      mo += 1;
      if (mo > 11) { mo = 0; y += 1; }
    }

    const start = records[0];
    const end = records[records.length - 1];
    const totalDays = Math.max(1, (end.recordedAt.getTime() - start.recordedAt.getTime()) / DAY);
    const gains = months.filter((m): m is MonthRow & { changeKg: number } => m.changeKg != null);
    res.json({
      months,
      summary: {
        startKg: start.weightKg,
        startDate: start.recordedAt,
        purchaseWeightKg: a.purchaseWeightKg,
        currentKg: end.weightKg,
        currentDate: end.recordedAt,
        totalGainKg: +(end.weightKg - start.weightKg).toFixed(2),
        avgDailyGainKg: +((end.weightKg - start.weightKg) / totalDays).toFixed(3),
        avgMonthlyGainKg: gains.length ? +(gains.reduce((s, m) => s + m.changeKg, 0) / gains.length).toFixed(2) : null,
        bestMonth: gains.length ? gains.reduce((b, m) => (m.changeKg > b.changeKg ? m : b)).month : null,
        weighIns: records.length,
      },
    });
  }),
);

const weightBody = z.object({
  weightKg: z.coerce.number().positive().max(5000),
  recordedAt: date.default(() => new Date()),
  method: z.enum(['SCALE', 'TAPE', 'ESTIMATE']).default('SCALE'),
  bodyConditionScore: z.coerce.number().min(1).max(9).nullable().optional(),
  note: optStr(500),
});

router.post(
  '/',
  validate({ body: weightBody }),
  ah(async (req, res) => {
    const a = req.animal;
    const previous = await prisma.weightRecord.findFirst({
      where: { animalId: a.id, recordedAt: { lt: req.body.recordedAt } },
      orderBy: { recordedAt: 'desc' },
    });
    const record = await prisma.weightRecord.create({ data: { ...req.body, animalId: a.id, recordedBy: req.user.id } });
    await syncCurrentWeight(a.id);

    const diff = previous ? record.weightKg - previous.weightKg : null;
    await logActivity({
      animalId: a.id,
      userId: req.user.id,
      type: 'WEIGHT',
      title: `Weighed ${record.weightKg} kg`,
      description: diff == null ? null : `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} kg since last weigh-in`,
      refType: 'weight_record',
      refId: record.id,
      occurredAt: record.recordedAt,
      metadata: { weightKg: record.weightKg, diffKg: diff },
    });
    // Async: worker checks for abnormal weight loss and raises an alert.
    await publishEvent('weight.recorded', { animalId: a.id, userId: req.user.id, weightRecordId: record.id });
    res.status(201).json({ record });
  }),
);

/** Correct a weigh-in (value, date, method, note). */
router.patch(
  '/:weightId',
  validate({
    params: z.object({ animalId: id, weightId: id }),
    // No defaults on edit: only the fields sent are changed.
    body: z.object({
      weightKg: z.coerce.number().positive().max(5000).optional(),
      recordedAt: date.optional(),
      method: z.enum(['SCALE', 'TAPE', 'ESTIMATE']).optional(),
      bodyConditionScore: z.coerce.number().min(1).max(9).nullable().optional(),
      note: optStr(500),
    }),
  }),
  ah(async (req, res) => {
    const existing = await prisma.weightRecord.findFirst({ where: { id: req.params.weightId, animalId: req.animal.id } });
    if (!existing) throw notFound('Weight record');
    const record = await prisma.weightRecord.update({ where: { id: existing.id }, data: req.body });
    await syncCurrentWeight(req.animal.id);
    await prisma.activity.updateMany({
      where: { refType: 'weight_record', refId: record.id },
      data: { title: `Weighed ${record.weightKg} kg`, occurredAt: record.recordedAt },
    });
    res.json({ record });
  }),
);

router.delete(
  '/:weightId',
  validate({ params: z.object({ animalId: id, weightId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.weightRecord.deleteMany({ where: { id: req.params.weightId, animalId: req.animal.id } });
    if (!count) throw notFound('Weight record');
    await removeActivitiesFor('weight_record', req.params.weightId);
    await syncCurrentWeight(req.animal.id);
    res.status(204).end();
  }),
);

export default router;
