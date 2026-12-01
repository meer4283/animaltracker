import type { DoseStatus, Medication, MedicationDose } from '@prisma/client';
import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, notFound, badRequest, type ValidatedRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { logActivity, removeActivitiesFor } from '../services/activity';
import { generateDoses, regenerateFutureDoses } from '../services/doseSchedule';
import { z, id, date, optStr, optNum } from './common';
import { removeLinkedExpense, syncLinkedExpense } from '../services/linkedExpense';
import * as inv from '../services/inventory';

// Mounted at /api/animals/:animalId/medications
const router = express.Router({ mergeParams: true });

const ROUTES = ['ORAL', 'INJECTION_IM', 'INJECTION_IV', 'INJECTION_SC', 'TOPICAL', 'POUR_ON', 'INTRAMAMMARY', 'OTHER'] as const;
const base = z.object({
  name: z.string().trim().min(1).max(191),
  dosage: z.string().trim().min(1).max(64),
  route: z.enum(ROUTES).default('ORAL'),
  purpose: optStr(255),
  intervalHours: z.coerce.number().int().min(1).max(24 * 90),
  startAt: date.default(() => new Date()),
  endAt: date.nullable().optional(),
  totalDoses: z.coerce.number().int().min(1).max(500).nullable().optional(),
  withdrawalDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
  prescribedBy: optStr(120),
  instructions: optStr(5000),
  alertsEnabled: z.boolean().default(true),
  healthRecordId: id.nullable().optional(),
  // Take each given dose from farm stock (e.g. 5 ml from the Ceftiofur bottle).
  inventoryItemId: id.nullable().optional(),
  doseAmount: z.coerce.number().positive().max(1e6).nullable().optional(),
  /** What the course cost. Ignored for expenses when taken from stock (already paid at purchase). */
  cost: optNum,
});
const createBody = base.refine((b) => !b.endAt || b.endAt > b.startAt, { message: 'endAt must be after startAt', path: ['endAt'] });
const updateBody = base.partial().extend({ status: z.enum(['ACTIVE', 'COMPLETED', 'STOPPED']).optional() });
const params = z.object({ animalId: id, medicationId: id });

/** The stock item must belong to the same herd as the animal. */
async function assertStockItem(req: { animal: { ownerId: number }; body: { inventoryItemId?: number | null; doseAmount?: unknown } }) {
  const itemId = req.body.inventoryItemId;
  if (!itemId) return;
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, ownerId: req.animal.ownerId, archived: false } });
  if (!item) throw badRequest('That stock item is not in this farm');
  if (!req.body.doseAmount) throw badRequest(`Enter the amount per dose (in ${item.unit})`);
}

/** Keep stock in sync with a dose: deduct when given, put back when undone. */
async function syncDoseStock(med: Medication, dose: MedicationDose, status: DoseStatus, userId: number) {
  const itemId = med.inventoryItemId;
  if (!itemId || !med.doseAmount) return null;
  const existing = await prisma.stockMovement.findMany({ where: { refType: 'medication_dose', refId: dose.id } });
  if (status === 'TAKEN' && !existing.length) {
    // A dose that was given is given: allow stock to go negative and warn instead of blocking.
    const r = await prisma.$transaction((tx) =>
      inv.useStock(tx, itemId, {
        lines: [{ animalId: med.animalId, quantity: inv.num(med.doseAmount) }],
        occurredAt: dose.givenAt || new Date(),
        note: `${med.name} dose`,
        userId,
        allowNegative: true,
        refType: 'medication_dose',
        refId: dose.id,
      }),
    );
    await inv.checkLowStock(r.item);
    return r.item;
  }
  if (status !== 'TAKEN' && existing.length) {
    return prisma.$transaction((tx) => inv.reverseMovements(tx, existing));
  }
  return null;
}

/** A bought-in course is a MEDICINE expense; medicine taken from stock was paid for at purchase. */
function syncCost(med: Medication, animal: { id: number; name: string; ownerId: number }, userId: number) {
  return syncLinkedExpense({
    sourceType: 'medication',
    sourceId: med.id,
    ownerId: animal.ownerId,
    amount: med.inventoryItemId || med.cost == null ? null : Number(med.cost),
    category: 'MEDICINE',
    description: `${med.name}: ${animal.name}`,
    spentAt: med.startAt,
    vendor: med.prescribedBy,
    animalId: animal.id,
    userId,
  });
}

