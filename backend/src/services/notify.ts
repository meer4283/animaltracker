import type { NotificationType, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export type NotifyInput = {
  userId: number;
  animalId?: number | null;
  type: NotificationType;
  title: string;
  body: string;
  data?: Prisma.InputJsonObject;
};
import { sendToQueue, QUEUES } from '../lib/rabbitmq';
import { herdAudience } from './access';

/**
 * Persist an in-app notification and queue it for push delivery.
 * The DB row is the source of truth (the app's Alerts screen reads it), so a
 * broker outage only delays push, never loses the alert.
 */
async function notify({ userId, animalId, type, title, body, data }: NotifyInput) {
  const notification = await prisma.notification.create({
    data: { userId, animalId: animalId ?? null, type, title, body, data: data ?? undefined },
  });
  await sendToQueue(QUEUES.NOTIFICATIONS, { notificationId: notification.id });
  return notification;
}

/** Notify the herd owner and every team member about one of their animals. */
async function notifyHerd({ ownerId, ...rest }: Omit<NotifyInput, 'userId'> & { ownerId: number }) {
  const users = await herdAudience(ownerId);
  return Promise.all(users.map((userId) => notify({ ...rest, userId })));
}

export { notify, notifyHerd };
