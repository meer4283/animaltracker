import type { Notification, NotificationType, User } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { queueEmail } from '../../services/email';
import { alertEmail } from '../../services/email/templates';
import { sendPush } from '../../services/push';

/** Emailed by default when the user hasn't picked types (SYSTEM is in-app only). */
const DEFAULT_EMAIL_TYPES: NotificationType[] = ['DOSE_DUE', 'DOSE_MISSED', 'REMINDER', 'HEALTH_ALERT', 'WEIGHT_ALERT', 'AI_REPORT_READY', 'WEATHER_ALERT', 'STOCK_ALERT'];
// Things that already sent their own email.
const SKIP_EMAIL_KINDS = new Set(['INVITATION']);

function wantsEmail(user: User | null | undefined, n: Pick<Notification, 'type' | 'data'>) {
  if (!user?.emailAlerts || !user.emailVerifiedAt || !user.isActive) return false;
  const kind = (n.data as { kind?: string } | null)?.kind;
  if (kind && SKIP_EMAIL_KINDS.has(kind)) return false;
  const types = Array.isArray(user.emailAlertTypes) ? (user.emailAlertTypes as NotificationType[]) : DEFAULT_EMAIL_TYPES;
  return types.includes(n.type);
}

/** Push delivery (FCM). Swappable in tests. */
const pushProvider = {
  send: (tokens: string[], msg: { title: string; body: string; data: Record<string, string> }) => sendPush(tokens, msg),
};

/** Queue: notifications.dispatch  payload: { notificationId } */
async function handleNotification({ notificationId }: { notificationId: number }) {
  const n = await prisma.notification.findUnique({ where: { id: notificationId }, include: { user: true, animal: { select: { name: true } } } });
  if (!n) return;

  // Email alert (separate queue, own retries). Only to verified addresses.
  if (wantsEmail(n.user, n)) {
    await queueEmail({
      to: n.user.email,
      ...alertEmail({ name: n.user.name, type: n.type, title: n.title, body: n.body, animalName: n.animal?.name }),
    });
  }

  const devices = await prisma.deviceToken.findMany({ where: { userId: n.userId } });
  if (!devices.length) return;
  const data = Object.fromEntries(
    Object.entries({ ...((n.data as Record<string, unknown>) || {}), notificationId: n.id, type: n.type, animalId: n.animalId }).map(([k, v]) => [k, String(v ?? '')]),
  );
  const result = await pushProvider.send(devices.map((d) => d.token), { title: n.title, body: n.body, data });
  if (result.dead.length) {
    // Uninstalled apps / expired tokens get cleaned up.
    await prisma.deviceToken.deleteMany({ where: { token: { in: result.dead } } });
  }
}

export { handleNotification, pushProvider, wantsEmail, DEFAULT_EMAIL_TYPES };
