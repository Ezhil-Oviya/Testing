import { useCallback, useEffect, useRef, useState } from 'react';
import {
  captureFrameFromVideo,
  isCameraSupported,
  startCameraStream,
  stopCameraStream,
} from '../services/cameraService';
import type {
  CameraFacingMode,
  CameraStatus,
  CapturedFrame,
} from '../types/camera';
import { formatMediaError } from '../utils/permissions';

export interface UseCameraOptions {
  onStatusAnnouncement?: (text: string) => void;
}

export function useCamera(options: UseCameraOptions = {}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [status, setStatus] = useState<CameraStatus>('idle');
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('environment');
  const [error, setError] = useState<string | null>(null);
  const [capturedFrame, setCapturedFrame] = useState<CapturedFrame | null>(null);

  const attachStreamToVideo = useCallback((stream: MediaStream | null) => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) {
      void video.play().catch(() => {
        // Autoplay with muted playsInline usually succeeds; ignore transient abort errors.
      });
    }
  }, []);

  const stopCamera = useCallback(
    (silent = false) => {
      stopCameraStream(streamRef.current);
      streamRef.current = null;
      attachStreamToVideo(null);
      setStatus('idle');
      setError(null);
      if (!silent) {
        options.onStatusAnnouncement?.('Camera stopped.');
      }
    },
    [attachStreamToVideo, options]
  );

  const startCamera = useCallback(
    async (overrideFacingMode?: CameraFacingMode) => {
      if (!isCameraSupported()) {
        setStatus('unavailable');
        setError('Camera access is not supported by this browser.');
        return false;
      }

      const targetFacing = overrideFacingMode ?? facingMode;
      setStatus('requesting');
      setError(null);

      // Stop any existing tracks before requesting a new stream.
      stopCameraStream(streamRef.current);
      streamRef.current = null;

      try {
        const stream = await startCameraStream(targetFacing, () => {
          streamRef.current = null;
          attachStreamToVideo(null);
          setStatus('unavailable');
          setError('Camera disconnected unexpectedly.');
          options.onStatusAnnouncement?.('Camera disconnected.');
        });

        streamRef.current = stream;
        attachStreamToVideo(stream);
        setStatus('active');

        const label =
          targetFacing === 'environment' ? 'rear camera' : 'front camera';
        options.onStatusAnnouncement?.(`Camera active, using ${label}.`);
        return true;
      } catch (err) {
        const formatted = formatMediaError(err, 'camera');
        setStatus(formatted.code);
        setError(formatted.message);
        options.onStatusAnnouncement?.(formatted.message);
        return false;
      }
    },
    [attachStreamToVideo, facingMode, options]
  );

  const switchCamera = useCallback(async () => {
    const nextMode: CameraFacingMode =
      facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    if (status === 'active' || status === 'requesting') {
      await startCamera(nextMode);
    } else {
      const label = nextMode === 'environment' ? 'rear camera' : 'front camera';
      options.onStatusAnnouncement?.(`Selected ${label}.`);
    }
  }, [facingMode, options, startCamera, status]);

  const captureFrame = useCallback((): CapturedFrame | null => {
    const video = videoRef.current;
    if (!video || status !== 'active') {
      setError('Start the camera before capturing an image.');
      return null;
    }

    try {
      const frame = captureFrameFromVideo(video, 'image/jpeg');
      setCapturedFrame(frame);
      setError(null);
      return frame;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to capture camera frame.';
      setError(msg);
      return null;
    }
  }, [status]);

  const clearCapturedFrame = useCallback(() => {
    setCapturedFrame(null);
  }, []);

  // Re-attach active stream if video element mounts/remounts.
  useEffect(() => {
    if (streamRef.current && videoRef.current) {
      attachStreamToVideo(streamRef.current);
    }
  }, [attachStreamToVideo, status]);

  // Always stop camera tracks when unmounting.
  useEffect(() => {
    return () => {
      stopCameraStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  return {
    videoRef,
    status,
    facingMode,
    error,
    capturedFrame,
    isSupported: isCameraSupported(),
    startCamera,
    stopCamera,
    switchCamera,
    captureFrame,
    clearCapturedFrame,
  };
}
