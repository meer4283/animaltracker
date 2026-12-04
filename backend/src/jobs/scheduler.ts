/**
 * Alert scheduler (runs inside the worker process, one instance).
 * Every minute: dose-due alerts, missed-dose detection, reminders.
 * Hourly: top up open-ended medication courses, complete finished courses,
 * and re-enqueue AI reports stuck in QUEUED (e.g. broker was down).
 */
import { processRecurringExpenses } from '../services/recurring';
import cron from 'node-cron';
import env from '../config/env';
import logger from '../lib/logger';
import { prisma } from '../lib/prisma';
import { notify, notifyHerd } from '../services/notify';
import { sendToQueue, QUEUES } from '../lib/rabbitmq';
import { extendOpenEndedCourses } from '../services/doseSchedule';
import { sendWeatherAlerts } from './weatherAlerts';
import { sendExpiryAlerts } from '../services/inventory';

const MIN = 60 * 1000;
const fmtTime = (d: Date) => d.toISOString().slice(11, 16);

async function sendDueDoseAlerts() {
  const now = new Date();
  const doses = await prisma.medicationDose.findMany({
    where: {
      status: 'PENDING',
      reminderSentAt: null,
      scheduledAt: { lte: new Date(now.getTime() + env.DOSE_REMINDER_LEAD_MINUTES * MIN), gte: new Date(now.getTime() - 2 * 60 * MIN) },
      medication: { status: 'ACTIVE', alertsEnabled: true, animal: { status: 'ACTIVE' } },
    },
    include: { medication: { include: { animal: true } } },
    take: 500,
  });
  for (const dose of doses) {
    // Claim first so overlapping runs never double-send.
    const { count } = await prisma.medicationDose.updateMany({ where: { id: dose.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!count) continue;
    const { medication: med } = dose;
    await notifyHerd({
      ownerId: med.animal.ownerId,
      animalId: med.animalId,
      type: 'DOSE_DUE',
      title: `Medicine due: ${med.animal.name}`,
      body: `${med.name} ${med.dosage} (${med.route.replace('_', ' ').toLowerCase()}) due at ${fmtTime(dose.scheduledAt)} UTC`,
      data: { screen: 'Medication', animalId: med.animalId, medicationId: med.id, doseId: dose.id },
    });
  }
  return doses.length;
}

async function markMissedDoses() {
  const cutoff = new Date(Date.now() - env.DOSE_MISSED_AFTER_HOURS * 60 * MIN);
  const doses = await prisma.medicationDose.findMany({
    where: { status: 'PENDING', scheduledAt: { lt: cutoff }, medication: { status: 'ACTIVE' } },
    include: { medication: { include: { animal: true } } },
    take: 500,
  });
  for (const dose of doses) {
    const { count } = await prisma.medicationDose.updateMany({ where: { id: dose.id, status: 'PENDING' }, data: { status: 'MISSED' } });
    if (!count) continue;
    const { medication: med } = dose;
    if (med.alertsEnabled) {
      await notifyHerd({
        ownerId: med.animal.ownerId,
        animalId: med.animalId,
        type: 'DOSE_MISSED',
        title: `Missed dose: ${med.animal.name}`,
        body: `${med.name} ${med.dosage} scheduled ${dose.scheduledAt.toISOString().slice(0, 16).replace('T', ' ')} UTC was not recorded. Ask your vet whether to give it late or skip.`,
        data: { screen: 'Medication', animalId: med.animalId, medicationId: med.id, doseId: dose.id },
      });
    }
  }
  return doses.length;
}

async function sendDueReminders() {
  const now = new Date();
  const reminders = await prisma.reminder.findMany({
    where: { status: 'PENDING', dueAt: { lte: now } },
    include: { animal: true },
    take: 500,
  });
  for (const r of reminders) {
    const { count } = await prisma.reminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: r.source === 'ROUTINE' ? 'DONE' : 'SENT', sentAt: now } });
    // Routine alarms (daily feed etc.) don't wait for a tick: the next one is created below.
    if (!count) continue;
    if (r.animal && r.animal.status !== 'ACTIVE') continue;
    await notify({
      userId: r.userId,
      animalId: r.animalId,
      type: 'REMINDER',
      title: r.title,
      body: r.message || `Reminder${r.animal ? ` for ${r.animal.name}` : ''}`,
      data: { screen: 'Reminders', reminderId: r.id, animalId: r.animalId },
    });
    if (r.repeatDays) {
      await prisma.reminder.create({
        data: {
          userId: r.userId,
          animalId: r.animalId,
          type: r.type,
          title: r.title,
          message: r.message,
          repeatDays: r.repeatDays,
          dueAt: new Date(r.dueAt.getTime() + r.repeatDays * 24 * 60 * MIN),
          refType: r.refType,
          refId: r.refId,
          source: r.source,
          routineKey: r.routineKey,
        },
      });
    }
  }
  return reminders.length;
}

async function completeFinishedCourses() {
  const meds = await prisma.medication.findMany({
    where: { status: 'ACTIVE', OR: [{ endAt: { lt: new Date() } }, { totalDoses: { not: null } }] },
    select: { id: true, _count: { select: { doses: { where: { status: 'PENDING' } } } } },
  });
  const done = meds.filter((m) => m._count.doses === 0).map((m) => m.id);
  if (done.length) await prisma.medication.updateMany({ where: { id: { in: done } }, data: { status: 'COMPLETED' } });
  return done.length;
}

async function requeueStaleReports() {
  const stale = await prisma.aiReport.findMany({
    where: { status: 'QUEUED', createdAt: { lt: new Date(Date.now() - 5 * MIN) }, attempts: { lt: 3 } },
    select: { id: true },
    take: 50,
  });
  for (const r of stale) await sendToQueue(QUEUES.AI_REPORTS, { reportId: r.id });
  return stale.length;
}

function guard(name: string, fn: () => Promise<number>) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      const n = await fn();
      if (n) logger.info({ job: name, processed: n }, 'scheduler job');
    } catch (err) {
      logger.error({ err, job: name }, 'scheduler job failed');
    } finally {
      running = false;
    }
  };
}

function startScheduler() {
  const everyMinute = guard('minute', async () => (await sendDueDoseAlerts()) + (await markMissedDoses()) + (await sendDueReminders()));
  const hourly = guard('hourly', async () => (await extendOpenEndedCourses()) + (await completeFinishedCourses()) + (await requeueStaleReports()) + (await sendExpiryAlerts()) + (await processRecurringExpenses()));
  const weather = guard('weather', sendWeatherAlerts);
  const tasks = [cron.schedule('* * * * *', everyMinute), cron.schedule('7 * * * *', hourly), cron.schedule('20 */3 * * *', weather)];
  everyMinute();
  hourly();
  weather();
  logger.info('Alert scheduler started');
  return () => tasks.forEach((t) => t.stop());
}

export { startScheduler, sendDueDoseAlerts, markMissedDoses, sendDueReminders, completeFinishedCourses, requeueStaleReports };
