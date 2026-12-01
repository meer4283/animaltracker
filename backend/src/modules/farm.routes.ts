/**
 * Farm cost tracker: stock items, purchases, usage (per animal), adjustments,
 * expenses and spending summaries. Everything is per herd (owner): pass
 * ?ownerId= / body.ownerId to work on a farm shared with you.
 *   view: read   edit: buy / use / adjust / expenses   manage: delete items
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Animal, ExpenseCategory, InventoryItem, StockMovementType } from '@prisma/client';
import env from '../config/env';
import { prisma, Prisma } from '../lib/prisma';
import { ah, badRequest, conflict, notFound, type ValidatedRequest } from '../lib/errors';
import { SOURCE_LABEL, type SourceType } from '../services/linkedExpense';
import { validate } from '../middleware/validate';
import { farmFile, publicUrl, removeUpload } from '../middleware/upload';
import { resolveHerd, roleFor, can, type Permission } from '../services/access';
import { queueEmail } from '../services/email';
import { buildExpenseWorkbook, monthRange, XLSX_MIME } from '../services/expenseExport';
import { logActivity } from '../services/activity';
import * as inv from '../services/inventory';
import { upsertFollowUpReminder } from './health.routes';
import { id, date, optStr, pagination, pageArgs, pageMeta } from './common';

const router = express.Router();

const ITEM_CATEGORIES = ['FEED', 'MEDICINE', 'DEWORMER', 'VACCINE', 'SUPPLEMENT', 'FUEL', 'EQUIPMENT', 'BEDDING', 'CLEANING', 'HOUSEHOLD', 'OTHER'] as const;
const SCOPES = ['FARM', 'HOUSE'] as const;
const EXPENSE_CATEGORIES = ['FEED', 'MEDICINE', 'VET', 'FUEL', 'LABOR', 'EQUIPMENT', 'SUPPLIES', 'UTILITIES', 'TRANSPORT', 'MAINTENANCE', 'ANIMAL_PURCHASE', 'HOUSEHOLD', 'OTHER'] as const;
const qty = z.coerce.number().positive().max(1e9);
const money = z.coerce.number().min(0).max(1e10);
const DAY = 86400000;
const { num, r2, r3, fmtQty } = inv;

const currencyOf = async (ownerId: number) => (await prisma.user.findUnique({ where: { id: ownerId }, select: { currency: true } }))?.currency || 'USD';

/** Item -> API shape with computed flags. */
function itemView(i: InventoryItem, extra: Record<string, unknown> = {}) {
  const quantity = num(i.quantity);
  const threshold = i.lowStockThreshold != null ? num(i.lowStockThreshold) : null;
  const expiresInDays = i.expiryDate ? Math.round((new Date(i.expiryDate).getTime() - Date.now()) / DAY) : null;
  return {
    id: i.id,
    ownerId: i.ownerId,
    name: i.name,
    category: i.category,
    scope: i.scope,
    unit: i.unit,
    packLabel: i.packLabel,
    packSize: i.packSize != null ? num(i.packSize) : null,
    quantity,
    packs: i.packSize ? r2(quantity / num(i.packSize)) : null,
    avgUnitCost: num(i.avgUnitCost),
    stockValue: r2(Math.max(0, quantity) * num(i.avgUnitCost)),
    lowStockThreshold: threshold,
    isLow: threshold != null && quantity <= threshold,
    isOut: quantity <= 0,
    expiryDate: i.expiryDate,
    expiresInDays,
    isExpiring: expiresInDays != null && expiresInDays <= 14 && quantity > 0,
    supplier: i.supplier,
    notes: i.notes,
    photoUrl: i.photoUrl,
    archived: i.archived,
    updatedAt: i.updatedAt,
    ...extra,
  };
}

async function loadItem(req: ValidatedRequest, perm: Permission) {
  const item = await prisma.inventoryItem.findUnique({ where: { id: Number(req.params.itemId) } });
  if (!item) throw notFound('Item');
  await resolveHerd(req.user, item.ownerId, perm);
  return item;
}

