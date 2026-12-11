import type * as cocoSsd from '@tensorflow-models/coco-ssd';
import type {
  DetectedObject,
  ExecutionBackend,
  HorizontalPosition,
  ModelLoadState,
  WorkerStatus,
} from '../types/detection';

const HIGH_CONFIDENCE_THRESHOLD = 0.5;
const LOW_CONFIDENCE_THRESHOLD = 0.35;

let mainThreadModelPromise: Promise<cocoSsd.ObjectDetection> | null = null;
let mainThreadModel: cocoSsd.ObjectDetection | null = null;
let mainThreadBackend: ExecutionBackend = 'unknown';

export function getHorizontalPosition(
  centerX: number,
  imageWidth: number
): HorizontalPosition {
  if (imageWidth <= 0) return 'near the centre';
  const ratio = centerX / imageWidth;
  if (ratio < 0.35) return 'on the left';
  if (ratio > 0.65) return 'on the right';
  return 'near the centre';
}

function formatObjectListReadable(objects: DetectedObject[]): string {
  if (objects.length === 0) {
    return 'No objects detected in front of you.';
  }

  const confident = objects.filter((o) => !o.lowConfidence);
  const itemsToDescribe = (confident.length > 0 ? confident : objects).slice(0, 6);

  const phrases = itemsToDescribe.map((item) => {
    const prefix = item.lowConfidence ? 'possibly a' : 'a';
    const positionPhrase =
      item.position === 'on the right'
        ? 'towards the right'
        : item.position;
    return `${prefix} ${item.label} ${positionPhrase}`;
  });

  if (phrases.length === 1) {
    return `I can see ${phrases[0]}.`;
  }

  const last = phrases.pop();
  return `I can see ${phrases.join(', ')} and ${last}.`;
}

async function ensureMainThreadBackend(): Promise<{
  backend: ExecutionBackend;
  cocoSsdMod: typeof cocoSsd;
}> {
  const [tf, , wasmBackend, cocoSsdMod] = await Promise.all([
    import('@tensorflow/tfjs'),
    import('@tensorflow/tfjs-backend-webgpu'),
    import('@tensorflow/tfjs-backend-wasm'),
    import('@tensorflow-models/coco-ssd'),
  ]);

  try {
    wasmBackend.setWasmPaths('/tfjs-wasm/');
  } catch {
    // Ignore if already configured.
  }

  const order: ExecutionBackend[] = ['webgpu', 'wasm', 'webgl', 'cpu'];
  for (const backend of order) {
    try {
      const ok = await tf.setBackend(backend);
      if (!ok) continue;
      await tf.ready();
      const probe = tf.tidy(() => tf.add(tf.scalar(1), tf.scalar(1)));
      await probe.data();
      probe.dispose();
      return { backend, cocoSsdMod };
    } catch {
      // Try next backend.
    }
  }
  await tf.setBackend('cpu');
  await tf.ready();
  return { backend: 'cpu', cocoSsdMod };
}

export async function loadObjectDetectionModel(): Promise<cocoSsd.ObjectDetection> {
  if (mainThreadModel) return mainThreadModel;
  if (!mainThreadModelPromise) {
    mainThreadModelPromise = (async () => {
      const { backend, cocoSsdMod } = await ensureMainThreadBackend();
      mainThreadBackend = backend;
      const model = await cocoSsdMod.load({ base: 'lite_mobilenet_v2' });
      mainThreadModel = model;
      return model;
    })().catch((err) => {
      mainThreadModelPromise = null;
      throw err;
    });
  }
  return mainThreadModelPromise;
}

export function isObjectDetectionModelLoaded(): boolean {
  return mainThreadModel !== null;
}

export function getMainThreadObjectBackend(): ExecutionBackend {
  return mainThreadBackend;
}

