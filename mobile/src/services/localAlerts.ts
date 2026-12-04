/**
 * On-device alarms. The server schedules doses and reminders and sends in-app
 * notifications; this mirrors the next 72h of doses and the next 7 days of
 * reminders (daily routines expanded) as local alarms, so they ring with the
 * chosen ringtone even offline or without push.
 *
 * Android: ALARM mode loops the ringtone until stopped and lights up the
 * screen. iOS: the ringtone plays once (up to 30 s), a system limit.
 */
import { Platform } from 'react-native';
import notifee, {
  AndroidCategory,
  AndroidImportance,
  AndroidVisibility,
  AuthorizationStatus,
  EventType,
  TriggerType,
  type Event,
  type Notification,
} from '@notifee/react-native';
import { alertsApi, authApi } from '../api/endpoints';
import type { AlarmMode, AlarmSound } from '../api/types';

export const ALARM_SOUNDS: { key: AlarmSound; label: string }[] = [
  { key: 'farm_bell', label: '🔔 Farm bell' },
  { key: 'morning', label: '🌅 Morning' },
  { key: 'chime', label: '🎐 Chime' },
  { key: 'alarm_beep', label: '⏰ Beeper' },
  { key: 'default', label: '📱 Phone default' },
];

const DOSE = 'dose-';
const REM = 'rem-';
const SNOOZE = 'snooze-';
const PREFIXES = [DOSE, REM];
/** iOS keeps at most 64 pending local notifications per app. */
const MAX_PENDING = 60;
const DAY = 86400000;

let prefs: { sound: AlarmSound; mode: AlarmMode } | null = null;
/** Called when the user is loaded or changes their ringtone. */
export function setAlarmPrefs(p: { sound?: AlarmSound | null; mode?: AlarmMode | null }) {
  prefs = { sound: p.sound || 'farm_bell', mode: p.mode || 'ALARM' };
}
async function currentPrefs() {
  if (!prefs) {
    const u = await authApi.me().catch(() => null);
    setAlarmPrefs({ sound: u?.alarmSound, mode: u?.alarmMode });
  }
  return prefs!;
}

/** Android channel sounds can't change after creation: one channel per ringtone and mode. */
async function channelFor(sound: AlarmSound, mode: AlarmMode) {
  const id = `alarm-${sound}-${mode.toLowerCase()}`;
  await notifee.createChannel({
    id,
    name: `${ALARM_SOUNDS.find((s) => s.key === sound)?.label.replace(/^\S+\s/, '') || sound} ${mode === 'ALARM' ? 'alarm' : 'notification'}`,
    description: 'Feeding, reminder and medicine alarms',
    importance: AndroidImportance.HIGH,
    visibility: AndroidVisibility.PUBLIC,
    sound,
    vibration: true,
    vibrationPattern: [300, 600, 300, 600],
    bypassDnd: mode === 'ALARM',
  });
  return id;
}

async function alarmNotification(base: { id: string; title: string; body: string; data: Record<string, string> }, p = prefs!): Promise<Notification> {
  const ring = p.mode === 'ALARM';
  const channelId = Platform.OS === 'android' ? await channelFor(p.sound, p.mode) : 'none';
  return {
    ...base,
    android: {
      channelId,
      smallIcon: 'ic_launcher',
      category: ring ? AndroidCategory.ALARM : AndroidCategory.REMINDER,
      importance: AndroidImportance.HIGH,
      loopSound: ring, // rings until Stop / Snooze / open
      ongoing: ring,
      autoCancel: true,
      lightUpScreen: ring,
      pressAction: { id: 'default', launchActivity: 'default' },
      ...(ring ? { fullScreenAction: { id: 'default', launchActivity: 'default' } } : {}),
      actions: [
        { title: 'Stop', pressAction: { id: 'stop' } },
        { title: 'Snooze 10 min', pressAction: { id: 'snooze' } },
      ],
    },
    ios: {
      sound: p.sound === 'default' ? 'default' : `${p.sound}.wav`,
      interruptionLevel: ring ? 'timeSensitive' : 'active',
      categoryId: 'alarm',
    },
  };
}

export async function initLocalAlerts(): Promise<boolean> {
  const settings = await notifee.requestPermission({ sound: true, alert: true, badge: true });
  if (Platform.OS === 'ios') {
    await notifee.setNotificationCategories([
      {
        id: 'alarm',
        actions: [
          { id: 'stop', title: 'Stop', destructive: true },
          { id: 'snooze', title: 'Snooze 10 min' },
        ],
      },
    ]);
  }
  return settings.authorizationStatus >= AuthorizationStatus.AUTHORIZED;
}

