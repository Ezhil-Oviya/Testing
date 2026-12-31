import type {
  DetectedFace,
  ExecutionBackend,
  HorizontalPosition,
  ModelLoadState,
} from '../types/detection';
import type { DecryptedContactFaceProfile } from '../types/contact';
import type {
  DecryptedPersonProfile,
  FaceRecognitionMatch,
} from '../types/faceRecognition';

export type MatchableFaceProfile =
  | DecryptedContactFaceProfile
  | DecryptedPersonProfile;

export const RECOGNITION_MODEL_VERSION = 'insightface-w600k_mbf-v1';
export const DEFAULT_RECOGNITION_THRESHOLD = 0.42;
const UNCERTAIN_MARGIN = 0.08;

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function getProfileEmbeddings(profile: MatchableFaceProfile): number[][] {
  if ('centroidEmbedding' in profile) {
    return [profile.centroidEmbedding, ...profile.sampleEmbeddings];
  }
  return profile.embeddings;
}

function getProfileIdentity(profile: MatchableFaceProfile): {
  id: string;
  contactId?: string;
  name: string;
  relationship?: string;
} {
  if ('contactId' in profile) {
    return {
      id: profile.contactId,
      contactId: profile.contactId,
      name: profile.fullName,
      relationship: profile.relationship,
    };
  }
  return {
    id: profile.id,
    name: profile.name,
  };
}

export function matchFaceEmbedding(
  embedding: number[],
  profiles: MatchableFaceProfile[],
  threshold: number = DEFAULT_RECOGNITION_THRESHOLD
): FaceRecognitionMatch {
  if (profiles.length === 0) {
    return {
      status: 'unknown',
      similarity: 0,
      threshold,
    };
  }

  let bestProfile: MatchableFaceProfile | null = null;
  let bestSimilarity = -1;

  for (const profile of profiles) {
    const vectors = getProfileEmbeddings(profile);
    if (vectors.length === 0) continue;
    let personBest = -1;
    for (const storedVec of vectors) {
      const sim = cosineSimilarity(embedding, storedVec);
      if (sim > personBest) {
        personBest = sim;
      }
    }
    if (personBest > bestSimilarity) {
      bestSimilarity = personBest;
      bestProfile = profile;
    }
  }

  if (bestProfile && bestSimilarity >= threshold) {
    const identity = getProfileIdentity(bestProfile);
    return {
      status: 'recognized',
      personId: identity.id,
      contactId: identity.contactId,
      name: identity.name,
      relationship: identity.relationship,
      similarity: bestSimilarity,
      threshold,
    };
  }

  if (bestSimilarity >= Math.max(0.2, threshold - UNCERTAIN_MARGIN)) {
    return {
      status: 'uncertain',
      similarity: bestSimilarity,
      threshold,
    };
  }

  return {
    status: 'unknown',
    similarity: Math.max(0, bestSimilarity),
    threshold,
  };
}

export interface RecognitionWorkerCallbacks {
  onStatusChange?: (
    modelState: ModelLoadState,
    backend: ExecutionBackend,
    error?: string
  ) => void;
}

/**
 * Manages the dedicated ONNX Runtime Web ArcFace worker.
 * Enforces single-in-flight inference so recognition never queues or stalls object detection.
 */
export class FaceRecognitionWorkerClient {
  private worker: Worker | null = null;
  private callbacks: RecognitionWorkerCallbacks;
  private modelState: ModelLoadState = 'idle';
  private backend: ExecutionBackend = 'unknown';
  private requestSeq = 0;
  private pending = new Map<
    number,
    {
      resolve: (res: {
        embedding: number[];
        inferenceMs: number;
        backend: ExecutionBackend;
      }) => void;
      reject: (err: Error) => void;
    }
  >();

  constructor(callbacks: RecognitionWorkerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.worker) return;
    if (typeof Worker === 'undefined') {
      this.modelState = 'error';
      this.callbacks.onStatusChange?.(
        'error',
        'unknown',
        'Web Workers are not supported in this browser.'
      );
      return;
    }

    this.modelState = 'loading';
    this.callbacks.onStatusChange?.('loading', 'unknown');

