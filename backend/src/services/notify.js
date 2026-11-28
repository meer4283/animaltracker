const { prisma } = require('../lib/prisma');
const { sendToQueue, QUEUES } = require('../lib/rabbitmq');

/**
 * Persist an in-app notification and queue it for push delivery.
 * The DB row is the source of truth (the app's Alerts screen reads it), so a
 * broker outage only delays push, never loses the alert.
 */
async function notify({ userId, animalId, type, title, body, data }) {
  const notification = await prisma.notification.create({
    data: { userId, animalId: animalId ?? null, type, title, body, data: data ?? undefined },
  });
  await sendToQueue(QUEUES.NOTIFICATIONS, { notificationId: notification.id });
  return notification;
}

module.exports = { notify };
