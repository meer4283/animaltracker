import type { Animal, ReminderType, ReproductionRecord, Species } from '@prisma/client';
import { Prisma } from '@prisma/client';
import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, notFound, badRequest, conflict } from '../lib/errors';
import { validate } from '../middleware/validate';
import { logActivity, removeActivitiesFor } from '../services/activity';
import { z, id, date, optStr, DAY } from './common';

// Mounted at /api/animals/:animalId/reproduction  (gynecology / breeding records)
const router = express.Router({ mergeParams: true });

/** Average gestation length in days (used to estimate the due date). */
const GESTATION_DAYS: Partial<Record<Species, number>> = {
  COW: 283, BUFFALO: 310, GOAT: 150, SHEEP: 147, CAMEL: 390, HORSE: 340,
  DONKEY: 365, DOG: 63, CAT: 65, RABBIT: 31,
};
/** Typical estrous cycle length in days (used for the heat re-check reminder). */
const CYCLE_DAYS: Partial<Record<Species, number>> = { COW: 21, BUFFALO: 21, GOAT: 21, SHEEP: 17, CAMEL: 28, HORSE: 21, DONKEY: 23 };

const EVENTS = ['HEAT', 'INSEMINATION', 'NATURAL_MATING', 'PREGNANCY_CHECK', 'BIRTH', 'ABORTION', 'DRY_OFF', 'OTHER'] as const;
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

/** Newborns registered as animals of their own when a BIRTH is recorded. */
const offspringSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(120),
      tagNumber: optStr(64),
      gender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']).default('UNKNOWN'),
      weightKg: z.coerce.number().positive().max(500).nullable().optional(),
      color: optStr(64),
    }),
  )
  .max(20)
  .optional();
const createBody = body.extend({ offspring: offspringSchema, sireId: id.nullable().optional() });

const label = (r: Pick<ReproductionRecord, 'eventType' | 'offspringCount' | 'pregnancyResult'>) => {
  if (r.eventType === 'BIRTH') return `Gave birth${r.offspringCount ? ` to ${r.offspringCount}` : ''}`;
  const l = r.eventType.replace('_', ' ').toLowerCase();
  return `${l.charAt(0).toUpperCase()}${l.slice(1)}${r.pregnancyResult ? `: ${r.pregnancyResult.toLowerCase()}` : ''}`;
};

const at8 = (d: Date) => { const x = new Date(d); x.setUTCHours(8, 0, 0, 0); return x; };

