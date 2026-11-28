const express = require('express');
const { prisma } = require('../lib/prisma');
const { ah, notFound, badRequest } = require('../lib/errors');
const { validate } = require('../middleware/validate');
const { logActivity, removeActivitiesFor } = require('../services/activity');
const { z, id, date, optStr, DAY } = require('./common');

// Mounted at /api/animals/:animalId/reproduction  (gynecology / breeding records)
const router = express.Router({ mergeParams: true });

/** Average gestation length in days (used to estimate the due date). */
const GESTATION_DAYS = {
  COW: 283, BUFFALO: 310, GOAT: 150, SHEEP: 147, CAMEL: 390, HORSE: 340,
  DONKEY: 365, DOG: 63, CAT: 65, RABBIT: 31,
};
/** Typical estrous cycle length in days (used for the heat re-check reminder). */
const CYCLE_DAYS = { COW: 21, BUFFALO: 21, GOAT: 21, SHEEP: 17, CAMEL: 28, HORSE: 21, DONKEY: 23 };

const EVENTS = ['HEAT', 'INSEMINATION', 'NATURAL_MATING', 'PREGNANCY_CHECK', 'BIRTH', 'ABORTION', 'DRY_OFF', 'OTHER'];
const body = z.object({
  eventType: z.enum(EVENTS),
  eventDate: date.default(() => new Date()),
  sireInfo: optStr(191),
  pregnancyResult: z.enum(['POSITIVE', 'NEGATIVE', 'UNCERTAIN']).nullable().optional(),
  expectedDueDate: date.nullable().optional(),
  offspringCount: z.coerce.number().int().min(0).max(20).nullable().optional(),
  complications: optStr(5000),
  notes: optStr(5000),
});

const at8 = (d) => { const x = new Date(d); x.setUTCHours(8, 0, 0, 0); return x; };

async function createFollowUps(record, animal, userId) {
  const reminders = [];
  const gestation = GESTATION_DAYS[animal.species];
  const cycle = CYCLE_DAYS[animal.species];
  if (['INSEMINATION', 'NATURAL_MATING'].includes(record.eventType)) {
    if (cycle) {
      reminders.push({
        type: 'HEAT_CHECK',
        title: `Heat re-check for ${animal.name}`,
        message: 'Watch for return to heat. No heat suggests possible pregnancy.',
        dueAt: at8(new Date(record.eventDate.getTime() + cycle * DAY)),
      });
    }
    reminders.push({
      type: 'VET_VISIT',
      title: `Pregnancy check for ${animal.name}`,
      message: 'Schedule pregnancy diagnosis (ultrasound / palpation).',
      dueAt: at8(new Date(record.eventDate.getTime() + (gestation && gestation < 100 ? 25 : 35) * DAY)),
    });
  }
  if (record.expectedDueDate && record.pregnancyResult !== 'NEGATIVE') {
    reminders.push({
      type: 'PREGNANCY_DUE',
      title: `${animal.name} is due in 7 days`,
      message: 'Prepare a clean birthing area and monitor closely.',
      dueAt: at8(new Date(record.expectedDueDate.getTime() - 7 * DAY)),
    });
  }
  const future = reminders.filter((r) => r.dueAt > new Date());
  if (future.length) {
    await prisma.reminder.createMany({
      data: future.map((r) => ({ ...r, userId, animalId: animal.id, refType: 'reproduction_record', refId: record.id })),
    });
  }
}

