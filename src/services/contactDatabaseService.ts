import type {
  ContactInput,
  ContactRecord,
  ContactTypedValue,
  DecryptedContactFaceProfile,
  GoogleSyncMetadata,
  UserPreferences,
} from '../types/contact';
import { RECOGNITION_MODEL_VERSION } from './faceRecognitionService';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

const DB_NAME = 'sightmate_contacts_v2_db';
const DB_VERSION = 2;
const STORE_CONTACTS = 'contacts';
const STORE_BIOMETRICS = 'biometrics';
const STORE_KEYSTORE = 'keystore';
const STORE_SYNC_META = 'google_sync_metadata';
const STORE_PREFERENCES = 'user_preferences';

interface StoredContactRow {
  id: string;
  userId: string;
  fullName: string;
  givenName?: string;
  familyName?: string;
  phoneNumber: string;
  phoneNumbers: ContactTypedValue[];
  emailAddresses: ContactTypedValue[];
  relationship?: string;
  notes?: string;
  googleResourceName?: string;
  googleEtag?: string;
  contactSource: 'sightmate' | 'google';
  lastSyncedAt?: number | null;
  faceEnrolledAt?: number | null;
  consentGivenAt: number | null;
  hasFacialProfile: boolean;
  faceSampleCount: number;
  faceModelVersion?: string;
  createdAt: number;
  updatedAt: number;
}

interface StoredBiometricRow {
  contactId: string;
  userId: string;
  modelVersion: string;
  sampleCount: number;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: number;
}

interface DecryptedEmbeddingBundle {
  centroid: number[];
  samples: number[][];
}

export interface ContactLocalStore {
  listContactsByUser(userId: string): Promise<StoredContactRow[]>;
  getContactById(contactId: string): Promise<StoredContactRow | undefined>;
  putContact(row: StoredContactRow): Promise<void>;
  deleteContact(contactId: string): Promise<void>;
  listBiometricsByUser(userId: string): Promise<StoredBiometricRow[]>;
  getBiometricsByContact(contactId: string): Promise<StoredBiometricRow | undefined>;
  putBiometrics(row: StoredBiometricRow): Promise<void>;
  deleteBiometrics(contactId: string): Promise<void>;
  getCryptoKey(userId: string): Promise<CryptoKey | undefined>;
  putCryptoKey(userId: string, key: CryptoKey): Promise<void>;
  getSyncMetadata(userId: string): Promise<GoogleSyncMetadata | undefined>;
  putSyncMetadata(meta: GoogleSyncMetadata): Promise<void>;
  getPreferences(userId: string): Promise<UserPreferences | undefined>;
  putPreferences(prefs: UserPreferences): Promise<void>;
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

function openContactsDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONTACTS)) {
        const contactsStore = db.createObjectStore(STORE_CONTACTS, {
          keyPath: 'id',
        });
        contactsStore.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BIOMETRICS)) {
        const bioStore = db.createObjectStore(STORE_BIOMETRICS, {
          keyPath: 'contactId',
        });
        bioStore.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KEYSTORE)) {
        db.createObjectStore(STORE_KEYSTORE);
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_META)) {
        db.createObjectStore(STORE_SYNC_META, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(STORE_PREFERENCES)) {
        db.createObjectStore(STORE_PREFERENCES, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Failed to open contacts database.'));
  });
}