async function createFollowUps(record: ReproductionRecord, animal: Pick<Animal, 'id' | 'name' | 'species'>, userId: number) {
  const reminders: { type: ReminderType; title: string; message: string; dueAt: Date }[] = [];
  const gestation = GESTATION_DAYS[animal.species];
  const cycle = CYCLE_DAYS[animal.species];
  if (record.eventType === 'INSEMINATION' || record.eventType === 'NATURAL_MATING') {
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
        daysToDue: expectedDueDate && status !== 'OPEN' ? Math.ceil((new Date(expectedDueDate).getTime() - Date.now()) / DAY) : null,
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
  validate({ body: createBody }),
  ah(async (req, res) => {
    const a = req.animal;
    if (a.gender === 'MALE' && !['OTHER'].includes(req.body.eventType)) {
      throw badRequest('Reproduction events can only be recorded for female animals');
    }
    const { offspring = [], sireId, ...data } = req.body;
    if (offspring.length && data.eventType !== 'BIRTH') throw badRequest('Newborns can only be added to a birth');
    if (sireId) {
      const sire = await prisma.animal.findFirst({ where: { id: sireId, ownerId: a.ownerId } });
      if (!sire) throw badRequest('The sire must be an animal on the same farm');
    }
    if (data.eventType === 'BIRTH') data.offspringCount = Math.max(data.offspringCount ?? 0, offspring.length) || null;
    if (!data.expectedDueDate && ['INSEMINATION', 'NATURAL_MATING'].includes(data.eventType) && GESTATION_DAYS[a.species]) {
      data.expectedDueDate = new Date(data.eventDate.getTime() + (GESTATION_DAYS[a.species] as number) * DAY);
    }
    // The birth and its newborns are saved together (a duplicate tag rolls everything back).
    const { record, kids } = await prisma
      .$transaction(async (tx) => {
        const record = await tx.reproductionRecord.create({ data: { ...data, animalId: a.id, recordedBy: req.user.id } });
        const kids = [];
        for (const o of offspring) {
          const kid = await tx.animal.create({
            data: {
              ownerId: a.ownerId,
              name: o.name,
              tagNumber: o.tagNumber || null,
              species: a.species,
              breed: a.breed,
              gender: o.gender,
              color: o.color || null,
              dateOfBirth: record.eventDate,
              acquisitionType: 'BORN_ON_FARM',
              damId: a.id,
              sireId: sireId ?? null,
              currentWeightKg: o.weightKg ?? null,
              notes: record.sireInfo ? `Sire: ${record.sireInfo}` : null,
            },
          });
          if (o.weightKg) {
            await tx.weightRecord.create({
              data: { animalId: kid.id, weightKg: o.weightKg, recordedAt: record.eventDate, method: 'SCALE', note: 'Birth weight', recordedBy: req.user.id },
            });
          }
          await logActivity(
            {
              animalId: kid.id,
              userId: req.user.id,
              type: 'BIRTH',
              title: `Born to ${a.name}`,
              description: [o.weightKg && `Birth weight ${o.weightKg} kg`, record.sireInfo && `Sire: ${record.sireInfo}`].filter(Boolean).join(' · ') || null,
              refType: 'reproduction_record',
              refId: record.id,
              occurredAt: record.eventDate,
            },
            tx,
          );
          kids.push(kid);
        }
        return { record, kids };
      })
      .catch((err) => {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw conflict('A newborn uses a tag number that another animal already has');
        }
        throw err;
      });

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

    await logActivity({
      animalId: a.id,
      userId: req.user.id,
      type: record.eventType === 'BIRTH' ? 'BIRTH' : 'REPRODUCTION',
      title: label(record),
      description: [
        kids.length && `Newborns: ${kids.map((k) => k.name).join(', ')}`,
        record.sireInfo && `Sire: ${record.sireInfo}`,
        record.expectedDueDate && `Expected due ${record.expectedDueDate.toISOString().slice(0, 10)}`,
      ].filter(Boolean).join(' · ') || null,
      refType: 'reproduction_record',
      refId: record.id,
      occurredAt: record.eventDate,
    });
    res.status(201).json({ record, offspring: kids });
  }),
);

/** Correct a breeding event. Its future reminders are recalculated. */
router.patch(
  '/:recordId',
  validate({
    params: z.object({ animalId: id, recordId: id }),
    body: z.object({
      eventType: z.enum(EVENTS).optional(),
      eventDate: date.optional(),
      sireInfo: optStr(191),
      pregnancyResult: z.enum(['POSITIVE', 'NEGATIVE', 'UNCERTAIN']).nullable().optional(),
      expectedDueDate: date.nullable().optional(),
      offspringCount: z.coerce.number().int().min(0).max(20).nullable().optional(),
      complications: optStr(5000),
      notes: optStr(5000),
    }),
  }),
  ah(async (req, res) => {
    const existing = await prisma.reproductionRecord.findFirst({ where: { id: req.params.recordId, animalId: req.animal.id } });
    if (!existing) throw notFound('Reproduction record');
    const record = await prisma.reproductionRecord.update({ where: { id: existing.id }, data: req.body });
    if (['eventType', 'eventDate', 'expectedDueDate', 'pregnancyResult'].some((k) => k in req.body)) {
      await prisma.reminder.deleteMany({ where: { refType: 'reproduction_record', refId: record.id, status: 'PENDING' } });
      await createFollowUps(record, req.animal, req.user.id);
    }
    await prisma.activity.updateMany({
      where: { refType: 'reproduction_record', refId: record.id, animalId: req.animal.id },
      data: { title: label(record), occurredAt: record.eventDate },
    });
    res.json({ record });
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

export default router;
export { GESTATION_DAYS };
