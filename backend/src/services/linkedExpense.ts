/**
 * Expenses that belong to another record: a health record's vet cost, a
 * medicine course's cost, a flock's purchase, a bird sale... The source owns the
 * expense: saving the source creates or updates it, a zero cost or deleting the
 * source removes it. Users edit these costs on the source, not in Expenses.
 */
import type { CostScope, ExpenseCategory } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma';
import { r2 } from './inventory';

export type SourceType = 'health_record' | 'medication' | 'flock' | 'flock_event' | 'recurring_expense';

export const SOURCE_LABEL: Record<SourceType, string> = {
  health_record: 'health record',
  medication: 'medicine course',
  flock: 'flock',
  flock_event: 'flock record',
  recurring_expense: 'recurring payment',
};

export async function ownerCurrency(ownerId: number, db: Tx | typeof prisma = prisma) {
  const owner = await db.user.findUnique({ where: { id: ownerId }, select: { currency: true } });
  return owner?.currency || 'USD';
}

export interface LinkedExpenseInput {
  sourceType: Exclude<SourceType, 'recurring_expense'>;
  sourceId: number;
  ownerId: number;
  /** null / 0 removes the expense. */
  amount: number | null | undefined;
  category: ExpenseCategory;
  description: string;
  spentAt: Date;
  userId: number;
  animalId?: number | null;
  flockId?: number | null;
  vendor?: string | null;
  scope?: CostScope;
}

/** Create, update or remove the expense owned by a record. */
export async function syncLinkedExpense(input: LinkedExpenseInput, db: Tx | typeof prisma = prisma) {
  const existing = await db.expense.findFirst({ where: { sourceType: input.sourceType, sourceId: input.sourceId } });
  const amount = input.amount == null ? 0 : r2(Number(input.amount));
  if (!(amount > 0)) {
    if (existing) await db.expense.delete({ where: { id: existing.id } });
    return null;
  }
  const data = {
    category: input.category,
    amount,
    spentAt: input.spentAt,
    description: input.description.slice(0, 255),
    vendor: input.vendor ?? null,
    animalId: input.animalId ?? null,
    flockId: input.flockId ?? null,
    scope: input.scope ?? 'FARM',
  };
  if (existing) return db.expense.update({ where: { id: existing.id }, data });
  return db.expense.create({
    data: {
      ...data,
      ownerId: input.ownerId,
      currency: await ownerCurrency(input.ownerId, db),
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      createdBy: input.userId,
      paidById: input.userId,
    },
  });
}

export async function removeLinkedExpense(sourceType: SourceType, sourceIds: number | number[], db: Tx | typeof prisma = prisma) {
  const ids = Array.isArray(sourceIds) ? sourceIds : [sourceIds];
  if (!ids.length) return;
  await db.expense.deleteMany({ where: { sourceType, sourceId: { in: ids } } });
}
