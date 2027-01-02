import type { DetectedFace } from '../types/detection';
import type { FaceQualityReport } from '../types/faceRecognition';

export const ALIGNED_FACE_SIZE = 112;

// Standard ArcFace 112x112 canonical eye coordinates (left-in-image, right-in-image).
const TARGET_LEFT_EYE_X = 38.2946;
const TARGET_RIGHT_EYE_X = 73.5318;
const TARGET_EYE_Y = 51.6963;
const TARGET_EYE_DISTANCE = TARGET_RIGHT_EYE_X - TARGET_LEFT_EYE_X;

let alignCanvas: HTMLCanvasElement | null = null;
let alignCtx: CanvasRenderingContext2D | null = null;

function getAlignCanvas(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  if (!alignCanvas) {
    alignCanvas = document.createElement('canvas');
    alignCanvas.width = ALIGNED_FACE_SIZE;
    alignCanvas.height = ALIGNED_FACE_SIZE;
    alignCtx = alignCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!alignCtx) {
    throw new Error('Could not initialize 2D context for face alignment.');
  }
  return { canvas: alignCanvas, ctx: alignCtx };
}

export interface AlignedFaceSample {
  imageData: ImageData;
  quality: FaceQualityReport;
}

/**
 * Evaluates face visibility, pose (frontal check via MediaPipe BlazeFace
 * keypoints), lighting, and sharpness, and produces an eye-aligned 112x112
 * ImageData ready for ArcFace ONNX embedding extraction.
 */