// ================================================================== items
router.get(
  '/items',
  validate({
    query: z.object({
      ownerId: id.optional(),
      category: z.enum(ITEM_CATEGORIES).optional(),
      scope: z.enum(SCOPES).optional(),
      q: z.string().trim().max(100).optional(),
      status: z.enum(['ACTIVE', 'LOW', 'EXPIRING', 'ARCHIVED']).default('ACTIVE'),
    }),
  }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    const { category, scope, q, status } = req.query;
    const items = await prisma.inventoryItem.findMany({
      where: {
        ownerId,
        archived: status === 'ARCHIVED',
        ...(category && { category }),
        ...(scope && { scope }),
        ...(q && { name: { contains: q } }),
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    // Usage in the last 30 days, for "lasts about N days".
    const since = new Date(Date.now() - 30 * DAY);
    const used = await prisma.stockMovement.groupBy({
      by: ['itemId'],
      where: { ownerId, type: 'USAGE', occurredAt: { gte: since } },
      _sum: { quantity: true },
    });
    const usedMap = new Map(used.map((u) => [u.itemId, -num(u._sum.quantity)]));
    let views = items.map((i) => {
      const used30 = usedMap.get(i.id) || 0;
      const perDay = used30 / 30;
      return itemView(i, { used30d: r3(used30), daysLeft: perDay > 0 ? Math.floor(Math.max(0, num(i.quantity)) / perDay) : null });
    });
    if (status === 'LOW') views = views.filter((v) => v.isLow);
    if (status === 'EXPIRING') views = views.filter((v) => v.isExpiring);
    res.json({
      items: views,
      currency: await currencyOf(ownerId),
      totals: {
        count: views.length,
        value: r2(views.reduce((s, v) => s + v.stockValue, 0)),
        low: views.filter((v) => v.isLow).length,
        expiring: views.filter((v) => v.isExpiring).length,
      },
    });
  }),
);

const itemBody = z.object({
  name: z.string().trim().min(1).max(150),
  category: z.enum(ITEM_CATEGORIES).default('OTHER'),
  /** Bought for the farm (animals) or for the house. */
  scope: z.enum(SCOPES).default('FARM'),
  unit: z.string().trim().min(1).max(16),
  packLabel: optStr(32),
  packSize: z.coerce.number().positive().max(1e7).nullable().optional(),
  lowStockThreshold: z.coerce.number().min(0).max(1e9).nullable().optional(),
  expiryDate: date.nullable().optional(),
  supplier: optStr(120),
  notes: optStr(1000),
});

router.post(
  '/items',
  validate({
    body: itemBody.extend({
      ownerId: id.optional(),
      // Opening stock: quantity in base units, or packs x packSize.
      initial: z
        .object({
          quantity: qty.optional(),
          packs: qty.optional(),
          totalCost: money.default(0),
          recordExpense: z.boolean().default(true),
          occurredAt: date.optional(),
        })
        .optional(),
    }),
  }),
  ah(async (req, res) => {
    const { ownerId: o, initial, ...data } = req.body;
    const { ownerId } = await resolveHerd(req.user, o, 'edit');
    const currency = await currencyOf(ownerId);
    const openingQty = initial ? initial.quantity ?? (initial.packs && data.packSize ? initial.packs * data.packSize : null) : null;
    if (initial && !openingQty) throw badRequest('Opening stock needs a quantity (or packs with a pack size)');
    const result = await prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.create({ data: { ...data, ownerId, createdBy: req.user.id } });
      if (!openingQty) return item;
      const r = await inv.addStock(tx, item.id, {
        quantity: openingQty,
        totalCost: initial.totalCost,
        supplier: data.supplier,
        occurredAt: initial.occurredAt || new Date(),
        recordExpense: initial.recordExpense,
        userId: req.user.id,
        type: initial.totalCost > 0 ? 'PURCHASE' : 'OPENING',
        currency,
      });
      return r.item;
    });
    res.status(201).json({ item: itemView(result) });
  }),
);

router.get(
  '/items/:itemId',
  validate({ params: z.object({ itemId: id }), query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(60) }) }),
  ah(async (req, res) => {
    const item = await loadItem(req, 'view');
    const movements = await prisma.stockMovement.findMany({
      where: { itemId: item.id },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: req.query.limit,
      include: {
        animal: { select: { id: true, name: true, species: true, profilePhotoUrl: true } },
        creator: { select: { id: true, name: true } },
      },
    });
    // Collapse multi-animal uses into one row (with the animal list).
    type Row = {
      id: number; type: StockMovementType; quantity: number; totalCost: number; unitCost: number; occurredAt: Date;
      note: string | null; refType: string | null; by: string | null; batchId?: string;
      animals: { id: number; name: string; species: string; profilePhotoUrl: string | null; quantity: number }[];
    };
    const rows: Row[] = [];
    const byBatch = new Map<string, Row>();
    for (const m of movements) {
      const base: Row = {
        id: m.id,
        type: m.type,
        quantity: num(m.quantity),
        totalCost: num(m.totalCost),
        unitCost: num(m.unitCost),
        occurredAt: m.occurredAt,
        note: m.note,
        refType: m.refType,
        by: m.creator?.name || null,
        animals: m.animal ? [{ ...m.animal, quantity: -num(m.quantity) }] : [],
      };
      if (m.batchId) {
        const row = byBatch.get(m.batchId);
        if (row) {
          row.quantity = r3(row.quantity + base.quantity);
          row.totalCost = r2(row.totalCost + base.totalCost);
          row.animals.push(...base.animals);
          continue;
        }
        base.batchId = m.batchId;
        byBatch.set(m.batchId, base);
      }
      rows.push(base);
    }
    const since = new Date(Date.now() - 30 * DAY);
    const used30 = -num((await prisma.stockMovement.aggregate({ where: { itemId: item.id, type: 'USAGE', occurredAt: { gte: since } }, _sum: { quantity: true } }))._sum.quantity);
    const role = await roleFor(req.user, item.ownerId);
    res.json({
      item: itemView(item, { used30d: r3(used30), daysLeft: used30 > 0 ? Math.floor(Math.max(0, num(item.quantity)) / (used30 / 30)) : null }),
      movements: rows,
      currency: await currencyOf(item.ownerId),
      permissions: { edit: can(role, 'edit'), manage: can(role, 'manage') },
    });
  }),
);

