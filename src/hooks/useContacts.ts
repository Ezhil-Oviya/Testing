import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ContactInput,
  ContactRecord,
  DecryptedContactFaceProfile,
  GoogleSyncMetadata,
  GoogleSyncResult,
} from '../types/contact';
import { getGoogleProviderToken } from '../services/authService';
import {
  createUserContact,
  deleteAllUserFacialProfiles,
  deleteContactFacialProfile,
  deleteUserContact,
  listUserContacts,
  loadDecryptedContactFaceProfiles,
  loadGoogleSyncMetadata,
  updateUserContact,
} from '../services/contactDatabaseService';
import {
  GoogleContactsAuthError,
  syncGoogleContactsForUser,
} from '../services/googleContactsService';

export function useContacts(userId: string | null) {
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [decryptedProfiles, setDecryptedProfiles] = useState<
    DecryptedContactFaceProfile[]
  >([]);
  const [syncMetadata, setSyncMetadata] = useState<GoogleSyncMetadata | null>(
    null
  );
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [syncResult, setSyncResult] = useState<GoogleSyncResult | null>(null);
  const [needsGoogleContactsAuth, setNeedsGoogleContactsAuth] =
    useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const syncInFlightRef = useRef<Promise<GoogleSyncResult> | null>(null);

  const refreshContacts = useCallback(async () => {
    if (!userId) {
      setContacts([]);
      setDecryptedProfiles([]);
      setSyncMetadata(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [list, decrypted, meta] = await Promise.all([
        listUserContacts(userId),
        loadDecryptedContactFaceProfiles(userId),
        loadGoogleSyncMetadata(userId),
      ]);
      setContacts(list);
      setDecryptedProfiles(decrypted);
      setSyncMetadata(meta);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load contacts.'
      );
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setContacts([]);
      setDecryptedProfiles([]);
      setSyncMetadata(null);
      setSyncResult(null);
      setNeedsGoogleContactsAuth(false);
      return;
    }
    void refreshContacts();
  }, [refreshContacts, userId]);

  const syncGoogleContacts = useCallback(
    async (options?: { forceFullSync?: boolean }): Promise<GoogleSyncResult> => {
      if (!userId) {
        throw new Error('Please sign in first before syncing Google Contacts.');
      }
      if (syncInFlightRef.current) {
        return syncInFlightRef.current;
      }

      const tokenInfo = await getGoogleProviderToken(userId);
      if (!tokenInfo?.accessToken) {
        const msg =
          'No active Google access token found for this session. Please click "Connect Google Contacts" to authorise read-only contacts access.';
        setNeedsGoogleContactsAuth(true);
        setError(msg);
        throw new GoogleContactsAuthError(msg);
      }

      setSyncingGoogle(true);
      setNeedsGoogleContactsAuth(false);
      setError(null);

      const task = (async () => {
        try {
          const result = await syncGoogleContactsForUser({
            userId,
            accessToken: tokenInfo.accessToken,
            forceFullSync: options?.forceFullSync,
          });
          setSyncResult(result);
          await refreshContacts();
          return result;
        } catch (err) {
          if (err instanceof GoogleContactsAuthError) {
            setNeedsGoogleContactsAuth(true);
          }
          const msg =
            err instanceof Error
              ? err.message
              : "I couldn't synchronise your contacts right now. Please try again.";
          setError(msg);
          throw err;
        } finally {
          syncInFlightRef.current = null;
          setSyncingGoogle(false);
        }
      })();

      syncInFlightRef.current = task;
      return task;
    },
    [refreshContacts, userId]
  );

  const addContact = useCallback(
    async (input: ContactInput): Promise<ContactRecord> => {
      if (!userId) {
        throw new Error('Please sign in before adding a contact.');
      }
      const created = await createUserContact(userId, input);
      await refreshContacts();
      return created;
    },
    [refreshContacts, userId]
  );

  const editContact = useCallback(
    async (contactId: string, patch: Partial<ContactInput>) => {
      if (!userId) {
        throw new Error('Please sign in before updating a contact.');
      }
      const updated = await updateUserContact(userId, contactId, patch);
      await refreshContacts();
      return updated;
    },
    [refreshContacts, userId]
  );

  const removeContact = useCallback(
    async (contactId: string) => {
      if (!userId) {
        throw new Error('Please sign in before deleting a contact.');
      }
      await deleteUserContact(userId, contactId);
      await refreshContacts();
    },
    [refreshContacts, userId]
  );

  const removeFacialProfile = useCallback(
    async (contactId: string) => {
      if (!userId) {
        throw new Error('Please sign in before deleting facial profiles.');
      }
      await deleteContactFacialProfile(userId, contactId);
      await refreshContacts();
    },
    [refreshContacts, userId]
  );

  const removeAllFacialProfiles = useCallback(async () => {
    if (!userId) return;
    await deleteAllUserFacialProfiles(userId);
    await refreshContacts();
  }, [refreshContacts, userId]);

  return {
    contacts,
    decryptedProfiles,
    syncMetadata,
    syncingGoogle,
    syncResult,
    needsGoogleContactsAuth,
    loading,
    error,
    refreshContacts,
    syncGoogleContacts,
    addContact,
    editContact,
    removeContact,
    removeFacialProfile,
    removeAllFacialProfiles,
  };
}
