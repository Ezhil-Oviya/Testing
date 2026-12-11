import type { CapturedFrame } from '../types/camera';

const MAX_DIMENSION = 1024;
const DEFAULT_QUALITY = 0.82;

/**
 * Captures the current video frame onto an offscreen canvas, scales it down
 * to keep uploads lightweight on mobile networks, and encodes it as JPEG or WebP.
 * Never persists the resulting frame to storage.
 */
export function captureCompressedFrame(
  video: HTMLVideoElement,
  preferredMime: 'image/jpeg' | 'image/webp' = 'image/jpeg',
  quality: number = DEFAULT_QUALITY
): CapturedFrame {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;

  if (!sourceWidth || !sourceHeight) {
    throw new Error('Camera video stream is not ready yet. Please wait a moment and try again.');
  }

  const scale = Math.min(1, MAX_DIMENSION / Math.max(sourceWidth, sourceHeight));
  const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context for frame capture.');
  }

  ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

  let dataUrl = canvas.toDataURL(preferredMime, quality);
  let actualMime: 'image/jpeg' | 'image/webp' = preferredMime;

  // Fallback to JPEG if WebP encoding is unsupported in the current browser.
  if (preferredMime === 'image/webp' && !dataUrl.startsWith('data:image/webp')) {
    actualMime = 'image/jpeg';
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  const base64 = dataUrl.split(',')[1] ?? '';
  const byteSize = Math.floor((base64.length * 3) / 4);

  return {
    id: crypto.randomUUID(),
    dataUrl,
    base64,
    mimeType: actualMime,
    width: targetWidth,
    height: targetHeight,
    byteSize,
    capturedAt: Date.now(),
  };
}
