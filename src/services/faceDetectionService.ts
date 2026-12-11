import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { DetectedFace } from '../types/detection';
import { getHorizontalPosition } from './objectDetectionService';

const LOCAL_WASM_PATH = '/mediapipe/wasm';
const CDN_WASM_PATH =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

let detectorPromise: Promise<FaceDetector> | null = null;
let loadedDetector: FaceDetector | null = null;

async function createVisionFileset() {
  try {
    return await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH);
  } catch {
    return await FilesetResolver.forVisionTasks(CDN_WASM_PATH);
  }
}

export async function loadFaceDetectionModel(): Promise<FaceDetector> {
  if (loadedDetector) return loadedDetector;
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const vision = await createVisionFileset();
      const detector = await FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: FACE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      });
      loadedDetector = detector;
      return detector;
    })().catch((err) => {
      detectorPromise = null;
      throw err;
    });
  }
  return detectorPromise;
}

export function isFaceDetectionModelLoaded(): boolean {
  return loadedDetector !== null;
}

function formatFaceSummaryReadable(faces: DetectedFace[]): string {
  if (faces.length === 0) {
    return 'No faces detected in front of you.';
  }

  if (faces.length === 1) {
    return `I can detect one person in front of you, ${faces[0].position}.`;
  }

  const ordered = [...faces].sort((a, b) => a.bbox.x - b.bbox.x);
  if (ordered.length === 2) {
    return `I can detect two people in front of you. One is ${ordered[0].position} and the other is ${ordered[1].position}.`;
  }

  const positions = ordered.map((face, idx) => `person ${idx + 1} ${face.position}`);
  const last = positions.pop();
  return `I can detect ${ordered.length} people in front of you: ${positions.join(
    ', '
  )} and ${last}.`;
}

export async function detectFacesInImage(
  imageElement: HTMLImageElement | HTMLCanvasElement,
  imageWidth: number
): Promise<{ faces: DetectedFace[]; summaryText: string }> {
  const detector = await loadFaceDetectionModel();
  const result = detector.detect(imageElement);

  const faces: DetectedFace[] = result.detections
    .filter((detection) => Boolean(detection.boundingBox))
    .map((detection, index) => {
      const box = detection.boundingBox!;
      const centerX = box.originX + box.width / 2;
      const score = detection.categories?.[0]?.score ?? null;
      return {
        id: `face-${index}`,
        score,
        bbox: {
          x: box.originX,
          y: box.originY,
          width: box.width,
          height: box.height,
        },
        position: getHorizontalPosition(centerX, imageWidth),
      };
    });

  return {
    faces,
    summaryText: formatFaceSummaryReadable(faces),
  };
}