const indexedDbContactStore: ContactLocalStore = {
  async listContactsByUser(userId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_CONTACTS, 'readonly');
        const idx = tx.objectStore(STORE_CONTACTS).index('by_user');
        const req = idx.getAll(userId);
        req.onsuccess = () => resolve((req.result as StoredContactRow[]) ?? []);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to list contacts.'));
      });
    } finally {
      db.close();
    }
  },
  async getContactById(contactId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_CONTACTS, 'readonly');
        const req = tx.objectStore(STORE_CONTACTS).get(contactId);
        req.onsuccess = () =>
          resolve(req.result as StoredContactRow | undefined);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to read contact.'));
      });
    } finally {
      db.close();
    }
  },
  async putContact(row) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_CONTACTS, 'readwrite');
        tx.objectStore(STORE_CONTACTS).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to save contact.'));
      });
    } finally {
      db.close();
    }
  },
  async deleteContact(contactId) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_CONTACTS, STORE_BIOMETRICS], 'readwrite');
        tx.objectStore(STORE_CONTACTS).delete(contactId);
        tx.objectStore(STORE_BIOMETRICS).delete(contactId);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to delete contact.'));
      });
    } finally {
      db.close();
    }
  },
  async listBiometricsByUser(userId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BIOMETRICS, 'readonly');
        const idx = tx.objectStore(STORE_BIOMETRICS).index('by_user');
        const req = idx.getAll(userId);
        req.onsuccess = () =>
          resolve((req.result as StoredBiometricRow[]) ?? []);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to list biometrics.'));
      });
    } finally {
      db.close();
    }
  },
  async getBiometricsByContact(contactId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BIOMETRICS, 'readonly');
        const req = tx.objectStore(STORE_BIOMETRICS).get(contactId);
        req.onsuccess = () =>
          resolve(req.result as StoredBiometricRow | undefined);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to read biometrics.'));
      });
    } finally {
      db.close();
    }
  },
  async putBiometrics(row) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_BIOMETRICS, 'readwrite');
        tx.objectStore(STORE_BIOMETRICS).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to save encrypted biometrics.'));
      });
    } finally {
      db.close();
    }
  },
  async deleteBiometrics(contactId) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_BIOMETRICS, 'readwrite');
        tx.objectStore(STORE_BIOMETRICS).delete(contactId);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to delete encrypted biometrics.'));
      });
    } finally {
      db.close();
    }
  },
  async getCryptoKey(userId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_KEYSTORE, 'readonly');
        const req = tx.objectStore(STORE_KEYSTORE).get(`aes_gcm_${userId}`);
        req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to read user encryption key.'));
      });
    } finally {
      db.close();
    }
  },
  async putCryptoKey(userId, key) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_KEYSTORE, 'readwrite');
        tx.objectStore(STORE_KEYSTORE).put(key, `aes_gcm_${userId}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to store user encryption key.'));
      });
    } finally {
      db.close();
    }
  },
  async getSyncMetadata(userId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_SYNC_META, 'readonly');
        const req = tx.objectStore(STORE_SYNC_META).get(userId);
        req.onsuccess = () =>
          resolve(req.result as GoogleSyncMetadata | undefined);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to read sync metadata.'));
      });
    } finally {
      db.close();
    }
  },
  async putSyncMetadata(meta) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_SYNC_META, 'readwrite');
        tx.objectStore(STORE_SYNC_META).put(meta);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to save sync metadata.'));
      });
    } finally {
      db.close();
    }
  },
  async getPreferences(userId) {
    const db = await openContactsDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PREFERENCES, 'readonly');
        const req = tx.objectStore(STORE_PREFERENCES).get(userId);
        req.onsuccess = () =>
          resolve(req.result as UserPreferences | undefined);
        req.onerror = () =>
          reject(req.error ?? new Error('Failed to read user preferences.'));
      });
    } finally {
      db.close();
    }
  },
  async putPreferences(prefs) {
    const db = await openContactsDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_PREFERENCES, 'readwrite');
        tx.objectStore(STORE_PREFERENCES).put(prefs);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to save user preferences.'));
      });
    } finally {
      db.close();
    }
  },
};

export function createInMemoryContactStore(): ContactLocalStore {
  const contacts = new Map<string, StoredContactRow>();
  const biometrics = new Map<string, StoredBiometricRow>();
  const keys = new Map<string, CryptoKey>();
  const syncMeta = new Map<string, GoogleSyncMetadata>();
  const preferences = new Map<string, UserPreferences>();

  return {
    async listContactsByUser(userId) {
      return [...contacts.values()].filter((c) => c.userId === userId);
    },
    async getContactById(contactId) {
      return contacts.get(contactId);
    },
    async putContact(row) {
      contacts.set(row.id, { ...row });
    },
    async deleteContact(contactId) {
      contacts.delete(contactId);
      biometrics.delete(contactId);
    },
    async listBiometricsByUser(userId) {
      return [...biometrics.values()].filter((b) => b.userId === userId);
    },
    async getBiometricsByContact(contactId) {
      return biometrics.get(contactId);
    },
    async putBiometrics(row) {
      biometrics.set(row.contactId, { ...row });
    },
    async deleteBiometrics(contactId) {
      biometrics.delete(contactId);
    },
    async getCryptoKey(userId) {
      return keys.get(userId);
    },
    async putCryptoKey(userId, key) {
      keys.set(userId, key);
    },
    async getSyncMetadata(userId) {
      return syncMeta.get(userId);
    },
    async putSyncMetadata(meta) {
      syncMeta.set(meta.userId, { ...meta });
    },
    async getPreferences(userId) {
      return preferences.get(userId);
    },
    async putPreferences(prefs) {
      preferences.set(prefs.userId, { ...prefs });
    },
  };
}

let activeStore: ContactLocalStore = indexedDbContactStore;

export function setContactStoreForTests(store: ContactLocalStore): void {
  activeStore = store;
}

/**
 * Generates or retrieves a per-user non-extractable AES-GCM-256 CryptoKey.
 * Each authenticated user gets a distinct encryption key; one user's key cannot decrypt another's.
 */
async function getOrCreateUserKey(userId: string): Promise<CryptoKey> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto API is unavailable (requires HTTPS or localhost).');
  }

  const existing = await activeStore.getCryptoKey(userId);
  if (existing) return existing;

  const generated = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  await activeStore.putCryptoKey(userId, generated);
  return generated;
}

function normalizeL2Vector(vec: number[], dim: number): number[] {
  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    const val = vec[i] ?? 0;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq) || 1;
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    out[i] = (vec[i] ?? 0) / norm;
  }
  return out;
}

function weightedL2Centroid(vectors: number[][], weights: number[], dim: number): number[] {
  const mean = new Float64Array(dim);
  for (let k = 0; k < vectors.length; k++) {
    const w = Math.max(0.05, weights[k] ?? 1);
    const vec = vectors[k];
    for (let i = 0; i < dim; i++) {
      mean[i] += (vec[i] ?? 0) * w;
    }
  }
  let meanNormSq = 0;
  for (let i = 0; i < dim; i++) {
    meanNormSq += mean[i] * mean[i];
  }
  const meanNorm = Math.sqrt(meanNormSq) || 1;
  const centroid = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    centroid[i] = mean[i] / meanNorm;
  }
  return centroid;
}

function dotCosine(a: number[], b: number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

/**
 * Computes a quality-weighted, consistency-filtered L2-normalized centroid
 * while preserving the accepted normalized multi-pose samples.
 */
export function computeRepresentativeEmbeddings(
  embeddings: number[][],
  qualityWeights?: number[]
): DecryptedEmbeddingBundle {
  const paired = embeddings
    .map((vec, idx) => ({
      vec,
      weight:
        qualityWeights && typeof qualityWeights[idx] === 'number' && qualityWeights[idx] > 0
          ? qualityWeights[idx]
          : 1,
    }))
    .filter((item) => Array.isArray(item.vec) && item.vec.length > 0);

  if (paired.length === 0) {
    throw new Error('At least one valid facial embedding is required.');
  }

  const dim = paired[0].vec.length;
  const normalized = paired.map((item) => ({
    vec: normalizeL2Vector(item.vec, dim),
    weight: item.weight,
  }));

  let selected = normalized;
  if (normalized.length >= 3) {
    const initialCentroid = weightedL2Centroid(
      normalized.map((s) => s.vec),
      normalized.map((s) => s.weight),
      dim
    );
    const consistent = normalized.filter(
      (s) => dotCosine(s.vec, initialCentroid) >= 0.32
    );
    if (consistent.length >= 2) {
      selected = consistent;
    }
  }

  const centroid = weightedL2Centroid(
    selected.map((s) => s.vec),
    selected.map((s) => s.weight),
    dim
  );

  return {
    centroid,
    samples: selected.map((s) => s.vec),
  };
}

async function encryptBundle(
  key: CryptoKey,
  bundle: DecryptedEmbeddingBundle
): Promise<{ iv: Uint8Array; ciphertext: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(bundle));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return { iv, ciphertext };
}

async function decryptBundle(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: ArrayBuffer
): Promise<DecryptedEmbeddingBundle> {
  const ivBytes = new Uint8Array(iv);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes },
    key,
    ciphertext
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<DecryptedEmbeddingBundle>;
  if (!parsed || !Array.isArray(parsed.centroid) || !Array.isArray(parsed.samples)) {
    throw new Error('Invalid encrypted facial profile structure.');
  }
  return {
    centroid: parsed.centroid,
    samples: parsed.samples,
  };
}

function assertUserId(userId: string): string {
  const clean = userId.trim();
  if (!clean) {
    throw new Error('Authenticated user ID is required.');
  }
  return clean;
}

const SUPABASE_CONTACT_SELECT =
  'id, user_id, full_name, given_name, family_name, phone_number, phone_numbers, email_addresses, relationship, notes, google_resource_name, google_etag, contact_source, last_synced_at, face_enrolled_at, consent_given_at, created_at, updated_at';

function normalizeTypedValues(
  list: ContactTypedValue[] | undefined,
  fallbackSingle?: string
): ContactTypedValue[] {
  const seen = new Set<string>();
  const out: ContactTypedValue[] = [];
  for (const item of list ?? []) {
    const clean = item?.value?.trim();
    if (!clean) continue;
    const key = clean.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      value: clean,
      label: item.label?.trim() || undefined,
      primary: Boolean(item.primary),
    });
  }
  if (fallbackSingle?.trim()) {
    const cleanSingle = fallbackSingle.trim();
    const key = cleanSingle.replace(/\s+/g, ' ').toLowerCase();
    if (!seen.has(key)) {
      out.unshift({ value: cleanSingle, label: 'primary', primary: true });
    }
  }
  return out;
}

function normalizePhoneForMatch(raw: string): string {
  return raw.replace(/\D/g, '').slice(-10);
}

function validateContactInput(
  input: ContactInput,
  allowEmptyPhone = false
): {
  fullName: string;
  givenName?: string;
  familyName?: string;
  phoneNumber: string;
  phoneNumbers: ContactTypedValue[];
  emailAddresses: ContactTypedValue[];
  relationship?: string;
  notes?: string;
  googleResourceName?: string;
  googleEtag?: string;
  contactSource: 'sightmate' | 'google';
  lastSyncedAt?: number | null;
} {
  const fullName = input.fullName.trim();
  const phoneNumbers = normalizeTypedValues(input.phoneNumbers, input.phoneNumber);
  const phoneNumber = (input.phoneNumber?.trim() || phoneNumbers[0]?.value || '').trim();
  const emailAddresses = normalizeTypedValues(input.emailAddresses);
  const relationship = input.relationship?.trim() || undefined;
  const notes = input.notes?.trim() || undefined;

  if (!fullName) {
    throw new Error('Contact full name is required.');
  }
  if (!phoneNumber && !allowEmptyPhone && input.contactSource !== 'google') {
    throw new Error('Contact phone number is required.');
  }

  return {
    fullName,
    givenName: input.givenName?.trim() || undefined,
    familyName: input.familyName?.trim() || undefined,
    phoneNumber,
    phoneNumbers,
    emailAddresses,
    relationship,
    notes,
    googleResourceName: input.googleResourceName?.trim() || undefined,
    googleEtag: input.googleEtag?.trim() || undefined,
    contactSource: input.contactSource ?? 'sightmate',
    lastSyncedAt: input.lastSyncedAt ?? null,
  };
}

function mapSupabaseContactRow(
  row: Record<string, unknown>,
  bio?: { sampleCount: number; modelVersion: string }
): ContactRecord {
  const rawPhones = Array.isArray(row.phone_numbers)
    ? (row.phone_numbers as ContactTypedValue[])
    : [];
  const rawEmails = Array.isArray(row.email_addresses)
    ? (row.email_addresses as ContactTypedValue[])
    : [];
  const legacyPhone = ((row.phone_number as string | null) ?? '').trim();
  const phoneNumbers = normalizeTypedValues(rawPhones, legacyPhone);
  const emailAddresses = normalizeTypedValues(rawEmails);
  const primaryPhone = phoneNumbers[0]?.value || legacyPhone || '';

  return {
    id: row.id as string,
    userId: row.user_id as string,
    fullName: row.full_name as string,
    givenName: (row.given_name as string | null) ?? undefined,
    familyName: (row.family_name as string | null) ?? undefined,
    phoneNumber: primaryPhone,
    phoneNumbers,
    emailAddresses,
    relationship: (row.relationship as string | null) ?? undefined,
    notes: (row.notes as string | null) ?? undefined,
    googleResourceName: (row.google_resource_name as string | null) ?? undefined,
    googleEtag: (row.google_etag as string | null) ?? undefined,
    contactSource:
      (row.contact_source as 'sightmate' | 'google' | null) ?? 'sightmate',
    lastSyncedAt: row.last_synced_at
      ? Date.parse(row.last_synced_at as string)
      : null,
    faceEnrolledAt: row.face_enrolled_at
      ? Date.parse(row.face_enrolled_at as string)
      : null,
    consentGivenAt: row.consent_given_at
      ? Date.parse(row.consent_given_at as string)
      : null,
    hasFacialProfile: Boolean(bio),
    faceSampleCount: bio?.sampleCount ?? 0,
    faceModelVersion: bio?.modelVersion,
    createdAt: Date.parse(row.created_at as string) || Date.now(),
    updatedAt: Date.parse(row.updated_at as string) || Date.now(),
  };
}

export async function listUserContacts(userId: string): Promise<ContactRecord[]> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data: contactRows, error } = await supabase
      .from('contacts')
      .select(SUPABASE_CONTACT_SELECT)
      .eq('user_id', uid)
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch contacts: ${error.message}`);
    }

    const { data: bioMeta } = await supabase
      .from('contact_biometrics')
      .select('contact_id, sample_count, model_version')
      .eq('user_id', uid);

    const bioMap = new Map(
      (bioMeta ?? []).map((b) => [
        b.contact_id as string,
        {
          sampleCount: b.sample_count as number,
          modelVersion: b.model_version as string,
        },
      ])
    );

    return (contactRows ?? []).map((row) =>
      mapSupabaseContactRow(row as Record<string, unknown>, bioMap.get(row.id as string))
    );
  }

  const rows = await activeStore.listContactsByUser(uid);
  return rows
    .map((r) => ({
      ...r,
      phoneNumbers: r.phoneNumbers ?? normalizeTypedValues(undefined, r.phoneNumber),
      emailAddresses: r.emailAddresses ?? [],
      contactSource: r.contactSource ?? 'sightmate',
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createUserContact(
  userId: string,
  input: ContactInput
): Promise<ContactRecord> {
  const uid = assertUserId(userId);
  const clean = validateContactInput(input);
  const now = Date.now();
  const consentGivenAt = input.consentGiven ? now : null;
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data, error } = await supabase
      .from('contacts')
      .insert({
        user_id: uid,
        full_name: clean.fullName,
        given_name: clean.givenName ?? null,
        family_name: clean.familyName ?? null,
        phone_number: clean.phoneNumber || null,
        phone_numbers: clean.phoneNumbers,
        email_addresses: clean.emailAddresses,
        relationship: clean.relationship ?? null,
        notes: clean.notes ?? null,
        google_resource_name: clean.googleResourceName ?? null,
        google_etag: clean.googleEtag ?? null,
        contact_source: clean.contactSource,
        last_synced_at: clean.lastSyncedAt
          ? new Date(clean.lastSyncedAt).toISOString()
          : null,
        consent_given_at: consentGivenAt
          ? new Date(consentGivenAt).toISOString()
          : null,
      })
      .select(SUPABASE_CONTACT_SELECT)
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? 'Failed to create contact.');
    }

    return mapSupabaseContactRow(data as Record<string, unknown>);
  }

  const row: StoredContactRow = {
    id: crypto.randomUUID(),
    userId: uid,
    fullName: clean.fullName,
    givenName: clean.givenName,
    familyName: clean.familyName,
    phoneNumber: clean.phoneNumber,
    phoneNumbers: clean.phoneNumbers,
    emailAddresses: clean.emailAddresses,
    relationship: clean.relationship,
    notes: clean.notes,
    googleResourceName: clean.googleResourceName,
    googleEtag: clean.googleEtag,
    contactSource: clean.contactSource,
    lastSyncedAt: clean.lastSyncedAt,
    faceEnrolledAt: null,
    consentGivenAt,
    hasFacialProfile: false,
    faceSampleCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  await activeStore.putContact(row);
  return row;
}

