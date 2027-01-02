import { useCallback, useEffect, useState } from 'react';
import type { AuthUser } from '../types/contact';
import {
  cacheGoogleProviderToken,
  getCurrentAuthUser,
  getGoogleProviderToken,
  loginUser,
  logoutUser,
  registerUser,
  signInWithGoogle,
} from '../services/authService';
import { getSupabaseClient, isSupabaseConfigured } from '../services/supabaseClient';

export function useAuth() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [googleContactsAuthorized, setGoogleContactsAuthorized] =
    useState(false);

  const refreshUser = useCallback(async () => {
    try {
      const current = await getCurrentAuthUser();
      setUser(current);
      if (current) {
        const tokenInfo = await getGoogleProviderToken(current.id);
        setGoogleContactsAuthorized(Boolean(tokenInfo?.accessToken));
      } else {
        setGoogleContactsAuthorized(false);
      }
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Could not restore authentication session.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const hashRaw = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;
      const hashParams = new URLSearchParams(hashRaw);
      const oauthError =
        searchParams.get('error_description') ||
        hashParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error');
      if (oauthError) {
        setAuthError(oauthError.replace(/\+/g, ' '));
        try {
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}#auth`
          );
        } catch {
          // Ignore history errors.
        }
      }
    }

    void refreshUser();

    const supabase = getSupabaseClient();
    if (supabase && isSupabaseConfigured()) {
      const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
        if (session?.user?.id && session.provider_token) {
          cacheGoogleProviderToken(session.user.id, session.provider_token);
        }
        void refreshUser();
      });
      return () => {
        sub.subscription.unsubscribe();
      };
    }
    return undefined;
  }, [refreshUser]);

  const loginWithGoogle = useCallback(
    async (options?: {
      includeContactsScope?: boolean;
      promptConsent?: boolean;
    }) => {
      setAuthError(null);
      setAuthNotice(null);
      await signInWithGoogle(options);
    },
    []
  );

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
    setGoogleContactsAuthorized(false);
  }, []);

  return {
    user,
    loading,
    isSupabaseBackend: isSupabaseConfigured(),
    googleContactsAuthorized,
    authError,
    authNotice,
    setAuthError,
    loginWithGoogle,
    register,
    login,
    logout,
    refreshUser,
  };
}
