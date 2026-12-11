import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraStatus } from '../types/camera';
import type {
  DetectedFace,
  DetectedObject,
  DetectionSummary,
  ExecutionBackend,
  ModelLoadState,
  PerceptionDiagnostics,
  WorkerStatus,
} from '../types/detection';
import {
  detectFacesForVideoFrame,
  loadVideoFaceDetectionModel,
} from '../services/faceDetectionService';
import { ObjectDetectionWorkerClient } from '../services/objectDetectionService';

const INITIAL_MAX_WIDTH = 640;
const FALLBACK_MAX_WIDTH = 480;
const MIN_OBJECT_INTERVAL_MS = 100; // ~10 FPS ceiling
const INITIAL_OBJECT_INTERVAL_MS = 130; // ~7.7 FPS initial target
const MAX_OBJECT_INTERVAL_MS = 250; // ~4 FPS floor on slow mobile devices
const MIN_FACE_INTERVAL_MS = 250; // ~4 FPS ceiling (target 2-5 FPS)
const MAX_FACE_INTERVAL_MS = 500; // ~2 FPS floor
const DIAGNOSTICS_PUBLISH_MS = 250;

const INITIAL_DIAGNOSTICS: PerceptionDiagnostics = {
  cameraFps: 0,
  objectFps: 0,
  faceFps: 0,
  avgObjectLatencyMs: 0,
  avgFaceLatencyMs: 0,
  frameProcessingLatencyMs: 0,
  droppedFrames: 0,
  objectBackend: 'unknown',
  faceBackend: 'unknown',
  objectWorkerStatus: 'idle',
  objectModelState: 'idle',
  faceModelState: 'idle',
  activeResolution: { width: 640, height: 360 },
  targetObjectIntervalMs: INITIAL_OBJECT_INTERVAL_MS,
  captureMethod: 'idle',
};

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: unknown) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

function computeScaledDimensions(
  videoWidth: number,
  videoHeight: number,
  maxWidth: number
): { width: number; height: number } {
  if (!videoWidth || !videoHeight) {
    return { width: 640, height: 360 };
  }
  const scale = Math.min(1, maxWidth / videoWidth);
  return {
    width: Math.max(160, Math.round((videoWidth * scale) / 2) * 2),
    height: Math.max(120, Math.round((videoHeight * scale) / 2) * 2),
  };
}

function measureWindowFps(timestamps: number[], now: number): number {
  const cutoff = now - 1500;
  while (timestamps.length > 0 && timestamps[0] < cutoff) {
    timestamps.shift();
  }
  if (timestamps.length < 2) return timestamps.length;
  const spanSec = Math.max(0.25, (now - timestamps[0]) / 1000);
  return Number(((timestamps.length - 1) / spanSec).toFixed(1));
}

export interface UseContinuousPerceptionOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraStatus: CameraStatus;
  onDetectionUpdate?: (summary: DetectionSummary) => void;
}

