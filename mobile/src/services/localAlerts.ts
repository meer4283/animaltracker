/**
 * On-device medicine alerts. The server schedules doses and sends in-app
 * notifications; this mirrors the next 72h of pending doses as local
 * notifications so alarms fire even when offline or without a push provider.
 */
import notifee, { AndroidImportance, AuthorizationStatus, TriggerType } from '@notifee/react-native';
import { alertsApi } from '../api/endpoints';

const CHANNEL_ID = 'medicine-doses';
const PREFIX = 'dose-';

export async function initLocalAlerts(): Promise<boolean> {
  const settings = await notifee.requestPermission();
  await notifee.createChannel({
    id: CHANNEL_ID,
    name: 'Medicine doses',
    importance: AndroidImportance.HIGH,
    sound: 'default',
    vibration: true,
  });
  return settings.authorizationStatus >= AuthorizationStatus.AUTHORIZED;
}

/** Re-sync scheduled alarms with the server's upcoming dose list. */
export async function syncDoseAlerts(): Promise<number> {
  const doses = await alertsApi.upcomingDoses(72);
  const existing = (await notifee.getTriggerNotificationIds()).filter((id) => id.startsWith(PREFIX));
  const wanted = new Set(doses.map((d) => `${PREFIX}${d.id}`));

  // Cancel alarms for doses that were given, skipped or rescheduled.
  const stale = existing.filter((id) => !wanted.has(id));
  if (stale.length) await notifee.cancelTriggerNotifications(stale);

  let scheduled = 0;
  for (const dose of doses) {
    const at = new Date(dose.scheduledAt).getTime();
    if (at <= Date.now() + 5000) continue;
    await notifee.createTriggerNotification(
      {
        id: `${PREFIX}${dose.id}`,
        title: `💊 ${dose.medication.animal.name}: ${dose.medication.name}`,
        body: `Give ${dose.medication.dosage} now`,
        data: { animalId: String(dose.medication.animal.id), medicationId: String(dose.medication.id), doseId: String(dose.id) },
        android: { channelId: CHANNEL_ID, pressAction: { id: 'default' }, smallIcon: 'ic_launcher' },
        ios: { sound: 'default' },
      },
      { type: TriggerType.TIMESTAMP, timestamp: at, alarmManager: { allowWhileIdle: true } },
    );
    scheduled += 1;
  }
  return scheduled;
}

export async function clearDoseAlerts() {
  const ids = (await notifee.getTriggerNotificationIds()).filter((id) => id.startsWith(PREFIX));
  if (ids.length) await notifee.cancelTriggerNotifications(ids);
}
