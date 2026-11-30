/**
 * Push notifications through Firebase Cloud Messaging (FCM).
 *
 * One FCM call reaches both platforms: Android directly, iOS through the APNs
 * key you upload in the Firebase console. Configure ONE of:
 *   FIREBASE_SERVICE_ACCOUNT       the service-account JSON, raw or base64-encoded
 *   FIREBASE_SERVICE_ACCOUNT_FILE  path to the downloaded service-account .json
 * Without either, pushes are only logged (in-app alerts and email still work).
 */
import fs from 'fs';
import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging, type MulticastMessage } from 'firebase-admin/messaging';
import env from '../config/env';
import logger from '../lib/logger';

/** Matches the channel the app creates (mobile/src/services/push.ts). */
export const ANDROID_CHANNEL_ID = 'alerts';
const FCM_BATCH = 500; // sendEachForMulticast limit

// Errors that mean "this device token is dead": safe to delete it.
// (Not 'invalid-argument': a bad payload returns that for every token.)
const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

// FCM rejects these data keys; drop them rather than fail the whole message.
const RESERVED_DATA_KEY = /^(from|message_type)$|^(google|gcm)\./;
const cleanData = (data: Record<string, string>) => Object.fromEntries(Object.entries(data).filter(([k]) => !RESERVED_DATA_KEY.test(k)));

let app: App | null | undefined;

function readServiceAccount(): (ServiceAccount & { project_id?: string }) | null {
  const raw = env.FIREBASE_SERVICE_ACCOUNT.trim();
  if (raw) {
    const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    return JSON.parse(json);
  }
  if (env.FIREBASE_SERVICE_ACCOUNT_FILE) return JSON.parse(fs.readFileSync(env.FIREBASE_SERVICE_ACCOUNT_FILE, 'utf8'));
  return null;
}

function firebase(): App | null {
  if (app !== undefined) return app;
  try {
    const account = readServiceAccount();
    if (!account) {
      app = null;
      return app;
    }
    app = getApps()[0] ?? initializeApp({ credential: cert(account) });
    logger.info({ projectId: account.project_id ?? account.projectId }, '[push] Firebase Cloud Messaging enabled');
  } catch (err) {
    // A broken key must not take the worker down; log it once and fall back.
    logger.error({ err }, '[push] could not load the Firebase service account; pushes are disabled');
    app = null;
  }
  return app;
}

export const isPushEnabled = () => firebase() !== null;

export interface PushMessage {
  title: string;
  body: string;
  /** String values only (FCM data payload). */
  data: Record<string, string>;
}

export interface PushResult {
  success: number;
  /** Tokens FCM says are invalid or unregistered: delete them. */
  dead: string[];
  enabled: boolean;
  /** Set when FCM itself failed (bad credentials, network); nothing was sent for that batch. */
  error?: string;
}

export async function sendPush(tokens: string[], msg: PushMessage): Promise<PushResult> {
  const unique = [...new Set(tokens)];
  if (!unique.length) return { success: 0, dead: [], enabled: isPushEnabled() };
  const fb = firebase();
  if (!fb) {
    logger.info({ devices: unique.length, title: msg.title }, '[push] not configured, would deliver notification');
    return { success: 0, dead: [], enabled: false };
  }

  let success = 0;
  let error: string | undefined;
  const dead: string[] = [];
  for (let i = 0; i < unique.length; i += FCM_BATCH) {
    const batch = unique.slice(i, i + FCM_BATCH);
    const message: MulticastMessage = {
      tokens: batch,
      notification: { title: msg.title, body: msg.body.slice(0, 1000) },
      data: cleanData(msg.data),
      android: {
        priority: 'high',
        notification: { channelId: ANDROID_CHANNEL_ID, sound: 'default' },
      },
      apns: {
        payload: { aps: { sound: 'default' } },
      },
    };
    let res;
    try {
      res = await getMessaging(fb).sendEachForMulticast(message);
    } catch (err) {
      // Don't throw: the caller's job would retry and re-send the email it already queued.
      error = err instanceof Error ? err.message : String(err);
      logger.error({ err }, '[push] FCM request failed');
      continue;
    }
    success += res.successCount;
    res.responses.forEach((r, idx) => {
      if (r.success) return;
      const code = r.error?.code ?? '';
      if (DEAD_TOKEN_CODES.has(code)) dead.push(batch[idx]);
      else logger.warn({ code, message: r.error?.message }, '[push] delivery failed');
    });
  }
  return { success, dead, enabled: true, error };
}
