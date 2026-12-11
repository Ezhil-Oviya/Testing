export type CameraFacingMode = 'environment' | 'user';

export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'denied'
  | 'unavailable'
  | 'error';

export interface CapturedFrame {
  id: string;
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  byteSize: number;
  capturedAt: number;
}
