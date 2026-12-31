export type HorizontalPosition = 'on the left' | 'near the centre' | 'on the right';

export type WalkRegion = 'left' | 'centre' | 'right';

export type AppMode = 'NORMAL' | 'WALK';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FaceKeypoint {
  x: number;
  y: number;
}

export interface DetectedObject {
  id: string;
  label: string;
  score: number;
  bbox: BoundingBox;
  position: HorizontalPosition;
  lowConfidence: boolean;
}

export interface DetectedFace {
  id: string;
  score: number | null;
  bbox: BoundingBox;
  position: HorizontalPosition;
  keypoints?: FaceKeypoint[];
  matchStatus?: 'recognized' | 'uncertain' | 'unknown' | 'skipped';
  matchedName?: string;
  contactId?: string;
  relationship?: string;
  similarity?: number;
}

export interface TrackedObstacle {
  trackId: string;
  label: string;
  region: WalkRegion;
  bbox: BoundingBox;
  confidence: number;
  status: 'new' | 'moved' | 'stable';
  firstSeenAt: number;
  lastSeenAt: number;
  missedFrames: number;
  seenCount: number;
  areaRatioChange: number;
}

export type ModelLoadState = 'idle' | 'loading' | 'ready' | 'error';

export type ExecutionBackend =
  | 'webgpu'
  | 'wasm'
  | 'webgl'
  | 'cpu'
  | 'mediapipe-video'
  | 'ort-wasm'
  | 'ort-webgpu'
  | 'unknown';

export type WorkerStatus =
  | 'idle'
  | 'initializing'
  | 'ready'
  | 'error'
  | 'terminated';

export interface DetectionSummary {
  objects: DetectedObject[];
  faces: DetectedFace[];
  objectSummaryText: string;
  faceSummaryText: string;
  analysedAt: number;
  frameWidth?: number;
  frameHeight?: number;
}

export interface PerceptionDiagnostics {
  cameraFps: number;
  objectFps: number;
  faceFps: number;
  faceRecognitionFps: number;
  avgObjectLatencyMs: number;
  avgFaceLatencyMs: number;
  avgRecognitionLatencyMs: number;
  frameProcessingLatencyMs: number;
  droppedFrames: number;
  objectBackend: ExecutionBackend;
  faceBackend: ExecutionBackend;
  recognitionBackend: ExecutionBackend;
  objectWorkerStatus: WorkerStatus;
  objectModelState: ModelLoadState;
  faceModelState: ModelLoadState;
  recognitionModelState: ModelLoadState;
  activeResolution: { width: number; height: number };
  targetObjectIntervalMs: number;
  captureMethod: 'rvfc' | 'raf' | 'idle';
}
