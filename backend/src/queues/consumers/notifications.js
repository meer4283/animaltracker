const { prisma } = require('../../lib/prisma');
const logger = require('../../lib/logger');

/**
 * Push delivery provider. Out of the box this only logs; plug in FCM/APNs here
 * (e.g. firebase-admin `messaging().sendEachForMulticast`). The mobile app also
 * polls /api/notifications and schedules local alerts for upcoming doses, so
 * alerts work without a push provider.
 */
const pushProvider = {
  async send(tokens, { title, body, data }) {
    logger.info({ devices: tokens.length, title }, '[push] would deliver notification');
    return { success: tokens.length, failed: [] };
    // Example FCM implementation:
    // const res = await admin.messaging().sendEachForMulticast({ tokens, notification: { title, body }, data });
    // return { success: res.successCount, failed: res.responses.map((r, i) => (!r.success ? tokens[i] : null)).filter(Boolean) };
  },
};

/** Queue: notifications.dispatch  payload: { notificationId } */
async function handleNotification({ notificationId }) {
  const n = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!n) return;
  const devices = await prisma.deviceToken.findMany({ where: { userId: n.userId } });
  if (!devices.length) return;
  const data = Object.fromEntries(
    Object.entries({ ...(n.data || {}), notificationId: n.id, type: n.type, animalId: n.animalId }).map(([k, v]) => [k, String(v ?? '')]),
  );
  const result = await pushProvider.send(devices.map((d) => d.token), { title: n.title, body: n.body, data });
  if (result.failed.length) {
    // Invalid / unregistered tokens get cleaned up.
    await prisma.deviceToken.deleteMany({ where: { token: { in: result.failed } } });
  }
}

module.exports = { handleNotification, pushProvider };
