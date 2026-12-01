import fs from 'fs/promises';
import path from 'path';
import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, badRequest, notFound } from '../lib/errors';
import { animalScope, roleMap, roleFor, can, permissionsFor, deniedMessage } from '../services/access';
import { forbidden } from '../lib/errors';
import { validate } from '../middleware/validate';
import { loadAnimal } from '../middleware/auth';
import { logActivity } from '../services/activity';
import { UPLOAD_ROOT } from '../middleware/upload';
import { z, id, date, optStr, optNum, pagination, pageArgs, pageMeta, DAY, ageInMonths } from './common';

const router = express.Router();

const SPECIES = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER'] as const;

const animalBody = z.object({
  name: z.string().trim().min(1).max(120),
  tagNumber: optStr(64),
  species: z.enum(SPECIES),
  breed: optStr(120),
  gender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']).default('UNKNOWN'),
  dateOfBirth: date.nullable().optional(),
  color: optStr(64),
  acquisitionType: z.enum(['PURCHASED', 'BORN_ON_FARM', 'GIFTED', 'OTHER']).default('PURCHASED'),
  purchaseDate: date.nullable().optional(),
  purchasePrice: optNum,
  purchaseCurrency: optStr(8),
  purchaseSource: optStr(191),
  purchaseWeightKg: z.coerce.number().positive().max(5000).nullable().optional(),
  damId: id.nullable().optional(),
  sireId: id.nullable().optional(),
  notes: optStr(5000),
});

const updateBody = animalBody.partial().extend({
  status: z.enum(['ACTIVE', 'SOLD', 'DECEASED', 'TRANSFERRED']).optional(),
  soldDate: date.nullable().optional(),
  soldPrice: optNum,
});

/** Parents must be in the same herd as the animal. */
async function assertParentsOwned(ownerId: number, { damId, sireId }: { damId?: number | null; sireId?: number | null }) {
  for (const [field, parentId] of [['damId', damId], ['sireId', sireId]] as const) {
    if (!parentId) continue;
    const parent = await prisma.animal.findFirst({ where: { id: parentId, ownerId } });
    if (!parent) throw badRequest(`${field} does not reference an animal in this herd`);
  }
}

// ---------- List ----------
router.get(
  '/',
  validate({
    query: pagination.extend({
      q: z.string().trim().max(100).optional(),
      status: z.enum(['ACTIVE', 'SOLD', 'DECEASED', 'TRANSFERRED', 'ALL']).default('ACTIVE'),
      species: z.enum(SPECIES).optional(),
      // Filter to one herd (own or shared); default = all herds I can see.
      ownerId: id.optional(),
    }),
  }),
  ah(async (req, res) => {
    const { q, status, species, ownerId } = req.query;
    const scope = await animalScope(req.user);
    const roles = await roleMap(req.user);
    const where = {
      ...scope,
      ...(ownerId && { ownerId: roles.has(ownerId) || req.user.role === 'ADMIN' ? ownerId : -1 }),
      ...(status !== 'ALL' && { status }),
      ...(species && { species }),
      ...(q && { OR: [{ name: { contains: q } }, { tagNumber: { contains: q } }, { breed: { contains: q } }] }),
    };
    const [items, total] = await Promise.all([
      prisma.animal.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(req.query),
        include: {
          _count: { select: { medications: { where: { status: 'ACTIVE' } }, photos: true } },
          owner: { select: { id: true, name: true, farmName: true } },
        },
      }),
      prisma.animal.count({ where }),
    ]);
    res.json({
      items: items.map((a) => {
        const role = roles.get(a.ownerId) || (req.user.role === 'ADMIN' ? 'OWNER' : 'VIEWER');
        return { ...a, ageMonths: ageInMonths(a.dateOfBirth), shared: a.ownerId !== req.user.id, access: { role, permissions: permissionsFor(role) } };
      }),
      meta: pageMeta(req.query, total),
    });
  }),
);