router.patch(
  '/items/:itemId',
  validate({ params: z.object({ itemId: id }), body: itemBody.partial().extend({ archived: z.boolean().optional() }) }),
  ah(async (req, res) => {
    const item = await loadItem(req, req.body.archived != null ? 'manage' : 'edit');
    const updated = await prisma.inventoryItem.update({
      where: { id: item.id },
      data: { ...req.body, ...('expiryDate' in req.body && { expiryAlertedAt: null }), ...('lowStockThreshold' in req.body && { lowStockAlertedAt: null }) },
    });
    await inv.checkLowStock(updated);
    res.json({ item: itemView(updated) });
  }),
);

/** Delete an unused item, or archive one with history (keeps cost records intact). */
router.delete(
  '/items/:itemId',
  validate({ params: z.object({ itemId: id }) }),
  ah(async (req, res) => {
    const item = await loadItem(req, 'manage');
    const history = await prisma.stockMovement.count({ where: { itemId: item.id, type: { in: ['USAGE', 'PURCHASE'] } } });
    if (history) {
      await prisma.inventoryItem.update({ where: { id: item.id }, data: { archived: true } });
      return res.json({ archived: true });
    }
    await prisma.inventoryItem.delete({ where: { id: item.id } });
    res.status(204).end();
  }),
);

/** Picture of the product / pack: multipart field "photo". */
router.post(
  '/items/:itemId/photo',
  validate({ params: z.object({ itemId: id }) }),
  ah(async (req, _res, next) => {
    const item = await loadItem(req, 'edit');
    req.uploadOwnerId = item.ownerId;
    next();
  }),
  farmFile('items', 'photo'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest('Attach a photo (field "photo")');
    const item = await loadItem(req, 'edit');
    const updated = await prisma.inventoryItem.update({ where: { id: item.id }, data: { photoUrl: publicUrl(req.file.path) } });
    await removeUpload(item.photoUrl);
    res.json({ item: itemView(updated) });
  }),
);

router.delete(
  '/items/:itemId/photo',
  validate({ params: z.object({ itemId: id }) }),
  ah(async (req, res) => {
    const item = await loadItem(req, 'edit');
    await prisma.inventoryItem.update({ where: { id: item.id }, data: { photoUrl: null } });
    await removeUpload(item.photoUrl);
    res.status(204).end();
  }),
);

// ================================================================== stock moves
router.post(
  '/items/:itemId/purchase',
  validate({
    params: z.object({ itemId: id }),
    body: z
      .object({
        quantity: qty.optional(),
        packs: qty.optional(),
        totalCost: money.default(0),
        supplier: optStr(120),
        occurredAt: date.optional(),
        expiryDate: date.nullable().optional(),
        recordExpense: z.boolean().default(true),
        note: optStr(500),
        paidById: id.nullable().optional(),
      })
      .refine((b) => b.quantity || b.packs, { message: 'Enter a quantity or number of packs', path: ['quantity'] }),
  }),
  ah(async (req, res) => {
    const item = await loadItem(req, 'edit');
    const quantity = req.body.quantity ?? (item.packSize ? req.body.packs * num(item.packSize) : null);
    if (!quantity) throw badRequest('This item has no pack size: enter the quantity');
    await assertPayer(item.ownerId, req.body.paidById);
    const currency = await currencyOf(item.ownerId);
    const r = await prisma.$transaction((tx) =>
      inv.addStock(tx, item.id, { ...req.body, quantity, occurredAt: req.body.occurredAt || new Date(), userId: req.user.id, currency, paidById: req.body.paidById ?? req.user.id }),
    );
    res.status(201).json({ item: itemView(r.item), movementId: r.movement.id, expenseId: r.expense?.id ?? null });
  }),
);

const HEALTH_TYPES = ['DEWORMING', 'VACCINATION', 'CHECKUP', 'ILLNESS', 'INJURY', 'OTHER'] as const;

/**
 * Use stock: either a total (no animals: e.g. diesel for the tractor) or per
 * animal - the same amount each, explicit amounts, or a dose by body weight.
 */
