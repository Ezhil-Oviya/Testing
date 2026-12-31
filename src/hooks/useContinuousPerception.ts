import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraStatus } from '../types/camera';
import type {
  AppMode,
  DetectedFace,
  DetectedObject,
  DetectionSummary,
  ExecutionBackend,
  ModelLoadState,
  PerceptionDiagnostics,
  WorkerStatus,
} from '../types/detection';
import type { DecryptedContactFaceProfile } from '../types/contact';
import type { FaceRecognitionMatch } from '../types/faceRecognition';
import {
  detectFacesForVideoFrame,
  loadVideoFaceDetectionModel,
} from '../services/faceDetectionService';
import { assessAndAlignFace } from '../services/faceQualityService';
import {
  DEFAULT_RECOGNITION_THRESHOLD,
  FaceRecognitionWorkerClient,
  matchFaceEmbedding,
} from '../services/faceRecognitionService';
import { ObjectDetectionWorkerClient } from '../services/objectDetectionService';

const INITIAL_MAX_WIDTH = 640;
const FALLBACK_MAX_WIDTH = 480;
const MIN_OBJECT_INTERVAL_MS = 100; // ~10 FPS ceiling
const INITIAL_OBJECT_INTERVAL_MS = 130; // ~7.7 FPS initial target
const MAX_OBJECT_INTERVAL_MS = 250; // ~4 FPS floor on slow mobile devices
const MIN_FACE_INTERVAL_MS = 250; // ~4 FPS ceiling (target 2-5 FPS)
const MAX_FACE_INTERVAL_MS = 500; // ~2 FPS floor
const NORMAL_RECOGNITION_INTERVAL_MS = 550; // ~1.8 FPS in Normal Mode
const WALK_RECOGNITION_INTERVAL_MS = 950; // Lower frequency in Walk Mode to prioritise obstacle tracking
const DIAGNOSTICS_PUBLISH_MS = 250;

const INITIAL_DIAGNOSTICS: PerceptionDiagnostics = {
  cameraFps: 0,
  objectFps: 0,
  faceFps: 0,
  faceRecognitionFps: 0,
  avgObjectLatencyMs: 0,
  avgFaceLatencyMs: 0,
  avgRecognitionLatencyMs: 0,
  frameProcessingLatencyMs: 0,
  droppedFrames: 0,
  objectBackend: 'unknown',
  faceBackend: 'unknown',
  recognitionBackend: 'unknown',
  objectWorkerStatus: 'idle',
  objectModelState: 'idle',
  faceModelState: 'idle',
  recognitionModelState: 'idle',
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
  activeMode: AppMode;
  registeredProfiles: DecryptedContactFaceProfile[];
  recognitionEnabled: boolean;
  recognitionThreshold?: number;
  pauseBackgroundRecognition?: boolean;
  onDetectionUpdate?: (summary: DetectionSummary) => void;
  onRecognitionMatch?: (match: FaceRecognitionMatch) => void;
  onMultiFaceRecognition?: (faces: DetectedFace[]) => void;
}

