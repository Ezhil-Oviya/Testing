import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import type { DetectedObject, HorizontalPosition } from '../types/detection';

const HIGH_CONFIDENCE_THRESHOLD = 0.5;
const LOW_CONFIDENCE_THRESHOLD = 0.3;

let modelPromise: Promise<cocoSsd.ObjectDetection> | null = null;
let loadedModel: cocoSsd.ObjectDetection | null = null;
let backendReadyPromise: Promise<void> | null = null;

function hasWorkingWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: true }) ||
      canvas.getContext('experimental-webgl', {
        failIfMajorPerformanceCaveat: true,
      });
    return Boolean(gl);
  } catch {
    return false;
  }
}

async function ensureTfBackendReady(forceCpu = false): Promise<void> {
  if (forceCpu) {
    await tf.setBackend('cpu');
    await tf.ready();
    return;
  }

  if (!backendReadyPromise) {
    backendReadyPromise = (async () => {
      if (hasWorkingWebGL()) {
        try {
          await tf.setBackend('webgl');
          await tf.ready();
          // Verify WebGL backend can execute a real op before loading COCO-SSD.
          tf.tidy(() => tf.add(tf.scalar(1), tf.scalar(1)).dataSync());
          return;
        } catch {
          // Fall back to CPU if WebGL initialization or execution fails.
        }
      }
      await tf.setBackend('cpu');
      await tf.ready();
    })();
  }

  await backendReadyPromise;
}

function isWebGLError(error: unknown): boolean {
  const msg =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('activetexture') ||
    msg.includes('webgl') ||
    msg.includes('gpgpu') ||
    msg.includes('context')
  );
}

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

export async function loadObjectDetectionModel(): Promise<cocoSsd.ObjectDetection> {
  if (loadedModel) return loadedModel;
  if (!modelPromise) {
    modelPromise = (async () => {
      await ensureTfBackendReady();
      try {
        const model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        loadedModel = model;
        return model;
      } catch (err) {
        if (isWebGLError(err)) {
          await ensureTfBackendReady(true);
          const model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
          loadedModel = model;
          return model;
        }
        throw err;
      }
    })().catch((err) => {
      modelPromise = null;
      throw err;
    });
  }
  return modelPromise;
}

export function isObjectDetectionModelLoaded(): boolean {
  return loadedModel !== null;
}

function formatObjectListReadable(objects: DetectedObject[]): string {
  if (objects.length === 0) {
    return 'No objects were detected with sufficient confidence.';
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

export async function detectObjectsInImage(
  imageElement: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
  imageWidth: number
): Promise<{ objects: DetectedObject[]; summaryText: string }> {
  let model = await loadObjectDetectionModel();
  let predictions: cocoSsd.DetectedObject[];

  try {
    predictions = await model.detect(imageElement, 20, LOW_CONFIDENCE_THRESHOLD);
  } catch (err) {
    if (!isWebGLError(err)) {
      throw err;
    }
    // WebGL context lost or invalid mid-inference — fall back to CPU backend and retry once.
    await ensureTfBackendReady(true);
    loadedModel = null;
    modelPromise = null;
    model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    loadedModel = model;
    predictions = await model.detect(imageElement, 20, LOW_CONFIDENCE_THRESHOLD);
  }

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
