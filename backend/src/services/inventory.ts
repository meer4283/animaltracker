/**
 * Farm stock engine.
 *
 * Quantities are kept in each item's base unit (ml, kg, L, dose...). Costs use
 * a running weighted-average cost per unit:
 *   buy 1000 ml for 50     -> avg 0.05 / ml
 *   use 5 x 50 ml          -> 250 ml out, cost 12.50, split 2.50 per animal
 * Every change is a stock_movements row (signed quantity), written inside a
 * transaction that locks the item row, so parallel uses can't oversell.
 */
import crypto from 'crypto';
import type { ActivityType, ExpenseCategory, InventoryItem, ItemCategory, StockMovement, StockMovementType } from '@prisma/client';
import { prisma, Prisma, type Tx } from '../lib/prisma';
import { badRequest } from '../lib/errors';
import { notifyHerd } from './notify';
import logger from '../lib/logger';
import { errMsg } from '../lib/errors';

const ITEM_TO_EXPENSE: Record<ItemCategory, ExpenseCategory> = {
  FEED: 'FEED',
  SUPPLEMENT: 'FEED',
  MEDICINE: 'MEDICINE',
  DEWORMER: 'MEDICINE',
  VACCINE: 'MEDICINE',
  FUEL: 'FUEL',
  EQUIPMENT: 'EQUIPMENT',
  BEDDING: 'SUPPLIES',
  CLEANING: 'SUPPLIES',
  HOUSEHOLD: 'HOUSEHOLD',
  OTHER: 'SUPPLIES',
};
const ITEM_TO_ACTIVITY: Partial<Record<ItemCategory, ActivityType>> = { FEED: 'FEEDING', SUPPLEMENT: 'FEEDING', MEDICINE: 'MEDICATION', DEWORMER: 'MEDICATION', VACCINE: 'MEDICATION' };

const num = (d: Prisma.Decimal | number | string | null | undefined): number => (d == null ? 0 : Number(d));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtQty = (q: number, unit: string) => `${Number(r3(q)).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit}`;

/** Lock the item row for the rest of the transaction and return it fresh. */
async function lockItem(tx: Tx, itemId: number) {
  await tx.$queryRaw`SELECT id FROM inventory_items WHERE id = ${itemId} FOR UPDATE`;
  return tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId } });
}

/**
 * Stock coming in (PURCHASE or OPENING). Optionally records the matching expense.
 * quantity in base units; totalCost for the whole lot.
 */
export type AddStockInput = {
  quantity: number;
  totalCost?: number;
  supplier?: string | null;
  occurredAt?: Date;
  note?: string | null;
  recordExpense?: boolean;
  userId: number;
  type?: Extract<StockMovementType, 'PURCHASE' | 'OPENING'>;
  expiryDate?: Date | null;
  currency: string;
  /** Team member who paid for the purchase (defaults to the user recording it). */
  paidById?: number | null;
};

async function addStock(tx: Tx, itemId: number, { quantity, totalCost = 0, supplier, occurredAt = new Date(), note, recordExpense = true, userId, type = 'PURCHASE', expiryDate, currency, paidById }: AddStockInput) {
  if (!(quantity > 0)) throw badRequest('Quantity must be more than 0');
  const item = await lockItem(tx, itemId);
  const onHand = Math.max(0, num(item.quantity));
  const unitCost = quantity ? totalCost / quantity : 0;
  const newAvg = onHand + quantity > 0 ? (onHand * num(item.avgUnitCost) + totalCost) / (onHand + quantity) : unitCost;

  let expense = null;
  if (recordExpense && totalCost > 0) {
    expense = await tx.expense.create({
      data: {
        ownerId: item.ownerId,
        category: ITEM_TO_EXPENSE[item.category] || 'SUPPLIES',
        scope: item.scope,
        amount: r2(totalCost),
        currency,
        spentAt: occurredAt,
        description: `${item.name}: ${fmtQty(quantity, item.unit)}`,
        vendor: supplier || null,
        itemId: item.id,
        createdBy: userId,
        paidById: paidById ?? userId,
      },
    });
  }
  const movement = await tx.stockMovement.create({
    data: {
      itemId: item.id,
      ownerId: item.ownerId,
      type,
      quantity: r3(quantity),
      unitCost: unitCost,
      totalCost: r2(totalCost),
      expenseId: expense?.id ?? null,
      note: note || null,
      occurredAt,
      createdBy: userId,
    },
  });
  const after = num(item.quantity) + quantity;
  const updated = await tx.inventoryItem.update({
    where: { id: item.id },
    data: {
      quantity: r3(after),
      avgUnitCost: newAvg,
      ...(supplier && { supplier }),
      ...(expiryDate !== undefined && { expiryDate }),
      // Restocked above the threshold: allow a new low-stock alert later.
      ...(item.lowStockThreshold != null && after > num(item.lowStockThreshold) && { lowStockAlertedAt: null }),
      ...(expiryDate !== undefined && { expiryAlertedAt: null }),
    },
  });
  return { item: updated, movement, expense };
}