export function assessAndAlignFace(
  source: HTMLCanvasElement | HTMLVideoElement | ImageBitmap,
  sourceWidth: number,
  sourceHeight: number,
  face: DetectedFace,
  strictForRegistration: boolean
): AlignedFaceSample | null {
  const minConfidence = strictForRegistration ? 0.72 : 0.55;
  const confidenceOk = (face.score ?? 0) >= minConfidence;

  const minBoxWidth = strictForRegistration
    ? Math.max(70, sourceWidth * 0.14)
    : Math.max(44, sourceWidth * 0.08);
  const sizeOk = face.bbox.width >= minBoxWidth && face.bbox.height >= minBoxWidth;

  const kps = face.keypoints ?? [];
  let frontalOk = false;
  let eyeA = { x: face.bbox.x + face.bbox.width * 0.34, y: face.bbox.y + face.bbox.height * 0.38 };
  let eyeB = { x: face.bbox.x + face.bbox.width * 0.66, y: face.bbox.y + face.bbox.height * 0.38 };

  if (kps.length >= 3) {
    // BlazeFace keypoints: 0=right eye, 1=left eye, 2=nose tip (normalized 0..1).
    const kp0 = { x: kps[0].x * sourceWidth, y: kps[0].y * sourceHeight };
    const kp1 = { x: kps[1].x * sourceWidth, y: kps[1].y * sourceHeight };
    const nose = { x: kps[2].x * sourceWidth, y: kps[2].y * sourceHeight };

    eyeA = kp0.x <= kp1.x ? kp0 : kp1;
    eyeB = kp0.x <= kp1.x ? kp1 : kp0;

    const dx = eyeB.x - eyeA.x;
    const dy = eyeB.y - eyeA.y;
    const tiltRatio = dx > 1 ? Math.abs(dy / dx) : 1;
    const noseRatio = dx > 1 ? (nose.x - eyeA.x) / dx : 0.5;

    // Require level eyes (~<=15 deg roll) and centered nose (~frontal yaw).
    frontalOk =
      dx >= face.bbox.width * 0.22 &&
      tiltRatio <= (strictForRegistration ? 0.24 : 0.34) &&
      noseRatio >= (strictForRegistration ? 0.3 : 0.22) &&
      noseRatio <= (strictForRegistration ? 0.7 : 0.78);
  } else {
    frontalOk = !strictForRegistration;
  }

  if (!confidenceOk || !sizeOk || !frontalOk) {
    const reason = !confidenceOk
      ? 'I cannot see a face clearly. Please move slightly towards the camera.'
      : !sizeOk
      ? 'I cannot see a face clearly. Please move slightly towards the camera.'
      : 'Please ask the person to look towards the camera.';
    return {
      imageData: new ImageData(ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE),
      quality: {
        suitable: false,
        reason,
        confidenceOk,
        sizeOk,
        frontalOk,
        lightingOk: false,
        sharpnessOk: false,
        meanLuma: 0,
        sharpness: 0,
        qualityScore: 0,
      },
    };
  }

  const { ctx } = getAlignCanvas();
  const dx = eyeB.x - eyeA.x;
  const dy = eyeB.y - eyeA.y;
  const eyeDist = Math.hypot(dx, dy);
  if (eyeDist < 8) {
    return null;
  }

  const angle = Math.atan2(dy, dx);
  const scale = TARGET_EYE_DISTANCE / eyeDist;
  const eyeMidX = (eyeA.x + eyeB.x) / 2;
  const eyeMidY = (eyeA.y + eyeB.y) / 2;
  const targetMidX = (TARGET_LEFT_EYE_X + TARGET_RIGHT_EYE_X) / 2;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE);
  ctx.translate(targetMidX, TARGET_EYE_Y);
  ctx.rotate(-angle);
  ctx.scale(scale, scale);
  ctx.translate(-eyeMidX, -eyeMidY);
  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight);
  ctx.restore();

  const imageData = ctx.getImageData(0, 0, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE);
  const { meanLuma, stdLuma, sharpness } = measureCropQuality(imageData);

  const lightingOk = meanLuma >= 38 && meanLuma <= 230 && stdLuma >= 18;
  const sharpnessOk = sharpness >= (strictForRegistration ? 10 : 6);
  const suitable = confidenceOk && sizeOk && frontalOk && lightingOk && sharpnessOk;

  let reason = 'Good frontal face sample.';
  if (!lightingOk) {
    reason =
      'Please move to an area with clearer, more even illumination on the face.';
  } else if (!sharpnessOk) {
    reason = 'The image is slightly blurry. Please hold steady for a moment.';
  }

  const confFactor = Math.min(1, Math.max(0.1, (face.score ?? 0.5)));
  const sharpFactor = Math.min(1, Math.max(0.1, sharpness / 24));
  const lumaCenterFactor = Math.max(
    0.2,
    1 - Math.abs(meanLuma - 128) / 140
  );
  const qualityScore = suitable
    ? Number((0.4 * confFactor + 0.4 * sharpFactor + 0.2 * lumaCenterFactor).toFixed(3))
    : 0;

  return {
    imageData,
    quality: {
      suitable,
      reason,
      confidenceOk,
      sizeOk,
      frontalOk,
      lightingOk,
      sharpnessOk,
      meanLuma: Math.round(meanLuma),
      sharpness: Number(sharpness.toFixed(1)),
      qualityScore,
    },
  };
}

function measureCropQuality(imageData: ImageData): {
  meanLuma: number;
  stdLuma: number;
  sharpness: number;
} {
  const { data, width, height } = imageData;
  const totalPixels = width * height;
  const luma = new Float32Array(totalPixels);

  let sum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const y = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    luma[i] = y;
    sum += y;
  }
  const meanLuma = sum / totalPixels;

  let varianceSum = 0;
  let edgeSum = 0;
  let edgeCount = 0;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const idx = py * width + px;
      const diff = luma[idx] - meanLuma;
      varianceSum += diff * diff;
      if (px > 0 && py > 0) {
        const gx = Math.abs(luma[idx] - luma[idx - 1]);
        const gy = Math.abs(luma[idx] - luma[idx - width]);
        edgeSum += gx + gy;
        edgeCount += 1;
      }
    }
  }

  return {
    meanLuma,
    stdLuma: Math.sqrt(varianceSum / totalPixels),
    sharpness: edgeCount > 0 ? edgeSum / edgeCount : 0,
  };
}
