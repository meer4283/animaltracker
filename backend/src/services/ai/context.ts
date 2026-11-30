import { prisma } from '../../lib/prisma';

const DAY = 86400000;
type DateLike = Date | string | null | undefined;
const d = (x: DateLike) => (x ? new Date(x).toISOString().slice(0, 10) : null);
const dt = (x: DateLike) => (x ? new Date(x).toISOString().slice(0, 16).replace('T', ' ') : null);
const clean = (obj: Record<string, unknown>) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && v !== ''));

/**
 * Builds a compact, factual snapshot of an animal for the AI experts.
 * Kept deterministic (stable ordering) so repeated requests can share cache.
 */
async function buildAnimalContext(animalId: number) {
  const a = await prisma.animal.findUnique({
    where: { id: animalId },
    include: {
      dam: { select: { name: true, tagNumber: true } },
      sire: { select: { name: true, tagNumber: true } },
      weightRecords: { orderBy: { recordedAt: 'asc' } },
      healthRecords: { orderBy: { recordedAt: 'desc' }, take: 25 },
      reproduction: { orderBy: { eventDate: 'desc' }, take: 20 },
      medications: {
        orderBy: { startAt: 'desc' },
        take: 15,
        include: { doses: { orderBy: { scheduledAt: 'asc' } } },
      },
      activities: { where: { type: { in: ['NOTE', 'FEEDING'] } }, orderBy: { occurredAt: 'desc' }, take: 10 },
    },
  });
  if (!a) return null;

  const now = Date.now();
  const ageMonths = a.dateOfBirth ? Math.floor((now - a.dateOfBirth.getTime()) / (30.44 * DAY)) : null;

  // Weights: full history can be long - keep last 24 points plus monthly endpoints.
  const weights = a.weightRecords;
  const monthly = new Map<string, number>();
  for (const w of weights) monthly.set(w.recordedAt.toISOString().slice(0, 7), w.weightKg);
  let growth: Record<string, number | string | null> | null = null;
  if (weights.length >= 2) {
    const first = weights[0];
    const last = weights[weights.length - 1];
    const days = Math.max(1, (last.recordedAt.getTime() - first.recordedAt.getTime()) / DAY);
    growth = {
      firstKg: first.weightKg,
      firstDate: d(first.recordedAt),
      latestKg: last.weightKg,
      latestDate: d(last.recordedAt),
      totalGainKg: +(last.weightKg - first.weightKg).toFixed(1),
      avgDailyGainKg: +((last.weightKg - first.weightKg) / days).toFixed(3),
    };
  }

  const snapshot = {
    today: d(new Date()),
    animal: clean({
      name: a.name,
      tag: a.tagNumber,
      species: a.species,
      breed: a.breed,
      gender: a.gender,
      dateOfBirth: d(a.dateOfBirth),
      ageMonths,
      color: a.color,
      status: a.status,
      currentWeightKg: a.currentWeightKg,
      dam: a.dam ? `${a.dam.name}${a.dam.tagNumber ? ` (${a.dam.tagNumber})` : ''}` : null,
      sire: a.sire ? `${a.sire.name}${a.sire.tagNumber ? ` (${a.sire.tagNumber})` : ''}` : null,
      notes: a.notes,
    }),
    purchase: a.acquisitionType === 'PURCHASED'
      ? clean({
        date: d(a.purchaseDate),
        price: a.purchasePrice ? Number(a.purchasePrice) : null,
        currency: a.purchaseCurrency,
        source: a.purchaseSource,
        weightKg: a.purchaseWeightKg,
        daysOwned: a.purchaseDate ? Math.floor((now - a.purchaseDate.getTime()) / DAY) : null,
      })
      : { acquisition: a.acquisitionType },
    growth,
    monthlyWeightsKg: Object.fromEntries(monthly),
    recentWeighIns: weights.slice(-24).map((w) => clean({ date: d(w.recordedAt), kg: w.weightKg, method: w.method, bcs: w.bodyConditionScore ? Number(w.bodyConditionScore) : null, note: w.note })),
    healthRecords: a.healthRecords.map((h) => clean({
      date: d(h.recordedAt),
      type: h.type,
      title: h.title,
      severity: h.severity,
      symptoms: h.symptoms,
      diagnosis: h.diagnosis,
      treatment: h.treatment,
      temperatureC: h.temperatureC,
      heartRateBpm: h.heartRateBpm,
      respiratoryRate: h.respiratoryRate,
      vet: h.vetName,
      nextDue: d(h.nextDueDate),
    })),
    medications: a.medications.map((m) => {
      const due = m.doses.filter((x) => x.scheduledAt.getTime() <= now);
      const lastTaken = [...m.doses].reverse().find((x) => x.status === 'TAKEN');
      return clean({
        name: m.name,
        dosage: m.dosage,
        route: m.route,
        purpose: m.purpose,
        everyHours: m.intervalHours,
        start: dt(m.startAt),
        end: dt(m.endAt),
        totalDoses: m.totalDoses,
        status: m.status,
        withdrawalDays: m.withdrawalDays,
        prescribedBy: m.prescribedBy,
        instructions: m.instructions,
        dosesDueSoFar: due.length,
        taken: due.filter((x) => x.status === 'TAKEN').length,
        skipped: due.filter((x) => x.status === 'SKIPPED').length,
        missed: due.filter((x) => x.status === 'MISSED' || (x.status === 'PENDING' && x.scheduledAt.getTime() < now - 6 * 3600000)).length,
        lastGiven: dt(lastTaken?.givenAt),
        nextDue: dt(m.doses.find((x) => x.status === 'PENDING' && x.scheduledAt.getTime() >= now)?.scheduledAt),
      });
    }),
    reproduction: a.reproduction.map((r) => clean({
      date: d(r.eventDate),
      event: r.eventType,
      sire: r.sireInfo,
      result: r.pregnancyResult,
      expectedDue: d(r.expectedDueDate),
      offspring: r.offspringCount,
      complications: r.complications,
      notes: r.notes,
    })),
    ownerNotes: a.activities.map((x) => clean({ date: d(x.occurredAt), type: x.type, title: x.title, detail: x.description })),
  };
  return snapshot;
}

export type AnimalSnapshot = NonNullable<Awaited<ReturnType<typeof buildAnimalContext>>>;
const contextToText = (snapshot: AnimalSnapshot) =>
  `Animal record from the farm app (JSON). Dates are YYYY-MM-DD, weights in kg.\n<animal_record>\n${JSON.stringify(snapshot)}\n</animal_record>`;

export { buildAnimalContext, contextToText };
