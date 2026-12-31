export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  provider: 'supabase' | 'local';
  createdAt: number;
}

export interface ContactRecord {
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

export interface ContactInput {
  fullName: string;
  phoneNumber: string;
  relationship?: string;
  notes?: string;
  consentGiven?: boolean;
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
