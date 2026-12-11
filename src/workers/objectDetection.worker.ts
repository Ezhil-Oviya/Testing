import * as tf from '@tensorflow/tfjs';
import '@tensorflow/tfjs-backend-webgpu';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import type {
  DetectedObject,
  ExecutionBackend,
  HorizontalPosition,
} from '../types/detection';

const HIGH_CONFIDENCE_THRESHOLD = 0.5;
const LOW_CONFIDENCE_THRESHOLD = 0.35;

interface WorkerScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerInMessage>) => void) | null;
  close(): void;
}

type WorkerInMessage =
  | { type: 'INIT' }
  | {
      type: 'DETECT';
      frameId: number;
      capturedAt: number;
      width: number;
      height: number;
      bitmap: ImageBitmap;
    }
  | { type: 'DISPOSE' };

interface PendingFrame {
  frameId: number;
  capturedAt: number;
  width: number;
  height: number;
  bitmap: ImageBitmap;
}

const workerSelf = self as unknown as WorkerScopeLike;

let model: cocoSsd.ObjectDetection | null = null;
let initPromise: Promise<void> | null = null;
let activeBackend: ExecutionBackend = 'unknown';
let isDisposed = false;
let isBusy = false;
let pendingFrame: PendingFrame | null = null;

// Single reusable OffscreenCanvas for CPU/WASM pixel extraction.
let scratchCanvas: OffscreenCanvas | null = null;
let scratchCtx: OffscreenCanvasRenderingContext2D | null = null;

function getHorizontalPosition(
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
  const items = (confident.length > 0 ? confident : objects).slice(0, 6);

  const phrases = items.map((item) => {
    const prefix = item.lowConfidence ? 'possibly a' : 'a';
    const pos =
      item.position === 'on the right' ? 'towards the right' : item.position;
    return `${prefix} ${item.label} ${pos}`;
  });

  if (phrases.length === 1) {
    return `I can see ${phrases[0]}.`;
  }
  const last = phrases.pop();
  return `I can see ${phrases.join(', ')} and ${last}.`;
}

function hasOffscreenWebGL(): boolean {
  if (typeof OffscreenCanvas === 'undefined') return false;
  try {
    const c = new OffscreenCanvas(1, 1);
    return Boolean(
      c.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ||
        c.getContext('webgl', { failIfMajorPerformanceCaveat: true })
    );
  } catch {
    return false;
  }
}

async function initBackend(): Promise<ExecutionBackend> {
  // Configure TF.js WASM runtime to load local/cached assets.
  try {
    setWasmPaths('/tfjs-wasm/');
  } catch {
    // Ignore if already configured.
  }

  const candidates: Array<{
    name: ExecutionBackend;
    canTry: () => Promise<boolean>;
  }> = [
    {
      name: 'webgpu',
      canTry: async () => {
        if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
          return false;
        }
        try {
          const gpu = (navigator as unknown as {
            gpu?: { requestAdapter?: () => Promise<{ isFallbackAdapter?: boolean } | null> };
          }).gpu;
          const adapter = await gpu?.requestAdapter?.();
          // Skip slow software WebGPU adapters in favor of WASM SIMD / WebGL.
          return Boolean(adapter && !adapter.isFallbackAdapter);
        } catch {
          return false;
        }
      },
    },
    {
      name: 'wasm',
      canTry: async () => typeof WebAssembly !== 'undefined',
    },
    {
      name: 'webgl',
      canTry: async () => hasOffscreenWebGL(),
    },
    {
      name: 'cpu',
      canTry: async () => true,
    },
  ];

  for (const candidate of candidates) {
    if (!(await candidate.canTry())) continue;
    try {
      const ok = await tf.setBackend(candidate.name);
      if (!ok) continue;
      await tf.ready();
      // Smoke-test tensor execution before committing to this backend.
      const probe = tf.tidy(() => tf.add(tf.scalar(1), tf.scalar(1)));
      await probe.data();
      probe.dispose();
      return candidate.name;
    } catch {
      // Try next backend in priority order.
    }
  }

  await tf.setBackend('cpu');
  await tf.ready();
  return 'cpu';
}

async function ensureModelReady(): Promise<void> {
  if (isDisposed) return;
  if (model) return;
  if (!initPromise) {
    initPromise = (async () => {
      workerSelf.postMessage({ type: 'STATUS', status: 'initializing' });
      activeBackend = await initBackend();
      model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      if (!isDisposed) {
        workerSelf.postMessage({
          type: 'READY',
          backend: activeBackend,
        });
      }
    })().catch((err) => {
      initPromise = null;
      workerSelf.postMessage({
        type: 'ERROR',
        error:
          err instanceof Error
            ? err.message
            : 'Failed to initialize COCO-SSD in worker.',
      });
      throw err;
    });
  }
  await initPromise;
}

