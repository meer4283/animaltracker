const { prisma } = require('../lib/prisma');

const HOUR = 3600 * 1000;
const MAX_DOSES_PER_BATCH = 500;
const OPEN_ENDED_HORIZON_DAYS = 7;

/**
 * Compute dose times for a medication course.
 *  - total_doses set     -> exactly that many doses
 *  - end_at set          -> every interval until end_at
 *  - neither (open-ended)-> rolling window, extended daily by the scheduler
 */
function computeDoseTimes(med, { from, horizonEnd } = {}) {
  const interval = med.intervalHours * HOUR;
  const start = new Date(med.startAt).getTime();
  const times = [];
  const limitEnd = med.endAt
    ? new Date(med.endAt).getTime()
    : horizonEnd
      ? horizonEnd.getTime()
      : Date.now() + OPEN_ENDED_HORIZON_DAYS * 24 * HOUR;
  const fromTs = from ? from.getTime() : start;

  for (let i = 0, t = start; times.length < MAX_DOSES_PER_BATCH; i += 1, t = start + i * interval) {
    if (med.totalDoses && i >= med.totalDoses) break;
    if (!med.totalDoses && t > limitEnd) break;
    if (t >= fromTs) times.push(new Date(t));
  }
  return times;
}

async function generateDoses(med, db = prisma, opts = {}) {
  const times = computeDoseTimes(med, opts);
  if (!times.length) return 0;
  const res = await db.medicationDose.createMany({
    data: times.map((scheduledAt) => ({ medicationId: med.id, scheduledAt })),
    skipDuplicates: true,
  });
  return res.count;
}

/** Replace future pending doses after a schedule edit (keeps history intact). */
async function regenerateFutureDoses(med, db = prisma) {
  const now = new Date();
  await db.medicationDose.deleteMany({
    where: { medicationId: med.id, status: 'PENDING', scheduledAt: { gte: now } },
  });
  return generateDoses(med, db, { from: now });
}

/** Called by the scheduler: keep open-ended courses topped up. */
async function extendOpenEndedCourses() {
  const meds = await prisma.medication.findMany({
    where: { status: 'ACTIVE', endAt: null, totalDoses: null },
  });
  const horizonEnd = new Date(Date.now() + OPEN_ENDED_HORIZON_DAYS * 24 * HOUR);
  let created = 0;
  for (const med of meds) {
    const last = await prisma.medicationDose.findFirst({
      where: { medicationId: med.id },
      orderBy: { scheduledAt: 'desc' },
    });
    const from = last ? new Date(last.scheduledAt.getTime() + 1) : new Date(med.startAt);
    created += await generateDoses(med, prisma, { from, horizonEnd });
  }
  return created;
}

module.exports = { computeDoseTimes, generateDoses, regenerateFutureDoses, extendOpenEndedCourses };
