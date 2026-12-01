/**
 * Push notifications (Firebase Cloud Messaging).
 *
 * - After login: ask permission, get this phone's FCM token, send it to the API.
 * - App open: FCM doesn't show banners in the foreground, so we show them with notifee.
 * - Tap on a push (open, background or quit): go to the animal, or to Alerts.
 * - Logout: remove the token so this phone stops getting that account's alerts.
 *
 * Everything is a no-op until Firebase is configured (google-services.json /
 * GoogleService-Info.plist added, see docs/FIREBASE_SETUP.md), so the app runs without it.
 */
import { Platform } from 'react-native';
import notifee, { AndroidImportance, AuthorizationStatus, EventType } from '@notifee/react-native';
import { getApps } from '@react-native-firebase/app';
import {
  getInitialNotification, getMessaging, getToken, deleteToken, onMessage, onNotificationOpenedApp, onTokenRefresh,
  setBackgroundMessageHandler, type RemoteMessage,
} from '@react-native-firebase/messaging';
import { authApi } from '../api/endpoints';

/** Same id as the server's ANDROID_CHANNEL_ID (backend/src/services/push.ts). */
export const PUSH_CHANNEL_ID = 'alerts';

type PushData = { [key: string]: string | object | undefined };
export type OpenTarget = { animalId?: number; flockId?: number; farm?: boolean };

let currentToken: string | null = null;
let stopRefresh: (() => void) | null = null;

/** True once native Firebase found its config file. */
export function isPushConfigured(): boolean {
  try {
    return getApps().length > 0;
  } catch {
    return false;
  }
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await notifee.createChannel({ id: PUSH_CHANNEL_ID, name: 'Farm alerts', importance: AndroidImportance.HIGH, sound: 'default', vibration: true });
}

/** Register this phone for pushes for the signed-in user. Safe to call often. */
export async function registerPush(): Promise<string | null> {
  if (!isPushConfigured()) return null;
  await ensureChannel();
  // notifee asks for the iOS alert permission and Android 13+ POST_NOTIFICATIONS.
  const settings = await notifee.requestPermission();
  if (settings.authorizationStatus < AuthorizationStatus.AUTHORIZED) return null; // denied / not asked
  const messaging = getMessaging();
  const token = await getToken(messaging);
  if (!token) return null;
  await authApi.registerDevice(token, Platform.OS === 'ios' ? 'IOS' : 'ANDROID');
  currentToken = token;
  stopRefresh?.();
  stopRefresh = onTokenRefresh(messaging, (next) => {
    currentToken = next;
    authApi.registerDevice(next, Platform.OS === 'ios' ? 'IOS' : 'ANDROID').catch(() => {});
  });
  return token;
}

/** Call before logging out (the API call needs the session). */
export async function unregisterPush() {
  stopRefresh?.();
  stopRefresh = null;
  if (!isPushConfigured()) return;
  const token = currentToken;
  currentToken = null;
  if (token) await authApi.unregisterDevice(token).catch(() => {});
  // A fresh token is issued for the next account that logs in on this phone.
  await deleteToken(getMessaging()).catch(() => {});
}

function targetOf(data?: PushData): OpenTarget {
  const idOf = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const animalId = idOf(data?.animalId);
  if (animalId) return { animalId };
  const flockId = idOf(data?.flockId);
  if (flockId) return { flockId };
  if (data?.screen === 'Recurring') return { farm: true };
  return {};
}

/**
 * Foreground display + tap handling. Returns an unsubscribe function.
 * `onOpen` navigates; `onReceive` refreshes in-app lists.
 */
export function listenForPushes(onOpen: (t: OpenTarget) => void, onReceive: () => void): () => void {
  if (!isPushConfigured()) return () => {};
  const messaging = getMessaging();

  const unsubMessage = onMessage(messaging, async (m: RemoteMessage) => {
    onReceive();
    if (!m.notification) return;
    await ensureChannel();
    await notifee.displayNotification({
      title: m.notification.title,
      body: m.notification.body,
      data: (m.data ?? {}) as Record<string, string>,
      android: { channelId: PUSH_CHANNEL_ID, pressAction: { id: 'default' } },
      ios: { sound: 'default' },
    });
  });
  // Banner we showed ourselves (app was open) was tapped.
  const unsubNotifee = notifee.onForegroundEvent(({ type, detail }) => {
    if (type === EventType.PRESS && detail.notification?.data) onOpen(targetOf(detail.notification.data as PushData));
  });
  // System banner tapped while the app was in the background.
  const unsubOpened = onNotificationOpenedApp(messaging, (m) => onOpen(targetOf(m.data)));
  // App was started by tapping a push.
  getInitialNotification(messaging)
    .then((m) => m && onOpen(targetOf(m.data)))
    .catch(() => {});

  return () => {
    unsubMessage();
    unsubNotifee();
    unsubOpened();
  };
}

/** Must run at startup, outside React (index.js). The system shows the banner itself. */
export function registerBackgroundPushHandler() {
  if (!isPushConfigured()) return;
  setBackgroundMessageHandler(getMessaging(), async () => {});
}