// ---------- Create ----------
router.post(
  '/',
  // ownerId: add to a herd shared with me (needs MANAGER); default = my own.
  validate({ body: animalBody.extend({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId: targetOwner, ...body } = req.body;
    const herdOwner = targetOwner ?? req.user.id;
    if (herdOwner !== req.user.id) {
      const role = await roleFor(req.user, herdOwner);
      if (!can(role, 'view')) throw badRequest('Unknown herd');
      if (!can(role, 'manage')) throw forbidden(deniedMessage(role, 'manage'));
    }
    await assertParentsOwned(herdOwner, body);
    const animal = await prisma.$transaction(async (tx) => {
      const a = await tx.animal.create({
        data: { ...body, ownerId: herdOwner, currentWeightKg: body.purchaseWeightKg ?? null },
      });
      const when = body.purchaseDate || body.dateOfBirth || new Date();
      if (body.acquisitionType === 'PURCHASED') {
        await logActivity(
          {
            animalId: a.id,
            userId: req.user.id,
            type: 'PURCHASE',
            title: `Purchased ${a.name}`,
            description: [
              body.purchaseSource && `From ${body.purchaseSource}`,
              body.purchasePrice != null && `Price ${body.purchasePrice} ${body.purchaseCurrency || ''}`.trim(),
              body.purchaseWeightKg && `Weight ${body.purchaseWeightKg} kg`,
            ]
              .filter(Boolean)
              .join(' · ') || null,
            refType: 'animal',
            refId: a.id,
            occurredAt: when,
            metadata: { price: body.purchasePrice, weightKg: body.purchaseWeightKg },
          },
          tx,
        );
      } else if (body.acquisitionType === 'BORN_ON_FARM') {
        await logActivity(
          { animalId: a.id, userId: req.user.id, type: 'BIRTH', title: `${a.name} was born`, refType: 'animal', refId: a.id, occurredAt: when },
          tx,
        );
      }
      if (body.purchaseWeightKg) {
        await tx.weightRecord.create({
          data: { animalId: a.id, recordedBy: req.user.id, weightKg: body.purchaseWeightKg, recordedAt: when, note: 'Initial weight' },
        });
      }
      return a;
    });
    res.status(201).json({ animal });
  }),
);

// ---------- Detail with computed stats ----------
router.get(
  '/:animalId',
  loadAnimal,
  ah(async (req, res) => {
    const a = req.animal;
    const now = new Date();
    const [dam, sire, firstWeight, lastWeight, activeMeds, nextDose, lastHealth, lastRepro, counts] = await Promise.all([
      a.damId ? prisma.animal.findUnique({ where: { id: a.damId }, select: { id: true, name: true, tagNumber: true } }) : null,
      a.sireId ? prisma.animal.findUnique({ where: { id: a.sireId }, select: { id: true, name: true, tagNumber: true } }) : null,
      prisma.weightRecord.findFirst({ where: { animalId: a.id }, orderBy: { recordedAt: 'asc' } }),
      prisma.weightRecord.findFirst({ where: { animalId: a.id }, orderBy: { recordedAt: 'desc' } }),
      prisma.medication.count({ where: { animalId: a.id, status: 'ACTIVE' } }),
      prisma.medicationDose.findFirst({
        where: { status: 'PENDING', scheduledAt: { gte: new Date(now.getTime() - 6 * 3600 * 1000) }, medication: { animalId: a.id, status: 'ACTIVE' } },
        orderBy: { scheduledAt: 'asc' },
        include: { medication: { select: { id: true, name: true, dosage: true } } },
      }),
      prisma.healthRecord.findFirst({ where: { animalId: a.id }, orderBy: { recordedAt: 'desc' } }),
      prisma.reproductionRecord.findFirst({ where: { animalId: a.id }, orderBy: { eventDate: 'desc' } }),
      prisma.animal.findUnique({
        where: { id: a.id },
        select: { _count: { select: { photos: true, healthRecords: true, weightRecords: true, offspringAsDam: true } } },
      }),
    ]);

    let growth = null;
    if (firstWeight && lastWeight && lastWeight.id !== firstWeight.id) {
      const days = Math.max(1, (lastWeight.recordedAt.getTime() - firstWeight.recordedAt.getTime()) / DAY);
      const gain = lastWeight.weightKg - firstWeight.weightKg;
      growth = {
        startKg: firstWeight.weightKg,
        currentKg: lastWeight.weightKg,
        totalGainKg: +gain.toFixed(2),
        days: Math.round(days),
        avgDailyGainKg: +(gain / days).toFixed(3),
      };
    }
    const owner = await prisma.user.findUnique({ where: { id: a.ownerId }, select: { id: true, name: true, farmName: true } });
    const daysOwned = a.purchaseDate ? Math.floor((now.getTime() - a.purchaseDate.getTime()) / DAY) : null;

    res.json({
      animal: {
        ...a,
        ageMonths: ageInMonths(a.dateOfBirth),
        daysOwned,
        dam,
        sire,
        owner,
        shared: a.ownerId !== req.user.id,
        access: { role: req.animalRole, permissions: permissionsFor(req.animalRole) },
      },
      stats: {
        growth,
        activeMedications: activeMeds,
        nextDose,
        lastHealthRecord: lastHealth,
        lastReproductionEvent: lastRepro,
        ...counts?._count,
      },
    });
  }),
);

// ---------- Update ----------
router.patch(
  '/:animalId',
  loadAnimal,
  validate({ body: updateBody }),
  ah(async (req, res) => {
    const before = req.animal;
    await assertParentsOwned(before.ownerId, req.body);
    if (req.body.damId === before.id || req.body.sireId === before.id) throw badRequest('An animal cannot be its own parent');
    const animal = await prisma.animal.update({ where: { id: before.id }, data: req.body });
    if (req.body.status && req.body.status !== before.status) {
      await logActivity({
        animalId: animal.id,
        userId: req.user.id,
        type: 'STATUS_CHANGE',
        title: `Status changed to ${req.body.status}`,
        description:
          req.body.status === 'SOLD' && req.body.soldPrice != null ? `Sold for ${req.body.soldPrice}` : null,
        refType: 'animal',
        refId: animal.id,
        occurredAt: req.body.soldDate || new Date(),
      });
      if (req.body.status !== 'ACTIVE') {
        // Stop treatments and pending alerts for animals no longer on the farm.
        await prisma.medication.updateMany({ where: { animalId: animal.id, status: 'ACTIVE' }, data: { status: 'STOPPED' } });
        await prisma.medicationDose.deleteMany({
          where: { status: 'PENDING', scheduledAt: { gte: new Date() }, medication: { animalId: animal.id } },
        });
      }
    }
    res.json({ animal });
  }),
);

router.delete(
  '/:animalId',
  loadAnimal,
  ah(async (req, res) => {
    await prisma.animal.delete({ where: { id: req.animal.id } });
    // Photos rows cascade in MySQL; remove the files too.
    await fs.rm(path.join(UPLOAD_ROOT, 'animals', String(req.animal.id)), { recursive: true, force: true });
    res.status(204).end();
  }),
);

// ---------- Timeline ----------
router.get(
  '/:animalId/timeline',
  loadAnimal,
  validate({
    query: pagination.extend({
      type: z
        .enum(['PURCHASE', 'BIRTH', 'WEIGHT', 'HEALTH', 'MEDICATION', 'DOSE', 'REPRODUCTION', 'PHOTO', 'FEEDING', 'NOTE', 'STATUS_CHANGE', 'AI_REPORT'])
        .optional(),
    }),
  }),
  ah(async (req, res) => {
    const where = { animalId: req.animal.id, ...(req.query.type && { type: req.query.type }) };
    const [items, total] = await Promise.all([
      prisma.activity.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(req.query),
        include: { user: { select: { id: true, name: true } } },
      }),
      prisma.activity.count({ where }),
    ]);
    res.json({ items, meta: pageMeta(req.query, total) });
  }),
);