export function useContinuousPerception({
  videoRef,
  cameraStatus,
  activeMode,
  registeredProfiles,
  recognitionEnabled,
  recognitionThreshold = DEFAULT_RECOGNITION_THRESHOLD,
  pauseBackgroundRecognition = false,
  onDetectionUpdate,
  onRecognitionMatch,
  onMultiFaceRecognition,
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
  const [recognitionError, setRecognitionError] = useState<string | null>(null);
  const [lastRecognitionMatch, setLastRecognitionMatch] =
    useState<FaceRecognitionMatch | null>(null);
  const [diagnostics, setDiagnostics] =
    useState<PerceptionDiagnostics>(INITIAL_DIAGNOSTICS);
  const [isVisible, setIsVisible] = useState<boolean>(
    typeof document !== 'undefined'
      ? document.visibilityState === 'visible'
      : true
  );

  const onDetectionUpdateRef = useRef(onDetectionUpdate);
  onDetectionUpdateRef.current = onDetectionUpdate;
  const onRecognitionMatchRef = useRef(onRecognitionMatch);
  onRecognitionMatchRef.current = onRecognitionMatch;
  const onMultiFaceRecognitionRef = useRef(onMultiFaceRecognition);
  onMultiFaceRecognitionRef.current = onMultiFaceRecognition;

  const activeModeRef = useRef(activeMode);
  activeModeRef.current = activeMode;
  const profilesRef = useRef(registeredProfiles);
  profilesRef.current = registeredProfiles;
  const recognitionEnabledRef = useRef(recognitionEnabled);
  recognitionEnabledRef.current = recognitionEnabled;
  const thresholdRef = useRef(recognitionThreshold);
  thresholdRef.current = recognitionThreshold;
  const pauseRecogRef = useRef(pauseBackgroundRecognition);
  pauseRecogRef.current = pauseBackgroundRecognition;

  const latestObjectsRef = useRef<DetectedObject[]>([]);
  const latestFacesRef = useRef<DetectedFace[]>([]);
  const latestObjectSummaryRef = useRef<string>('');
  const latestFaceSummaryRef = useRef<string>('');
  const latestDimsRef = useRef<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });

  const metricsRef = useRef({
    cameraTimestamps: [] as number[],
    objectTimestamps: [] as number[],
    faceTimestamps: [] as number[],
    recognitionTimestamps: [] as number[],
    objectSampleCount: 0,
    avgObjectLatencyMs: 0,
    avgFaceLatencyMs: 0,
    avgRecognitionLatencyMs: 0,
    frameProcessingLatencyMs: 0,
    droppedFrames: 0,
    objectBackend: 'unknown' as ExecutionBackend,
    faceBackend: 'unknown' as ExecutionBackend,
    recognitionBackend: 'unknown' as ExecutionBackend,
    objectWorkerStatus: 'idle' as WorkerStatus,
    objectModelState: 'idle' as ModelLoadState,
    faceModelState: 'idle' as ModelLoadState,
    recognitionModelState: 'idle' as ModelLoadState,
    activeMaxWidth: INITIAL_MAX_WIDTH,
    targetObjectIntervalMs: INITIAL_OBJECT_INTERVAL_MS,
    targetFaceIntervalMs: MIN_FACE_INTERVAL_MS,
    captureMethod: 'idle' as 'rvfc' | 'raf' | 'idle',
  });

  const workerClientRef = useRef<ObjectDetectionWorkerClient | null>(null);
  const recognitionClientRef = useRef<FaceRecognitionWorkerClient | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceBusyRef = useRef(false);
  const bitmapPendingRef = useRef(false);
  const frameSeqRef = useRef(0);
  const lastRecognitionAtRef = useRef(0);
  const latestMatchBadgesRef = useRef<{
    matches: Array<{
      bboxCenterX: number;
      bboxCenterY: number;
      match: FaceRecognitionMatch;
    }>;
    at: number;
  } | null>(null);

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

  const ensureRecognitionWorker = useCallback((): FaceRecognitionWorkerClient => {
    if (!recognitionClientRef.current) {
      recognitionClientRef.current = new FaceRecognitionWorkerClient({
        onStatusChange: (modelState, backend, err) => {
          metricsRef.current.recognitionModelState = modelState;
          metricsRef.current.recognitionBackend = backend;
          if (err) {
            setRecognitionError(err);
          } else if (modelState === 'ready') {
            setRecognitionError(null);
          }
        },
      });
      recognitionClientRef.current.start();
    }
    return recognitionClientRef.current;
  }, []);

  // Warm up recognition worker automatically when registered profiles exist & camera is active.
  useEffect(() => {
    if (
      cameraStatus === 'active' &&
      recognitionEnabled &&
      registeredProfiles.length > 0
    ) {
      ensureRecognitionWorker();
    }
  }, [
    cameraStatus,
    ensureRecognitionWorker,
    recognitionEnabled,
    registeredProfiles.length,
  ]);

  useEffect(() => {
    const handleVisibility = () => {
      setIsVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    const shouldRun = cameraStatus === 'active' && isVisible;

    if (!shouldRun) {
      metricsRef.current.captureMethod = 'idle';
      if (cameraStatus !== 'active') {
        workerClientRef.current?.dispose();
        workerClientRef.current = null;
        recognitionClientRef.current?.dispose();
        recognitionClientRef.current = null;
        latestObjectsRef.current = [];
        latestFacesRef.current = [];
        latestObjectSummaryRef.current = '';
        latestFaceSummaryRef.current = '';
        latestMatchBadgesRef.current = null;
        setLiveObjects([]);
        setLiveFaces([]);
        setObjectSummaryText('');
        setFaceSummaryText('');
        setLastRecognitionMatch(null);
        metricsRef.current.objectWorkerStatus = 'terminated';
        metricsRef.current.objectModelState = 'idle';
        metricsRef.current.recognitionModelState = 'idle';
        metricsRef.current.cameraTimestamps = [];
        metricsRef.current.objectTimestamps = [];
        metricsRef.current.faceTimestamps = [];
        metricsRef.current.recognitionTimestamps = [];
        metricsRef.current.objectSampleCount = 0;
        metricsRef.current.avgObjectLatencyMs = 0;
        metricsRef.current.avgFaceLatencyMs = 0;
        metricsRef.current.avgRecognitionLatencyMs = 0;
        metricsRef.current.frameProcessingLatencyMs = 0;
        metricsRef.current.droppedFrames = 0;
        metricsRef.current.activeMaxWidth = INITIAL_MAX_WIDTH;
        metricsRef.current.targetObjectIntervalMs = INITIAL_OBJECT_INTERVAL_MS;
        setDiagnostics((prev) => ({
          ...prev,
          cameraFps: 0,
          objectFps: 0,
          faceFps: 0,
          faceRecognitionFps: 0,
          avgObjectLatencyMs: 0,
          avgFaceLatencyMs: 0,
          avgRecognitionLatencyMs: 0,
          frameProcessingLatencyMs: 0,
          droppedFrames: 0,
          activeResolution: { width: 640, height: 360 },
          captureMethod: 'idle',
          objectWorkerStatus: cameraStatus === 'idle' ? 'idle' : 'terminated',
          objectModelState: 'idle',
          recognitionModelState: 'idle',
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
          metricsRef.current.frameProcessingLatencyMs = Math.max(
            0,
            Date.now() - result.capturedAt
          );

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

    const maybeRunFaceRecognition = (
      faceCanvas: HTMLCanvasElement,
      width: number,
      height: number,
      faces: DetectedFace[]
    ) => {
      if (
        cancelled ||
        pauseRecogRef.current ||
        !recognitionEnabledRef.current ||
        faces.length === 0
      ) {
        return;
      }

      // In Walk Mode, yield recognition if object inference is running hot (>185 ms).
      if (
        activeModeRef.current === 'WALK' &&
        metricsRef.current.avgObjectLatencyMs > 185
      ) {
        return;
      }

      const client = recognitionClientRef.current;
      if (!client || client.isBusy()) return;
      if (client.getState().modelState !== 'ready') return;

      const minInterval =
        activeModeRef.current === 'WALK'
          ? WALK_RECOGNITION_INTERVAL_MS
          : NORMAL_RECOGNITION_INTERVAL_MS;
      const now = performance.now();
      if (now - lastRecognitionAtRef.current < minInterval) return;

      // Support multiple faces per frame (up to 4 largest faces) without stalling object detection.
      const candidateFaces = [...faces]
        .sort((a, b) => b.bbox.width * b.bbox.height - a.bbox.width * a.bbox.height)
        .slice(0, 4);

      const alignedPairs: Array<{
        face: DetectedFace;
        imageData: ImageData;
      }> = [];

      for (const f of candidateFaces) {
        const aligned = assessAndAlignFace(faceCanvas, width, height, f, false);
        if (aligned && aligned.quality.suitable) {
          alignedPairs.push({ face: f, imageData: aligned.imageData });
        }
      }

      if (alignedPairs.length === 0) {
        return;
      }

      lastRecognitionAtRef.current = now;
      void (async () => {
        try {
          const perFaceMatches: Array<{
            face: DetectedFace;
            bboxCenterX: number;
            bboxCenterY: number;
            match: FaceRecognitionMatch;
          }> = [];

          for (const item of alignedPairs) {
            if (cancelled) return;
            const res = await client.extractEmbedding(item.imageData);
            if (cancelled) return;

            metricsRef.current.recognitionTimestamps.push(performance.now());
            metricsRef.current.recognitionBackend = res.backend;
            const prev = metricsRef.current.avgRecognitionLatencyMs;
            metricsRef.current.avgRecognitionLatencyMs =
              prev === 0 ? res.inferenceMs : prev * 0.7 + res.inferenceMs * 0.3;

            const match = matchFaceEmbedding(
              res.embedding,
              profilesRef.current,
              thresholdRef.current
            );

            perFaceMatches.push({
              face: item.face,
              bboxCenterX: item.face.bbox.x + item.face.bbox.width / 2,
              bboxCenterY: item.face.bbox.y + item.face.bbox.height / 2,
              match,
            });
          }

          if (cancelled || perFaceMatches.length === 0) return;

          latestMatchBadgesRef.current = {
            matches: perFaceMatches.map((m) => ({
              bboxCenterX: m.bboxCenterX,
              bboxCenterY: m.bboxCenterY,
              match: m.match,
            })),
            at: Date.now(),
          };

          const primary = perFaceMatches[0].match;
          setLastRecognitionMatch(primary);
          onRecognitionMatchRef.current?.(primary);

          const annotatedForCallback: DetectedFace[] = faces.map((f) => {
            const cx = f.bbox.x + f.bbox.width / 2;
            const cy = f.bbox.y + f.bbox.height / 2;
            const hit = perFaceMatches.find(
              (m) => Math.hypot(m.bboxCenterX - cx, m.bboxCenterY - cy) < Math.max(40, width * 0.12)
            );
            return hit
              ? {
                  ...f,
                  matchStatus: hit.match.status,
                  matchedName: hit.match.name,
                  contactId: hit.match.contactId,
                  relationship: hit.match.relationship,
                  similarity: hit.match.similarity,
                }
              : {
                  ...f,
                  matchStatus: 'unknown',
                };
          });

          onMultiFaceRecognitionRef.current?.(annotatedForCallback);
        } catch (err) {
          if (!cancelled) {
            setRecognitionError(
              err instanceof Error ? err.message : 'Face recognition error.'
            );
          }
        }
      })();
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

            // Attach fresh recognition matches (<2.8s) onto all matched faces in frame.
            const badgeBatch = latestMatchBadgesRef.current;
            const annotatedFaces: DetectedFace[] =
              res.faces.length > 0 &&
              badgeBatch &&
              Date.now() - badgeBatch.at < 2800
                ? res.faces.map((f) => {
                    const cx = f.bbox.x + f.bbox.width / 2;
                    const cy = f.bbox.y + f.bbox.height / 2;
                    const hit = badgeBatch.matches.find(
                      (m) =>
                        Math.hypot(m.bboxCenterX - cx, m.bboxCenterY - cy) <
                        Math.max(40, width * 0.14)
                    );
                    if (!hit) return f;
                    return {
                      ...f,
                      matchStatus: hit.match.status,
                      matchedName: hit.match.name,
                      contactId: hit.match.contactId,
                      relationship: hit.match.relationship,
                      similarity: hit.match.similarity,
                    };
                  })
                : res.faces;

            if (res.faces.length === 0) {
              latestMatchBadgesRef.current = null;
            }

            latestFacesRef.current = annotatedFaces;
            latestFaceSummaryRef.current = res.summaryText;
            setLiveFaces(annotatedFaces);
            setFaceSummaryText(res.summaryText);
            publishSummary();

            maybeRunFaceRecognition(faceCanvas, width, height, res.faces);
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
        faceRecognitionFps: measureWindowFps(m.recognitionTimestamps, now),
        avgObjectLatencyMs: Math.round(m.avgObjectLatencyMs),
        avgFaceLatencyMs: Math.round(m.avgFaceLatencyMs),
        avgRecognitionLatencyMs: Math.round(m.avgRecognitionLatencyMs),
        frameProcessingLatencyMs: Math.round(m.frameProcessingLatencyMs),
        droppedFrames: m.droppedFrames,
        objectBackend: m.objectBackend,
        faceBackend: m.faceBackend,
        recognitionBackend: m.recognitionBackend,
        objectWorkerStatus: m.objectWorkerStatus,
        objectModelState: m.objectModelState,
        faceModelState: m.faceModelState,
        recognitionModelState: m.recognitionModelState,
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
      if (rvfcHandle !== null && currentVideo?.cancelVideoFrameCallback) {
        currentVideo.cancelVideoFrameCallback(rvfcHandle);
      }
      if (rafHandle !== null) {
        window.cancelAnimationFrame(rafHandle);
      }
    };
  }, [cameraStatus, isVisible, publishSummary, videoRef]);

  useEffect(() => {
    return () => {
      workerClientRef.current?.dispose();
      workerClientRef.current = null;
      recognitionClientRef.current?.dispose();
      recognitionClientRef.current = null;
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
    recognitionError,
    lastRecognitionMatch,
    diagnostics,
    ensureRecognitionWorker,
    isPausedBecauseHidden: !isVisible && cameraStatus === 'active',
  };
}