export async function updateUserContact(
  userId: string,
  contactId: string,
  patch: Partial<ContactInput>
): Promise<ContactRecord> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const payload: Record<string, unknown> = {};
    if (patch.fullName !== undefined) {
      const name = patch.fullName.trim();
      if (!name) throw new Error('Contact name cannot be empty.');
      payload.full_name = name;
    }
    if (patch.givenName !== undefined) {
      payload.given_name = patch.givenName.trim() || null;
    }
    if (patch.familyName !== undefined) {
      payload.family_name = patch.familyName.trim() || null;
    }
    if (patch.phoneNumber !== undefined || patch.phoneNumbers !== undefined) {
      const mergedPhones = normalizeTypedValues(
        patch.phoneNumbers,
        patch.phoneNumber
      );
      const primaryPhone =
        patch.phoneNumber?.trim() || mergedPhones[0]?.value || '';
      payload.phone_number = primaryPhone || null;
      payload.phone_numbers = mergedPhones;
    }
    if (patch.emailAddresses !== undefined) {
      payload.email_addresses = normalizeTypedValues(patch.emailAddresses);
    }
    if (patch.relationship !== undefined) {
      payload.relationship = patch.relationship.trim() || null;
    }
    if (patch.notes !== undefined) {
      payload.notes = patch.notes.trim() || null;
    }
    if (patch.googleResourceName !== undefined) {
      payload.google_resource_name = patch.googleResourceName.trim() || null;
    }
    if (patch.googleEtag !== undefined) {
      payload.google_etag = patch.googleEtag.trim() || null;
    }
    if (patch.contactSource !== undefined) {
      payload.contact_source = patch.contactSource;
    }
    if (patch.lastSyncedAt !== undefined) {
      payload.last_synced_at = patch.lastSyncedAt
        ? new Date(patch.lastSyncedAt).toISOString()
        : null;
    }
    if (patch.consentGiven !== undefined) {
      payload.consent_given_at = patch.consentGiven
        ? new Date().toISOString()
        : null;
    }

    const { data, error } = await supabase
      .from('contacts')
      .update(payload)
      .eq('id', contactId)
      .eq('user_id', uid)
      .select(SUPABASE_CONTACT_SELECT)
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? 'Contact update failed or unauthorized.');
    }

    const existingBio = await activeStore.getBiometricsByContact(contactId);
    return mapSupabaseContactRow(
      data as Record<string, unknown>,
      existingBio && existingBio.userId === uid
        ? {
            sampleCount: existingBio.sampleCount,
            modelVersion: existingBio.modelVersion,
          }
        : undefined
    );
  }

  const existing = await activeStore.getContactById(contactId);
  if (!existing || existing.userId !== uid) {
    throw new Error('Contact not found or access denied.');
  }

  const updatedPhones =
    patch.phoneNumber !== undefined || patch.phoneNumbers !== undefined
      ? normalizeTypedValues(patch.phoneNumbers, patch.phoneNumber)
      : existing.phoneNumbers ??
        normalizeTypedValues(undefined, existing.phoneNumber);

  const updated: StoredContactRow = {
    ...existing,
    fullName:
      patch.fullName !== undefined
        ? patch.fullName.trim() || existing.fullName
        : existing.fullName,
    givenName:
      patch.givenName !== undefined
        ? patch.givenName.trim() || undefined
        : existing.givenName,
    familyName:
      patch.familyName !== undefined
        ? patch.familyName.trim() || undefined
        : existing.familyName,
    phoneNumber:
      patch.phoneNumber !== undefined
        ? patch.phoneNumber.trim()
        : updatedPhones[0]?.value ?? existing.phoneNumber,
    phoneNumbers: updatedPhones,
    emailAddresses:
      patch.emailAddresses !== undefined
        ? normalizeTypedValues(patch.emailAddresses)
        : existing.emailAddresses ?? [],
    relationship:
      patch.relationship !== undefined
        ? patch.relationship.trim() || undefined
        : existing.relationship,
    notes:
      patch.notes !== undefined
        ? patch.notes.trim() || undefined
        : existing.notes,
    googleResourceName:
      patch.googleResourceName !== undefined
        ? patch.googleResourceName.trim() || undefined
        : existing.googleResourceName,
    googleEtag:
      patch.googleEtag !== undefined
        ? patch.googleEtag.trim() || undefined
        : existing.googleEtag,
    contactSource: patch.contactSource ?? existing.contactSource ?? 'sightmate',
    lastSyncedAt:
      patch.lastSyncedAt !== undefined
        ? patch.lastSyncedAt
        : existing.lastSyncedAt,
    consentGivenAt:
      patch.consentGiven !== undefined
        ? patch.consentGiven
          ? Date.now()
          : null
        : existing.consentGivenAt,
    updatedAt: Date.now(),
  };

  await activeStore.putContact(updated);
  return updated;
}

