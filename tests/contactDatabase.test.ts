import { beforeEach, describe, expect, it } from 'vitest';
import {
  createInMemoryAuthBackend,
  getCurrentAuthUser,
  loginUser,
  logoutUser,
  registerUser,
  setLocalAuthBackendForTests,
} from '../src/services/authService';
import {
  createInMemoryContactStore,
  createUserContact,
  deleteContactFacialProfile,
  deleteUserContact,
  listUserContacts,
  loadDecryptedContactFaceProfiles,
  saveContactFacialProfile,
  setContactStoreForTests,
  updateUserContact,
} from '../src/services/contactDatabaseService';

describe('Module 1: Multi-User Authentication, Contact CRUD & Biometric Isolation', () => {
  beforeEach(() => {
    setLocalAuthBackendForTests(createInMemoryAuthBackend());
    setContactStoreForTests(createInMemoryContactStore());
  });

  it('registers users with PBKDF2-SHA256, authenticates, rejects wrong passwords, and manages sessions', async () => {
    const reg = await registerUser({
      email: 'alice@example.com',
      password: 'password123',
      displayName: 'Alice',
    });
    expect(reg.user.email).toBe('alice@example.com');
    expect((await getCurrentAuthUser())?.id).toBe(reg.user.id);

    await logoutUser();
    expect(await getCurrentAuthUser()).toBeNull();

    await expect(
      loginUser({ email: 'alice@example.com', password: 'wrong-password' })
    ).rejects.toThrow();

    const logged = await loginUser({
      email: 'alice@example.com',
      password: 'password123',
    });
    expect(logged.id).toBe(reg.user.id);
  });

  it('enforces strict per-user contact and encrypted biometric isolation', async () => {
    const userA = (
      await registerUser({
        email: 'usera@example.com',
        password: 'passwordA',
        displayName: 'User A',
      })
    ).user;
    await logoutUser();

    const userB = (
      await registerUser({
        email: 'userb@example.com',
        password: 'passwordB',
        displayName: 'User B',
      })
    ).user;

    const rahulA = await createUserContact(userA.id, {
      fullName: 'Rahul Kumar',
      phoneNumber: '+919876543210',
      relationship: 'friend',
      consentGiven: true,
    });

    await saveContactFacialProfile({
      userId: userA.id,
      contactId: rahulA.id,
      embeddings: [
        [0.8, 0.2, 0.1, 0.5],
        [0.78, 0.22, 0.11, 0.52],
      ],
    });

    // User A sees their contact and decrypted profile; User B sees zero of User A's records.
    const contactsA = await listUserContacts(userA.id);
    const profilesA = await loadDecryptedContactFaceProfiles(userA.id);
    expect(contactsA).toHaveLength(1);
    expect(contactsA[0].hasFacialProfile).toBe(true);
    expect(profilesA).toHaveLength(1);
    expect(profilesA[0].centroidEmbedding).toHaveLength(4);

    const contactsB = await listUserContacts(userB.id);
    const profilesB = await loadDecryptedContactFaceProfiles(userB.id);
    expect(contactsB).toHaveLength(0);
    expect(profilesB).toHaveLength(0);

    // Cross-user mutation / deletion attempts must fail.
    await expect(
      updateUserContact(userB.id, rahulA.id, { fullName: 'Hacked' })
    ).rejects.toThrow();
    await expect(deleteUserContact(userB.id, rahulA.id)).rejects.toThrow();
    await expect(
      deleteContactFacialProfile(userB.id, rahulA.id)
    ).rejects.toThrow();

    // User A can update, remove facial profile independently, and delete contact.
    const updated = await updateUserContact(userA.id, rahulA.id, {
      relationship: 'best friend',
    });
    expect(updated.relationship).toBe('best friend');

    await deleteContactFacialProfile(userA.id, rahulA.id);
    expect(await loadDecryptedContactFaceProfiles(userA.id)).toHaveLength(0);
    expect((await listUserContacts(userA.id))[0].hasFacialProfile).toBe(false);

    await deleteUserContact(userA.id, rahulA.id);
    expect(await listUserContacts(userA.id)).toHaveLength(0);
  });
});
