import type { KuralAcousticTemplate } from './acousticKwsMath';

const DB_NAME = 'sightmate_kws_templates_db';
const DB_VERSION = 1;
const STORE_TEMPLATES = 'templates';

function openKwsDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable.'));
  }

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TEMPLATES)) {
        const store = db.createObjectStore(STORE_TEMPLATES, { keyPath: 'id' });
        store.createIndex('by_user', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open KWS DB.'));
  });
}

export async function listKuralTemplates(
  userId: string = 'default'
): Promise<KuralAcousticTemplate[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openKwsDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TEMPLATES, 'readonly');
      const idx = tx.objectStore(STORE_TEMPLATES).index('by_user');
      const req = idx.getAll(userId);
      req.onsuccess = () =>
        resolve((req.result as KuralAcousticTemplate[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to read KWS templates.'));
    });
  } finally {
    db.close();
  }
}

export async function saveKuralTemplate(
  template: KuralAcousticTemplate
): Promise<void> {
  const db = await openKwsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TEMPLATES, 'readwrite');
      tx.objectStore(STORE_TEMPLATES).put(template);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save KWS template.'));
    });
  } finally {
    db.close();
  }
}

export async function clearKuralTemplates(
  userId: string = 'default'
): Promise<void> {
  const existing = await listKuralTemplates(userId);
  if (existing.length === 0) return;

  const db = await openKwsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TEMPLATES, 'readwrite');
      const store = tx.objectStore(STORE_TEMPLATES);
      for (const item of existing) {
        store.delete(item.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear KWS templates.'));
    });
  } finally {
    db.close();
  }
}
