export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  provider: 'supabase' | 'local';
  authMethod?: 'google' | 'email' | 'local';
  avatarUrl?: string;
  createdAt: number;
}

export interface ContactTypedValue {
  value: string;
  label?: string;
  primary?: boolean;
}

export interface ContactRecord {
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

export interface ContactInput {
  fullName: string;
  givenName?: string;
  familyName?: string;
  phoneNumber?: string;
  phoneNumbers?: ContactTypedValue[];
  emailAddresses?: ContactTypedValue[];
  relationship?: string;
  notes?: string;
  googleResourceName?: string;
  googleEtag?: string;
  contactSource?: 'sightmate' | 'google';
  lastSyncedAt?: number | null;
  consentGiven?: boolean;
}

export interface GoogleSyncMetadata {
  userId: string;
  syncToken: string | null;
  lastSyncedAt: number | null;
  lastSyncStatus: 'idle' | 'syncing' | 'success' | 'error';
  totalGoogleContacts: number;
  lastSyncError?: string | null;
}

export interface GoogleSyncResult {
  totalFetched: number;
  addedCount: number;
  updatedCount: number;
  deletedCount: number;
  totalInDirectory: number;
  incremental: boolean;
  nextSyncToken: string | null;
  syncedAt: number;
  spokenSummary: string;
}

export interface UserPreferences {
  userId: string;
  speechRate: number;
  speechPitch: number;
  speechVolume: number;
  preferredVoiceUri?: string | null;
  autoSpeak: boolean;
  recognitionThreshold: number;
  wakeWordMode: 'hybrid' | 'acoustic-offline' | 'speech-only';
  updatedAt: number;
}

export interface EncryptedBiometricPayload {
  contactId: string;
  userId: string;
  modelVersion: string;
  sampleCount: number;
  ivBase64: string;
  ciphertextBase64: string;
  updatedAt: number;
}

export interface DecryptedContactFaceProfile {
  contactId: string;
  userId: string;
  fullName: string;
  relationship?: string;
  phoneNumber: string;
  sampleCount: number;
  modelVersion: string;
  centroidEmbedding: number[];
  sampleEmbeddings: number[][];
  updatedAt: number;
}