/**
 * Stock going out. lines = [{ animalId?, quantity }]. All lines share a batch id
 * so "dewormed 5 animals" can be shown and undone as one action.
 */
export type UsageLine = { animalId?: number | null; quantity: number };
export type UseStockInput = {
  lines: UsageLine[];
  occurredAt?: Date;
  note?: string | null;
  userId: number;
  allowNegative?: boolean;
  refType?: string | null;
  refId?: number | null;
};

async function useStock(tx: Tx, itemId: number, { lines, occurredAt = new Date(), note, userId, allowNegative = false, refType, refId }: UseStockInput) {
  const total = r3(lines.reduce((sum, l) => sum + l.quantity, 0));
  if (!(total > 0)) throw badRequest('Amount must be more than 0');
  const item = await lockItem(tx, itemId);
  if (!allowNegative && total > num(item.quantity) + 1e-9) {
    throw badRequest(`Not enough ${item.name}: ${fmtQty(num(item.quantity), item.unit)} left, ${fmtQty(total, item.unit)} needed`, {
      reason: 'INSUFFICIENT_STOCK',
      available: num(item.quantity),
      needed: total,
    });
  }
  const avg = num(item.avgUnitCost);
  const batchId = lines.length > 1 ? crypto.randomUUID() : null;
  const movements = [];
  for (const l of lines) {
    movements.push(
      await tx.stockMovement.create({
        data: {
          itemId: item.id,
          ownerId: item.ownerId,
          type: 'USAGE',
          quantity: -r3(l.quantity),
          unitCost: avg,
          totalCost: r2(l.quantity * avg),
          animalId: l.animalId ?? null,
          batchId,
          refType: refType || null,
          refId: refId ?? null,
          note: note || null,
          occurredAt,
          createdBy: userId,
        },
      }),
    );
  }
  const updated = await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: r3(num(item.quantity) - total) } });
  return { item: updated, movements, batchId, total, cost: r2(total * avg) };
}

/** Set a counted quantity, or record waste (expired, spilled, damaged). */
export type AdjustInput = {
  newQuantity?: number;
  wasteQuantity?: number;
  reason?: string;
  note?: string | null;
  userId: number;
  occurredAt?: Date;
};

async function adjustStock(tx: Tx, itemId: number, { newQuantity, wasteQuantity, reason, note, userId, occurredAt = new Date() }: AdjustInput) {
  const item = await lockItem(tx, itemId);
  const current = num(item.quantity);
  const delta = wasteQuantity != null ? -wasteQuantity : (newQuantity ?? current) - current;
  if (Math.abs(delta) < 1e-9) return { item, movement: null };
  if (wasteQuantity != null && wasteQuantity > current + 1e-9) throw badRequest(`Only ${fmtQty(current, item.unit)} in stock`);
  const avg = num(item.avgUnitCost);
  const movement = await tx.stockMovement.create({
    data: {
      itemId: item.id,
      ownerId: item.ownerId,
      type: wasteQuantity != null ? 'WASTE' : 'ADJUSTMENT',
      quantity: r3(delta),
      unitCost: avg,
      totalCost: r2(Math.abs(delta) * avg),
      note: [reason, note].filter(Boolean).join(': ') || null,
      occurredAt,
      createdBy: userId,
    },
  });
  const updated = await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: r3(current + delta) } });
  return { item: updated, movement };
}

