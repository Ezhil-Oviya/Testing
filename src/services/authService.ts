import type { AuthUser } from '../types/contact';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

const AUTH_DB_NAME = 'sightmate_auth_db';
const AUTH_DB_VERSION = 1;
const STORE_USERS = 'users';
const LOCAL_SESSION_STORAGE_KEY = 'sightmate_local_session_v1';
const GOOGLE_TOKEN_STORAGE_KEY = 'sightmate_google_oauth_token_v1';
const GOOGLE_OAUTH_INTENT_KEY = 'sightmate_google_oauth_intent_v1';
const PBKDF2_ITERATIONS = 120_000;

export const GOOGLE_CONTACTS_READONLY_SCOPE =
  'https://www.googleapis.com/auth/contacts.readonly';

interface StoredGoogleTokenPayload {
  userId: string;
  accessToken: string;
  expiresAt: number;
  contactsScopeRequested: boolean;
}

function readStoredGoogleTokenPayload(
  userId: string
): StoredGoogleTokenPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(GOOGLE_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGoogleTokenPayload>;
    if (
      !parsed ||
      parsed.userId !== userId ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number' ||
      Date.now() > parsed.expiresAt
    ) {
      return null;
    }
    return {
      userId: parsed.userId,
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      contactsScopeRequested: Boolean(parsed.contactsScopeRequested),
    };
  } catch {
    return null;
  }
}

export function cacheGoogleProviderToken(
  userId: string,
  accessToken: string,
  contactsScopeRequested = false
): void {
  if (typeof window === 'undefined' || !userId || !accessToken) return;
  try {
    const existingIntent = window.sessionStorage.getItem(GOOGLE_OAUTH_INTENT_KEY);
    const hasContactsScope =
      contactsScopeRequested || existingIntent === 'contacts';
    const payload: StoredGoogleTokenPayload = {
      userId,
      accessToken,
      // Google OAuth access tokens typically live 60 minutes; expire locally at 55 minutes.
      expiresAt: Date.now() + 55 * 60 * 1000,
      contactsScopeRequested: hasContactsScope,
    };
    window.sessionStorage.setItem(
      GOOGLE_TOKEN_STORAGE_KEY,
      JSON.stringify(payload)
    );
    window.sessionStorage.removeItem(GOOGLE_OAUTH_INTENT_KEY);
  } catch {
    // Ignore storage restriction errors.
  }
}

export function clearGoogleProviderToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(GOOGLE_TOKEN_STORAGE_KEY);
    window.sessionStorage.removeItem(GOOGLE_OAUTH_INTENT_KEY);
  } catch {
    // Ignore storage restriction errors.
  }
}

export async function getGoogleProviderToken(
  userId: string
): Promise<{ accessToken: string; contactsScopeRequested: boolean } | null> {
  const supabase = getActiveSupabaseClient();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.provider_token;
    if (token && data.session?.user?.id === userId) {
      cacheGoogleProviderToken(userId, token);
      return readStoredGoogleTokenPayload(userId);
    }
  }
  const cached = readStoredGoogleTokenPayload(userId);
  if (!cached) return null;
  return {
    accessToken: cached.accessToken,
    contactsScopeRequested: cached.contactsScopeRequested,
  };
}

export async function signInWithGoogle(options?: {
  includeContactsScope?: boolean;
  promptConsent?: boolean;
}): Promise<void> {
  const supabase = getActiveSupabaseClient();
  if (!supabase) {
    throw new Error(
      'Google Sign-In requires Supabase authentication to be configured.'
    );
  }

  const includeContactsScope = Boolean(options?.includeContactsScope);
  const redirectTo =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        GOOGLE_OAUTH_INTENT_KEY,
        includeContactsScope ? 'contacts' : 'auth'
      );
    } catch {
      // Ignore storage restriction errors.
    }
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      scopes: includeContactsScope
        ? GOOGLE_CONTACTS_READONLY_SCOPE
        : undefined,
      queryParams: {
        access_type: 'offline',
        ...(options?.promptConsent ? { prompt: 'consent' } : {}),
      },
    },
  });

  if (error) {
    clearGoogleProviderToken();
    throw new Error(
      `Could not start Google authentication: ${error.message}`
    );
  }
}

interface LocalCredentialRecord {
  id: string;
  email: string; // normalized lowercase
  displayName: string;
  saltBase64: string;
  hashBase64: string;
  createdAt: number;
}

interface LocalSessionPayload {
  userId: string;
  email: string;
  displayName: string;
  sessionToken: string;
  expiresAt: number;
  createdAt: number;
}