export async function deleteUserContact(
  userId: string,
  contactId: string
): Promise<void> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', contactId)
      .eq('user_id', uid);

    if (error) {
      throw new Error(error.message);
    }
    await activeStore.deleteContact(contactId);
    return;
  }

  const existing = await activeStore.getContactById(contactId);
  if (!existing || existing.userId !== uid) {
    throw new Error('Contact not found or access denied.');
  }
  await activeStore.deleteContact(contactId);
}

/**
 * Encrypts facial embeddings (representative centroid + multi-pose samples) with the user's
 * non-extractable AES-GCM-256 CryptoKey and attaches them strictly to an owned contact.
 */
export async function saveContactFacialProfile(params: {
  userId: string;
  contactId: string;
  embeddings: number[][];
  qualityWeights?: number[];
  modelVersion?: string;
}): Promise<void> {
  const uid = assertUserId(params.userId);
  const modelVersion = params.modelVersion ?? RECOGNITION_MODEL_VERSION;
  const bundle = computeRepresentativeEmbeddings(
    params.embeddings,
    params.qualityWeights
  );
  const key = await getOrCreateUserKey(uid);
  const { iv, ciphertext } = await encryptBundle(key, bundle);
  const now = Date.now();

  const supabase = getSupabaseClient();
  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data: owned, error: ownerErr } = await supabase
      .from('contacts')
      .select('id')
      .eq('id', params.contactId)
      .eq('user_id', uid)
      .maybeSingle();

    if (ownerErr || !owned) {
      throw new Error('Contact not found or access denied.');
    }

    const { error } = await supabase.from('contact_biometrics').upsert(
      {
        contact_id: params.contactId,
        user_id: uid,
        model_version: modelVersion,
        sample_count: bundle.samples.length,
        encrypted_embeddings: bytesToBase64(new Uint8Array(ciphertext)),
        iv: bytesToBase64(iv),
      },
      { onConflict: 'contact_id' }
    );

    if (error) {
      throw new Error(`Failed to save encrypted facial profile: ${error.message}`);
    }

    await supabase
      .from('contacts')
      .update({
        face_enrolled_at: new Date(now).toISOString(),
        consent_given_at: new Date(now).toISOString(),
      })
      .eq('id', params.contactId)
      .eq('user_id', uid);

    // Also cache encrypted record locally on this device so recognition works offline.
    await activeStore.putBiometrics({
      contactId: params.contactId,
      userId: uid,
      modelVersion,
      sampleCount: bundle.samples.length,
      iv,
      ciphertext,
      updatedAt: now,
    });
    return;
  }

  const contact = await activeStore.getContactById(params.contactId);
  if (!contact || contact.userId !== uid) {
    throw new Error('Contact not found or access denied.');
  }

  await activeStore.putBiometrics({
    contactId: params.contactId,
    userId: uid,
    modelVersion,
    sampleCount: bundle.samples.length,
    iv,
    ciphertext,
    updatedAt: now,
  });

  await activeStore.putContact({
    ...contact,
    hasFacialProfile: true,
    faceSampleCount: bundle.samples.length,
    faceModelVersion: modelVersion,
    faceEnrolledAt: contact.faceEnrolledAt ?? now,
    consentGivenAt: contact.consentGivenAt ?? now,
    updatedAt: now,
  });
}

