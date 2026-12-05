/**
 * Accounts saved on this phone, for switching without typing the password.
 *
 * The signed-in account's tokens live in tokenStore (api/client). Every other
 * saved account keeps its own refresh token here, in the Keychain / Keystore,
 * with the server it belongs to. Switching hands the tokens over both ways.
 */
import axios from 'axios';
import * as Keychain from 'react-native-keychain';
import type { AuthResponse, User } from '../api/types';

const SERVICE = 'animal-tracker-accounts';
export const MAX_ACCOUNTS = 6;

export type Tokens = { accessToken: string; refreshToken: string };
export type SavedAccount = {
  id: number;
  name: string;
  email: string;
  farmName?: string | null;
  role: User['role'];
  apiUrl: string;
  /** Only for accounts that aren't signed in right now. */
  tokens?: Tokens | null;
  /** The saved sign-in ran out or was revoked: needs the password again. */
  needsLogin?: boolean;
  lastUsedAt: number;
};

let cache: SavedAccount[] | null = null;
// One change at a time, so two quick updates can't overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};
const key = (a: { id: number; apiUrl: string }) => `${a.apiUrl}#${a.id}`;

async function read(): Promise<SavedAccount[]> {
  if (cache) return cache;
  try {
    const creds = await Keychain.getGenericPassword({ service: SERVICE });
    cache = creds ? (JSON.parse(creds.password) as SavedAccount[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

async function write(list: SavedAccount[]) {
  cache = list;
  await Keychain.setGenericPassword('accounts', JSON.stringify(list), {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

export const accountStore = {
  list: (): Promise<SavedAccount[]> => serial(async () => [...(await read())].sort((a, b) => b.lastUsedAt - a.lastUsedAt)),
  async find(id: number, apiUrl: string) {
    return (await read()).find((a) => key(a) === key({ id, apiUrl })) || null;
  },
  /** Adds or updates an account. Pass tokens only for one you're leaving. */
  upsert: (user: User, apiUrl: string, patch: Partial<SavedAccount> = {}) => serial(async () => {
    const list = (await read()).filter((a) => key(a) !== key({ id: user.id, apiUrl }));
    const prev = (await read()).find((a) => key(a) === key({ id: user.id, apiUrl }));
    list.push({
      ...prev,
      id: user.id,
      name: user.name,
      email: user.email,
      farmName: user.farmName,
      role: user.role,
      apiUrl,
      lastUsedAt: Date.now(),
      ...patch,
    });
    // Keep the most recent ones.
    await write(list.sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, MAX_ACCOUNTS));
  }),
  patch: (id: number, apiUrl: string, patch: Partial<SavedAccount>) =>
    serial(async () => write((await read()).map((a) => (key(a) === key({ id, apiUrl }) ? { ...a, ...patch } : a)))),
  remove: (id: number, apiUrl: string) => serial(async () => write((await read()).filter((a) => key(a) !== key({ id, apiUrl })))),
};

/**
 * Trades a saved account's refresh token for a fresh session, outside the
 * shared axios instance so a failure can't sign out the current account.
 */
export async function resumeSession(a: SavedAccount): Promise<AuthResponse> {
  if (!a.tokens?.refreshToken) throw new SessionGone();
  try {
    const { data } = await axios.post<AuthResponse>(`${a.apiUrl}/api/auth/refresh`, { refreshToken: a.tokens.refreshToken }, { timeout: 20_000 });
    return data;
  } catch (e) {
    const status = (e as { response?: { status?: number } }).response?.status;
    if (status === 401 || status === 403) throw new SessionGone();
    throw e; // offline etc.: keep the saved token for next time
  }
}

/** Best effort: revoke a saved account's refresh token on its server. */
export async function revokeSession(a: SavedAccount) {
  if (!a.tokens?.refreshToken) return;
  await axios.post(`${a.apiUrl}/api/auth/logout`, { refreshToken: a.tokens.refreshToken }, { timeout: 10_000 }).catch(() => {});
}

export class SessionGone extends Error {
  constructor() {
    super('This account was signed out. Log in again to use it.');
  }
}