export interface AuthStorageBackend {
  getUserByEmail(email: string): Promise<LocalCredentialRecord | undefined>;
  saveUser(record: LocalCredentialRecord): Promise<void>;
  getSession(): LocalSessionPayload | null;
  saveSession(session: LocalSessionPayload | null): void;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePasswordHash(
  password: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto API is required for authentication.');
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const saltCopy = new Uint8Array(salt);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return new Uint8Array(derivedBits);
}

function openAuthDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(AUTH_DB_NAME, AUTH_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_USERS)) {
        db.createObjectStore(STORE_USERS, { keyPath: 'email' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open auth database.'));
  });
}

const indexedDbAuthBackend: AuthStorageBackend = {
  async getUserByEmail(email: string): Promise<LocalCredentialRecord | undefined> {
    const db = await openAuthDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_USERS, 'readonly');
        const req = tx.objectStore(STORE_USERS).get(email);
        req.onsuccess = () =>
          resolve(req.result as LocalCredentialRecord | undefined);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to read user credentials.'));
      });
    } finally {
      db.close();
    }
  },
  async saveUser(record: LocalCredentialRecord): Promise<void> {
    const db = await openAuthDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_USERS, 'readwrite');
        tx.objectStore(STORE_USERS).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to save user credentials.'));
      });
    } finally {
      db.close();
    }
  },
  getSession(): LocalSessionPayload | null {
    try {
      const raw = window.localStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as LocalSessionPayload;
      if (!parsed?.userId || !parsed?.expiresAt || Date.now() > parsed.expiresAt) {
        window.localStorage.removeItem(LOCAL_SESSION_STORAGE_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  },
  saveSession(session: LocalSessionPayload | null): void {
    try {
      if (!session) {
        window.localStorage.removeItem(LOCAL_SESSION_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          LOCAL_SESSION_STORAGE_KEY,
          JSON.stringify(session)
        );
      }
    } catch {
      // Ignore storage quota errors cleanly.
    }
  },
};

export function createInMemoryAuthBackend(): AuthStorageBackend {
  const users = new Map<string, LocalCredentialRecord>();
  let session: LocalSessionPayload | null = null;
  return {
    async getUserByEmail(email: string) {
      return users.get(email);
    },
    async saveUser(record: LocalCredentialRecord) {
      users.set(record.email, record);
    },
    getSession() {
      if (!session || Date.now() > session.expiresAt) {
        session = null;
        return null;
      }
      return session;
    },
    saveSession(next: LocalSessionPayload | null) {
      session = next;
    },
  };
}

let activeLocalBackend: AuthStorageBackend = indexedDbAuthBackend;
let forceLocalBackendForTests = false;

export function setLocalAuthBackendForTests(
  backend: AuthStorageBackend | null
): void {
  if (backend === null) {
    activeLocalBackend = indexedDbAuthBackend;
    forceLocalBackendForTests = false;
    return;
  }
  activeLocalBackend = backend;
  forceLocalBackendForTests = backend !== indexedDbAuthBackend;
}

function getActiveSupabaseClient() {
  if (forceLocalBackendForTests) return null;
  const supabase = getSupabaseClient();
  return supabase && isSupabaseConfigured() ? supabase : null;
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function validateAuthInputs(email: string, password: string): {
  cleanEmail: string;
} {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  return { cleanEmail };
}

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
}): Promise<{ user: AuthUser; requiresEmailConfirmation: boolean }> {
  const { cleanEmail } = validateAuthInputs(input.email, input.password);
  const cleanName = input.displayName.trim() || cleanEmail.split('@')[0];

  const supabase = getActiveSupabaseClient();
  if (supabase) {
    const emailRedirectTo =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : undefined;

    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password: input.password,
      options: {
        data: { display_name: cleanName },
        emailRedirectTo,
      },
    });
    if (error) {
      throw new Error(error.message);
    }
    if (!data.user) {
      throw new Error('Registration did not return a user account.');
    }

    if (data.session) {
      await supabase.from('profiles').upsert({
        id: data.user.id,
        display_name: cleanName,
      });
    }

    return {
      user: {
        id: data.user.id,
        email: data.user.email ?? cleanEmail,
        displayName: cleanName,
        provider: 'supabase',
        createdAt: Date.now(),
      },
      requiresEmailConfirmation: !data.session,
    };
  }

  // Local PBKDF2-SHA256 authentication fallback when Supabase is not configured.
  const existing = await activeLocalBackend.getUserByEmail(cleanEmail);
  if (existing) {
    throw new Error('An account with this email already exists on this device.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePasswordHash(input.password, salt);
  const userId = `local-${crypto.randomUUID()}`;
  const now = Date.now();

  await activeLocalBackend.saveUser({
    id: userId,
    email: cleanEmail,
    displayName: cleanName,
    saltBase64: bytesToBase64(salt),
    hashBase64: bytesToBase64(hash),
    createdAt: now,
  });

  const tokenBytes = crypto.getRandomValues(new Uint8Array(24));
  activeLocalBackend.saveSession({
    userId,
    email: cleanEmail,
    displayName: cleanName,
    sessionToken: bytesToBase64(tokenBytes),
    createdAt: now,
    expiresAt: now + 1000 * 60 * 60 * 24 * 30,
  });

  return {
    user: {
      id: userId,
      email: cleanEmail,
      displayName: cleanName,
      provider: 'local',
      createdAt: now,
    },
    requiresEmailConfirmation: false,
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const { cleanEmail } = validateAuthInputs(input.email, input.password);

  const supabase = getActiveSupabaseClient();
  if (supabase) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: input.password,
    });
    if (error || !data.user) {
      throw new Error(error?.message ?? 'Invalid login credentials.');
    }

    const displayName =
      (data.user.user_metadata?.display_name as string | undefined) ||
      cleanEmail.split('@')[0];

    await supabase.from('profiles').upsert({
      id: data.user.id,
      display_name: displayName,
    });

    return {
      id: data.user.id,
      email: data.user.email ?? cleanEmail,
      displayName,
      provider: 'supabase',
      createdAt: Date.parse(data.user.created_at) || Date.now(),
    };
  }

  const record = await activeLocalBackend.getUserByEmail(cleanEmail);
  if (!record) {
    throw new Error('Invalid email or password.');
  }

  const salt = base64ToBytes(record.saltBase64);
  const expectedHash = base64ToBytes(record.hashBase64);
  const candidateHash = await derivePasswordHash(input.password, salt);

  if (!constantTimeEquals(expectedHash, candidateHash)) {
    throw new Error('Invalid email or password.');
  }

  const tokenBytes = crypto.getRandomValues(new Uint8Array(24));
  const now = Date.now();
  activeLocalBackend.saveSession({
    userId: record.id,
    email: record.email,
    displayName: record.displayName,
    sessionToken: bytesToBase64(tokenBytes),
    createdAt: record.createdAt,
    expiresAt: now + 1000 * 60 * 60 * 24 * 30,
  });

  return {
    id: record.id,
    email: record.email,
    displayName: record.displayName,
    provider: 'local',
    createdAt: record.createdAt,
  };
}