export async function deleteContactFacialProfile(
  userId: string,
  contactId: string
): Promise<void> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { error } = await supabase
      .from('contact_biometrics')
      .delete()
      .eq('contact_id', contactId)
      .eq('user_id', uid);

    if (error) {
      throw new Error(error.message);
    }
    await activeStore.deleteBiometrics(contactId);
    return;
  }

  const contact = await activeStore.getContactById(contactId);
  if (!contact || contact.userId !== uid) {
    throw new Error('Contact not found or access denied.');
  }

  await activeStore.deleteBiometrics(contactId);
  await activeStore.putContact({
    ...contact,
    hasFacialProfile: false,
    faceSampleCount: 0,
    faceModelVersion: undefined,
    updatedAt: Date.now(),
  });
}

export async function deleteAllUserFacialProfiles(userId: string): Promise<void> {
  const uid = assertUserId(userId);
  const contacts = await listUserContacts(uid);
  for (const contact of contacts) {
    if (contact.hasFacialProfile) {
      await deleteContactFacialProfile(uid, contact.id);
    }
  }
}

/**
 * Loads and decrypts only the authenticated user's contact facial profiles into memory
 * for local browser matching. Never exposes encrypted embeddings to other users.
 */
export async function loadDecryptedContactFaceProfiles(
  userId: string
): Promise<DecryptedContactFaceProfile[]> {
  const uid = assertUserId(userId);
  const contacts = await listUserContacts(uid);
  if (contacts.length === 0) return [];

  const contactMap = new Map(contacts.map((c) => [c.id, c]));
  const key = await activeStore.getCryptoKey(uid);
  if (!key) return [];

  const localBios = await activeStore.listBiometricsByUser(uid);
  const bioByContact = new Map(localBios.map((b) => [b.contactId, b]));

  const supabase = getSupabaseClient();
  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data: remoteBios } = await supabase
      .from('contact_biometrics')
      .select('contact_id, model_version, sample_count, encrypted_embeddings, iv, updated_at')
      .eq('user_id', uid);

    for (const remote of remoteBios ?? []) {
      const cid = remote.contact_id as string;
      if (!bioByContact.has(cid)) {
        const ivBytes = base64ToBytes(remote.iv as string);
        const cipherBytes = base64ToBytes(remote.encrypted_embeddings as string);
        bioByContact.set(cid, {
          contactId: cid,
          userId: uid,
          modelVersion: remote.model_version as string,
          sampleCount: remote.sample_count as number,
          iv: ivBytes,
          ciphertext: cipherBytes.buffer as ArrayBuffer,
          updatedAt: Date.parse(remote.updated_at as string) || Date.now(),
        });
      }
    }
  }

  const decryptedProfiles: DecryptedContactFaceProfile[] = [];
  for (const bio of bioByContact.values()) {
    if (bio.userId !== uid) continue;
    const contact = contactMap.get(bio.contactId);
    if (!contact) continue;

    try {
      const bundle = await decryptBundle(key, bio.iv, bio.ciphertext);
      decryptedProfiles.push({
        contactId: contact.id,
        userId: uid,
        fullName: contact.fullName,
        relationship: contact.relationship,
        phoneNumber: contact.phoneNumber,
        sampleCount: bio.sampleCount,
        modelVersion: bio.modelVersion,
        centroidEmbedding: bundle.centroid,
        sampleEmbeddings: bundle.samples,
        updatedAt: bio.updatedAt,
      });
    } catch {
      // Skip records created on another device lacking this hardware-bound key.
    }
  }

  return decryptedProfiles;
}


