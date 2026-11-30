import { prisma } from '../../lib/prisma';
import { notifyHerd } from '../../services/notify';

const DAY = 86400000;
const LOSS_ALERT_PCT = 5; // % drop between consecutive weigh-ins within 45 days

/** Queue: events.weight-analysis  (routing key weight.recorded) */
async function handleWeightRecorded({ animalId, weightRecordId }: { animalId: number; weightRecordId: number }) {
  const record = await prisma.weightRecord.findUnique({ where: { id: weightRecordId }, include: { animal: true } });
  if (!record) return;
  const previous = await prisma.weightRecord.findFirst({
    where: { animalId, recordedAt: { lt: record.recordedAt } },
    orderBy: { recordedAt: 'desc' },
  });
  if (!previous) return;
  const days = (record.recordedAt.getTime() - previous.recordedAt.getTime()) / DAY;
  const pct = ((record.weightKg - previous.weightKg) / previous.weightKg) * 100;
  if (pct <= -LOSS_ALERT_PCT && days <= 45) {
    await notifyHerd({
      ownerId: record.animal.ownerId,
      animalId,
      type: 'WEIGHT_ALERT',
      title: `${record.animal.name} lost ${Math.abs(pct).toFixed(1)}% body weight`,
      body: `Weight dropped from ${previous.weightKg} kg to ${record.weightKg} kg in ${Math.round(days)} days. Check appetite, water intake, parasites and signs of illness, or ask the AI vet.`,
      data: { screen: 'Weight', animalId },
    });
  }
}

/** Queue: events.health-analysis  (routing key health.recorded) */
async function handleHealthRecorded({ animalId, healthRecordId }: { animalId: number; healthRecordId: number }) {
  const hr = await prisma.healthRecord.findUnique({ where: { id: healthRecordId }, include: { animal: true } });
  if (!hr) return;
  const fever = hr.temperatureC != null && hr.temperatureC >= 40;
  if (hr.severity === 'HIGH' || hr.severity === 'CRITICAL' || fever) {
    await notifyHerd({
      ownerId: hr.animal.ownerId,
      animalId,
      type: 'HEALTH_ALERT',
      title: `${hr.animal.name}: ${hr.severity === 'CRITICAL' ? 'critical' : 'serious'} health issue logged`,
      body: `${hr.title}${fever ? ` · temperature ${hr.temperatureC}°C` : ''}. Monitor closely and contact your vet if the condition worsens.`,
      data: { screen: 'Health', animalId, healthRecordId },
    });
  }
}

export { handleWeightRecorded, handleHealthRecorded };