export async function logoutUser(): Promise<void> {
  clearGoogleProviderToken();
  const supabase = getActiveSupabaseClient();
  if (supabase) {
    await supabase.auth.signOut();
  }
  activeLocalBackend.saveSession(null);
}

export async function getCurrentAuthUser(): Promise<AuthUser | null> {
  const supabase = getActiveSupabaseClient();
  if (supabase) {
    const [{ data, error }, { data: sessionData }] = await Promise.all([
      supabase.auth.getUser(),
      supabase.auth.getSession(),
    ]);
    if (error || !data.user) {
      return null;
    }

    if (sessionData.session?.provider_token) {
      cacheGoogleProviderToken(data.user.id, sessionData.session.provider_token);
    }

    const email = data.user.email ?? '';
    const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
    const displayName =
      (meta.display_name as string | undefined) ||
      (meta.full_name as string | undefined) ||
      (meta.name as string | undefined) ||
      email.split('@')[0] ||
      'User';
    const avatarUrl =
      (meta.avatar_url as string | undefined) ||
      (meta.picture as string | undefined);
    const appProvider = data.user.app_metadata?.provider as string | undefined;
    const authMethod: AuthUser['authMethod'] =
      appProvider === 'google' ? 'google' : 'email';

    // Keep public.profiles updated seamlessly after OAuth redirect.
    void supabase.from('profiles').upsert({
      id: data.user.id,
      display_name: displayName,
    });

    return {
      id: data.user.id,
      email,
      displayName,
      provider: 'supabase',
      authMethod,
      avatarUrl,
      createdAt: Date.parse(data.user.created_at) || Date.now(),
    };
  }

  const localSession = activeLocalBackend.getSession();
  if (!localSession) return null;

  return {
    id: localSession.userId,
    email: localSession.email,
    displayName: localSession.displayName,
    provider: 'local',
    authMethod: 'local',
    createdAt: localSession.createdAt,
  };
}