/**
 * Merges incoming Google Contacts (full or incremental sync) into the authenticated user's
 * contact vault without duplicating records or overwriting user-added relationships or biometrics.
 */
export async function upsertGoogleSyncedContacts(
  userId: string,
  params: {
    upserts: ContactInput[];
    deletedResourceNames: string[];
    fullSnapshotResourceNames?: Set<string>;
    syncedAt: number;
  }
): Promise<{
  addedCount: number;
  updatedCount: number;
  deletedCount: number;
  totalInDirectory: number;
}> {
  const uid = assertUserId(userId);
  const existing = await listUserContacts(uid);

  const byResource = new Map<string, ContactRecord>();
  const byPhone = new Map<string, ContactRecord>();
  const byName = new Map<string, ContactRecord>();

  for (const c of existing) {
    if (c.googleResourceName) {
      byResource.set(c.googleResourceName, c);
    } else {
      byName.set(c.fullName.trim().toLowerCase(), c);
    }
    for (const p of c.phoneNumbers) {
      const norm = normalizePhoneForMatch(p.value);
      if (norm.length >= 7 && !c.googleResourceName && !byPhone.has(norm)) {
        byPhone.set(norm, c);
      }
    }
  }

  // Deduplicate incoming Google contacts inside the batch by resourceName or name+phone
  const seenBatch = new Set<string>();
  const dedupedIncoming: ContactInput[] = [];
  for (const raw of params.upserts) {
    const cleanName = raw.fullName?.trim();
    if (!cleanName) continue;
    const resource = raw.googleResourceName?.trim();
    const phones = normalizeTypedValues(raw.phoneNumbers, raw.phoneNumber);
    const primaryNormPhone = phones[0]
      ? normalizePhoneForMatch(phones[0].value)
      : '';
    const dedupKey = resource
      ? `res:${resource}`
      : `np:${cleanName.toLowerCase()}|${primaryNormPhone}`;
    if (seenBatch.has(dedupKey)) continue;
    seenBatch.add(dedupKey);
    dedupedIncoming.push({
      ...raw,
      fullName: cleanName,
      phoneNumbers: phones,
      phoneNumber: phones[0]?.value ?? '',
      emailAddresses: normalizeTypedValues(raw.emailAddresses),
      contactSource: 'google',
      lastSyncedAt: params.syncedAt,
    });
  }

  let addedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  const toInsert: ContactInput[] = [];
  const toUpdate: Array<{ id: string; patch: Partial<ContactInput> }> = [];

  for (const item of dedupedIncoming) {
    const resource = item.googleResourceName;
    let matched = resource ? byResource.get(resource) : undefined;

    if (!matched && item.phoneNumbers && item.phoneNumbers.length > 0) {
      for (const p of item.phoneNumbers) {
        const norm = normalizePhoneForMatch(p.value);
        if (norm.length >= 7) {
          matched = byPhone.get(norm);
          if (matched) break;
        }
      }
    }

    if (!matched) {
      matched = byName.get(item.fullName.trim().toLowerCase());
    }

    if (matched) {
      const existingPhones = JSON.stringify(matched.phoneNumbers);
      const nextPhones = JSON.stringify(item.phoneNumbers ?? []);
      const existingEmails = JSON.stringify(matched.emailAddresses);
      const nextEmails = JSON.stringify(item.emailAddresses ?? []);
      const changed =
        matched.fullName !== item.fullName ||
        matched.givenName !== item.givenName ||
        matched.familyName !== item.familyName ||
        existingPhones !== nextPhones ||
        existingEmails !== nextEmails ||
        matched.googleResourceName !== item.googleResourceName ||
        matched.googleEtag !== item.googleEtag;

      if (changed) {
        updatedCount += 1;
        toUpdate.push({
          id: matched.id,
          patch: {
            fullName: item.fullName,
            givenName: item.givenName,
            familyName: item.familyName,
            phoneNumber: item.phoneNumber,
            phoneNumbers: item.phoneNumbers,
            emailAddresses: item.emailAddresses,
            googleResourceName: item.googleResourceName,
            googleEtag: item.googleEtag,
            contactSource: matched.contactSource === 'sightmate' ? 'sightmate' : 'google',
            lastSyncedAt: params.syncedAt,
          },
        });
      }
    } else {
      addedCount += 1;
      toInsert.push(item);
    }
  }

  const deletedSet = new Set(params.deletedResourceNames);
  const toDeleteIds: string[] = [];
  for (const c of existing) {
    if (!c.googleResourceName) continue;
    const explicitlyDeleted = deletedSet.has(c.googleResourceName);
    const missingFromFullSnapshot =
      params.fullSnapshotResourceNames !== undefined &&
      c.contactSource === 'google' &&
      !params.fullSnapshotResourceNames.has(c.googleResourceName);

    if (explicitlyDeleted || missingFromFullSnapshot) {
      toDeleteIds.push(c.id);
    }
  }

  const supabase = getSupabaseClient();
  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    if (toInsert.length > 0) {
      const chunkSize = 100;
      for (let i = 0; i < toInsert.length; i += chunkSize) {
        const batch = toInsert.slice(i, i + chunkSize).map((clean) => ({
          user_id: uid,
          full_name: clean.fullName.trim().slice(0, 100),
          given_name: clean.givenName?.trim().slice(0, 100) ?? null,
          family_name: clean.familyName?.trim().slice(0, 100) ?? null,
          phone_number: clean.phoneNumber ? clean.phoneNumber.trim().slice(0, 32) : null,
          phone_numbers: clean.phoneNumbers ?? [],
          email_addresses: clean.emailAddresses ?? [],
          google_resource_name: clean.googleResourceName ?? null,
          google_etag: clean.googleEtag ?? null,
          contact_source: 'google',
          last_synced_at: new Date(params.syncedAt).toISOString(),
        }));
        const { error } = await supabase.from('contacts').insert(batch);
        if (error) {
          throw new Error(`Failed saving Google Contacts: ${error.message}`);
        }
      }
    }

    const updateConcurrency = 8;
    for (let i = 0; i < toUpdate.length; i += updateConcurrency) {
      await Promise.all(
        toUpdate.slice(i, i + updateConcurrency).map((u) =>
          updateUserContact(uid, u.id, u.patch)
        )
      );
    }

    if (toDeleteIds.length > 0) {
      const { error } = await supabase
        .from('contacts')
        .delete()
        .in('id', toDeleteIds)
        .eq('user_id', uid);
      if (error) {
        throw new Error(`Failed removing deleted Google Contacts: ${error.message}`);
      }
      deletedCount = toDeleteIds.length;
    }
  } else {
    for (const item of toInsert) {
      await createUserContact(uid, item);
    }
    for (const u of toUpdate) {
      await updateUserContact(uid, u.id, u.patch);
    }
    for (const id of toDeleteIds) {
      await deleteUserContact(uid, id);
      deletedCount += 1;
    }
  }

  const finalDirectory = await listUserContacts(uid);
  return {
    addedCount,
    updatedCount,
    deletedCount,
    totalInDirectory: finalDirectory.length,
  };
}