router.post(
  '/items/:itemId/use',
  validate({
    params: z.object({ itemId: id }),
    body: z
      .object({
        quantity: qty.optional(), // total, not tied to animals
        animalIds: z.array(id).max(500).optional(),
        quantityPerAnimal: qty.optional(),
        perKg: z.coerce.number().positive().max(1e4).optional(), // base units per kg body weight
        lines: z.array(z.object({ animalId: id, quantity: qty })).max(500).optional(),
        occurredAt: date.optional(),
        note: optStr(500),
        allowNegative: z.boolean().default(false),
        logHealth: z
          .object({ type: z.enum(HEALTH_TYPES), title: optStr(191), nextDueDate: date.nullable().optional() })
          .optional(),
      })
      .refine((b) => b.quantity || b.lines?.length || (b.animalIds?.length && (b.quantityPerAnimal || b.perKg)), {
        message: 'Enter an amount, or pick animals and an amount per animal',
        path: ['quantity'],
      }),
  }),
  ah(async (req, res) => {
    const item = await loadItem(req, 'edit');
    const b = req.body;
    const occurredAt = b.occurredAt || new Date();

    // Build per-animal lines.
    let lines: inv.UsageLine[];
    let animals: Animal[] = [];
    if (b.lines?.length || b.animalIds?.length) {
      const ids: number[] = b.lines?.length ? b.lines.map((l: { animalId: number }) => l.animalId) : b.animalIds;
      animals = await prisma.animal.findMany({ where: { id: { in: ids }, ownerId: item.ownerId } });
      if (animals.length !== new Set(ids).size) throw badRequest('Some animals are not in this herd');
      if (b.lines?.length) lines = b.lines;
      else if (b.perKg) {
        const noWeight = animals.filter((a) => !a.currentWeightKg);
        if (noWeight.length) throw badRequest(`No weight recorded for ${noWeight.map((a) => a.name).join(', ')}. Weigh them or use a fixed amount.`);
        lines = animals.map((a) => ({ animalId: a.id, quantity: r3((a.currentWeightKg ?? 0) * b.perKg) }));
      } else lines = animals.map((a) => ({ animalId: a.id, quantity: b.quantityPerAnimal }));
    } else {
      lines = [{ animalId: null, quantity: b.quantity }];
    }
    const byId = new Map(animals.map((a) => [a.id, a]));

    const result = await prisma.$transaction(async (tx) => {
      const r = await inv.useStock(tx, item.id, { lines, occurredAt, note: b.note, userId: req.user.id, allowNegative: b.allowNegative });
      const health = [];
      for (const m of r.movements) {
        if (!m.animalId) continue;
        const a = byId.get(m.animalId) as Animal;
        const amount = fmtQty(-num(m.quantity), item.unit);
        if (b.logHealth) {
          // Record the treatment on each animal; the movement keeps the link so undo removes it.
          const record = await tx.healthRecord.create({
            data: {
              animalId: a.id,
              recordedBy: req.user.id,
              type: b.logHealth.type,
              title: b.logHealth.title || `${b.logHealth.type === 'DEWORMING' ? 'Dewormed' : b.logHealth.type === 'VACCINATION' ? 'Vaccinated' : 'Treated'}: ${item.name}`,
              treatment: `${amount} ${item.name}${b.note ? ` - ${b.note}` : ''}`,
              cost: num(m.totalCost),
              nextDueDate: b.logHealth.nextDueDate ?? null,
              recordedAt: occurredAt,
            },
          });
          await tx.stockMovement.update({ where: { id: m.id }, data: { healthRecordId: record.id } });
          await logActivity({ animalId: a.id, userId: req.user.id, type: 'HEALTH', title: record.title, description: record.treatment, refType: 'health_record', refId: record.id, occurredAt }, tx);
          health.push({ record, animal: a });
        } else {
          await logActivity(
            {
              animalId: a.id,
              userId: req.user.id,
              type: inv.ITEM_TO_ACTIVITY[item.category] || 'NOTE',
              title: `${amount} ${item.name}`,
              description: b.note || null,
              refType: 'stock_movement',
              refId: m.id,
              occurredAt,
              metadata: { itemId: item.id, cost: num(m.totalCost) },
            },
            tx,
          );
        }
      }
      return { ...r, health };
    });
    for (const h of result.health) await upsertFollowUpReminder(h.record, h.animal, req.user.id);
    await inv.checkLowStock(result.item);
    res.status(201).json({
      item: itemView(result.item),
      used: result.total,
      cost: result.cost,
      animals: lines.filter((l) => l.animalId).length,
      batchId: result.batchId,
      movementIds: result.movements.map((m) => m.id),
    });
  }),
);

