import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setSessionExpiredHandler, tokenStore } from '../api/client';
import { authApi } from '../api/endpoints';
import { getApiUrl, loadApiUrl, setApiUrl } from '../config';
import type { AuthResponse, User } from '../api/types';
import { unregisterPush } from '../services/push';
import { SessionGone, accountStore, resumeSession, revokeSession, type SavedAccount } from './accounts';

type AuthState = {
  user: User | null;
  booting: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (body: Record<string, unknown>) => Promise<AuthResponse>;
  /** Signs out this account. Moves to another saved account if there is one. */
  signOut: () => Promise<void>;
  setUser: (u: User) => void;
  /** Store tokens from a response that already signed the user in (e.g. password reset). */
  acceptSession: (res: AuthResponse) => Promise<void>;
  refreshUser: () => Promise<User | null>;
  /** Accounts saved on this phone, most recent first (the current one included). */
  accounts: SavedAccount[];
  switchAccount: (a: SavedAccount) => Promise<void>;
  /** Keeps the current account saved and opens the login screen for another. */
  addAccount: () => Promise<void>;
  /** Signs a saved (not current) account out of this phone. */
  forgetAccount: (a: SavedAccount) => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const queryClient = useQueryClient();
  const userRef = useRef<User | null>(null);

  const reloadAccounts = useCallback(async () => setAccounts(await accountStore.list()), []);
  const setUser = useCallback((u: User | null) => {
    userRef.current = u;
    setUserState(u);
    if (u) accountStore.upsert(u, getApiUrl(), { tokens: null, needsLogin: false }).then(reloadAccounts).catch(() => {});
  }, [reloadAccounts]);

  const clearSession = useCallback(() => {
    userRef.current = null;
    setUserState(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      // The current account's sign-in ran out: keep it listed, ask for the password.
      const u = userRef.current;
      if (u) accountStore.patch(u.id, getApiUrl(), { tokens: null, needsLogin: true }).then(reloadAccounts).catch(() => {});
      clearSession();
    });
    (async () => {
      try {
        await loadApiUrl();
        await reloadAccounts();
        const tokens = await tokenStore.load();
        if (tokens) setUser(await authApi.me()); // interceptor refreshes if access token expired
      } catch {
        await tokenStore.clear();
      } finally {
        setBooting(false);
      }
    })();
  }, [clearSession, reloadAccounts, setUser]);

  const accept = useCallback(async (res: AuthResponse) => {
    await tokenStore.save({ accessToken: res.accessToken, refreshToken: res.refreshToken });
    queryClient.clear();
    setUser(res.user);
  }, [queryClient, setUser]);

  /** Parks the current account (with its tokens) so it can be switched back to. */
  const parkCurrent = useCallback(async () => {
    const u = userRef.current;
    const tokens = await tokenStore.load();
    if (u && tokens) await accountStore.upsert(u, getApiUrl(), { tokens, needsLogin: false, lastUsedAt: Date.now() - 1 });
    await unregisterPush().catch(() => {}); // pushes follow the account in use
  }, []);

  const switchAccount = useCallback(async (a: SavedAccount) => {
    const u = userRef.current;
    if (u && u.id === a.id && getApiUrl() === a.apiUrl) return;
    let res: AuthResponse;
    try {
      res = await resumeSession(a); // fails here leave the current account untouched
    } catch (e) {
      if (e instanceof SessionGone) {
        await accountStore.patch(a.id, a.apiUrl, { tokens: null, needsLogin: true });
        await reloadAccounts();
      }
      throw e;
    }
    await parkCurrent();
    if (a.apiUrl !== getApiUrl()) await setApiUrl(a.apiUrl);
    await accept(res);
  }, [accept, parkCurrent, reloadAccounts]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      booting,
      setUser,
      accounts,
      signIn: async (email, password) => {
        const res = await authApi.login(email, password);
        // Logging in again to an account that was parked here: drop its old sign-in.
        const prev = await accountStore.find(res.user.id, getApiUrl());
        if (prev?.tokens) revokeSession(prev).catch(() => {});
        await accept(res);
      },
      signUp: async (body) => {
        const res = await authApi.register(body);
        await accept(res);
        return res;
      },
      acceptSession: accept,
      refreshUser: async () => {
        try {
          const u = await authApi.me();
          setUser(u);
          return u;
        } catch {
          return null;
        }
      },
      switchAccount,
      addAccount: async () => {
        await parkCurrent();
        await tokenStore.clear();
        await reloadAccounts();
        clearSession();
      },
      forgetAccount: async (a) => {
        await revokeSession(a);
        await accountStore.remove(a.id, a.apiUrl);
        await reloadAccounts();
      },
      signOut: async () => {
        const u = userRef.current;
        const tokens = await tokenStore.load();
        // Stop pushes to this phone while the session can still call the API.
        await unregisterPush().catch(() => {});
        if (tokens) await authApi.logout(tokens.refreshToken).catch(() => {});
        await tokenStore.clear();
        if (u) await accountStore.remove(u.id, getApiUrl());
        // Another account still signed in on this phone? Carry on there.
        for (const next of (await accountStore.list()).filter((x) => x.tokens && !x.needsLogin)) {
          try {
            const res = await resumeSession(next);
            if (next.apiUrl !== getApiUrl()) await setApiUrl(next.apiUrl);
            await accept(res);
            return;
          } catch (e) {
            if (e instanceof SessionGone) await accountStore.patch(next.id, next.apiUrl, { tokens: null, needsLogin: true });
          }
        }
        await reloadAccounts();
        clearSession();
      },
    }),
    [user, booting, accounts, accept, clearSession, setUser, switchAccount, parkCurrent, reloadAccounts],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