export async function loadGoogleSyncMetadata(
  userId: string
): Promise<GoogleSyncMetadata | null> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data, error } = await supabase
      .from('google_sync_metadata')
      .select(
        'user_id, sync_token, last_synced_at, last_sync_status, total_google_contacts, last_sync_error'
      )
      .eq('user_id', uid)
      .maybeSingle();

    if (error || !data) return null;
    return {
      userId: data.user_id as string,
      syncToken: (data.sync_token as string | null) ?? null,
      lastSyncedAt: data.last_synced_at
        ? Date.parse(data.last_synced_at as string)
        : null,
      lastSyncStatus:
        (data.last_sync_status as GoogleSyncMetadata['lastSyncStatus']) ?? 'idle',
      totalGoogleContacts: (data.total_google_contacts as number) ?? 0,
      lastSyncError: (data.last_sync_error as string | null) ?? null,
    };
  }

  return (await activeStore.getSyncMetadata(uid)) ?? null;
}

export async function saveGoogleSyncMetadata(
  meta: GoogleSyncMetadata
): Promise<void> {
  const uid = assertUserId(meta.userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { error } = await supabase.from('google_sync_metadata').upsert(
      {
        user_id: uid,
        sync_token: meta.syncToken,
        last_synced_at: meta.lastSyncedAt
          ? new Date(meta.lastSyncedAt).toISOString()
          : null,
        last_sync_status: meta.lastSyncStatus,
        total_google_contacts: meta.totalGoogleContacts,
        last_sync_error: meta.lastSyncError ?? null,
      },
      { onConflict: 'user_id' }
    );
    if (error) {
      throw new Error(`Failed saving sync metadata: ${error.message}`);
    }
    return;
  }

  await activeStore.putSyncMetadata({ ...meta, userId: uid });
}

