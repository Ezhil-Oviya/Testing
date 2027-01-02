export type FaceRegistrationState =
  | 'IDLE'
  | 'CAPTURING'
  | 'PROCESSING'
  | 'NAMING'
  | 'SAVING'
  | 'COMPLETE'
  | 'ERROR';

export interface RegisteredPersonSummary {
  id: string;
  name: string;
  sampleCount: number;
  createdAt: number;
  updatedAt: number;
  modelVersion: string;
  status: 'active';
}

export interface DecryptedPersonProfile extends RegisteredPersonSummary {
  embeddings: number[][];
}

export interface FaceQualityReport {
  suitable: boolean;
  reason: string;
  confidenceOk: boolean;
  sizeOk: boolean;
  frontalOk: boolean;
  lightingOk: boolean;
  sharpnessOk: boolean;
  meanLuma: number;
  sharpness: number;
  qualityScore: number;
}

export interface FaceRecognitionMatch {
  status: 'recognized' | 'uncertain' | 'unknown';
  personId?: string;
  contactId?: string;
  name?: string;
  relationship?: string;
  similarity: number;
  threshold: number;
}