function getScratchImageData(
  bitmap: ImageBitmap,
  width: number,
  height: number
): ImageData {
  if (!scratchCanvas || scratchCanvas.width !== width || scratchCanvas.height !== height) {
    scratchCanvas = new OffscreenCanvas(width, height);
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!scratchCtx) {
    throw new Error('Could not acquire 2D context on worker OffscreenCanvas.');
  }
  scratchCtx.drawImage(bitmap, 0, 0, width, height);
  return scratchCtx.getImageData(0, 0, width, height);
}

async function runFrameInference(frame: PendingFrame): Promise<void> {
  const { bitmap, width, height, frameId, capturedAt } = frame;
  const startMs = performance.now();

  try {
    await ensureModelReady();
    if (!model || isDisposed) {
      return;
    }

    let predictions: cocoSsd.DetectedObject[];
    if (activeBackend === 'webgpu' || activeBackend === 'webgl') {
      // Direct GPU upload from ImageBitmap without CPU getImageData readback.
      const inputTensor = tf.browser.fromPixels(bitmap as unknown as ImageData);
      try {
        predictions = await model.detect(
          inputTensor,
          15,
          LOW_CONFIDENCE_THRESHOLD
        );
      } finally {
        inputTensor.dispose();
      }
    } else {
      const imageData = getScratchImageData(bitmap, width, height);
      predictions = await model.detect(imageData, 15, LOW_CONFIDENCE_THRESHOLD);
    }

    const inferenceMs = performance.now() - startMs;

    const objects: DetectedObject[] = predictions
      .filter((pred) => pred.score >= LOW_CONFIDENCE_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .map((pred, index) => {
        const [x, y, boxW, boxH] = pred.bbox;
        const centerX = x + boxW / 2;
        return {
          id: `obj-${index}-${pred.class}`,
          label: pred.class,
          score: pred.score,
          bbox: { x, y, width: boxW, height: boxH },
          position: getHorizontalPosition(centerX, width),
          lowConfidence: pred.score < HIGH_CONFIDENCE_THRESHOLD,
        };
      });

    if (!isDisposed) {
      workerSelf.postMessage({
        type: 'RESULT',
        frameId,
        capturedAt,
        width,
        height,
        inferenceMs,
        backend: activeBackend,
        objects,
        summaryText: formatObjectListReadable(objects),
      });
    }
  } catch (err) {
    // Attempt CPU/WASM fallback if GPU backend fails mid-session.
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (
      activeBackend !== 'wasm' &&
      activeBackend !== 'cpu' &&
      (msg.includes('activetexture') ||
        msg.includes('webgl') ||
        msg.includes('webgpu') ||
        msg.includes('gpu') ||
        msg.includes('context'))
    ) {
      try {
        const fallbackTarget = typeof WebAssembly !== 'undefined' ? 'wasm' : 'cpu';
        await tf.setBackend(fallbackTarget);
        await tf.ready();
        activeBackend = fallbackTarget;
        model?.dispose();
        model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      } catch {
        // Report original error below if recovery fails.
      }
    }

    if (!isDisposed) {
      workerSelf.postMessage({
        type: 'FRAME_ERROR',
        frameId,
        error:
          err instanceof Error
            ? err.message
            : 'Object inference error inside worker.',
      });
    }
  } finally {
    bitmap.close();
  }
}

async function processLoop(): Promise<void> {
  if (isBusy || isDisposed) return;
  isBusy = true;

  try {
    while (pendingFrame && !isDisposed) {
      const next = pendingFrame;
      pendingFrame = null;
      await runFrameInference(next);
    }
  } finally {
    isBusy = false;
  }
}

workerSelf.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const data = event.data;

  if (data.type === 'INIT') {
    void ensureModelReady();
    return;
  }

  if (data.type === 'DISPOSE') {
    isDisposed = true;
    if (pendingFrame) {
      pendingFrame.bitmap.close();
      pendingFrame = null;
    }
    try {
      model?.dispose();
    } catch {
      // Ignore disposal errors.
    }
    model = null;
    initPromise = null;
    scratchCanvas = null;
    scratchCtx = null;
    workerSelf.close();
    return;
  }

  if (data.type === 'DETECT') {
    if (isDisposed) {
      data.bitmap.close();
      return;
    }

    // Latest-frame-wins inside worker: discard any superseded queued frame immediately.
    if (pendingFrame) {
      pendingFrame.bitmap.close();
      workerSelf.postMessage({ type: 'DROPPED' });
    }
    pendingFrame = {
      frameId: data.frameId,
      capturedAt: data.capturedAt,
      width: data.width,
      height: data.height,
      bitmap: data.bitmap,
    };

    if (!isBusy) {
      void processLoop();
    }
  }
};
