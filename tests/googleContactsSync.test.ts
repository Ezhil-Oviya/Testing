import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInMemoryAuthBackend,
  setLocalAuthBackendForTests,
} from '../src/services/authService';
import {
  createInMemoryContactStore,
  createUserContact,
  listUserContacts,
  loadGoogleSyncMetadata,
  saveContactFacialProfile,
  setContactStoreForTests,
} from '../src/services/contactDatabaseService';
import {
  GoogleContactsAuthError,
  syncGoogleContactsForUser,
} from '../src/services/googleContactsService';

describe('Part 2: Google Contacts People API Synchronisation', () => {
  beforeEach(() => {
    setLocalAuthBackendForTests(createInMemoryAuthBackend());
    setContactStoreForTests(createInMemoryContactStore());
  });

  it('paginates full sync, preserves multiple phone numbers, avoids duplicates, and handles incremental updates & deletes', async () => {
    const userId = 'local-sync-user-1';

    // Existing manual SightMate contact matching by phone/name should merge cleanly without duplication
    const existingRahul = await createUserContact(userId, {
      fullName: 'Rahul Kumar',
      phoneNumber: '+919876543210',
      relationship: 'friend',
      consentGiven: true,
    });
    await saveContactFacialProfile({
      userId,
      contactId: existingRahul.id,
      embeddings: [
        [0.9, 0.1, 0.1],
        [0.88, 0.12, 0.1],
      ],
    });

    const mockFetch = vi
      .fn<typeof fetch>()
      // Page 1 of full sync
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c101',
                etag: 'etag-1',
                names: [
                  {
                    displayName: 'Rahul Kumar',
                    givenName: 'Rahul',
                    familyName: 'Kumar',
                  },
                ],
                phoneNumbers: [
                  {
                    value: '+91 98765 43210',
                    canonicalForm: '+919876543210',
                    type: 'mobile',
                    metadata: { primary: true },
                  },
                  {
                    value: '+91 44 2222 3333',
                    type: 'work',
                  },
                ],
                emailAddresses: [{ value: 'rahul@example.org', type: 'home' }],
              },
            ],
            nextPageToken: 'page-2-token',
          }),
          { status: 200 }
        )
      )
      // Page 2 of full sync returning final nextSyncToken
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c102',
                etag: 'etag-2',
                names: [{ displayName: 'Priya Nair', givenName: 'Priya' }],
                phoneNumbers: [{ value: '+919811112222', type: 'mobile' }],
              },
              {
                resourceName: 'people/c103',
                etag: 'etag-3',
                names: [{ displayName: 'Ananya Rao' }],
                emailAddresses: [{ value: 'ananya@example.org' }],
              },
            ],
            nextSyncToken: 'sync-token-v1',
          }),
          { status: 200 }
        )
      );

    const firstSync = await syncGoogleContactsForUser({
      userId,
      accessToken: 'google-access-token-test',
      fetchFn: mockFetch,
    });

    expect(firstSync.incremental).toBe(false);
    expect(firstSync.totalFetched).toBe(3);
    expect(firstSync.spokenSummary).toBe(
      'I found 3 contacts in your Google account. Your contacts have been synchronised successfully.'
    );
    expect(firstSync.nextSyncToken).toBe('sync-token-v1');

    const afterFirst = await listUserContacts(userId);
    expect(afterFirst).toHaveLength(3);
    const mergedRahul = afterFirst.find((c) => c.fullName === 'Rahul Kumar')!;
    expect(mergedRahul.id).toBe(existingRahul.id);
    expect(mergedRahul.relationship).toBe('friend');
    expect(mergedRahul.hasFacialProfile).toBe(true);
    expect(mergedRahul.phoneNumbers).toHaveLength(2);

    const meta = await loadGoogleSyncMetadata(userId);
    expect(meta?.syncToken).toBe('sync-token-v1');
    expect(meta?.lastSyncStatus).toBe('success');

    // Incremental sync: updates c102's phone and deletes c103
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c102',
              etag: 'etag-2b',
              names: [{ displayName: 'Priya Menon', givenName: 'Priya' }],
              phoneNumbers: [{ value: '+919999900000', type: 'mobile' }],
            },
            {
              resourceName: 'people/c103',
              metadata: { deleted: true },
            },
          ],
          nextSyncToken: 'sync-token-v2',
        }),
        { status: 200 }
      )
    );

    const incrementalSync = await syncGoogleContactsForUser({
      userId,
      accessToken: 'google-access-token-test',
      fetchFn: mockFetch,
    });

    expect(incrementalSync.incremental).toBe(true);
    expect(incrementalSync.updatedCount).toBe(1);
    expect(incrementalSync.deletedCount).toBe(1);
    expect(incrementalSync.totalInDirectory).toBe(2);

    // Expired syncToken (410 Gone) automatically falls back to full sync
    mockFetch
      .mockResolvedValueOnce(new Response('Sync token expired', { status: 410 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c101',
                etag: 'etag-1',
                names: [{ displayName: 'Rahul Kumar' }],
                phoneNumbers: [{ value: '+919876543210' }],
              },
            ],
            nextSyncToken: 'sync-token-v3',
          }),
          { status: 200 }
        )
      );

    const recovered = await syncGoogleContactsForUser({
      userId,
      accessToken: 'google-access-token-test',
      fetchFn: mockFetch,
    });
    expect(recovered.incremental).toBe(false);
    expect(recovered.nextSyncToken).toBe('sync-token-v3');
  });

  it('throws GoogleContactsAuthError when People API rejects unauthorized token (401/403)', async () => {
    const authFailFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Unauthorized', { status: 401 }));

    await expect(
      syncGoogleContactsForUser({
        userId: 'local-sync-user-2',
        accessToken: 'expired-token',
        fetchFn: authFailFetch,
      })
    ).rejects.toBeInstanceOf(GoogleContactsAuthError);
  });
});