router.post(
  '/items/:itemId/adjust',
  validate({
    params: z.object({ itemId: id }),
    body: z
      .object({
        newQuantity: z.coerce.number().min(0).max(1e9).optional(), // after a stock count
        wasteQuantity: qty.optional(), // expired / spilled / damaged
        reason: z.enum(['COUNT', 'EXPIRED', 'SPILLED', 'DAMAGED', 'OTHER']).default('COUNT'),
        note: optStr(500),
      })
      .refine((b) => (b.newQuantity != null) !== (b.wasteQuantity != null), { message: 'Send either newQuantity or wasteQuantity', path: ['newQuantity'] }),
  }),
  ah(async (req, res) => {
    const item = await loadItem(req, 'edit');
    const r = await prisma.$transaction((tx) => inv.adjustStock(tx, item.id, { ...req.body, userId: req.user.id }));
    await inv.checkLowStock(r.item);
    res.json({ item: itemView(r.item), movementId: r.movement?.id ?? null });
  }),
);

/** Undo a stock movement (or the whole multi-animal batch it belongs to). */
router.delete(
  '/movements/:movementId',
  validate({ params: z.object({ movementId: id }) }),
  ah(async (req, res) => {
    const m = await prisma.stockMovement.findUnique({ where: { id: req.params.movementId } });
    if (!m) throw notFound('Stock entry');
    await resolveHerd(req.user, m.ownerId, 'edit');
    if (m.refType === 'medication_dose') throw badRequest('This came from a medicine dose: undo the dose instead');
    const all = m.batchId ? await prisma.stockMovement.findMany({ where: { batchId: m.batchId } }) : [m];
    const item = await prisma.$transaction((tx) => inv.reverseMovements(tx, all));
    if (!item) throw notFound('Stock entry');
    res.json({ item: itemView(item), undone: all.length });
  }),
);

// ================================================================== expenses
const expenseBody = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.coerce.number().positive().max(1e10),
  spentAt: date.default(() => new Date()),
  description: z.string().trim().min(1).max(255),
  vendor: optStr(120),
  scope: z.enum(SCOPES).default('FARM'),
  animalId: id.nullable().optional(),
  flockId: id.nullable().optional(),
  /** Team member who paid: the owner or someone on the team (default: you). */
  paidById: id.nullable().optional(),
});

const EXPENSE_INCLUDE = {
  animal: { select: { id: true, name: true } },
  flock: { select: { id: true, name: true } },
  item: { select: { id: true, name: true } },
  creator: { select: { id: true, name: true } },
  paidBy: { select: { id: true, name: true } },
} satisfies Prisma.ExpenseInclude;

async function assertHerdAnimal(ownerId: number, animalId?: number | null, flockId?: number | null) {
  if (animalId) {
    const a = await prisma.animal.findFirst({ where: { id: animalId, ownerId } });
    if (!a) throw badRequest('That animal is not in this herd');
  }
  if (flockId) {
    const f = await prisma.flock.findFirst({ where: { id: flockId, ownerId } });
    if (!f) throw badRequest('That flock is not on this farm');
  }
}

/**
 * Costs that come from a health record, medicine course or flock are changed
 * there, so the record and the books can't disagree. Who paid can still change.
 */
const LOCKED_SOURCES = new Set<string>(['health_record', 'medication', 'flock', 'flock_event']);
function assertEditable(e: { sourceType: string | null }, fields: string[] = []) {
  if (!e.sourceType || !LOCKED_SOURCES.has(e.sourceType)) return;
  if (fields.length && fields.every((f) => f === 'paidById')) return;
  throw conflict(`This cost comes from a ${SOURCE_LABEL[e.sourceType as SourceType]}. Change or delete it there.`);
}

/** People who can be marked as having paid: the owner and the team. */
async function herdPeople(ownerId: number) {
  const [owner, members] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { id: true, name: true } }),
    prisma.teamMember.findMany({ where: { ownerId }, include: { member: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } }),
  ]);
  return [{ ...owner, role: 'OWNER' as const }, ...members.map((m) => ({ ...m.member, role: m.role }))];
}

async function assertPayer(ownerId: number, paidById?: number | null) {
  if (!paidById) return;
  if (paidById === ownerId) return;
  const m = await prisma.teamMember.findUnique({ where: { ownerId_memberId: { ownerId, memberId: paidById } } });
  if (!m) throw badRequest('The payer must be the farm owner or a team member');
}

