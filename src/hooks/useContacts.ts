import { useCallback, useEffect, useState } from 'react';
import type {
  ContactInput,
  ContactRecord,
  DecryptedContactFaceProfile,
} from '../types/contact';
import {
  createUserContact,
  deleteAllUserFacialProfiles,
  deleteContactFacialProfile,
  deleteUserContact,
  listUserContacts,
  loadDecryptedContactFaceProfiles,
  updateUserContact,
} from '../services/contactDatabaseService';

export function useContacts(userId: string | null) {
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [decryptedProfiles, setDecryptedProfiles] = useState<
    DecryptedContactFaceProfile[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshContacts = useCallback(async () => {
    if (!userId) {
      setContacts([]);
      setDecryptedProfiles([]);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [list, decrypted] = await Promise.all([
        listUserContacts(userId),
        loadDecryptedContactFaceProfiles(userId),
      ]);
      setContacts(list);
      setDecryptedProfiles(decrypted);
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
      return;
    }
    void refreshContacts();
  }, [refreshContacts, userId]);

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
    loading,
    error,
    refreshContacts,
    addContact,
    editContact,
    removeContact,
    removeFacialProfile,
    removeAllFacialProfiles,
  };
}
