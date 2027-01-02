import type {
  ContactInput,
  ContactTypedValue,
  GoogleSyncMetadata,
  GoogleSyncResult,
} from '../types/contact';
import {
  loadGoogleSyncMetadata,
  saveGoogleSyncMetadata,
  upsertGoogleSyncedContacts,
} from './contactDatabaseService';

const PEOPLE_CONNECTIONS_ENDPOINT =
  'https://people.googleapis.com/v1/people/me/connections';
const PERSON_FIELDS = 'names,phoneNumbers,emailAddresses,metadata';

export class GoogleContactsAuthError extends Error {
  readonly code = 'GOOGLE_CONTACTS_AUTH_REQUIRED';

  constructor(message = 'Google Contacts permission is required to sync.') {
    super(message);
    this.name = 'GoogleContactsAuthError';
  }
}

interface PeopleApiPerson {
  resourceName?: string;
  etag?: string;
  metadata?: {
    deleted?: boolean;
  };
  names?: Array<{
    displayName?: string;
    givenName?: string;
    familyName?: string;
    metadata?: { primary?: boolean };
  }>;
  phoneNumbers?: Array<{
    value?: string;
    canonicalForm?: string;
    type?: string;
    formattedType?: string;
    metadata?: { primary?: boolean };
  }>;
  emailAddresses?: Array<{
    value?: string;
    type?: string;
    formattedType?: string;
    metadata?: { primary?: boolean };
  }>;
}

interface PeopleConnectionsResponse {
  connections?: PeopleApiPerson[];
  nextPageToken?: string;
  nextSyncToken?: string;
  totalPeople?: number;
  totalItems?: number;
}

function mapGooglePersonToContactInput(
  person: PeopleApiPerson,
  syncedAt: number
): ContactInput | null {
  const names = person.names ?? [];
  const primaryName =
    names.find((n) => n.metadata?.primary) ?? names[0];

  const phoneNumbers: ContactTypedValue[] = [];
  for (const p of person.phoneNumbers ?? []) {
    const val = (p.canonicalForm || p.value || '').trim();
    if (!val) continue;
    phoneNumbers.push({
      value: val,
      label: (p.formattedType || p.type || undefined)?.trim(),
      primary: Boolean(p.metadata?.primary),
    });
  }
  // Keep primary phone first
  phoneNumbers.sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)));

  const emailAddresses: ContactTypedValue[] = [];
  for (const e of person.emailAddresses ?? []) {
    const val = (e.value || '').trim();
    if (!val) continue;
    emailAddresses.push({
      value: val,
      label: (e.formattedType || e.type || undefined)?.trim(),
      primary: Boolean(e.metadata?.primary),
    });
  }
  emailAddresses.sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)));

  const givenName = primaryName?.givenName?.trim() || undefined;
  const familyName = primaryName?.familyName?.trim() || undefined;
  const combinedName =
    primaryName?.displayName?.trim() ||
    [givenName, familyName].filter(Boolean).join(' ').trim() ||
    emailAddresses[0]?.value ||
    phoneNumbers[0]?.value ||
    '';

  if (!combinedName) {
    return null;
  }

  return {
    fullName: combinedName,
    givenName,
    familyName,
    phoneNumber: phoneNumbers[0]?.value ?? '',
    phoneNumbers,
    emailAddresses,
    googleResourceName: person.resourceName?.trim(),
    googleEtag: person.etag?.trim(),
    contactSource: 'google',
    lastSyncedAt: syncedAt,
  };
}

