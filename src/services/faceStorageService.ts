import type {
  DecryptedPersonProfile,
  RegisteredPersonSummary,
} from '../types/faceRecognition';
import { RECOGNITION_MODEL_VERSION } from './faceRecognitionService';

const DB_NAME = 'sightmate_faces_db';
const DB_VERSION = 1;
const STORE_KEYSTORE = 'keystore';
const STORE_PEOPLE = 'people';
const MASTER_KEY_ID = 'aes_gcm_master_v1';

interface EncryptedPersonRecord {
  id: string;
  name: string;
  sampleCount: number;
  createdAt: number;
  updatedAt: number;
  modelVersion: string;
  status: 'active';
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}

function openFacesDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  }

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYSTORE)) {
        db.createObjectStore(STORE_KEYSTORE);
      }
      if (!db.objectStoreNames.contains(STORE_PEOPLE)) {
        db.createObjectStore(STORE_PEOPLE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Failed to open IndexedDB face store.'));
  });
}

function idbGet<T>(
  db: IDBDatabase,
  storeName: string,
  key: IDBValidKey
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed.'));
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB list failed.'));
  });
}

function idbPut(
  db: IDBDatabase,
  storeName: string,
  value: unknown,
  key?: IDBValidKey
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (key !== undefined) {
      store.put(value, key);
    } else {
      store.put(value);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed.'));
  });
}

function idbDelete(
  db: IDBDatabase,
  storeName: string,
  key: IDBValidKey
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed.'));
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed.'));
  });
}

/**
 * Generates or retrieves a non-extractable AES-GCM 256-bit CryptoKey stored
 * separately from encrypted face records in IndexedDB. Raw key bytes are never
 * hardcoded or readable via exportKey().
 */
async function getOrCreateEncryptionKey(db: IDBDatabase): Promise<CryptoKey> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error(
      'Web Crypto API is unavailable (requires HTTPS or localhost).'
    );
  }

  const existing = await idbGet<CryptoKey>(db, STORE_KEYSTORE, MASTER_KEY_ID);
  if (existing) {
    return existing;
  }

  const generated = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // Non-extractable key handle
    ['encrypt', 'decrypt']
  );

  await idbPut(db, STORE_KEYSTORE, generated, MASTER_KEY_ID);
  return generated;
}

async function encryptEmbeddings(
  key: CryptoKey,
  embeddings: number[][]
): Promise<{ iv: Uint8Array; ciphertext: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(embeddings));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return { iv, ciphertext };
}

async function decryptEmbeddings(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: ArrayBuffer
): Promise<number[][]> {
  const ivBytes = new Uint8Array(iv);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes },
    key,
    ciphertext
  );
  const decoded = new TextDecoder().decode(plainBuf);
  const parsed = JSON.parse(decoded);
  if (!Array.isArray(parsed)) {
    throw new Error('Corrupted embedding vector payload.');
  }
  return parsed as number[][];
}

export async function listRegisteredPeople(): Promise<RegisteredPersonSummary[]> {
  const db = await openFacesDatabase();
  try {
    const records = await idbGetAll<EncryptedPersonRecord>(db, STORE_PEOPLE);
    return records
      .map((rec) => ({
        id: rec.id,
        name: rec.name,
        sampleCount: rec.sampleCount,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        modelVersion: rec.modelVersion,
        status: rec.status,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } finally {
    db.close();
  }
}

export async function loadDecryptedProfiles(): Promise<DecryptedPersonProfile[]> {
  const db = await openFacesDatabase();
  try {
    const records = await idbGetAll<EncryptedPersonRecord>(db, STORE_PEOPLE);
    if (records.length === 0) return [];

    const key = await getOrCreateEncryptionKey(db);
    const profiles: DecryptedPersonProfile[] = [];

    for (const rec of records) {
      try {
        const embeddings = await decryptEmbeddings(key, rec.iv, rec.ciphertext);
        profiles.push({
          id: rec.id,
          name: rec.name,
          sampleCount: rec.sampleCount,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          modelVersion: rec.modelVersion,
          status: rec.status,
          embeddings,
        });
      } catch {
        // Skip records encrypted with an invalidated key rather than crashing the pipeline.
      }
    }

    return profiles;
  } finally {
    db.close();
  }
}

export async function saveRegisteredPerson(params: {
  id?: string;
  name: string;
  embeddings: number[][];
}): Promise<RegisteredPersonSummary> {
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    throw new Error('A person name is required to save face registration.');
  }
  if (params.embeddings.length === 0) {
    throw new Error('At least one valid facial embedding is required.');
  }

  const db = await openFacesDatabase();
  try {
    const key = await getOrCreateEncryptionKey(db);
    const { iv, ciphertext } = await encryptEmbeddings(key, params.embeddings);
    const now = Date.now();
    const existing = params.id
      ? await idbGet<EncryptedPersonRecord>(db, STORE_PEOPLE, params.id)
      : undefined;

    const record: EncryptedPersonRecord = {
      id: existing?.id ?? params.id ?? crypto.randomUUID(),
      name: trimmedName,
      sampleCount: params.embeddings.length,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      modelVersion: RECOGNITION_MODEL_VERSION,
      status: 'active',
      iv,
      ciphertext,
    };

    await idbPut(db, STORE_PEOPLE, record);

    return {
      id: record.id,
      name: record.name,
      sampleCount: record.sampleCount,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      modelVersion: record.modelVersion,
      status: record.status,
    };
  } finally {
    db.close();
  }
}

export async function renameRegisteredPerson(
  id: string,
  newName: string
): Promise<RegisteredPersonSummary> {
  const trimmed = newName.trim();
  if (!trimmed) {
    throw new Error('Please enter a non-empty name.');
  }

  const db = await openFacesDatabase();
  try {
    const existing = await idbGet<EncryptedPersonRecord>(db, STORE_PEOPLE, id);
    if (!existing) {
      throw new Error('Registered person record not found.');
    }

    const updated: EncryptedPersonRecord = {
      ...existing,
      name: trimmed,
      updatedAt: Date.now(),
    };
    await idbPut(db, STORE_PEOPLE, updated);

    return {
      id: updated.id,
      name: updated.name,
      sampleCount: updated.sampleCount,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      modelVersion: updated.modelVersion,
      status: updated.status,
    };
  } finally {
    db.close();
  }
}

export async function deleteRegisteredPerson(id: string): Promise<void> {
  const db = await openFacesDatabase();
  try {
    await idbDelete(db, STORE_PEOPLE, id);
  } finally {
    db.close();
  }
}

export async function deleteAllRegisteredPeople(): Promise<void> {
  const db = await openFacesDatabase();
  try {
    await idbClear(db, STORE_PEOPLE);
  } finally {
    db.close();
  }
}
