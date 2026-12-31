import type {
  ContactInput,
  ContactRecord,
  DecryptedContactFaceProfile,
} from '../types/contact';
import { RECOGNITION_MODEL_VERSION } from './faceRecognitionService';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

const DB_NAME = 'sightmate_contacts_v2_db';
const DB_VERSION = 1;
const STORE_CONTACTS = 'contacts';
const STORE_BIOMETRICS = 'biometrics';
const STORE_KEYSTORE = 'keystore';

interface StoredContactRow {
  id: string;
  userId: string;
  fullName: string;
  phoneNumber: string;
  relationship?: string;
  notes?: string;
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
};

export function createInMemoryContactStore(): ContactLocalStore {
  const contacts = new Map<string, StoredContactRow>();
  const biometrics = new Map<string, StoredBiometricRow>();
  const keys = new Map<string, CryptoKey>();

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

/**
 * Computes an L2-normalized representative centroid vector from multiple face embeddings
 * while preserving the normalized sample vectors for multi-pose matching.
 */
export function computeRepresentativeEmbeddings(
  embeddings: number[][]
): DecryptedEmbeddingBundle {
  const valid = embeddings.filter((vec) => Array.isArray(vec) && vec.length > 0);
  if (valid.length === 0) {
    throw new Error('At least one valid facial embedding is required.');
  }

  const dim = valid[0].length;
  const mean = new Float64Array(dim);

  const normalizedSamples = valid.map((vec) => {
    let normSq = 0;
    for (let i = 0; i < dim; i++) {
      const val = vec[i] ?? 0;
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq) || 1;
    const normVec = new Array<number>(dim);
    for (let i = 0; i < dim; i++) {
      const v = (vec[i] ?? 0) / norm;
      normVec[i] = v;
      mean[i] += v;
    }
    return normVec;
  });

  let meanNormSq = 0;
  for (let i = 0; i < dim; i++) {
    mean[i] /= normalizedSamples.length;
    meanNormSq += mean[i] * mean[i];
  }
  const meanNorm = Math.sqrt(meanNormSq) || 1;
  const centroid = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    centroid[i] = mean[i] / meanNorm;
  }

  return {
    centroid,
    samples: normalizedSamples,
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

function validateContactInput(input: ContactInput): {
  fullName: string;
  phoneNumber: string;
  relationship?: string;
  notes?: string;
} {
  const fullName = input.fullName.trim();
  const phoneNumber = input.phoneNumber.trim();
  const relationship = input.relationship?.trim() || undefined;
  const notes = input.notes?.trim() || undefined;

  if (!fullName) {
    throw new Error('Contact full name is required.');
  }
  if (!phoneNumber) {
    throw new Error('Contact phone number is required.');
  }

  return { fullName, phoneNumber, relationship, notes };
}

export async function listUserContacts(userId: string): Promise<ContactRecord[]> {
  const uid = assertUserId(userId);
  const supabase = getSupabaseClient();

  if (supabase && isSupabaseConfigured() && !uid.startsWith('local-')) {
    const { data: contactRows, error } = await supabase
      .from('contacts')
      .select(
        'id, user_id, full_name, phone_number, relationship, notes, consent_given_at, created_at, updated_at'
      )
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

    return (contactRows ?? []).map((row) => {
      const bio = bioMap.get(row.id as string);
      return {
        id: row.id as string,
        userId: row.user_id as string,
        fullName: row.full_name as string,
        phoneNumber: row.phone_number as string,
        relationship: (row.relationship as string | null) ?? undefined,
        notes: (row.notes as string | null) ?? undefined,
        consentGivenAt: row.consent_given_at
          ? Date.parse(row.consent_given_at as string)
          : null,
        hasFacialProfile: Boolean(bio),
        faceSampleCount: bio?.sampleCount ?? 0,
        faceModelVersion: bio?.modelVersion,
        createdAt: Date.parse(row.created_at as string) || Date.now(),
        updatedAt: Date.parse(row.updated_at as string) || Date.now(),
      };
    });
  }

  const rows = await activeStore.listContactsByUser(uid);
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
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
        phone_number: clean.phoneNumber,
        relationship: clean.relationship ?? null,
        notes: clean.notes ?? null,
        consent_given_at: consentGivenAt
          ? new Date(consentGivenAt).toISOString()
          : null,
      })
      .select(
        'id, user_id, full_name, phone_number, relationship, notes, consent_given_at, created_at, updated_at'
      )
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? 'Failed to create contact.');
    }

    return {
      id: data.id as string,
      userId: data.user_id as string,
      fullName: data.full_name as string,
      phoneNumber: data.phone_number as string,
      relationship: (data.relationship as string | null) ?? undefined,
      notes: (data.notes as string | null) ?? undefined,
      consentGivenAt: data.consent_given_at
        ? Date.parse(data.consent_given_at as string)
        : null,
      hasFacialProfile: false,
      faceSampleCount: 0,
      createdAt: Date.parse(data.created_at as string) || now,
      updatedAt: Date.parse(data.updated_at as string) || now,
    };
  }

  const row: StoredContactRow = {
    id: crypto.randomUUID(),
    userId: uid,
    fullName: clean.fullName,
    phoneNumber: clean.phoneNumber,
    relationship: clean.relationship,
    notes: clean.notes,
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
    if (patch.phoneNumber !== undefined) {
      const phone = patch.phoneNumber.trim();
      if (!phone) throw new Error('Phone number cannot be empty.');
      payload.phone_number = phone;
    }
    if (patch.relationship !== undefined) {
      payload.relationship = patch.relationship.trim() || null;
    }
    if (patch.notes !== undefined) {
      payload.notes = patch.notes.trim() || null;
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
      .select(
        'id, user_id, full_name, phone_number, relationship, notes, consent_given_at, created_at, updated_at'
      )
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? 'Contact update failed or unauthorized.');
    }

    const existingBio = await activeStore.getBiometricsByContact(contactId);
    return {
      id: data.id as string,
      userId: data.user_id as string,
      fullName: data.full_name as string,
      phoneNumber: data.phone_number as string,
      relationship: (data.relationship as string | null) ?? undefined,
      notes: (data.notes as string | null) ?? undefined,
      consentGivenAt: data.consent_given_at
        ? Date.parse(data.consent_given_at as string)
        : null,
      hasFacialProfile: Boolean(existingBio && existingBio.userId === uid),
      faceSampleCount: existingBio?.sampleCount ?? 0,
      faceModelVersion: existingBio?.modelVersion,
      createdAt: Date.parse(data.created_at as string) || Date.now(),
      updatedAt: Date.parse(data.updated_at as string) || Date.now(),
    };
  }

  const existing = await activeStore.getContactById(contactId);
  if (!existing || existing.userId !== uid) {
    throw new Error('Contact not found or access denied.');
  }

  const updated: StoredContactRow = {
    ...existing,
    fullName:
      patch.fullName !== undefined
        ? patch.fullName.trim() || existing.fullName
        : existing.fullName,
    phoneNumber:
      patch.phoneNumber !== undefined
        ? patch.phoneNumber.trim() || existing.phoneNumber
        : existing.phoneNumber,
    relationship:
      patch.relationship !== undefined
        ? patch.relationship.trim() || undefined
        : existing.relationship,
    notes:
      patch.notes !== undefined
        ? patch.notes.trim() || undefined
        : existing.notes,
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
  modelVersion?: string;
}): Promise<void> {
  const uid = assertUserId(params.userId);
  const modelVersion = params.modelVersion ?? RECOGNITION_MODEL_VERSION;
  const bundle = computeRepresentativeEmbeddings(params.embeddings);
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