async function fetchPeopleConnectionsPages(params: {
  accessToken: string;
  syncToken: string | null;
  fetchFn: typeof fetch;
}): Promise<{
  connections: PeopleApiPerson[];
  nextSyncToken: string | null;
  usedIncrementalSync: boolean;
}> {
  const allConnections: PeopleApiPerson[] = [];
  let pageToken: string | undefined = undefined;
  let nextSyncToken: string | null = null;
  const useIncremental = Boolean(params.syncToken);

  do {
    const url = new URL(PEOPLE_CONNECTIONS_ENDPOINT);
    url.searchParams.set('personFields', PERSON_FIELDS);
    url.searchParams.set('pageSize', '1000');

    if (useIncremental && params.syncToken) {
      url.searchParams.set('syncToken', params.syncToken);
    } else {
      url.searchParams.set('requestSyncToken', 'true');
    }

    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const response = await params.fetchFn(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        Accept: 'application/json',
      },
    });

    if (response.status === 401 || response.status === 403) {
      let googleDetail = '';
      try {
        const body = (await response.json()) as {
          error?: {
            message?: string;
            status?: string;
            details?: Array<{ reason?: string }>;
          };
        };
        googleDetail = body.error?.message?.trim() ?? '';
        const reasonList = (body.error?.details ?? [])
          .map((d) => d.reason ?? '')
          .join(' ');
        const lower = `${googleDetail} ${reasonList}`.toLowerCase();

        if (
          lower.includes('has not been used in project') ||
          lower.includes('accessnotconfigured') ||
          lower.includes('api is disabled') ||
          lower.includes('service_disabled')
        ) {
          throw new Error(
            `Google People API is not enabled in your Google Cloud project. Enable "Google People API" in Google Cloud Console and retry. (${googleDetail})`
          );
        }

        if (
          lower.includes('insufficient') ||
          lower.includes('scope')
        ) {
          throw new GoogleContactsAuthError(
            'Google Contacts permission (contacts.readonly) was not granted. Click "Connect Google Contacts" and tick the Contacts access checkbox on the Google sign-in screen.'
          );
        }
      } catch (e) {
        if (e instanceof GoogleContactsAuthError || (e instanceof Error && e.message.includes('Google People API'))) {
          throw e;
        }
      }

      throw new GoogleContactsAuthError(
        googleDetail
          ? `Google Contacts authorization failed (${response.status}): ${googleDetail}`
          : 'Google Contacts authorization expired or was not granted. Please click "Connect Google Contacts" to grant read-only contacts access.'
      );
    }

    if (response.status === 410) {
      // Sync token expired (~7 days in Google People API); caller retries with full sync.
      const err = new Error('EXPIRED_SYNC_TOKEN');
      err.name = 'ExpiredSyncTokenError';
      throw err;
    }

    if (!response.ok) {
      let detail = `Google People API returned HTTP ${response.status}`;
      try {
        const body = (await response.json()) as {
          error?: { message?: string; status?: string };
        };
        if (
          body.error?.status === 'FAILED_PRECONDITION' &&
          body.error.message?.toLowerCase().includes('sync token')
        ) {
          const err = new Error('EXPIRED_SYNC_TOKEN');
          err.name = 'ExpiredSyncTokenError';
          throw err;
        }
        if (body.error?.message) {
          detail = body.error.message;
        }
      } catch (e) {
        if ((e as Error)?.name === 'ExpiredSyncTokenError') throw e;
      }
      throw new Error(detail);
    }

    const payload = (await response.json()) as PeopleConnectionsResponse;
    if (Array.isArray(payload.connections)) {
      allConnections.push(...payload.connections);
    }

    pageToken = payload.nextPageToken;
    if (!pageToken && payload.nextSyncToken) {
      nextSyncToken = payload.nextSyncToken;
    }
  } while (pageToken);

  return {
    connections: allConnections,
    nextSyncToken,
    usedIncrementalSync: useIncremental,
  };
}

/**
 * Synchronises the signed-in user's Google Contacts via Google People API v1
 * (`https://www.googleapis.com/auth/contacts.readonly`), handling pagination,
 * incremental sync tokens, deletions, updates, and deduplication.
 */