async function findMed(req: ValidatedRequest) {
  const med = await prisma.medication.findFirst({ where: { id: req.params.medicationId, animalId: req.animal.id } });
  if (!med) throw notFound('Medication');
  return med;
}

function adherence(doses: Pick<MedicationDose, 'scheduledAt' | 'status'>[]) {
  const due = doses.filter((d) => d.scheduledAt <= new Date());
  const taken = due.filter((d) => d.status === 'TAKEN').length;
  return {
    total: doses.length,
    taken,
    skipped: due.filter((d) => d.status === 'SKIPPED').length,
    missed: due.filter((d) => d.status === 'MISSED').length,
    remaining: doses.filter((d) => d.status === 'PENDING').length,
    adherencePct: due.length ? Math.round((taken / due.length) * 100) : null,
  };
}

router.get(
  '/',
  validate({ query: z.object({ status: z.enum(['ACTIVE', 'COMPLETED', 'STOPPED', 'ALL']).default('ALL') }) }),
  ah(async (req, res) => {
    const meds = await prisma.medication.findMany({
      where: { animalId: req.animal.id, ...(req.query.status !== 'ALL' && { status: req.query.status }) },
      orderBy: [{ status: 'asc' }, { startAt: 'desc' }],
      include: { doses: { orderBy: { scheduledAt: 'asc' } } },
    });
    const now = new Date();
    res.json({
      items: meds.map(({ doses, ...m }) => {
        const lastDose = [...doses].reverse().find((d) => d.status === 'TAKEN');
        const withdrawalEndsAt =
          m.withdrawalDays != null && lastDose
            ? new Date((lastDose.givenAt ?? lastDose.scheduledAt).getTime() + m.withdrawalDays * 86400000)
            : null;
        return {
          ...m,
          nextDose: doses.find((d) => d.status === 'PENDING' && d.scheduledAt >= new Date(now.getTime() - 6 * 3600000)) || null,
          stats: adherence(doses),
          withdrawalEndsAt,
          inWithdrawal: withdrawalEndsAt ? withdrawalEndsAt > now : false,
        };
      }),
    });
  }),
);

router.get(
  '/:medicationId',
  validate({ params }),
  ah(async (req, res) => {
    const med = await findMed(req);
    const doses = await prisma.medicationDose.findMany({
      where: { medicationId: med.id },
      orderBy: { scheduledAt: 'asc' },
      include: { giver: { select: { id: true, name: true } } },
    });
    const stockItem = med.inventoryItemId
      ? await prisma.inventoryItem.findUnique({ where: { id: med.inventoryItemId }, select: { id: true, name: true, unit: true, quantity: true, packLabel: true, packSize: true } })
      : null;
    const remaining = doses.filter((d) => d.status === 'PENDING').length;
    res.json({
      medication: med,
      doses,
      stats: adherence(doses),
      stock: stockItem
        ? {
          ...stockItem,
          quantity: inv.num(stockItem.quantity),
          doseAmount: inv.num(med.doseAmount),
          neededForCourse: inv.r3(remaining * inv.num(med.doseAmount)),
          enough: inv.num(stockItem.quantity) >= remaining * inv.num(med.doseAmount),
        }
        : null,
    });
  }),
);

router.post(
  '/',
  validate({ body: createBody }),
  ah(async (req, res) => {
    await assertStockItem(req);
    if (req.body.healthRecordId) {
      const hr = await prisma.healthRecord.findFirst({ where: { id: req.body.healthRecordId, animalId: req.animal.id } });
      if (!hr) throw badRequest('healthRecordId does not belong to this animal');
    }
    const med = await prisma.$transaction(async (tx) => {
      const m = await tx.medication.create({ data: { ...req.body, animalId: req.animal.id, createdBy: req.user.id } });
      await generateDoses(m, tx);
      await logActivity(
        {
          animalId: req.animal.id,
          userId: req.user.id,
          type: 'MEDICATION',
          title: `Started ${m.name} (${m.dosage})`,
          description: `Every ${m.intervalHours}h${m.totalDoses ? ` × ${m.totalDoses} doses` : ''}${m.purpose ? ` · ${m.purpose}` : ''}`,
          refType: 'medication',
          refId: m.id,
          occurredAt: m.startAt,
        },
        tx,
      );
      return m;
    });
    await syncCost(med, req.animal, req.user.id);
    const doses = await prisma.medicationDose.findMany({ where: { medicationId: med.id }, orderBy: { scheduledAt: 'asc' } });
    res.status(201).json({ medication: med, doses });
  }),
);