type Planned = { id: string; at: number; title: string; body: string; data: Record<string, string> };

/** Re-sync phone alarms with the server: doses (72h) and reminders (7 days, repeats expanded). */
export async function syncAlarms(): Promise<number> {
  const [doses, reminders, p] = await Promise.all([alertsApi.upcomingDoses(72), alertsApi.reminders(), currentPrefs()]);
  const now = Date.now();
  const planned: Planned[] = [];
  for (const dose of doses) {
    planned.push({
      id: `${DOSE}${dose.id}`,
      at: new Date(dose.scheduledAt).getTime(),
      title: `💊 ${dose.medication.animal.name}: ${dose.medication.name}`,
      body: `Give ${dose.medication.dosage} now`,
      data: { animalId: String(dose.medication.animal.id), medicationId: String(dose.medication.id), doseId: String(dose.id) },
    });
  }
  for (const r of reminders) {
    if (r.status !== 'PENDING') continue;
    const step = r.repeatDays ? r.repeatDays * DAY : 0;
    let at = new Date(r.dueAt).getTime();
    // The server creates each next repeat as it rings; mirror a week ahead so alarms work offline.
    for (let n = 0; at < now + 7 * DAY && n < 8; n++, at += step) {
      if (at > now + 5000) {
        planned.push({
          id: `${REM}${r.id}-${n}`,
          at,
          title: r.title,
          body: r.message || (r.animal ? `Reminder for ${r.animal.name}` : 'Reminder'),
          data: { screen: 'Reminders', reminderId: String(r.id), ...(r.animal ? { animalId: String(r.animal.id) } : {}) },
        });
      }
      if (!step) break;
    }
  }
  const wanted = planned.filter((x) => x.at > now + 5000).sort((a, b) => a.at - b.at).slice(0, MAX_PENDING);
  const wantedIds = new Set(wanted.map((x) => x.id));

  // Cancel alarms for doses/reminders that were done, skipped, deleted or moved.
  const existing = (await notifee.getTriggerNotificationIds()).filter((id) => PREFIXES.some((pre) => id.startsWith(pre)));
  const stale = existing.filter((id) => !wantedIds.has(id));
  if (stale.length) await notifee.cancelTriggerNotifications(stale);

  for (const x of wanted) {
    // Re-creating with the same id replaces it (keeps time and ringtone current).
    await notifee.createTriggerNotification(await alarmNotification(x, p), {
      type: TriggerType.TIMESTAMP,
      timestamp: x.at,
      alarmManager: { allowWhileIdle: true },
    });
  }
  return wanted.length;
}
/** Kept for existing callers. */
export const syncDoseAlerts = syncAlarms;

export async function clearDoseAlerts() {
  const ids = (await notifee.getTriggerNotificationIds()).filter((id) => [...PREFIXES, SNOOZE].some((pre) => id.startsWith(pre)));
  if (ids.length) await notifee.cancelTriggerNotifications(ids);
}

/** Ring now (3 s from now) with a ringtone, to try it. */
export async function testAlarm(sound: AlarmSound, mode: AlarmMode) {
  await initLocalAlerts();
  const n = await alarmNotification(
    { id: 'test-alarm', title: '🌅 Test alarm', body: mode === 'ALARM' ? 'This is how your alarms ring. Tap Stop to silence.' : 'This is how your reminders sound.', data: {} },
    { sound, mode },
  );
  await notifee.createTriggerNotification(n, { type: TriggerType.TIMESTAMP, timestamp: Date.now() + 3000 });
}

/** Stop / Snooze buttons on a ringing alarm (foreground and background). */
export async function handleAlarmEvent({ type, detail }: Event) {
  const n = detail.notification;
  if (!n?.id) return;
  // Opening a ringing alarm silences it (Android loops the sound until then).
  if (type === EventType.PRESS) return void (await notifee.cancelNotification(n.id));
  if (type !== EventType.ACTION_PRESS) return;
  await notifee.cancelNotification(n.id);
  if (detail.pressAction?.id === 'snooze') {
    await notifee.createTriggerNotification(
      { ...n, id: `${SNOOZE}${n.id.replace(SNOOZE, '')}`, title: `⏰ ${n.title?.replace(/^⏰ /, '') ?? 'Reminder'}` },
      { type: TriggerType.TIMESTAMP, timestamp: Date.now() + 10 * 60000, alarmManager: { allowWhileIdle: true } },
    );
  }
}

/** Must run at startup, outside React (index.js). */
export function registerAlarmBackgroundHandler() {
  notifee.onBackgroundEvent(handleAlarmEvent);
}
