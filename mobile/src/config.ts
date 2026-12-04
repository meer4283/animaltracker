import { Platform } from 'react-native';
import * as Keychain from 'react-native-keychain';

/**
 * API base URL.
 * - Dev builds: iOS simulator uses localhost, Android emulator uses 10.0.2.2 (the host machine).
 * - Release builds (the shareable APK): default to the dev machine's LAN address so a phone
 *   on the same Wi-Fi can reach the local backend. Change RELEASE_API_URL for production
 *   (HTTPS), or change it at runtime from the "Server" setting on the login screen.
 */
const DEV_HOST = Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
export const RELEASE_API_URL = 'https://tracker-api.apexixdigital.com';
export const DEFAULT_API_URL = __DEV__ ? DEV_HOST : RELEASE_API_URL;

const SERVICE = 'animal-tracker-server';
let current = DEFAULT_API_URL;

export const getApiUrl = () => current;

/** Load a server URL the user saved earlier (falls back to the default). */
export async function loadApiUrl(): Promise<string> {
  try {
    const saved = await Keychain.getGenericPassword({ service: SERVICE });
    if (saved && saved.password) current = saved.password;
  } catch {
    /* keep default */
  }
  return current;
}

export const normalizeApiUrl = (url: string) => url.trim().replace(/\/+$/, '').replace(/\/api$/, '');

export async function setApiUrl(url: string | null) {
  if (!url) {
    current = DEFAULT_API_URL;
    await Keychain.resetGenericPassword({ service: SERVICE });
    return current;
  }
  current = normalizeApiUrl(url);
  await Keychain.setGenericPassword('server', current, { service: SERVICE });
  return current;
}

/**
 * Uploaded files come back as absolute URLs built from the server's
 * PUBLIC_BASE_URL. If that address changes (new LAN IP, new domain) old URLs
 * break, so point anything under /uploads/ at the server the app uses now.
 */
export function mediaUri(url?: string | null): string | undefined {
  if (!url) return undefined;
  const i = url.indexOf('/uploads/');
  if (i < 0 || url.startsWith('file:') || url.startsWith('content:')) return url;
  return `${current}${url.slice(i)}`;
}

// Kept for older imports; prefer getApiUrl() so runtime changes apply.
export const API_URL = DEFAULT_API_URL;
