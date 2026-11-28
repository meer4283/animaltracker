const { prisma } = require('../lib/prisma');

/**
 * Append an entry to an animal's timeline. Accepts an optional Prisma
 * transaction client so the timeline entry commits with the source record.
 */
function logActivity(
  { animalId, userId, type, title, description, refType, refId, metadata, occurredAt },
  db = prisma,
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
function removeActivitiesFor(refType, refId, db = prisma) {
  return db.activity.deleteMany({ where: { refType, refId } });
}

module.exports = { logActivity, removeActivitiesFor };
