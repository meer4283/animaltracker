import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setSessionExpiredHandler, tokenStore } from '../api/client';
import { authApi } from '../api/endpoints';
import { loadApiUrl } from '../config';
import type { AuthResponse, User } from '../api/types';

type AuthState = {
  user: User | null;
  booting: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (body: Record<string, unknown>) => Promise<void>;
  signOut: () => Promise<void>;
  setUser: (u: User) => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const queryClient = useQueryClient();

  const clearSession = useCallback(() => {
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setSessionExpiredHandler(clearSession);
    (async () => {
      try {
        await loadApiUrl();
        const tokens = await tokenStore.load();
        if (tokens) setUser(await authApi.me()); // interceptor refreshes if access token expired
      } catch {
        await tokenStore.clear();
      } finally {
        setBooting(false);
      }
    })();
  }, [clearSession]);

  const accept = useCallback(async (res: AuthResponse) => {
    await tokenStore.save({ accessToken: res.accessToken, refreshToken: res.refreshToken });
    setUser(res.user);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      booting,
      setUser,
      signIn: async (email, password) => accept(await authApi.login(email, password)),
      signUp: async (body) => accept(await authApi.register(body)),
      signOut: async () => {
        const tokens = await tokenStore.load();
        if (tokens) await authApi.logout(tokens.refreshToken).catch(() => {});
        await tokenStore.clear();
        clearSession();
      },
    }),
    [user, booting, accept, clearSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