/** Undo movements (one, or a whole usage batch): restore stock, drop linked expense/health records. */
async function reverseMovements(tx: Tx, movements: StockMovement[]) {
  if (!movements.length) return null;
  const item = await lockItem(tx, movements[0].itemId);
  let qty = num(item.quantity);
  let avg = num(item.avgUnitCost);
  for (const m of movements) {
    const q = num(m.quantity);
    if (q > 0 && (m.type === 'PURCHASE' || m.type === 'OPENING')) {
      // Take the purchase back out of the average.
      const remaining = qty - q;
      avg = remaining > 0 ? Math.max(0, (qty * avg - num(m.totalCost)) / remaining) : avg;
    }
    qty -= q;
    if (m.expenseId) await tx.expense.deleteMany({ where: { id: m.expenseId } });
    if (m.healthRecordId) {
      await tx.activity.deleteMany({ where: { refType: 'health_record', refId: m.healthRecordId } });
      await tx.reminder.deleteMany({ where: { refType: 'health_record', refId: m.healthRecordId } });
      await tx.healthRecord.deleteMany({ where: { id: m.healthRecordId } });
    }
    await tx.activity.deleteMany({ where: { refType: 'stock_movement', refId: m.id } });
  }
  await tx.stockMovement.deleteMany({ where: { id: { in: movements.map((m) => m.id) } } });
  return tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: r3(qty), avgUnitCost: avg } });
}

/** Low-stock alert, once per dip below the threshold (outside the transaction). */
async function checkLowStock(item: InventoryItem) {
  try {
    if (item.lowStockThreshold == null || item.lowStockAlertedAt || item.archived) return;
    if (num(item.quantity) > num(item.lowStockThreshold)) return;
    const { count } = await prisma.inventoryItem.updateMany({ where: { id: item.id, lowStockAlertedAt: null }, data: { lowStockAlertedAt: new Date() } });
    if (!count) return;
    await notifyHerd({
      ownerId: item.ownerId,
      type: 'STOCK_ALERT',
      title: num(item.quantity) <= 0 ? `Out of ${item.name}` : `Running low: ${item.name}`,
      body: `${fmtQty(Math.max(0, num(item.quantity)), item.unit)} left (alert at ${fmtQty(num(item.lowStockThreshold), item.unit)}). Time to restock.`,
      data: { screen: 'InventoryItem', itemId: item.id, kind: 'LOW_STOCK' },
    });
  } catch (err) {
    logger.warn({ err: errMsg(err), itemId: item.id }, 'low stock check failed');
  }
}

/** Items expiring within 14 days (hourly job). */
async function sendExpiryAlerts() {
  const soon = new Date(Date.now() + 14 * 86400000);
  const items = await prisma.inventoryItem.findMany({
    where: { archived: false, expiryAlertedAt: null, expiryDate: { not: null, lte: soon }, quantity: { gt: 0 } },
    take: 200,
  });
  for (const item of items) {
    const { count } = await prisma.inventoryItem.updateMany({ where: { id: item.id, expiryAlertedAt: null }, data: { expiryAlertedAt: new Date() } });
    if (!count) continue;
    const expiry = item.expiryDate as Date; // query filters expiryDate not null
    const days = Math.round((expiry.getTime() - Date.now()) / 86400000);
    await notifyHerd({
      ownerId: item.ownerId,
      type: 'STOCK_ALERT',
      title: days < 0 ? `${item.name} has expired` : `${item.name} expires ${days <= 1 ? 'tomorrow' : `in ${days} days`}`,
      body: `${fmtQty(num(item.quantity), item.unit)} in stock, expiry ${expiry.toISOString().slice(0, 10)}. Use it first or record it as waste.`,
      data: { screen: 'InventoryItem', itemId: item.id, kind: 'EXPIRY' },
    });
  }
  return items.length;
}

const decimal = (n: number) => new Prisma.Decimal(n);

export { ITEM_TO_EXPENSE, ITEM_TO_ACTIVITY, addStock, useStock, adjustStock, reverseMovements, checkLowStock, sendExpiryAlerts, fmtQty, num, r2, r3, decimal };
