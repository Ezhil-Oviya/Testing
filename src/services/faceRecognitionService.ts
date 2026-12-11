import type { ExecutionBackend, ModelLoadState } from '../types/detection';
import type {
  DecryptedPersonProfile,
  FaceRecognitionMatch,
} from '../types/faceRecognition';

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

export function matchFaceEmbedding(
  embedding: number[],
  profiles: DecryptedPersonProfile[],
  threshold: number = DEFAULT_RECOGNITION_THRESHOLD
): FaceRecognitionMatch {
  if (profiles.length === 0) {
    return {
      status: 'unknown',
      similarity: 0,
      threshold,
    };
  }

  let bestPerson: DecryptedPersonProfile | null = null;
  let bestSimilarity = -1;

  for (const profile of profiles) {
    if (profile.embeddings.length === 0) continue;
    // Compare against all registered samples for robustness across slight pose shifts.
    let personBest = -1;
    for (const storedVec of profile.embeddings) {
      const sim = cosineSimilarity(embedding, storedVec);
      if (sim > personBest) {
        personBest = sim;
      }
    }
    if (personBest > bestSimilarity) {
      bestSimilarity = personBest;
      bestPerson = profile;
    }
  }

  if (bestPerson && bestSimilarity >= threshold) {
    return {
      status: 'recognized',
      personId: bestPerson.id,
      name: bestPerson.name,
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
    now: number = Date.now()
  ): { shouldSpeak: boolean; message: string | null } {
    if (match.status === 'recognized' && match.personId && match.name) {
      const key = `person:${match.personId}`;
      const streak = (this.observationStreak.get(key) ?? 0) + 1;
      this.observationStreak.set(key, streak);

      // Clear uncertain streak once recognized.
      this.observationStreak.delete('uncertain');

      const highConfidence = match.similarity >= match.threshold + 0.08;
      if (streak < 2 && !highConfidence) {
        return { shouldSpeak: false, message: null };
      }

      const lastAt = this.lastAnnouncedAt.get(key) ?? 0;
      if (now - lastAt < 15000) {
        return { shouldSpeak: false, message: null };
      }

      this.lastAnnouncedAt.set(key, now);
      return {
        shouldSpeak: true,
        message: `${match.name} is in front of you.`,
      };
    }

    if (match.status === 'uncertain') {
      const streak = (this.observationStreak.get('uncertain') ?? 0) + 1;
      this.observationStreak.set('uncertain', streak);
      if (streak < 2) {
        return { shouldSpeak: false, message: null };
      }
      const lastAt = this.lastAnnouncedAt.get('uncertain') ?? 0;
      if (now - lastAt < 12000) {
        return { shouldSpeak: false, message: null };
      }
      this.lastAnnouncedAt.set('uncertain', now);
      return {
        shouldSpeak: true,
        message: 'I can see someone, but I cannot identify them confidently.',
      };
    }

    // Unregistered person: never guess a name, reset positive streaks.
    for (const key of Array.from(this.observationStreak.keys())) {
      if (key.startsWith('person:')) {
        this.observationStreak.delete(key);
      }
    }
    return { shouldSpeak: false, message: null };
  }
}