/** Payer options for the expense form. */
router.get(
  '/people',
  validate({ query: z.object({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    res.json({ items: await herdPeople(ownerId) });
  }),
);

router.get(
  '/expenses',
  validate({
    query: pagination.extend({
      ownerId: id.optional(),
      category: z.enum(EXPENSE_CATEGORIES).optional(),
      scope: z.enum(SCOPES).optional(),
      animalId: id.optional(),
      flockId: id.optional(),
      paidById: id.optional(),
      from: date.optional(),
      to: date.optional(),
    }),
  }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    const { category, scope, animalId, flockId, paidById, from, to } = req.query;
    const where: Prisma.ExpenseWhereInput = {
      ownerId,
      ...(category && { category }),
      ...(scope && { scope }),
      ...(animalId && { animalId }),
      ...(flockId && { flockId }),
      ...(paidById && { paidById }),
      ...((from || to) && { spentAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    };
    const [items, total, sum] = await Promise.all([
      prisma.expense.findMany({ where, orderBy: [{ spentAt: 'desc' }, { id: 'desc' }], ...pageArgs(req.query), include: EXPENSE_INCLUDE }),
      prisma.expense.count({ where }),
      prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    res.json({ items, meta: pageMeta(req.query, total), total: num(sum._sum.amount), currency: await currencyOf(ownerId) });
  }),
);

router.post(
  '/expenses',
  validate({ body: expenseBody.extend({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId: o, ...data } = req.body;
    const { ownerId } = await resolveHerd(req.user, o, 'edit');
    await assertHerdAnimal(ownerId, data.animalId, data.flockId);
    await assertPayer(ownerId, data.paidById);
    const expense = await prisma.expense.create({
      data: { ...data, paidById: data.paidById ?? req.user.id, ownerId, currency: await currencyOf(ownerId), createdBy: req.user.id },
      include: EXPENSE_INCLUDE,
    });
    res.status(201).json({ expense });
  }),
);

async function loadExpense(req: ValidatedRequest) {
  const e = await prisma.expense.findUnique({ where: { id: Number(req.params.expenseId) } });
  if (!e) throw notFound('Expense');
  await resolveHerd(req.user, e.ownerId, 'edit');
  return e;
}

router.patch(
  '/expenses/:expenseId',
  validate({ params: z.object({ expenseId: id }), body: expenseBody.partial() }),
  ah(async (req, res) => {
    const e = await loadExpense(req);
    assertEditable(e, Object.keys(req.body));
    await assertHerdAnimal(e.ownerId, req.body.animalId, req.body.flockId);
    await assertPayer(e.ownerId, req.body.paidById);
    res.json({ expense: await prisma.expense.update({ where: { id: e.id }, data: req.body, include: EXPENSE_INCLUDE }) });
  }),
);

router.delete(
  '/expenses/:expenseId',
  validate({ params: z.object({ expenseId: id }) }),
  ah(async (req, res) => {
    const e = await loadExpense(req);
    assertEditable(e);
    // A purchase's expense: the stock stays, only the cost record goes.
    await prisma.expense.delete({ where: { id: e.id } });
    await removeUpload(e.receiptUrl);
    res.status(204).end();
  }),
);

/** Attach (or replace) the receipt / slip: multipart field "receipt", image or PDF. */
router.post(
  '/expenses/:expenseId/receipt',
  validate({ params: z.object({ expenseId: id }) }),
  ah(async (req, _res, next) => {
    const e = await loadExpense(req);
    req.uploadOwnerId = e.ownerId;
    next();
  }),
  farmFile('receipts', 'receipt'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest('Attach a photo or PDF of the receipt (field "receipt")');
    const e = await loadExpense(req);
    const expense = await prisma.expense.update({
      where: { id: e.id },
      data: { receiptUrl: publicUrl(req.file.path), receiptMime: req.file.mimetype },
      include: EXPENSE_INCLUDE,
    });
    await removeUpload(e.receiptUrl);
    res.json({ expense });
  }),
);

router.delete(
  '/expenses/:expenseId/receipt',
  validate({ params: z.object({ expenseId: id }) }),
  ah(async (req, res) => {
    const e = await loadExpense(req);
    await prisma.expense.update({ where: { id: e.id }, data: { receiptUrl: null, receiptMime: null } });
    await removeUpload(e.receiptUrl);
    res.status(204).end();
  }),
);

// ================================================================== export to Excel
const exportQuery = z.object({
  ownerId: id.optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM').default(() => new Date().toISOString().slice(0, 7)),
});

/** Download the month's expenses as .xlsx (Authorization header required). */
router.get(
  '/expenses/export',
  validate({ query: exportQuery }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    const file = await buildExpenseWorkbook(ownerId, monthRange(req.query.month));
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }),
);

/**
 * Short-lived download link for the phone: the app opens it in the browser /
 * share sheet, which can't send our Authorization header. Valid 10 minutes,
 * signed, and tied to one farm + month.
 */
router.post(
  '/expenses/export-link',
  validate({ body: exportQuery }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.body.ownerId);
    const token = jwt.sign({ typ: 'xlsx', ownerId, month: req.body.month, sub: String(req.user.id) }, env.JWT_ACCESS_SECRET, {
      expiresIn: '10m',
      audience: 'animal-tracker-export',
    });
    res.json({ url: `${env.PUBLIC_BASE_URL}/exports/expenses/${token}`, expiresInMinutes: 10 });
  }),
);

/** Email the workbook to me (or another address on the team). */
router.post(
  '/expenses/export-email',
  validate({ body: exportQuery }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.body.ownerId);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    const file = await buildExpenseWorkbook(ownerId, monthRange(req.body.month));
    const sent = await queueEmail({
      to: me.email,
      subject: file.title,
      text: `Hi ${me.name},\n\nAttached: ${file.title} (${file.count} expenses, total ${file.total.toFixed(2)} ${file.currency}).\n`,
      html: `<p>Hi ${me.name.replace(/[<>&]/g, '')},</p><p>Attached: <b>${file.title.replace(/[<>&]/g, '')}</b> - ${file.count} expenses, total <b>${file.total.toFixed(2)} ${file.currency}</b>.</p>`,
      attachments: [{ filename: file.fileName, content: file.buffer.toString('base64'), encoding: 'base64', contentType: XLSX_MIME }],
    });
    res.json({ sentTo: me.email, ...sent });
  }),
);