    const worker = new Worker(
      new URL('../workers/faceRecognition.worker.ts', import.meta.url),
      { type: 'module' }
    );

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (msg.type === 'STATUS') {
        this.modelState = 'loading';
        this.callbacks.onStatusChange?.('loading', this.backend);
      } else if (msg.type === 'READY') {
        this.modelState = 'ready';
        this.backend = (msg.backend as ExecutionBackend) ?? 'ort-wasm';
        this.callbacks.onStatusChange?.('ready', this.backend);
      } else if (msg.type === 'ERROR') {
        this.modelState = 'error';
        const errMsg = String(msg.error ?? 'ArcFace worker error.');
        this.callbacks.onStatusChange?.('error', this.backend, errMsg);
      } else if (msg.type === 'EMBEDDING_RESULT') {
        const reqId = msg.requestId as number;
        const entry = this.pending.get(reqId);
        if (entry) {
          this.pending.delete(reqId);
          this.backend = (msg.backend as ExecutionBackend) ?? this.backend;
          this.modelState = 'ready';
          entry.resolve({
            embedding: msg.embedding as number[],
            inferenceMs: msg.inferenceMs as number,
            backend: this.backend,
          });
        }
      } else if (msg.type === 'EXTRACT_ERROR') {
        const reqId = msg.requestId as number;
        const entry = this.pending.get(reqId);
        if (entry) {
          this.pending.delete(reqId);
          entry.reject(new Error(String(msg.error ?? 'Embedding extraction failed.')));
        }
      }
    };

    worker.onerror = (err) => {
      this.modelState = 'error';
      const errMsg = err.message || 'Face recognition worker crashed.';
      this.callbacks.onStatusChange?.('error', this.backend, errMsg);
      for (const entry of this.pending.values()) {
        entry.reject(new Error(errMsg));
      }
      this.pending.clear();
    };

    this.worker = worker;
    worker.postMessage({ type: 'INIT' });
  }

  isBusy(): boolean {
    return this.pending.size > 0;
  }

  getState(): { modelState: ModelLoadState; backend: ExecutionBackend } {
    return { modelState: this.modelState, backend: this.backend };
  }

  extractEmbedding(imageData: ImageData): Promise<{
    embedding: number[];
    inferenceMs: number;
    backend: ExecutionBackend;
  }> {
    if (!this.worker) {
      this.start();
    }
    if (!this.worker) {
      return Promise.reject(new Error('Face recognition worker unavailable.'));
    }

    const requestId = ++this.requestSeq;
    // Copy pixel bytes into a dedicated transferable buffer so ImageData remains valid.
    const bufferCopy = new Uint8ClampedArray(imageData.data).buffer;

    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      this.worker!.postMessage(
        {
          type: 'EXTRACT',
          requestId,
          rgbaBuffer: bufferCopy,
          width: imageData.width,
          height: imageData.height,
        },
        [bufferCopy]
      );
    });
  }

  dispose(): void {
    for (const entry of this.pending.values()) {
      entry.reject(new Error('Face recognition worker disposed.'));
    }
    this.pending.clear();
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'DISPOSE' });
        this.worker.terminate();
      } catch {
        // Ignore cleanup errors.
      }
      this.worker = null;
    }
    this.modelState = 'idle';
  }
}

function formatPersonPhrase(name: string, relationship?: string): string {
  const rel = relationship?.trim();
  if (!rel) return name;
  const cleanRel = rel.replace(/^my\s+/i, '');
  return `your ${cleanRel} ${name}`;
}

function formatSpatialPhrase(position: HorizontalPosition): string {
  switch (position) {
    case 'on the left':
      return 'to your left';
    case 'on the right':
      return 'to your right';
    default:
      return 'in front of you';
  }
}

/**
 * Requires consistent observations across frames before speaking an identity
 * and enforces per-person cooldowns to prevent unstable or repetitive announcements.
 */
export class FaceIdentityAnnouncer {
  private observationStreak = new Map<string, number>();
  private lastAnnouncedAt = new Map<string, number>();

  reset(): void {
    this.observationStreak.clear();
    this.lastAnnouncedAt.clear();
  }

