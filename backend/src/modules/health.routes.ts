import type { Animal, HealthRecord, HealthRecordType, ReminderType } from '@prisma/client';
import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, notFound } from '../lib/errors';
import { validate } from '../middleware/validate';
import { publishEvent } from '../lib/rabbitmq';
import { logActivity, removeActivitiesFor } from '../services/activity';
import { removeLinkedExpense, syncLinkedExpense } from '../services/linkedExpense';
import { z, id, date, optStr, optNum, pagination, pageArgs, pageMeta } from './common';

// Mounted at /api/animals/:animalId/health
const router = express.Router({ mergeParams: true });

const TYPES = ['CHECKUP', 'ILLNESS', 'INJURY', 'VACCINATION', 'DEWORMING', 'SURGERY', 'LAB_TEST', 'OTHER'] as const;
const body = z.object({
  type: z.enum(TYPES),
  title: z.string().trim().min(1).max(191),
  symptoms: optStr(5000),
  diagnosis: optStr(5000),
  treatment: optStr(5000),
  temperatureC: z.coerce.number().min(30).max(45).nullable().optional(),
  heartRateBpm: z.coerce.number().int().min(10).max(400).nullable().optional(),
  respiratoryRate: z.coerce.number().int().min(2).max(200).nullable().optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).nullable().optional(),
  vetName: optStr(120),
  cost: optNum,
  nextDueDate: date.nullable().optional(),
  recordedAt: date.default(() => new Date()),
});

/** The record's cost is a VET expense (MEDICINE for vaccines and dewormers) on the farm's books. */
function syncCost(record: HealthRecord, animal: Pick<Animal, 'id' | 'name' | 'ownerId'>, userId: number) {
  return syncLinkedExpense({
    sourceType: 'health_record',
    sourceId: record.id,
    ownerId: animal.ownerId,
    amount: record.cost == null ? null : Number(record.cost),
    category: record.type === 'VACCINATION' || record.type === 'DEWORMING' ? 'MEDICINE' : 'VET',
    description: `${record.title}: ${animal.name}`,
    spentAt: record.recordedAt,
    vendor: record.vetName,
    animalId: animal.id,
    userId,
  });
}

const reminderTypeFor = (t: HealthRecordType): ReminderType => (t === 'VACCINATION' ? 'VACCINATION' : t === 'DEWORMING' ? 'DEWORMING' : 'VET_VISIT');

/** A follow-up date on a health record becomes a reminder at 08:00 on that day. */
async function upsertFollowUpReminder(
  record: Pick<HealthRecord, 'id' | 'type' | 'title' | 'nextDueDate' | 'recordedAt'>,
  animal: Pick<Animal, 'id' | 'name'>,
  userId: number,
) {
  await prisma.reminder.deleteMany({ where: { refType: 'health_record', refId: record.id, status: 'PENDING' } });
  if (!record.nextDueDate) return;
  const dueAt = new Date(record.nextDueDate);
  dueAt.setUTCHours(8, 0, 0, 0);
  await prisma.reminder.create({
    data: {
      userId,
      animalId: animal.id,
      type: reminderTypeFor(record.type),
      title: `${record.title} due for ${animal.name}`,
      message: `Follow-up for ${record.type.toLowerCase().replace('_', ' ')} recorded on ${record.recordedAt.toISOString().slice(0, 10)}`,
      dueAt,
      refType: 'health_record',
      refId: record.id,
    },
  });
}

router.get(
  '/',
  validate({ query: pagination.extend({ type: z.enum(TYPES).optional() }) }),
  ah(async (req, res) => {
    const where = { animalId: req.animal.id, ...(req.query.type && { type: req.query.type }) };
    const [items, total] = await Promise.all([
      prisma.healthRecord.findMany({
        where,
        orderBy: { recordedAt: 'desc' },
        ...pageArgs(req.query),
        include: { medications: { select: { id: true, name: true, status: true } } },
      }),
      prisma.healthRecord.count({ where }),
    ]);
    res.json({ items, meta: pageMeta(req.query, total) });
  }),
);

router.get(
  '/:recordId',
  validate({ params: z.object({ animalId: id, recordId: id }) }),
  ah(async (req, res) => {
    const record = await prisma.healthRecord.findFirst({
      where: { id: req.params.recordId, animalId: req.animal.id },
      include: { medications: true },
    });
    if (!record) throw notFound('Health record');
    res.json({ record });
  }),
);

router.post(
  '/',
  validate({ body }),
  ah(async (req, res) => {
    const record = await prisma.healthRecord.create({ data: { ...req.body, animalId: req.animal.id, recordedBy: req.user.id } });
    await upsertFollowUpReminder(record, req.animal, req.user.id);
    await syncCost(record, req.animal, req.user.id);
    await logActivity({
      animalId: req.animal.id,
      userId: req.user.id,
      type: 'HEALTH',
      title: record.title,
      description: [record.diagnosis, record.temperatureC && `Temp ${record.temperatureC}°C`].filter(Boolean).join(' · ') || null,
      refType: 'health_record',
      refId: record.id,
      occurredAt: record.recordedAt,
      metadata: { type: record.type, severity: record.severity },
    });
    await publishEvent('health.recorded', { animalId: req.animal.id, userId: req.user.id, healthRecordId: record.id });
    res.status(201).json({ record });
  }),
);

router.patch(
  '/:recordId',
  validate({ params: z.object({ animalId: id, recordId: id }), body: body.partial() }),
  ah(async (req, res) => {
    const existing = await prisma.healthRecord.findFirst({ where: { id: req.params.recordId, animalId: req.animal.id } });
    if (!existing) throw notFound('Health record');
    const record = await prisma.healthRecord.update({ where: { id: existing.id }, data: req.body });
    if ('nextDueDate' in req.body) await upsertFollowUpReminder(record, req.animal, req.user.id);
    await syncCost(record, req.animal, req.user.id);
    // Keep the timeline entry in step with the edit.
    await prisma.activity.updateMany({
      where: { refType: 'health_record', refId: record.id },
      data: { title: record.title, occurredAt: record.recordedAt },
    });
    res.json({ record });
  }),
);

router.delete(
  '/:recordId',
  validate({ params: z.object({ animalId: id, recordId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.healthRecord.deleteMany({ where: { id: req.params.recordId, animalId: req.animal.id } });
    if (!count) throw notFound('Health record');
    await removeActivitiesFor('health_record', req.params.recordId);
    await prisma.reminder.deleteMany({ where: { refType: 'health_record', refId: req.params.recordId } });
    await removeLinkedExpense('health_record', req.params.recordId);
    res.status(204).end();
  }),
);

export default router;
export { upsertFollowUpReminder };