export function useContinuousPerception({
  videoRef,
  cameraStatus,
  onDetectionUpdate,
}: UseContinuousPerceptionOptions) {
  const [liveObjects, setLiveObjects] = useState<DetectedObject[]>([]);
  const [liveFaces, setLiveFaces] = useState<DetectedFace[]>([]);
  const [objectSummaryText, setObjectSummaryText] = useState<string>('');
  const [faceSummaryText, setFaceSummaryText] = useState<string>('');
  const [frameDimensions, setFrameDimensions] = useState<{
    width: number;
    height: number;
  }>({ width: 640, height: 360 });
  const [objectModelError, setObjectModelError] = useState<string | null>(null);
  const [faceModelError, setFaceModelError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] =
    useState<PerceptionDiagnostics>(INITIAL_DIAGNOSTICS);
  const [isVisible, setIsVisible] = useState<boolean>(
    typeof document !== 'undefined'
      ? document.visibilityState === 'visible'
      : true
  );

  const onDetectionUpdateRef = useRef(onDetectionUpdate);
  onDetectionUpdateRef.current = onDetectionUpdate;

  const latestObjectsRef = useRef<DetectedObject[]>([]);
  const latestFacesRef = useRef<DetectedFace[]>([]);
  const latestObjectSummaryRef = useRef<string>('');
  const latestFaceSummaryRef = useRef<string>('');
  const latestDimsRef = useRef<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });

  // Mutable performance counters updated outside React state, published at 4 Hz.
  const metricsRef = useRef({
    cameraTimestamps: [] as number[],
    objectTimestamps: [] as number[],
    faceTimestamps: [] as number[],
    objectSampleCount: 0,
    avgObjectLatencyMs: 0,
    avgFaceLatencyMs: 0,
    frameProcessingLatencyMs: 0,
    droppedFrames: 0,
    objectBackend: 'unknown' as ExecutionBackend,
    faceBackend: 'unknown' as ExecutionBackend,
    objectWorkerStatus: 'idle' as WorkerStatus,
    objectModelState: 'idle' as ModelLoadState,
    faceModelState: 'idle' as ModelLoadState,
    activeMaxWidth: INITIAL_MAX_WIDTH,
    targetObjectIntervalMs: INITIAL_OBJECT_INTERVAL_MS,
    targetFaceIntervalMs: MIN_FACE_INTERVAL_MS,
    captureMethod: 'idle' as 'rvfc' | 'raf' | 'idle',
  });

  const workerClientRef = useRef<ObjectDetectionWorkerClient | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceBusyRef = useRef(false);
  const bitmapPendingRef = useRef(false);
  const frameSeqRef = useRef(0);

  const publishSummary = useCallback(() => {
    onDetectionUpdateRef.current?.({
      objects: latestObjectsRef.current,
      faces: latestFacesRef.current,
      objectSummaryText: latestObjectSummaryRef.current,
      faceSummaryText: latestFaceSummaryRef.current,
      analysedAt: Date.now(),
      frameWidth: latestDimsRef.current.width,
      frameHeight: latestDimsRef.current.height,
    });
  }, []);

  // Track foreground visibility to pause continuous inference when hidden/minimized.
  useEffect(() => {
    const handleVisibility = () => {
      setIsVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Manage worker & continuous loop lifecycle tied to cameraStatus === 'active' && isVisible.
  useEffect(() => {
    const shouldRun = cameraStatus === 'active' && isVisible;

    if (!shouldRun) {
      metricsRef.current.captureMethod = 'idle';
      if (cameraStatus !== 'active') {
        // Terminate worker and clear stale detections when camera stops.
        workerClientRef.current?.dispose();
        workerClientRef.current = null;
        latestObjectsRef.current = [];
        latestFacesRef.current = [];
        latestObjectSummaryRef.current = '';
        latestFaceSummaryRef.current = '';
        setLiveObjects([]);
        setLiveFaces([]);
        setObjectSummaryText('');
        setFaceSummaryText('');
        metricsRef.current.objectWorkerStatus = 'terminated';
        metricsRef.current.objectModelState = 'idle';
        metricsRef.current.cameraTimestamps = [];
        metricsRef.current.objectTimestamps = [];
        metricsRef.current.faceTimestamps = [];
        metricsRef.current.objectSampleCount = 0;
        metricsRef.current.avgObjectLatencyMs = 0;
        metricsRef.current.avgFaceLatencyMs = 0;
        metricsRef.current.frameProcessingLatencyMs = 0;
        metricsRef.current.droppedFrames = 0;
        metricsRef.current.activeMaxWidth = INITIAL_MAX_WIDTH;
        metricsRef.current.targetObjectIntervalMs = INITIAL_OBJECT_INTERVAL_MS;
        setDiagnostics((prev) => ({
          ...prev,
          cameraFps: 0,
          objectFps: 0,
          faceFps: 0,
          avgObjectLatencyMs: 0,
          avgFaceLatencyMs: 0,
          frameProcessingLatencyMs: 0,
          droppedFrames: 0,
          activeResolution: { width: 640, height: 360 },
          captureMethod: 'idle',
          objectWorkerStatus:
            cameraStatus === 'idle' ? 'idle' : 'terminated',
          objectModelState: 'idle',
        }));
      }
      return;
    }

    let cancelled = false;
    let lastObjectSampleAt = 0;
    let lastFaceSampleAt = 0;
    let lastVideoTime = -1;
    let rvfcHandle: number | null = null;
    let rafHandle: number | null = null;
    let faceTimerHandle: number | null = null;

    // 1. Start dedicated Object Detection Web Worker.
    if (!workerClientRef.current) {
      setObjectModelError(null);
      workerClientRef.current = new ObjectDetectionWorkerClient({
        onStatusChange: (workerStatus, modelState, backend, err) => {
          metricsRef.current.objectWorkerStatus = workerStatus;
          metricsRef.current.objectModelState = modelState;
          metricsRef.current.objectBackend = backend;
          if (err) {
            setObjectModelError(err);
          } else if (modelState === 'ready') {
            setObjectModelError(null);
          }
        },
        onDropped: () => {
          metricsRef.current.droppedFrames += 1;
        },
        onError: (errMsg) => {
          setObjectModelError(errMsg);
        },
        onResult: (result) => {
          if (cancelled) return;
          const now = performance.now();
          metricsRef.current.objectTimestamps.push(now);
          metricsRef.current.objectBackend = result.backend;
          metricsRef.current.objectSampleCount += 1;
          metricsRef.current.frameProcessingLatencyMs =
            Math.max(0, Date.now() - result.capturedAt);

          // Skip initial shader/JIT warmup frame from steady-state EMA & adaptive downgrade.
          if (metricsRef.current.objectSampleCount > 1) {
            const prevAvg = metricsRef.current.avgObjectLatencyMs;
            const smoothed =
              prevAvg === 0
                ? result.inferenceMs
                : prevAvg * 0.7 + result.inferenceMs * 0.3;
            metricsRef.current.avgObjectLatencyMs = smoothed;

            if (smoothed > 230) {
              metricsRef.current.activeMaxWidth = FALLBACK_MAX_WIDTH;
              metricsRef.current.targetObjectIntervalMs = Math.min(
                MAX_OBJECT_INTERVAL_MS,
                Math.round(smoothed * 1.05)
              );
            } else if (smoothed < 110) {
              metricsRef.current.activeMaxWidth = INITIAL_MAX_WIDTH;
              metricsRef.current.targetObjectIntervalMs = MIN_OBJECT_INTERVAL_MS;
            } else {
              metricsRef.current.targetObjectIntervalMs = Math.min(
                MAX_OBJECT_INTERVAL_MS,
                Math.max(MIN_OBJECT_INTERVAL_MS, Math.round(smoothed * 0.9))
              );
            }
          }

          latestObjectsRef.current = result.objects;
          latestObjectSummaryRef.current = result.summaryText;
          latestDimsRef.current = {
            width: result.width,
            height: result.height,
          };

          setLiveObjects(result.objects);
          setObjectSummaryText(result.summaryText);
          setFrameDimensions({ width: result.width, height: result.height });
          publishSummary();
        },
      });
      workerClientRef.current.start();
    }

    // 2. Preload MediaPipe VIDEO FaceDetector.
    if (metricsRef.current.faceModelState !== 'ready') {
      metricsRef.current.faceModelState = 'loading';
      setFaceModelError(null);
      loadVideoFaceDetectionModel()
        .then(() => {
          if (!cancelled) {
            metricsRef.current.faceModelState = 'ready';
            metricsRef.current.faceBackend = 'mediapipe-video';
          }
        })
        .catch((err) => {
          if (!cancelled) {
            metricsRef.current.faceModelState = 'error';
            setFaceModelError(
              err instanceof Error
                ? err.message
                : 'Failed to load MediaPipe face detector.'
            );
          }
        });
    }

    const ensureCanvas = (
      ref: React.MutableRefObject<HTMLCanvasElement | null>,
      width: number,
      height: number
    ): HTMLCanvasElement => {
      if (!ref.current) {
        ref.current = document.createElement('canvas');
      }
      if (ref.current.width !== width || ref.current.height !== height) {
        ref.current.width = width;
        ref.current.height = height;
      }
      return ref.current;
    };

    const runFaceSample = (
      sourceCanvas: HTMLCanvasElement,
      width: number,
      height: number
    ) => {
      if (faceBusyRef.current || cancelled) return;
      if (metricsRef.current.faceModelState !== 'ready') return;

      faceBusyRef.current = true;
      const faceCanvas = ensureCanvas(faceCanvasRef, width, height);
      const faceCtx = faceCanvas.getContext('2d');
      if (!faceCtx) {
        faceBusyRef.current = false;
        return;
      }
      faceCtx.drawImage(sourceCanvas, 0, 0, width, height);

      // Yield a macrotask tick so UI paint & video frame compositing remain unblocked.
      faceTimerHandle = window.setTimeout(() => {
        if (cancelled) {
          faceBusyRef.current = false;
          return;
        }
        detectFacesForVideoFrame(faceCanvas, width, performance.now())
          .then((res) => {
            if (cancelled) return;
            const now = performance.now();
            metricsRef.current.faceTimestamps.push(now);
            metricsRef.current.faceBackend = 'mediapipe-video';
            const prevAvg = metricsRef.current.avgFaceLatencyMs;
            const smoothed =
              prevAvg === 0
                ? res.inferenceMs
                : prevAvg * 0.75 + res.inferenceMs * 0.25;
            metricsRef.current.avgFaceLatencyMs = smoothed;
            metricsRef.current.targetFaceIntervalMs = Math.min(
              MAX_FACE_INTERVAL_MS,
              Math.max(MIN_FACE_INTERVAL_MS, Math.round(smoothed * 2.5))
            );

            latestFacesRef.current = res.faces;
            latestFaceSummaryRef.current = res.summaryText;
            setLiveFaces(res.faces);
            setFaceSummaryText(res.summaryText);
            publishSummary();
          })
          .catch((err) => {
            if (!cancelled) {
              setFaceModelError(
                err instanceof Error ? err.message : 'Face detection error.'
              );
            }
          })
          .finally(() => {
            faceBusyRef.current = false;
          });
      }, 0);
    };

    const handleVideoFrame = (now: number) => {
      if (cancelled) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return;
      }

      metricsRef.current.cameraTimestamps.push(now);

      const dims = computeScaledDimensions(
        video.videoWidth,
        video.videoHeight,
        metricsRef.current.activeMaxWidth
      );

      const needsObjectSample =
        !bitmapPendingRef.current &&
        metricsRef.current.objectModelState === 'ready' &&
        now - lastObjectSampleAt >= metricsRef.current.targetObjectIntervalMs;
      const needsFaceSample =
        !faceBusyRef.current &&
        metricsRef.current.faceModelState === 'ready' &&
        now - lastFaceSampleAt >= metricsRef.current.targetFaceIntervalMs;

      if (needsObjectSample || needsFaceSample) {
        const sampleCanvas = ensureCanvas(sampleCanvasRef, dims.width, dims.height);
        const ctx = sampleCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, dims.width, dims.height);

          if (needsObjectSample) {
            lastObjectSampleAt = now;
            bitmapPendingRef.current = true;
            const frameId = ++frameSeqRef.current;
            const capturedAt = Date.now();
            createImageBitmap(sampleCanvas)
              .then((bitmap) => {
                if (cancelled || !workerClientRef.current) {
                  bitmap.close();
                  return;
                }
                workerClientRef.current.submitFrame(
                  bitmap,
                  dims.width,
                  dims.height,
                  frameId,
                  capturedAt
                );
              })
              .catch(() => {
                // Ignore transient ImageBitmap creation errors on resize.
              })
              .finally(() => {
                bitmapPendingRef.current = false;
              });
          }

          if (needsFaceSample) {
            lastFaceSampleAt = now;
            runFaceSample(sampleCanvas, dims.width, dims.height);
          }
        }
      }
    };

    const videoEl = videoRef.current as VideoWithRVFC | null;
    if (videoEl && typeof videoEl.requestVideoFrameCallback === 'function') {
      metricsRef.current.captureMethod = 'rvfc';
      const onRvfc = (now: number) => {
        if (cancelled) return;
        handleVideoFrame(now);
        const currentVideo = videoRef.current as VideoWithRVFC | null;
        if (currentVideo?.requestVideoFrameCallback && !cancelled) {
          rvfcHandle = currentVideo.requestVideoFrameCallback(onRvfc);
        }
      };
      rvfcHandle = videoEl.requestVideoFrameCallback(onRvfc);
    } else {
      metricsRef.current.captureMethod = 'raf';
      const onRaf = (now: number) => {
        if (cancelled) return;
        const currentVideo = videoRef.current;
        if (currentVideo && currentVideo.currentTime !== lastVideoTime) {
          lastVideoTime = currentVideo.currentTime;
          handleVideoFrame(now);
        }
        rafHandle = window.requestAnimationFrame(onRaf);
      };
      rafHandle = window.requestAnimationFrame(onRaf);
    }

    // Diagnostics publisher (~4 Hz).
    const diagTimer = window.setInterval(() => {
      if (cancelled) return;
      const now = performance.now();
      const m = metricsRef.current;
      const currentVideo = videoRef.current;
      const activeDims =
        currentVideo && currentVideo.videoWidth
          ? computeScaledDimensions(
              currentVideo.videoWidth,
              currentVideo.videoHeight,
              m.activeMaxWidth
            )
          : latestDimsRef.current;

      setDiagnostics({
        cameraFps: measureWindowFps(m.cameraTimestamps, now),
        objectFps: measureWindowFps(m.objectTimestamps, now),
        faceFps: measureWindowFps(m.faceTimestamps, now),
        avgObjectLatencyMs: Math.round(m.avgObjectLatencyMs),
        avgFaceLatencyMs: Math.round(m.avgFaceLatencyMs),
        frameProcessingLatencyMs: Math.round(m.frameProcessingLatencyMs),
        droppedFrames: m.droppedFrames,
        objectBackend: m.objectBackend,
        faceBackend: m.faceBackend,
        objectWorkerStatus: m.objectWorkerStatus,
        objectModelState: m.objectModelState,
        faceModelState: m.faceModelState,
        activeResolution: activeDims,
        targetObjectIntervalMs: m.targetObjectIntervalMs,
        captureMethod: m.captureMethod,
      });
    }, DIAGNOSTICS_PUBLISH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(diagTimer);
      if (faceTimerHandle !== null) {
        window.clearTimeout(faceTimerHandle);
      }
      const currentVideo = videoRef.current as VideoWithRVFC | null;
      if (
        rvfcHandle !== null &&
        currentVideo?.cancelVideoFrameCallback
      ) {
        currentVideo.cancelVideoFrameCallback(rvfcHandle);
      }
      if (rafHandle !== null) {
        window.cancelAnimationFrame(rafHandle);
      }
    };
  }, [cameraStatus, isVisible, publishSummary, videoRef]);

  // Terminate worker cleanly on unmount.
  useEffect(() => {
    return () => {
      workerClientRef.current?.dispose();
      workerClientRef.current = null;
    };
  }, []);

  return {
    liveObjects,
    liveFaces,
    objectSummaryText,
    faceSummaryText,
    frameDimensions,
    objectModelError,
    faceModelError,
    diagnostics,
    isPausedBecauseHidden: !isVisible && cameraStatus === 'active',
  };
}