router.patch(
  '/:medicationId',
  validate({ params, body: updateBody }),
  ah(async (req, res) => {
    const before = await findMed(req);
    if (req.body.inventoryItemId) await assertStockItem({ ...req, body: { doseAmount: before.doseAmount, ...req.body } });
    const med = await prisma.medication.update({ where: { id: before.id }, data: req.body });
    await syncCost(med, req.animal, req.user.id);
    if (['name', 'dosage', 'startAt'].some((k) => k in req.body)) {
      await prisma.activity.updateMany({
        where: { refType: 'medication', refId: med.id, title: { startsWith: 'Started' } },
        data: { title: `Started ${med.name} (${med.dosage})`, occurredAt: med.startAt },
      });
    }
    const scheduleChanged = ['intervalHours', 'startAt', 'endAt', 'totalDoses'].some((k) => k in req.body);
    if (med.status !== 'ACTIVE') {
      await prisma.medicationDose.deleteMany({ where: { medicationId: med.id, status: 'PENDING', scheduledAt: { gte: new Date() } } });
      if (before.status === 'ACTIVE') {
        await logActivity({
          animalId: req.animal.id,
          userId: req.user.id,
          type: 'MEDICATION',
          title: `${med.status === 'STOPPED' ? 'Stopped' : 'Completed'} ${med.name}`,
          refType: 'medication',
          refId: med.id,
        });
      }
    } else if (scheduleChanged || before.status !== 'ACTIVE') {
      await regenerateFutureDoses(med);
    }
    res.json({ medication: med });
  }),
);

router.delete(
  '/:medicationId',
  validate({ params }),
  ah(async (req, res) => {
    const med = await findMed(req);
    await prisma.medication.delete({ where: { id: med.id } });
    await removeActivitiesFor('medication', med.id);
    await removeLinkedExpense('medication', med.id);
    res.status(204).end();
  }),
);

/** Mark a dose as given / skipped (or undo back to pending). */
router.patch(
  '/:medicationId/doses/:doseId',
  validate({
    params: params.extend({ doseId: id }),
    body: z.object({
      status: z.enum(['TAKEN', 'SKIPPED', 'PENDING']),
      givenAt: date.optional(),
      notes: optStr(500),
    }),
  }),
  ah(async (req, res) => {
    const med = await findMed(req);
    const dose = await prisma.medicationDose.findFirst({ where: { id: req.params.doseId, medicationId: med.id } });
    if (!dose) throw notFound('Dose');
    const { status, notes } = req.body;
    const updated = await prisma.medicationDose.update({
      where: { id: dose.id },
      data: {
        status,
        notes: notes ?? dose.notes,
        givenAt: status === 'TAKEN' ? req.body.givenAt || new Date() : null,
        givenBy: status === 'TAKEN' ? req.user.id : null,
      },
    });
    const stockItem = await syncDoseStock(med, updated, status, req.user.id);
    await removeActivitiesFor('medication_dose', dose.id);
    if (status !== 'PENDING') {
      await logActivity({
        animalId: req.animal.id,
        userId: req.user.id,
        type: 'DOSE',
        title: `${status === 'TAKEN' ? 'Gave' : 'Skipped'} ${med.name} ${med.dosage}`,
        description: notes || null,
        refType: 'medication_dose',
        refId: dose.id,
        occurredAt: updated.givenAt || new Date(),
      });
    }
    // Auto-complete the course when nothing is left pending.
    const pending = await prisma.medicationDose.count({ where: { medicationId: med.id, status: 'PENDING' } });
    if (!pending && med.status === 'ACTIVE' && (med.totalDoses || med.endAt)) {
      await prisma.medication.update({ where: { id: med.id }, data: { status: 'COMPLETED' } });
    }
    res.json({
      dose: updated,
      ...(stockItem && { stock: { itemId: stockItem.id, name: stockItem.name, quantity: inv.num(stockItem.quantity), unit: stockItem.unit } }),
    });
  }),
);

export default router;