// ================================================================== summaries
type Period = 'month' | 'quarter' | 'year';
function periodRange(period: Period, offset = 0) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (period === 'year') return { from: new Date(Date.UTC(y - offset, 0, 1)), to: new Date(Date.UTC(y - offset + 1, 0, 1)) };
  if (period === 'quarter') {
    const q = Math.floor(m / 3) - offset;
    return { from: new Date(Date.UTC(y, q * 3, 1)), to: new Date(Date.UTC(y, q * 3 + 3, 1)) };
  }
  return { from: new Date(Date.UTC(y, m - offset, 1)), to: new Date(Date.UTC(y, m - offset + 1, 1)) };
}

router.get(
  '/summary',
  validate({ query: z.object({ ownerId: id.optional(), period: z.enum(['month', 'quarter', 'year']).default('month') }) }),
  ah(async (req, res) => {
    const { ownerId } = await resolveHerd(req.user, req.query.ownerId);
    const { period } = req.query;
    const cur = periodRange(period);
    const prev = periodRange(period, 1);
    const inRange = (r: { from: Date; to: Date }) => ({ gte: r.from, lt: r.to });
    const yearAgo = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11, 1));

    const [byCat, prevSum, monthlyRows, usageRows, items, recent, byPayerRows, people, byScopeRows] = await Promise.all([
      prisma.expense.groupBy({ by: ['category'], where: { ownerId, spentAt: inRange(cur) }, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: { ownerId, spentAt: inRange(prev) }, _sum: { amount: true } }),
      prisma.expense.findMany({ where: { ownerId, spentAt: { gte: yearAgo } }, select: { amount: true, spentAt: true, category: true } }),
      prisma.stockMovement.findMany({
        where: { ownerId, type: 'USAGE', occurredAt: inRange(cur) },
        select: { itemId: true, quantity: true, totalCost: true, animalId: true },
      }),
      prisma.inventoryItem.findMany({ where: { ownerId, archived: false } }),
      prisma.expense.findMany({
        where: { ownerId },
        orderBy: [{ spentAt: 'desc' }, { id: 'desc' }],
        take: 6,
        include: EXPENSE_INCLUDE,
      }),
      prisma.expense.groupBy({ by: ['paidById'], where: { ownerId, spentAt: inRange(cur) }, _sum: { amount: true }, _count: true }),
      herdPeople(ownerId),
      prisma.expense.groupBy({ by: ['scope'], where: { ownerId, spentAt: inRange(cur) }, _sum: { amount: true } }),
    ]);

    const spent = r2(byCat.reduce((s, c) => s + num(c._sum.amount), 0));
    const previous = r2(num(prevSum._sum.amount));

    // Last 12 months, per category (for the stacked bar chart).
    const months = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(yearAgo.getUTCFullYear(), yearAgo.getUTCMonth() + i, 1));
      return { month: d.toISOString().slice(0, 7), total: 0, byCategory: {} as Partial<Record<ExpenseCategory, number>> };
    });
    for (const e of monthlyRows) {
      const row = months.find((x) => x.month === e.spentAt.toISOString().slice(0, 7));
      if (!row) continue;
      row.total = r2(row.total + num(e.amount));
      row.byCategory[e.category] = r2((row.byCategory[e.category] || 0) + num(e.amount));
    }

    // Items used and cost allocated to animals this period.
    const itemMap = new Map(items.map((i) => [i.id, i]));
    const usedByItem = new Map<number, { quantity: number; cost: number }>();
    const byAnimal = new Map<number, number>();
    for (const u of usageRows) {
      const cur2 = usedByItem.get(u.itemId) || { quantity: 0, cost: 0 };
      cur2.quantity += -num(u.quantity);
      cur2.cost += num(u.totalCost);
      usedByItem.set(u.itemId, cur2);
      if (u.animalId) byAnimal.set(u.animalId, (byAnimal.get(u.animalId) || 0) + num(u.totalCost));
    }
    const directByAnimal = await prisma.expense.groupBy({ by: ['animalId'], where: { ownerId, animalId: { not: null }, spentAt: inRange(cur) }, _sum: { amount: true } });
    const animalIds = [...new Set([...byAnimal.keys(), ...directByAnimal.map((d) => d.animalId).filter((x): x is number => x != null)])];
    const animals = await prisma.animal.findMany({ where: { id: { in: animalIds } }, select: { id: true, name: true, species: true, profilePhotoUrl: true } });
    const animalCosts = animals
      .map((a) => {
        const items2 = r2(byAnimal.get(a.id) || 0);
        const direct = r2(num(directByAnimal.find((d) => d.animalId === a.id)?._sum.amount));
        return { ...a, items: items2, expenses: direct, total: r2(items2 + direct) };
      })
      .sort((x, y) => y.total - x.total)
      .slice(0, 10);

    const views = items.map((i) => itemView(i));
    res.json({
      currency: await currencyOf(ownerId),
      period: { name: period, from: cur.from, to: cur.to },
      totals: {
        spent,
        previous,
        changePct: previous > 0 ? Math.round(((spent - previous) / previous) * 100) : null,
        usageCost: r2([...usedByItem.values()].reduce((s, v) => s + v.cost, 0)),
        farm: r2(num(byScopeRows.find((r) => r.scope === 'FARM')?._sum.amount)),
        house: r2(num(byScopeRows.find((r) => r.scope === 'HOUSE')?._sum.amount)),
        stockValue: r2(views.reduce((s, v) => s + v.stockValue, 0)),
      },
      byCategory: byCat.map((c) => ({ category: c.category, amount: num(c._sum.amount) })).sort((a, b) => b.amount - a.amount),
      monthly: months,
      topItemsUsed: [...usedByItem.entries()]
        .map(([itemId, v]) => ({ itemId, name: itemMap.get(itemId)?.name || 'Archived item', unit: itemMap.get(itemId)?.unit || '', quantity: r3(v.quantity), cost: r2(v.cost) }))
        .sort((a, b) => b.cost - a.cost)
        .slice(0, 6),
      animalCosts,
      stock: {
        items: views.length,
        low: views.filter((v) => v.isLow).map((v) => ({ id: v.id, name: v.name, quantity: v.quantity, unit: v.unit, isOut: v.isOut })),
        expiring: views.filter((v) => v.isExpiring).map((v) => ({ id: v.id, name: v.name, expiresInDays: v.expiresInDays })),
      },
      recentExpenses: recent,
      // Who paid how much this period (settling up between partners).
      byPayer: byPayerRows
        .map((r) => ({
          userId: r.paidById,
          name: people.find((p) => p.id === r.paidById)?.name ?? (r.paidById ? 'Former member' : 'Not set'),
          amount: r2(num(r._sum.amount)),
          count: r._count,
        }))
        .sort((a, b) => b.amount - a.amount),
    });
  }),
);

