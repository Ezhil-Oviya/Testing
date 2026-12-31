import { useCallback, useEffect, useState } from 'react';
import type { AuthUser } from '../types/contact';
import {
  getCurrentAuthUser,
  loginUser,
  logoutUser,
  registerUser,
} from '../services/authService';
import { getSupabaseClient, isSupabaseConfigured } from '../services/supabaseClient';

export function useAuth() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const refreshUser = useCallback(async () => {
    try {
      const current = await getCurrentAuthUser();
      setUser(current);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Could not restore authentication session.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();

    const supabase = getSupabaseClient();
    if (supabase && isSupabaseConfigured()) {
      const { data: sub } = supabase.auth.onAuthStateChange(() => {
        void refreshUser();
      });
      return () => {
        sub.subscription.unsubscribe();
      };
    }
    return undefined;
  }, [refreshUser]);

  const register = useCallback(
    async (input: { email: string; password: string; displayName: string }) => {
      setAuthError(null);
      setAuthNotice(null);
      const res = await registerUser(input);
      if (res.requiresEmailConfirmation) {
        setAuthNotice(
          'Account created. Please check your email to confirm your address before signing in.'
        );
      } else {
        setUser(res.user);
      }
      return res;
    },
    []
  );

  const login = useCallback(
    async (input: { email: string; password: string }) => {
      setAuthError(null);
      setAuthNotice(null);
      const loggedIn = await loginUser(input);
      setUser(loggedIn);
      return loggedIn;
    },
    []
  );

  const logout = useCallback(async () => {
    setAuthError(null);
    setAuthNotice(null);
    await logoutUser();
    setUser(null);
  }, []);

  return {
    user,
    loading,
    isSupabaseBackend: isSupabaseConfigured(),
    authError,
    authNotice,
    setAuthError,
    register,
    login,
    logout,
    refreshUser,
  };
}
