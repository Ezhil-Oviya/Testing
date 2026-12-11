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

export interface DetectionSummary {
  objects: DetectedObject[];
  faces: DetectedFace[];
  objectSummaryText: string;
  faceSummaryText: string;
  analysedAt: number;
}