/** What one animal has cost: purchase + direct expenses + stock used on it. */
router.get(
  '/animals/:animalId/costs',
  validate({ params: z.object({ animalId: id }) }),
  ah(async (req, res) => {
    const animal = await prisma.animal.findUnique({ where: { id: req.params.animalId } });
    if (!animal) throw notFound('Animal');
    await resolveHerd(req.user, animal.ownerId);
    const [expenses, usage] = await Promise.all([
      prisma.expense.findMany({ where: { animalId: animal.id }, orderBy: { spentAt: 'desc' } }),
      prisma.stockMovement.findMany({
        where: { animalId: animal.id, type: 'USAGE' },
        orderBy: { occurredAt: 'desc' },
        include: { item: { select: { id: true, name: true, unit: true, category: true } } },
      }),
    ]);
    const purchase = animal.acquisitionType === 'PURCHASED' ? num(animal.purchasePrice) : 0;
    const exp = r2(expenses.reduce((s, e) => s + num(e.amount), 0));
    const items = r2(usage.reduce((s, u) => s + num(u.totalCost), 0));
    const byItem = new Map();
    for (const u of usage) {
      const row = byItem.get(u.itemId) || { itemId: u.itemId, name: u.item.name, unit: u.item.unit, category: u.item.category, quantity: 0, cost: 0, times: 0 };
      row.quantity = r3(row.quantity - num(u.quantity));
      row.cost = r2(row.cost + num(u.totalCost));
      row.times += 1;
      byItem.set(u.itemId, row);
    }
    const days = animal.purchaseDate || animal.dateOfBirth ? Math.max(1, Math.round((Date.now() - (animal.purchaseDate || animal.dateOfBirth as Date).getTime()) / DAY)) : null;
    res.json({
      currency: await currencyOf(animal.ownerId),
      totals: { purchase, expenses: exp, items, care: r2(exp + items), total: r2(purchase + exp + items), carePerDay: days ? r2((exp + items) / days) : null },
      itemsUsed: [...byItem.values()].sort((a, b) => b.cost - a.cost),
      expenses: expenses.slice(0, 50),
      usage: usage.slice(0, 50).map((u) => ({ id: u.id, item: u.item, quantity: -num(u.quantity), cost: num(u.totalCost), occurredAt: u.occurredAt, note: u.note })),
    });
  }),
);

export default router;
export { ITEM_CATEGORIES, EXPENSE_CATEGORIES };
