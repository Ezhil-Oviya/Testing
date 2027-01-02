export type PendingCallStage =
  | 'IDLE'
  | 'DISAMBIGUATING'
  | 'CONFIRMING'
  | 'DIALING';

export interface CallCandidate {
  contactId: string;
  fullName: string;
  phoneNumber: string;
  phoneNumbers?: string[];
  relationship?: string;
  score: number;
  matchReason: 'exact-name' | 'partial-name' | 'relationship' | 'fuzzy-name' | 'recent-enrollment';
}

export interface PendingCallState {
  stage: PendingCallStage;
  query: string;
  candidates: CallCandidate[];
  selectedCandidate: CallCandidate | null;
  lastDialedUri: string | null;
  statusMessage: string | null;
}

export type AssistantState =
  | 'IDLE'
  | 'WAKE_DETECTED'
  | 'LISTENING'
  | 'PROCESSING'
  | 'EXECUTING'
  | 'RESPONDING'
  | 'ERROR';

export type WakeWordEngineMode = 'hybrid' | 'acoustic-offline' | 'speech-only';

export interface WakeWordMetrics {
  engineActive: WakeWordEngineMode | 'off';
  vadSpeechActive: boolean;
  noiseFloorDb: number;
  snrDb: number;
  calibratedTemplateCount: number;
  lastDetectionLatencyMs: number | null;
  lastDetectionSource: 'acoustic-dtw' | 'phonetic-asr' | null;
  lastConfidence: number | null;
  detectionsCount: number;
  falseWakeRejectsCount: number;
}