  evaluate(
    match: FaceRecognitionMatch,
    now: number = Date.now(),
    position: HorizontalPosition = 'near the centre'
  ): { shouldSpeak: boolean; message: string | null } {
    if (match.status === 'recognized' && (match.contactId || match.personId) && match.name) {
      const id = match.contactId ?? match.personId!;
      const key = `person:${id}`;
      const streak = (this.observationStreak.get(key) ?? 0) + 1;
      this.observationStreak.set(key, streak);
      this.observationStreak.delete('uncertain');
      this.observationStreak.delete('unknown');

      const highConfidence = match.similarity >= match.threshold + 0.08;
      if (streak < 2 && !highConfidence) {
        return { shouldSpeak: false, message: null };
      }

      const lastAt = this.lastAnnouncedAt.get(key) ?? 0;
      if (now - lastAt < 15000) {
        return { shouldSpeak: false, message: null };
      }

      this.lastAnnouncedAt.set(key, now);
      const subject = formatPersonPhrase(match.name, match.relationship);
      const capitalized = subject.charAt(0).toUpperCase() + subject.slice(1);
      return {
        shouldSpeak: true,
        message: `${capitalized} is standing ${formatSpatialPhrase(position)}.`,
      };
    }

    if (match.status === 'uncertain' || match.status === 'unknown') {
      const key = match.status === 'uncertain' ? 'uncertain' : 'unknown';
      const streak = (this.observationStreak.get(key) ?? 0) + 1;
      this.observationStreak.set(key, streak);
      if (streak < 2) {
        return { shouldSpeak: false, message: null };
      }
      const lastAt = this.lastAnnouncedAt.get(key) ?? 0;
      if (now - lastAt < 12000) {
        return { shouldSpeak: false, message: null };
      }
      this.lastAnnouncedAt.set(key, now);
      return {
        shouldSpeak: true,
        message: `There is a person standing ${formatSpatialPhrase(position)}.`,
      };
    }

    return { shouldSpeak: false, message: null };
  }

  /**
   * Evaluates all recognized & unknown faces in a multi-face frame simultaneously.
   */
  evaluateScene(
    faces: DetectedFace[],
    threshold: number,
    now: number = Date.now()
  ): { shouldSpeak: boolean; message: string | null } {
    if (faces.length === 0) {
      return { shouldSpeak: false, message: null };
    }

    const recognizedVisible = faces.filter(
      (f) => f.matchStatus === 'recognized' && f.matchedName
    );
    const seenIds = new Set<string>();
    const readyFamiliar: DetectedFace[] = [];

    for (const face of recognizedVisible) {
      const id = face.contactId ?? face.matchedName!;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const key = `person:${id}`;
      const streak = (this.observationStreak.get(key) ?? 0) + 1;
      this.observationStreak.set(key, streak);

      const highConfidence = (face.similarity ?? 0) >= threshold + 0.08;
      const lastAt = this.lastAnnouncedAt.get(key) ?? 0;
      if ((streak >= 2 || highConfidence) && now - lastAt >= 15000) {
        readyFamiliar.push(face);
      }
    }

    // Clear streaks for familiar contacts no longer visible in frame.
    for (const key of Array.from(this.observationStreak.keys())) {
      if (key.startsWith('person:')) {
        const id = key.slice('person:'.length);
        if (!seenIds.has(id)) {
          this.observationStreak.delete(key);
        }
      }
    }

    if (readyFamiliar.length === 1) {
      const target = readyFamiliar[0];
      const key = `person:${target.contactId ?? target.matchedName!}`;
      this.lastAnnouncedAt.set(key, now);
      this.observationStreak.delete('unknown');
      const subject = formatPersonPhrase(target.matchedName!, target.relationship);
      const capitalized = subject.charAt(0).toUpperCase() + subject.slice(1);
      return {
        shouldSpeak: true,
        message: `${capitalized} is standing ${formatSpatialPhrase(target.position)}.`,
      };
    }

    if (readyFamiliar.length > 1) {
      for (const target of readyFamiliar) {
        this.lastAnnouncedAt.set(
          `person:${target.contactId ?? target.matchedName!}`,
          now
        );
      }
      this.observationStreak.delete('unknown');
      const names = readyFamiliar.map((f) =>
        formatPersonPhrase(f.matchedName!, f.relationship)
      );
      const joined =
        names.length === 2
          ? `${names[0]} and ${names[1]}`
          : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
      const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
      return {
        shouldSpeak: true,
        message: `${capitalized} are nearby.`,
      };
    }

    // Announce unknown/unidentified people only when no familiar person is visible in frame.
    if (recognizedVisible.length === 0) {
      const unknownFaces = faces.filter(
        (f) => f.matchStatus === 'unknown' || f.matchStatus === 'uncertain' || !f.matchStatus
      );
      if (unknownFaces.length > 0) {
        const streak = (this.observationStreak.get('unknown') ?? 0) + 1;
        this.observationStreak.set('unknown', streak);
        const lastAt = this.lastAnnouncedAt.get('unknown') ?? 0;
        if (streak >= 2 && now - lastAt >= 12000) {
          this.lastAnnouncedAt.set('unknown', now);
          if (unknownFaces.length === 1) {
            return {
              shouldSpeak: true,
              message: `There is a person standing ${formatSpatialPhrase(unknownFaces[0].position)}.`,
            };
          }
          return {
            shouldSpeak: true,
            message: `There are ${unknownFaces.length} people standing nearby.`,
          };
        }
      }
    }

    return { shouldSpeak: false, message: null };
  }
}