router.post(
  '/:animalId/timeline',
  loadAnimal,
  validate({
    body: z.object({
      type: z.enum(['NOTE', 'FEEDING']).default('NOTE'),
      title: z.string().trim().min(1).max(191),
      description: optStr(5000),
      occurredAt: date.optional(),
    }),
  }),
  ah(async (req, res) => {
    const activity = await logActivity({ ...req.body, animalId: req.animal.id, userId: req.user.id });
    res.status(201).json({ activity });
  }),
);

/** Edit a note / feeding entry (other entries follow their source record). */
router.patch(
  '/:animalId/timeline/:activityId',
  loadAnimal,
  validate({
    params: z.object({ animalId: id, activityId: id }),
    body: z.object({
      type: z.enum(['NOTE', 'FEEDING']).optional(),
      title: z.string().trim().min(1).max(191).optional(),
      description: optStr(5000),
      occurredAt: date.optional(),
    }),
  }),
  ah(async (req, res) => {
    const existing = await prisma.activity.findFirst({ where: { id: req.params.activityId, animalId: req.animal.id } });
    if (!existing) throw notFound('Timeline entry');
    if (!['NOTE', 'FEEDING'].includes(existing.type)) throw badRequest('Only notes and feeding entries can be edited here; edit the record they came from');
    const activity = await prisma.activity.update({ where: { id: existing.id }, data: req.body });
    res.json({ activity });
  }),
);

router.delete(
  '/:animalId/timeline/:activityId',
  loadAnimal,
  validate({ params: z.object({ animalId: id, activityId: id }) }),
  ah(async (req, res) => {
    // Only free-form entries can be removed directly; others follow their source record.
    const { count } = await prisma.activity.deleteMany({
      where: { id: req.params.activityId, animalId: req.animal.id, type: { in: ['NOTE', 'FEEDING'] } },
    });
    if (!count) throw badRequest('Only notes and feeding entries can be deleted from the timeline');
    res.status(204).end();
  }),
);

export default router;
