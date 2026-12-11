export type HorizontalPosition = 'on the left' | 'near the centre' | 'on the right';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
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
}

export type ModelLoadState = 'idle' | 'loading' | 'ready' | 'error';

export type ExecutionBackend =
  | 'webgpu'
  | 'wasm'
  | 'webgl'
  | 'cpu'
  | 'mediapipe-video'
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
  avgObjectLatencyMs: number;
  avgFaceLatencyMs: number;
  frameProcessingLatencyMs: number;
  droppedFrames: number;
  objectBackend: ExecutionBackend;
  faceBackend: ExecutionBackend;
  objectWorkerStatus: WorkerStatus;
  objectModelState: ModelLoadState;
  faceModelState: ModelLoadState;
  activeResolution: { width: number; height: number };
  targetObjectIntervalMs: number;
  captureMethod: 'rvfc' | 'raf' | 'idle';
}