export async function syncGoogleContactsForUser(params: {
  userId: string;
  accessToken: string;
  forceFullSync?: boolean;
  fetchFn?: typeof fetch;
}): Promise<GoogleSyncResult> {
  const fetchImpl = params.fetchFn ?? fetch;
  const existingMeta = await loadGoogleSyncMetadata(params.userId);
  const initialSyncToken =
    params.forceFullSync ? null : existingMeta?.syncToken ?? null;

  await saveGoogleSyncMetadata({
    userId: params.userId,
    syncToken: initialSyncToken,
    lastSyncedAt: existingMeta?.lastSyncedAt ?? null,
    lastSyncStatus: 'syncing',
    totalGoogleContacts: existingMeta?.totalGoogleContacts ?? 0,
    lastSyncError: null,
  });

  try {
    let fetchOutcome: {
      connections: PeopleApiPerson[];
      nextSyncToken: string | null;
      usedIncrementalSync: boolean;
    };

    try {
      fetchOutcome = await fetchPeopleConnectionsPages({
        accessToken: params.accessToken,
        syncToken: initialSyncToken,
        fetchFn: fetchImpl,
      });
    } catch (err) {
      if ((err as Error)?.name === 'ExpiredSyncTokenError') {
        fetchOutcome = await fetchPeopleConnectionsPages({
          accessToken: params.accessToken,
          syncToken: null,
          fetchFn: fetchImpl,
        });
      } else {
        throw err;
      }
    }

    const syncedAt = Date.now();
    const upserts: ContactInput[] = [];
    const deletedResourceNames: string[] = [];
    const fullSnapshotResourceNames = fetchOutcome.usedIncrementalSync
      ? undefined
      : new Set<string>();

    for (const person of fetchOutcome.connections) {
      const resourceName = person.resourceName?.trim();
      if (person.metadata?.deleted && resourceName) {
        deletedResourceNames.push(resourceName);
        continue;
      }

      const mapped = mapGooglePersonToContactInput(person, syncedAt);
      if (!mapped) continue;

      upserts.push(mapped);
      if (fullSnapshotResourceNames && resourceName) {
        fullSnapshotResourceNames.add(resourceName);
      }
    }

    const mergeResult = await upsertGoogleSyncedContacts(params.userId, {
      upserts,
      deletedResourceNames,
      fullSnapshotResourceNames,
      syncedAt,
    });

    const totalGoogleContacts = fetchOutcome.usedIncrementalSync
      ? Math.max(
          0,
          (existingMeta?.totalGoogleContacts ?? 0) +
            mergeResult.addedCount -
            mergeResult.deletedCount
        )
      : upserts.length;

    const finalSyncToken =
      fetchOutcome.nextSyncToken ?? existingMeta?.syncToken ?? null;

    await saveGoogleSyncMetadata({
      userId: params.userId,
      syncToken: finalSyncToken,
      lastSyncedAt: syncedAt,
      lastSyncStatus: 'success',
      totalGoogleContacts,
      lastSyncError: null,
    });

    let spokenSummary: string;
    if (!fetchOutcome.usedIncrementalSync) {
      spokenSummary =
        totalGoogleContacts === 0
          ? 'Your Google Contacts sync completed, and no contacts were found in your account.'
          : `I found ${totalGoogleContacts} ${
              totalGoogleContacts === 1 ? 'contact' : 'contacts'
            } in your Google account. Your contacts have been synchronised successfully.`;
    } else {
      const changes =
        mergeResult.addedCount +
        mergeResult.updatedCount +
        mergeResult.deletedCount;
      spokenSummary =
        changes > 0
          ? `Synchronised ${changes} ${
              changes === 1 ? 'update' : 'updates'
            } from your Google account. You now have ${mergeResult.totalInDirectory} contacts ready.`
          : `Your Google Contacts are already up to date with ${mergeResult.totalInDirectory} contacts.`;
    }

    return {
      totalFetched: upserts.length,
      addedCount: mergeResult.addedCount,
      updatedCount: mergeResult.updatedCount,
      deletedCount: mergeResult.deletedCount,
      totalInDirectory: mergeResult.totalInDirectory,
      incremental: fetchOutcome.usedIncrementalSync,
      nextSyncToken: finalSyncToken,
      syncedAt,
      spokenSummary,
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Google Contacts sync failed unexpectedly.';
    const nextMeta: GoogleSyncMetadata = {
      userId: params.userId,
      syncToken:
        err instanceof GoogleContactsAuthError
          ? existingMeta?.syncToken ?? null
          : existingMeta?.syncToken ?? null,
      lastSyncedAt: existingMeta?.lastSyncedAt ?? null,
      lastSyncStatus: 'error',
      totalGoogleContacts: existingMeta?.totalGoogleContacts ?? 0,
      lastSyncError: message,
    };
    await saveGoogleSyncMetadata(nextMeta).catch(() => undefined);
    throw err;
  }
}