export async function detectObjectsInImage(
  imageElement: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageData,
  imageWidth: number
): Promise<{ objects: DetectedObject[]; summaryText: string }> {
  const model = await loadObjectDetectionModel();
  const predictions = await model.detect(
    imageElement,
    15,
    LOW_CONFIDENCE_THRESHOLD
  );

  const objects: DetectedObject[] = predictions
    .filter((pred) => pred.score >= LOW_CONFIDENCE_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .map((pred, index) => {
      const [x, y, width, height] = pred.bbox;
      const centerX = x + width / 2;
      return {
        id: `obj-${index}-${pred.class}`,
        label: pred.class,
        score: pred.score,
        bbox: { x, y, width, height },
        position: getHorizontalPosition(centerX, imageWidth),
        lowConfidence: pred.score < HIGH_CONFIDENCE_THRESHOLD,
      };
    });

  return {
    objects,
    summaryText: formatObjectListReadable(objects),
  };
}

export interface ObjectWorkerResult {
  frameId: number;
  capturedAt: number;
  width: number;
  height: number;
  inferenceMs: number;
  backend: ExecutionBackend;
  objects: DetectedObject[];
  summaryText: string;
}

export interface ObjectWorkerCallbacks {
  onStatusChange?: (
    workerStatus: WorkerStatus,
    modelState: ModelLoadState,
    backend: ExecutionBackend,
    error?: string
  ) => void;
  onResult: (result: ObjectWorkerResult) => void;
  onDropped?: () => void;
  onError?: (message: string) => void;
}

interface PendingMainSlot {
  frameId: number;
  capturedAt: number;
  width: number;
  height: number;
  bitmap: ImageBitmap;
}

/**
 * Manages the dedicated object-detection Web Worker with strict
 * latest-frame-wins backpressure: at most 1 inference in flight and
 * at most 1 newest pending ImageBitmap waiting.
 */
export class ObjectDetectionWorkerClient {
  private worker: Worker | null = null;
  private callbacks: ObjectWorkerCallbacks;
  private workerStatus: WorkerStatus = 'idle';
  private backend: ExecutionBackend = 'unknown';
  private inFlight = false;
  private pendingSlot: PendingMainSlot | null = null;
  private useMainThreadFallback = false;

  constructor(callbacks: ObjectWorkerCallbacks) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.worker || this.useMainThreadFallback) return;

    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      this.useMainThreadFallback = true;
      this.initMainThreadFallback();
      return;
    }

    try {
      this.workerStatus = 'initializing';
      this.callbacks.onStatusChange?.('initializing', 'loading', 'unknown');

      const worker = new Worker(
        new URL('../workers/objectDetection.worker.ts', import.meta.url),
        { type: 'module' }
      );

      worker.onmessage = (event: MessageEvent) => {
        const msg = event.data as Record<string, unknown>;
        if (msg.type === 'STATUS') {
          this.workerStatus = 'initializing';
          this.callbacks.onStatusChange?.('initializing', 'loading', this.backend);
        } else if (msg.type === 'READY') {
          this.workerStatus = 'ready';
          this.backend = (msg.backend as ExecutionBackend) ?? 'unknown';
          this.callbacks.onStatusChange?.('ready', 'ready', this.backend);
        } else if (msg.type === 'DROPPED') {
          this.callbacks.onDropped?.();
        } else if (msg.type === 'RESULT') {
          this.inFlight = false;
          this.workerStatus = 'ready';
          this.backend = (msg.backend as ExecutionBackend) ?? this.backend;
          this.callbacks.onResult({
            frameId: msg.frameId as number,
            capturedAt: msg.capturedAt as number,
            width: msg.width as number,
            height: msg.height as number,
            inferenceMs: msg.inferenceMs as number,
            backend: this.backend,
            objects: msg.objects as DetectedObject[],
            summaryText: msg.summaryText as string,
          });
          this.flushPendingSlot();
        } else if (msg.type === 'FRAME_ERROR') {
          this.inFlight = false;
          this.callbacks.onError?.(String(msg.error ?? 'Worker frame error.'));
          this.flushPendingSlot();
        } else if (msg.type === 'ERROR') {
          this.inFlight = false;
          this.workerStatus = 'error';
          const errMsg = String(msg.error ?? 'Object detection worker error.');
          this.callbacks.onStatusChange?.('error', 'error', this.backend, errMsg);
          this.callbacks.onError?.(errMsg);
        }
      };

      worker.onerror = (err) => {
        // Fall back to main-thread inference if worker fails to start.
        this.terminateWorkerOnly();
        this.useMainThreadFallback = true;
        this.callbacks.onError?.(
          err.message || 'Worker failed; switching to main-thread fallback.'
        );
        this.initMainThreadFallback();
      };

      this.worker = worker;
      worker.postMessage({ type: 'INIT' });
    } catch {
      this.useMainThreadFallback = true;
      this.initMainThreadFallback();
    }
  }

  private initMainThreadFallback(): void {
    this.workerStatus = 'ready';
    this.callbacks.onStatusChange?.('ready', 'loading', 'unknown');
    loadObjectDetectionModel()
      .then(() => {
        this.backend = getMainThreadObjectBackend();
        this.callbacks.onStatusChange?.('ready', 'ready', this.backend);
      })
      .catch((err) => {
        const msg =
          err instanceof Error ? err.message : 'Object detection init failed.';
        this.callbacks.onStatusChange?.('error', 'error', 'unknown', msg);
      });
  }

  submitFrame(
    bitmap: ImageBitmap,
    width: number,
    height: number,
    frameId: number,
    capturedAt: number
  ): void {
    if (this.workerStatus === 'terminated') {
      bitmap.close();
      return;
    }

    if (!this.worker && !this.useMainThreadFallback) {
      this.start();
    }

    // Latest-frame-wins: if inference is currently running, discard any older queued bitmap.
    if (this.inFlight) {
      if (this.pendingSlot) {
        this.pendingSlot.bitmap.close();
        this.callbacks.onDropped?.();
      }
      this.pendingSlot = { frameId, capturedAt, width, height, bitmap };
      return;
    }

    this.dispatchFrame({ frameId, capturedAt, width, height, bitmap });
  }

  private flushPendingSlot(): void {
    if (this.inFlight || !this.pendingSlot) return;
    const next = this.pendingSlot;
    this.pendingSlot = null;
    this.dispatchFrame(next);
  }

  private dispatchFrame(slot: PendingMainSlot): void {
    if (this.useMainThreadFallback) {
      void this.runFallbackSlot(slot);
      return;
    }
    if (!this.worker) {
      slot.bitmap.close();
      return;
    }

    this.inFlight = true;
    try {
      this.worker.postMessage(
        {
          type: 'DETECT',
          frameId: slot.frameId,
          capturedAt: slot.capturedAt,
          width: slot.width,
          height: slot.height,
          bitmap: slot.bitmap,
        },
        [slot.bitmap]
      );
    } catch {
      this.inFlight = false;
      slot.bitmap.close();
    }
  }

  private async runFallbackSlot(slot: PendingMainSlot): Promise<void> {
    this.inFlight = true;
    const t0 = performance.now();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = slot.width;
      canvas.height = slot.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D context unavailable');
      ctx.drawImage(slot.bitmap, 0, 0, slot.width, slot.height);
      const { objects, summaryText } = await detectObjectsInImage(
        canvas,
        slot.width
      );
      const inferenceMs = performance.now() - t0;
      this.backend = getMainThreadObjectBackend();
      this.callbacks.onResult({
        frameId: slot.frameId,
        capturedAt: slot.capturedAt,
        width: slot.width,
        height: slot.height,
        inferenceMs,
        backend: this.backend,
        objects,
        summaryText,
      });
    } catch (err) {
      this.callbacks.onError?.(
        err instanceof Error ? err.message : 'Object detection failed.'
      );
    } finally {
      slot.bitmap.close();
      this.inFlight = false;
      this.flushPendingSlot();
    }
  }

  private terminateWorkerOnly(): void {
    if (!this.worker) return;
    try {
      this.worker.postMessage({ type: 'DISPOSE' });
      this.worker.terminate();
    } catch {
      // Ignore termination errors.
    }
    this.worker = null;
  }

  dispose(): void {
    if (this.pendingSlot) {
      this.pendingSlot.bitmap.close();
      this.pendingSlot = null;
    }
    this.inFlight = false;
    this.terminateWorkerOnly();
    this.workerStatus = 'terminated';
    this.callbacks.onStatusChange?.('terminated', 'idle', this.backend);
  }
}
