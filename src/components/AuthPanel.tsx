import React, { useState } from 'react';
import { LogIn, LogOut, ShieldCheck, UserPlus } from 'lucide-react';
import type { AuthUser } from '../types/contact';

interface AuthPanelProps {
  user: AuthUser | null;
  loading: boolean;
  isSupabaseBackend: boolean;
  authError: string | null;
  authNotice: string | null;
  onRegister: (input: {
    email: string;
    password: string;
    displayName: string;
  }) => Promise<unknown>;
  onLogin: (input: { email: string; password: string }) => Promise<unknown>;
  onLogout: () => Promise<void>;
  onClearError: () => void;
}

export const AuthPanel: React.FC<AuthPanelProps> = ({
  user,
  loading,
  isSupabaseBackend,
  authError,
  authNotice,
  onRegister,
  onLogin,
  onLogout,
  onClearError,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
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
    } catch {
      // Error surfaced via authError prop from useAuth
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <section
        aria-label="Account session"
        className="rounded-2xl border border-[#E3DBD0] bg-white p-4 shadow-sm"
      >
        <p className="text-sm text-[#5C5753]">Checking account session…</p>
      </section>
    );
  }

  if (user) {
    return (
      <section
        aria-labelledby="auth-session-heading"
        className="rounded-2xl border border-[#E3DBD0] bg-white p-4 shadow-sm sm:px-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#4B2E24] text-white">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="auth-session-heading"
                className="text-base font-bold text-[#252322]"
              >
                {user.displayName}
              </h2>
              <p className="text-xs text-[#5C5753]">
                {user.email} •{' '}
                {isSupabaseBackend && user.provider === 'supabase'
                  ? 'Supabase PostgreSQL (Private RLS)'
                  : 'Local PBKDF2 Session (Encrypted IndexedDB)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
          >
            <LogOut className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="auth-panel-heading"
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="auth-panel-heading"
            className="text-xl font-bold text-[#252322]"
          >
            Account &amp; Private Contact Vault
          </h2>
          <p className="text-sm text-[#5C5753]">
            Sign in or create an account so your contacts, phone numbers, and
            encrypted facial profiles remain private to you.
          </p>
        </div>

        <span className="rounded-full border border-[#E3DBD0] bg-[#FAF7F2] px-3 py-1 text-xs font-semibold text-[#4B2E24]">
          {isSupabaseBackend ? 'Supabase Auth' : 'Local Auth'}
        </span>
      </div>

      <div className="mb-4 flex gap-2">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            onClearError();
          }}
          aria-pressed={mode === 'login'}
          className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
            mode === 'login'
              ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
              : 'border-[#D8CFC4] bg-[#FAF7F2] text-[#252322]'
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
          className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
            mode === 'register'
              ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
              : 'border-[#D8CFC4] bg-[#FAF7F2] text-[#252322]'
          }`}
        >
          Create account
        </button>
      </div>

      {authError && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-[#252322] bg-[#362019] p-3 text-sm font-medium text-white"
        >
          {authError}
        </p>
      )}

      {authNotice && (
        <p
          role="status"
          className="mb-3 rounded-xl border border-[#4B2E24]/30 bg-[#E9E0D2] p-3 text-sm font-medium text-[#252322]"
        >
          {authNotice}
        </p>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Example: Ananya"
              className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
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
            className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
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
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••"
            className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
          />
        </div>

        <div className="sm:col-span-3">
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
                ? 'Create Account & Unlock Contacts'
                : 'Sign In'}
            </span>
          </button>
        </div>
      </form>
    </section>
  );
};