router.get(
  '/',
  ah(async (req, res) => {
    const items = await prisma.reproductionRecord.findMany({ where: { animalId: req.animal.id }, orderBy: { eventDate: 'desc' } });
    // Current reproductive status derived from the latest relevant events.
    const lastService = items.find((r) => ['INSEMINATION', 'NATURAL_MATING'].includes(r.eventType));
    const lastCheck = items.find((r) => r.eventType === 'PREGNANCY_CHECK');
    const lastBirth = items.find((r) => r.eventType === 'BIRTH');
    let status = 'OPEN';
    let expectedDueDate = null;
    if (lastService && (!lastBirth || lastService.eventDate > lastBirth.eventDate)) {
      status = 'SERVED';
      expectedDueDate = lastService.expectedDueDate;
      if (lastCheck && lastCheck.eventDate >= lastService.eventDate) {
        status = lastCheck.pregnancyResult === 'POSITIVE' ? 'PREGNANT' : lastCheck.pregnancyResult === 'NEGATIVE' ? 'OPEN' : 'SERVED';
        expectedDueDate = lastCheck.expectedDueDate || expectedDueDate;
      }
    }
    const births = items.filter((r) => r.eventType === 'BIRTH');
    res.json({
      items,
      summary: {
        status,
        expectedDueDate: status === 'OPEN' ? null : expectedDueDate,
        daysToDue: expectedDueDate && status !== 'OPEN' ? Math.ceil((expectedDueDate - new Date()) / DAY) : null,
        totalBirths: births.length,
        totalOffspring: births.reduce((s, b) => s + (b.offspringCount || 0), 0),
        lastBirthDate: lastBirth?.eventDate || null,
        gestationDays: GESTATION_DAYS[req.animal.species] || null,
      },
    });
  }),
);

router.post(
  '/',
  validate({ body }),
  ah(async (req, res) => {
    const a = req.animal;
    if (a.gender === 'MALE' && !['OTHER'].includes(req.body.eventType)) {
      throw badRequest('Reproduction events can only be recorded for female animals');
    }
    const data = { ...req.body };
    if (!data.expectedDueDate && ['INSEMINATION', 'NATURAL_MATING'].includes(data.eventType) && GESTATION_DAYS[a.species]) {
      data.expectedDueDate = new Date(data.eventDate.getTime() + GESTATION_DAYS[a.species] * DAY);
    }
    const record = await prisma.reproductionRecord.create({ data: { ...data, animalId: a.id, recordedBy: req.user.id } });

    // Close pending reproduction reminders that this event supersedes.
    if (['PREGNANCY_CHECK', 'BIRTH', 'ABORTION'].includes(record.eventType)) {
      await prisma.reminder.updateMany({
        where: {
          animalId: a.id,
          status: 'PENDING',
          type: { in: record.eventType === 'PREGNANCY_CHECK' ? ['HEAT_CHECK', 'VET_VISIT'] : ['HEAT_CHECK', 'VET_VISIT', 'PREGNANCY_DUE'] },
          refType: 'reproduction_record',
        },
        data: { status: 'DONE' },
      });
    }
    await createFollowUps(record, a, req.user.id);

    const label = record.eventType.replace('_', ' ').toLowerCase();
    await logActivity({
      animalId: a.id,
      userId: req.user.id,
      type: record.eventType === 'BIRTH' ? 'BIRTH' : 'REPRODUCTION',
      title: record.eventType === 'BIRTH'
        ? `Gave birth${record.offspringCount ? ` to ${record.offspringCount}` : ''}`
        : `${label.charAt(0).toUpperCase()}${label.slice(1)}${record.pregnancyResult ? `: ${record.pregnancyResult.toLowerCase()}` : ''}`,
      description: [
        record.sireInfo && `Sire: ${record.sireInfo}`,
        record.expectedDueDate && `Expected due ${record.expectedDueDate.toISOString().slice(0, 10)}`,
      ].filter(Boolean).join(' · ') || null,
      refType: 'reproduction_record',
      refId: record.id,
      occurredAt: record.eventDate,
    });
    res.status(201).json({ record });
  }),
);

router.delete(
  '/:recordId',
  validate({ params: z.object({ animalId: id, recordId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.reproductionRecord.deleteMany({ where: { id: req.params.recordId, animalId: req.animal.id } });
    if (!count) throw notFound('Reproduction record');
    await removeActivitiesFor('reproduction_record', req.params.recordId);
    await prisma.reminder.deleteMany({ where: { refType: 'reproduction_record', refId: req.params.recordId, status: 'PENDING' } });
    res.status(204).end();
  }),
);

module.exports = router;
module.exports.GESTATION_DAYS = GESTATION_DAYS;
