import type { ActivityType, Prisma } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma';

export type ActivityInput = {
  animalId: number;
  userId?: number | null;
  type: ActivityType;
  title: string;
  description?: string | null;
  refType?: string | null;
  refId?: number | null;
  metadata?: Prisma.InputJsonValue;
  occurredAt?: Date;
};

/**
 * Append an entry to an animal's timeline. Accepts an optional Prisma
 * transaction client so the timeline entry commits with the source record.
 */
function logActivity(
  { animalId, userId, type, title, description, refType, refId, metadata, occurredAt }: ActivityInput,
  db: Tx = prisma,
) {
  return db.activity.create({
    data: {
      animalId,
      userId: userId ?? null,
      type,
      title: title.slice(0, 191),
      description: description ?? null,
      refType: refType ?? null,
      refId: refId ?? null,
      metadata: metadata ?? undefined,
      occurredAt: occurredAt ?? new Date(),
    },
  });
}

/** Remove timeline entries pointing at a deleted record. */
function removeActivitiesFor(refType: string, refId: number, db: Tx = prisma) {
  return db.activity.deleteMany({ where: { refType, refId } });
}

export { logActivity, removeActivitiesFor };
