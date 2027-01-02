import React, { useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  LogIn,
  LogOut,
  Mic,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import type { AuthUser, GoogleSyncMetadata } from '../types/contact';

interface AuthPanelProps {
  user: AuthUser | null;
  loading: boolean;
  isSupabaseBackend: boolean;
  googleContactsAuthorized: boolean;
  syncingGoogle?: boolean;
  syncMetadata?: GoogleSyncMetadata | null;
  authError: string | null;
  authNotice: string | null;
  speechSupported?: boolean;
  onGoogleLogin: (options?: {
    includeContactsScope?: boolean;
    promptConsent?: boolean;
  }) => Promise<unknown>;
  onSyncGoogleContacts?: () => Promise<unknown>;
  onRegister: (input: {
    email: string;
    password: string;
    displayName: string;
  }) => Promise<unknown>;
  onLogin: (input: { email: string; password: string }) => Promise<unknown>;
  onLogout: () => Promise<void>;
  onClearError: () => void;
  onBackHome?: () => void;
  onVoiceAuthCommand?: () => void;
  onSpeakStatus?: (text: string) => void;
}

export const AuthPanel: React.FC<AuthPanelProps> = ({
  user,
  loading,
  isSupabaseBackend,
  googleContactsAuthorized,
  syncingGoogle = false,
  syncMetadata,
  authError,
  authNotice,
  speechSupported = false,
  onGoogleLogin,
  onSyncGoogleContacts,
  onRegister,
  onLogin,
  onLogout,
  onClearError,
  onBackHome,
  onVoiceAuthCommand,
  onSpeakStatus,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleGoogleAuth = async (includeContactsScope: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    onClearError();
    try {
      await onGoogleLogin({
        includeContactsScope,
        promptConsent: includeContactsScope,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google sign-in could not be completed. Please try again.';
      onSpeakStatus?.(msg);
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    onClearError();
    try {
      if (mode === 'register') {
        await onRegister({ email, password, displayName });
      } else {
        await onLogin({ email, password });
      }
      setPassword('');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Authentication failed.';
      onSpeakStatus?.(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4 text-[#252322]">
        <main className="w-full max-w-lg rounded-3xl border border-[#E3DBD0] bg-white p-8 text-center shadow-sm">
          <h1 className="text-2xl font-bold text-[#4B2E24]">SightMate</h1>
          <p className="mt-2 text-base text-[#5C5753]" role="status">
            Restoring your secure SightMate session…
          </p>
        </main>
      </div>
    );
  }

  // Signed-in compact account strip rendered inside the protected main application
  if (user) {
    return (
      <section
        aria-labelledby="auth-session-heading"
        className="rounded-2xl border border-[#E3DBD0] bg-white p-4 shadow-sm sm:px-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={`${user.displayName} profile`}
                className="h-11 w-11 rounded-full border border-[#D8CFC4] object-cover"
              />
            ) : (
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#4B2E24] text-white">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
            )}
            <div>
              <h2
                id="auth-session-heading"
                className="text-base font-bold text-[#252322]"
              >
                {user.displayName}
              </h2>
              <p className="text-xs text-[#5C5753]">
                {user.email} •{' '}
                {user.authMethod === 'google'
                  ? 'Google Account'
                  : isSupabaseBackend && user.provider === 'supabase'
                  ? 'Supabase Account'
                  : 'Local Vault'}
                {syncMetadata?.lastSyncedAt
                  ? ` • ${syncMetadata.totalGoogleContacts} Google contacts synced`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSupabaseBackend &&
              (googleContactsAuthorized && onSyncGoogleContacts ? (
                <button
                  type="button"
                  disabled={syncingGoogle}
                  onClick={() => void onSyncGoogleContacts()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#4B2E24] bg-[#4B2E24] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5E3B2E] disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${syncingGoogle ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {syncingGoogle ? 'Syncing…' : 'Sync Google Contacts'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleAuth(true)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#4B2E24] bg-[#FAF7F2] px-4 py-2 text-sm font-semibold text-[#4B2E24] hover:bg-[#E9E0D2]"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Connect Google Contacts</span>
                </button>
              ))}

            <button
              type="button"
              onClick={() => void onLogout()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
            >
              <LogOut className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  // Dedicated full-page Authentication Screen (HOME PAGE -> AUTHENTICATION -> MAIN APPLICATION)
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#252322]">
      <a href="#auth-main" className="skip-link visually-hidden">
        Skip to sign in controls
      </a>

      <header className="border-b border-[#E3DBD0] bg-white px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          {onBackHome ? (
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
            >
              <ArrowLeft className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
              <span>Back to Home</span>
            </button>
          ) : (
            <span className="text-lg font-bold text-[#4B2E24]">SightMate</span>
          )}

          <span className="rounded-full border border-[#E3DBD0] bg-[#FAF7F2] px-3 py-1 text-xs font-semibold text-[#4B2E24]">
            {isSupabaseBackend ? 'Supabase Google OAuth' : 'Local Fallback Mode'}
          </span>
        </div>
      </header>

      <main
        id="auth-main"
        tabIndex={-1}
        className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12"
      >
        <section
          aria-labelledby="auth-page-heading"
          className="rounded-3xl border border-[#E3DBD0] bg-white p-6 shadow-sm sm:p-8"
        >
          <h1
            id="auth-page-heading"
            className="text-2xl font-bold text-[#252322] sm:text-3xl"
          >
            Sign in to SightMate
          </h1>
          <p className="mt-2 text-base text-[#5C5753]">
            Use your Google account to create or restore your private SightMate
            profile and grant read-only access so SightMate can sync your Google
            Contacts automatically—no typing required.
          </p>

          {authError && (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-[#252322] bg-[#362019] p-3.5 text-sm font-medium text-white"
            >
              {authError}
            </p>
          )}

          {authNotice && (
            <p
              role="status"
              className="mt-4 rounded-xl border border-[#4B2E24]/30 bg-[#E9E0D2] p-3.5 text-sm font-medium text-[#252322]"
            >
              {authNotice}
            </p>
          )}

          <div className="mt-6 space-y-3">
            <button
              type="button"
              disabled={submitting || !isSupabaseBackend}
              onClick={() => void handleGoogleAuth(true)}
              className="inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl bg-[#4B2E24] px-6 py-4 text-lg font-bold text-white shadow-sm transition hover:bg-[#5E3B2E] disabled:opacity-60"
            >
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              <span>
                {submitting
                  ? 'Opening Google Sign-In…'
                  : 'Continue with Google & Sync Contacts'}
              </span>
            </button>

            <button
              type="button"
              disabled={submitting || !isSupabaseBackend}
              onClick={() => void handleGoogleAuth(false)}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[#D8CFC4] bg-[#FAF7F2] px-5 py-3 text-base font-semibold text-[#252322] hover:border-[#4B2E24] disabled:opacity-60"
            >
              <LogIn className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
              <span>Sign in with Google only</span>
            </button>

            {speechSupported && onVoiceAuthCommand && (
              <button
                type="button"
                disabled={submitting}
                onClick={onVoiceAuthCommand}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#4B2E24] bg-white px-5 py-3 text-sm font-semibold text-[#4B2E24] hover:bg-[#FAF7F2]"
              >
                <Mic className="h-4 w-4" aria-hidden="true" />
                <span>Say “Sign in with Google”</span>
              </button>
            )}
          </div>

          {!isSupabaseBackend && (
            <p className="mt-4 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3 text-sm text-[#5C5753]">
              Supabase cloud environment variables are not configured here, so
              Google OAuth is unavailable and local device authentication is
              active below.
            </p>
          )}

          {/* Optional secondary email/password fallback kept collapsed so the page stays voice-first */}
          <details className="mt-6 rounded-2xl border border-[#E3DBD0] bg-[#FAF7F2] p-4">
            <summary className="flex cursor-pointer items-center justify-between text-sm font-semibold text-[#4B2E24]">
              <span>Alternative: Email &amp; password sign in</span>
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </summary>

            <div className="mt-4">
              <div className="mb-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    onClearError();
                  }}
                  aria-pressed={mode === 'login'}
                  className={`flex-1 rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                    mode === 'login'
                      ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                      : 'border-[#D8CFC4] bg-white text-[#252322]'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    onClearError();
                  }}
                  aria-pressed={mode === 'register'}
                  className={`flex-1 rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                    mode === 'register'
                      ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                      : 'border-[#D8CFC4] bg-white text-[#252322]'
                  }`}
                >
                  Create account
                </button>
              </div>

              <form
                onSubmit={(e) => void handleEmailSubmit(e)}
                className="grid grid-cols-1 gap-3"
              >
                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-display-name"
                      className="mb-1 block text-sm font-semibold text-[#252322]"
                    >
                      Your name
                    </label>
                    <input
                      id="auth-display-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Example: Ananya"
                      className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322]"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="mb-1 block text-sm font-semibold text-[#252322]"
                  >
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="mb-1 block text-sm font-semibold text-[#252322]"
                  >
                    Password (6+ chars)
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={
                      mode === 'register' ? 'new-password' : 'current-password'
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••"
                    className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#4B2E24] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#5E3B2E] disabled:opacity-60"
                >
                  {mode === 'register' ? (
                    <UserPlus className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <LogIn className="h-5 w-5" aria-hidden="true" />
                  )}
                  <span>
                    {submitting
                      ? 'Please wait…'
                      : mode === 'register'
                      ? 'Create account'
                      : 'Sign in with Email'}
                  </span>
                </button>
              </form>
            </div>
          </details>
        </section>
      </main>
    </div>
  );
};