export async function loadUserPreferences(
  userId: string
): Promise<UserPreferences | null> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data, error } = await supabase
      .from('user_preferences')
      .select(
        'user_id, speech_rate, speech_pitch, speech_volume, preferred_voice_uri, auto_speak, recognition_threshold, wake_word_mode, updated_at'
      )
      .eq('user_id', uid)
      .maybeSingle();

    if (error || !data) return null;
    return {
      userId: data.user_id as string,
      speechRate: Number(data.speech_rate ?? 1),
      speechPitch: Number(data.speech_pitch ?? 1),
      speechVolume: Number(data.speech_volume ?? 1),
      preferredVoiceUri: (data.preferred_voice_uri as string | null) ?? null,
      autoSpeak: Boolean(data.auto_speak ?? true),
      recognitionThreshold: Number(data.recognition_threshold ?? 0.42),
      wakeWordMode:
        (data.wake_word_mode as UserPreferences['wakeWordMode']) ?? 'hybrid',
      updatedAt: Date.parse(data.updated_at as string) || Date.now(),
    };
  }

  return (await activeStore.getPreferences(uid)) ?? null;
}

export async function saveUserPreferences(prefs: UserPreferences): Promise<void> {
  const uid = assertUserId(prefs.userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    await supabase.from('user_preferences').upsert(
      {
        user_id: uid,
        speech_rate: prefs.speechRate,
        speech_pitch: prefs.speechPitch,
        speech_volume: prefs.speechVolume,
        preferred_voice_uri: prefs.preferredVoiceUri ?? null,
        auto_speak: prefs.autoSpeak,
        recognition_threshold: prefs.recognitionThreshold,
        wake_word_mode: prefs.wakeWordMode,
      },
      { onConflict: 'user_id' }
    );
    return;
  }

  await activeStore.putPreferences({ ...prefs, userId: uid });
}
