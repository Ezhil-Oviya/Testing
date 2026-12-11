import type { CameraFacingMode, CapturedFrame } from '../types/camera';
import { captureCompressedFrame } from '../utils/imageCompression';

export function isCameraSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
  );
}

/**
 * Requests camera access preferring the requested facing mode ('environment' for rear camera on mobile).
 * Falls back to a generic video constraint if the requested facing mode is unavailable.
 */
export async function startCameraStream(
  facingMode: CameraFacingMode,
  onTrackEnded?: () => void
): Promise<MediaStream> {
  if (!isCameraSupported()) {
    throw new Error('Camera access is not supported in this browser.');
  }

  const preferredConstraints: MediaStreamConstraints = {
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
    audio: false,
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(preferredConstraints);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'OverconstrainedError') {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    } else {
      throw err;
    }
  }

  if (onTrackEnded) {
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', onTrackEnded, { once: true });
    }
  }

  return stream;
}

export function stopCameraStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function captureFrameFromVideo(
  videoElement: HTMLVideoElement,
  mimeType: 'image/jpeg' | 'image/webp' = 'image/jpeg'
): CapturedFrame {
  return captureCompressedFrame(videoElement, mimeType);
}
