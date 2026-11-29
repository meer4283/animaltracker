import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as Keychain from 'react-native-keychain';
import { getApiUrl } from '../config';
import type { AuthResponse } from './types';

const SERVICE = 'animal-tracker-auth';

type Tokens = { accessToken: string; refreshToken: string };
let memoryTokens: Tokens | null = null;
let onSessionExpired: (() => void) | null = null;

/** Tokens live in the iOS Keychain / Android Keystore, never AsyncStorage. */
export const tokenStore = {
  async load(): Promise<Tokens | null> {
    if (memoryTokens) return memoryTokens;
    const creds = await Keychain.getGenericPassword({ service: SERVICE });
    if (!creds) return null;
    try {
      memoryTokens = JSON.parse(creds.password);
      return memoryTokens;
    } catch {
      return null;
    }
  },
  async save(tokens: Tokens) {
    memoryTokens = tokens;
    await Keychain.setGenericPassword('tokens', JSON.stringify(tokens), {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  },
  async clear() {
    memoryTokens = null;
    await Keychain.resetGenericPassword({ service: SERVICE });
  },
};

export const setSessionExpiredHandler = (fn: () => void) => {
  onSessionExpired = fn;
};

export const api = axios.create({ timeout: 120_000 });

api.interceptors.request.use(async (config) => {
  // Resolved per request so the in-app "Server" setting applies immediately.
  config.baseURL = `${getApiUrl()}/api`;
  const tokens = await tokenStore.load();
  if (tokens?.accessToken) config.headers.Authorization = `Bearer ${tokens.accessToken}`;
  return config;
});

// Single-flight refresh: concurrent 401s wait for the same refresh call.
let refreshing: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const tokens = await tokenStore.load();
  if (!tokens?.refreshToken) return null;
  try {
    const { data } = await axios.post<AuthResponse>(`${getApiUrl()}/api/auth/refresh`, {
      refreshToken: tokens.refreshToken,
    });
    await tokenStore.save({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    return data.accessToken;
  } catch {
    await tokenStore.clear();
    onSessionExpired?.();
    return null;
  }
}

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    const isAuthRoute = original?.url?.startsWith('/auth/');
    if (error.response?.status === 401 && original && !original._retry && !isAuthRoute) {
      original._retry = true;
      refreshing = refreshing ?? refreshAccessToken().finally(() => (refreshing = null));
      const newToken = await refreshing;
      if (newToken) {
        original.headers.Authorization = `Bearer ${newToken}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  },
);

/** Human-readable message from an API error. */
export function errorMessage(err: unknown): string {
  const e = err as AxiosError<{ error?: { message?: string; details?: { fieldErrors?: Record<string, string[]> } } }>;
  const apiErr = e?.response?.data?.error;
  if (apiErr?.details?.fieldErrors) {
    const first = Object.entries(apiErr.details.fieldErrors)[0];
    if (first) return `${first[0]}: ${first[1][0]}`;
  }
  if (apiErr?.message) return apiErr.message;
  if (e?.message === 'Network Error') return 'Cannot reach the server. Check your connection.';
  return e?.message || 'Something went wrong';
}
