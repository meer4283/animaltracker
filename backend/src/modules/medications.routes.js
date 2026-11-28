const express = require('express');
const { prisma } = require('../lib/prisma');
const { ah, notFound, badRequest } = require('../lib/errors');
const { validate } = require('../middleware/validate');
const { logActivity, removeActivitiesFor } = require('../services/activity');
const { generateDoses, regenerateFutureDoses } = require('../services/doseSchedule');
const { z, id, date, optStr } = require('./common');

// Mounted at /api/animals/:animalId/medications
const router = express.Router({ mergeParams: true });

const ROUTES = ['ORAL', 'INJECTION_IM', 'INJECTION_IV', 'INJECTION_SC', 'TOPICAL', 'POUR_ON', 'INTRAMAMMARY', 'OTHER'];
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
});
const createBody = base.refine((b) => !b.endAt || b.endAt > b.startAt, { message: 'endAt must be after startAt', path: ['endAt'] });
const updateBody = base.partial().extend({ status: z.enum(['ACTIVE', 'COMPLETED', 'STOPPED']).optional() });
const params = z.object({ animalId: id, medicationId: id });

async function findMed(req) {
  const med = await prisma.medication.findFirst({ where: { id: req.params.medicationId, animalId: req.animal.id } });
  if (!med) throw notFound('Medication');
  return med;
}

function adherence(doses) {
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
            ? new Date(lastDose.givenAt.getTime() + m.withdrawalDays * 86400000)
            : null;
        return {
          ...m,
          nextDose: doses.find((d) => d.status === 'PENDING' && d.scheduledAt >= new Date(now - 6 * 3600000)) || null,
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
    res.json({ medication: med, doses, stats: adherence(doses) });
  }),
);

router.post(
  '/',
  validate({ body: createBody }),
  ah(async (req, res) => {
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
    const doses = await prisma.medicationDose.findMany({ where: { medicationId: med.id }, orderBy: { scheduledAt: 'asc' } });
    res.status(201).json({ medication: med, doses });
  }),
);

router.patch(
  '/:medicationId',
  validate({ params, body: updateBody }),
  ah(async (req, res) => {
    const before = await findMed(req);
    const med = await prisma.medication.update({ where: { id: before.id }, data: req.body });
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
    res.json({ dose: updated });
  }),
);

module.exports = router;
