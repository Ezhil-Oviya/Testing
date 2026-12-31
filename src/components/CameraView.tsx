import React, { useState } from 'react';
import {
  Bell,
  BellOff,
  Camera,
  CameraOff,
  Eye,
  Footprints,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CameraFacingMode,
  CameraStatus,
  CapturedFrame,
} from '../types/camera';
import type {
  AppMode,
  DetectedFace,
  DetectedObject,
  TrackedObstacle,
} from '../types/detection';

interface BoundingBoxOverlayProps {
  width: number;
  height: number;
  objects: DetectedObject[];
  faces: DetectedFace[];
}

const BoundingBoxOverlay: React.FC<BoundingBoxOverlayProps> = ({
  width,
  height,
  objects,
  faces,
}) => {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  return (
    <svg
      viewBox={`0 0 ${safeW} ${safeH}`}
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      {objects.map((obj) => {
        const stroke = obj.lowConfidence ? '#D6C6B0' : '#E9E0D2';
        const labelY = Math.max(22, obj.bbox.y - 6);
        const text = `${obj.label} ${Math.round(obj.score * 100)}%`;
        return (
          <g key={obj.id}>
            <rect
              x={obj.bbox.x}
              y={obj.bbox.y}
              width={obj.bbox.width}
              height={obj.bbox.height}
              fill="none"
              stroke={stroke}
              strokeWidth={Math.max(2.5, safeW * 0.005)}
              strokeDasharray={obj.lowConfidence ? '8 5' : undefined}
            />
            <rect
              x={obj.bbox.x}
              y={Math.max(0, labelY - 20)}
              width={Math.max(88, text.length * 9.5)}
              height={22}
              fill="#252322"
              fillOpacity={0.92}
            />
            <text
              x={obj.bbox.x + 5}
              y={Math.max(15, labelY - 4)}
              fill={stroke}
              fontSize={Math.max(13, safeW * 0.024)}
              fontWeight="700"
            >
              {text}
            </text>
          </g>
        );
      })}

      {faces.map((face) => {
        const labelY = Math.max(22, face.bbox.y - 6);
        const pct =
          face.score !== null ? ` ${Math.round(face.score * 100)}%` : '';
        const nameWithRel =
          face.matchedName && face.relationship
            ? `${face.relationship} ${face.matchedName}`
            : face.matchedName;
        const identity =
          face.matchStatus === 'recognized' && nameWithRel
            ? `${nameWithRel} (${Math.round((face.similarity ?? 0) * 100)}%)`
            : face.matchStatus === 'uncertain'
            ? `Uncertain (${Math.round((face.similarity ?? 0) * 100)}%)`
            : `Unknown${pct}`;
        const stroke =
          face.matchStatus === 'recognized' ? '#F4EDE2' : '#E9E0D2';
        const pillFill =
          face.matchStatus === 'recognized' ? '#4B2E24' : '#252322';
        return (
          <g key={face.id}>
            <rect
              x={face.bbox.x}
              y={face.bbox.y}
              width={face.bbox.width}
              height={face.bbox.height}
              fill="none"
              stroke={stroke}
              strokeWidth={Math.max(2.5, safeW * 0.005)}
            />
            <rect
              x={face.bbox.x}
              y={Math.max(0, labelY - 20)}
              width={Math.max(84, identity.length * 9.5)}
              height={22}
              fill={pillFill}
              fillOpacity={0.92}
            />
            <text
              x={face.bbox.x + 5}
              y={Math.max(15, labelY - 4)}
              fill={stroke}
              fontSize={Math.max(13, safeW * 0.024)}
              fontWeight="700"
            >
              {identity}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

interface CameraViewProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  facingMode: CameraFacingMode;
  activeMode: AppMode;
  error: string | null;
  capturedFrame: CapturedFrame | null;
  liveObjects: DetectedObject[];
  liveFaces: DetectedFace[];
  liveDimensions: { width: number; height: number };
  walkTracks: TrackedObstacle[];
  lastWalkAlert: string | null;
  capturedObjects: DetectedObject[];
  capturedFaces: DetectedFace[];
  isAnalysing: boolean;
  spokenAlertsEnabled: boolean;
  objectFps: number;
  onStartCamera: () => void;
  onStopCamera: () => void;
  onSwitchCamera: () => void;
  onCaptureAndAnalyse: () => void;
  onClearFrame: () => void;
  onToggleSpokenAlerts: () => void;
  onToggleWalkMode: () => void;
}

export const CameraView: React.FC<CameraViewProps> = ({
  videoRef,
  status,
  facingMode,
  activeMode,
  error,
  capturedFrame,
  liveObjects,
  liveFaces,
  liveDimensions,
  walkTracks,
  lastWalkAlert,
  capturedObjects,
  capturedFaces,
  isAnalysing,
  spokenAlertsEnabled,
  objectFps,
  onStartCamera,
  onStopCamera,
  onSwitchCamera,
  onCaptureAndAnalyse,
  onClearFrame,
  onToggleSpokenAlerts,
  onToggleWalkMode,
}) => {
  const [viewMode, setViewMode] = useState<'live' | 'captured'>('live');

  const isCameraActive = status === 'active';
  const showCaptured =
    Boolean(capturedFrame) && (viewMode === 'captured' || !isCameraActive);

  const statusBadge = (() => {
    switch (status) {
      case 'active':
        return {
          label: `Live (${facingMode === 'environment' ? 'Rear' : 'Front'}) • ${objectFps.toFixed(1)} FPS`,
          classes: 'bg-[#4B2E24] text-white border-[#4B2E24]',
          dot: 'bg-white animate-pulse',
        };
      case 'requesting':
        return {
          label: 'Requesting camera access…',
          classes: 'bg-[#E9E0D2] text-[#252322] border-[#4B2E24]/40',
          dot: 'bg-[#4B2E24] animate-pulse',
        };
      case 'denied':
        return {
          label: 'Camera permission denied',
          classes: 'bg-[#362019] text-white border-[#362019]',
          dot: 'bg-white',
        };
      case 'unavailable':
        return {
          label: 'Camera unavailable',
          classes: 'bg-[#362019] text-white border-[#362019]',
          dot: 'bg-white',
        };
      case 'error':
        return {
          label: 'Camera error',
          classes: 'bg-[#362019] text-white border-[#362019]',
          dot: 'bg-white',
        };
      default:
        return {
          label: 'Camera off',
          classes: 'bg-[#FAF7F2] text-[#5C5753] border-[#E3DBD0]',
          dot: 'bg-[#4B2E24]',
        };
    }
  })();

  return (
    <section
      aria-labelledby="camera-section-heading"
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="camera-section-heading"
          className="text-xl font-bold tracking-tight text-[#252322]"
        >
          Camera View
        </h2>

        <div
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium ${statusBadge.classes}`}
          role="status"
          aria-live="polite"
        >
          <span
            className={`h-2 w-2 rounded-full ${statusBadge.dot}`}
            aria-hidden="true"
          />
          <span>{statusBadge.label}</span>
        </div>
      </div>

      {/* Live Video / Captured Frame Viewport with Unified Bounding-Box Overlay */}
      <div className="relative mb-4 overflow-hidden rounded-xl border border-[#E3DBD0] bg-[#1F1D1C]">
        <div
          className={`relative w-full ${
            isCameraActive && !showCaptured ? 'block' : 'hidden'
          }`}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            aria-label="Live camera preview"
            className="block max-h-[420px] w-full bg-[#1F1D1C] object-contain"
          />
          <BoundingBoxOverlay
            width={liveDimensions.width}
            height={liveDimensions.height}
            objects={liveObjects}
            faces={liveFaces}
          />
        </div>

        {showCaptured && capturedFrame && (
          <div className="relative w-full">
            <img
              src={capturedFrame.dataUrl}
              alt={`Captured scene frame (${capturedFrame.width} by ${capturedFrame.height} pixels)`}
              className="block w-full object-contain"
            />
            <BoundingBoxOverlay
              width={capturedFrame.width}
              height={capturedFrame.height}
              objects={capturedObjects}
              faces={capturedFaces}
            />
          </div>
        )}

        {!isCameraActive && !showCaptured && (
          <div className="flex min-h-[210px] flex-col items-center justify-center gap-3 px-4 py-8 text-center text-[#FAF7F2]">
            <CameraOff className="h-11 w-11 text-[#E9E0D2]" aria-hidden="true" />
            <p className="max-w-sm text-base font-normal leading-relaxed text-[#E9E0D2]">
              Camera is off. Select <strong className="font-semibold text-white">Start Camera</strong> to
              begin continuous local object and face detection.
            </p>
          </div>
        )}
      </div>

      {/* Live vs Analysed Snapshot Switcher */}
      {isCameraActive && capturedFrame && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setViewMode('live')}
            aria-pressed={viewMode === 'live'}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
              viewMode === 'live'
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                : 'border-[#D8CFC4] bg-[#FAF7F2] text-[#252322] hover:border-[#4B2E24]'
            }`}
          >
            Live feed ({liveObjects.length} obj, {liveFaces.length} face
            {liveFaces.length === 1 ? '' : 's'})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('captured')}
            aria-pressed={viewMode === 'captured'}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
              viewMode === 'captured'
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                : 'border-[#D8CFC4] bg-[#FAF7F2] text-[#252322] hover:border-[#4B2E24]'
            }`}
          >
            Analysed snapshot
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-[#4B2E24] bg-[#362019] p-3.5 text-base font-medium text-white"
        >
          {error}
        </div>
      )}

      {/* Primary Camera Controls */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!isCameraActive ? (
          <button
            type="button"
            onClick={onStartCamera}
            disabled={status === 'requesting'}
            className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-xl bg-[#4B2E24] px-5 py-3.5 text-base font-semibold text-white shadow-sm hover:bg-[#5E3B2E] disabled:opacity-60"
          >
            <Camera className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{status === 'requesting' ? 'Starting camera…' : 'Start Camera'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopCamera}
            className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-xl border border-[#252322] bg-[#362019] px-5 py-3.5 text-base font-semibold text-white hover:bg-[#4B2E24]"
          >
            <CameraOff className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Stop Camera</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setViewMode('live');
            onCaptureAndAnalyse();
          }}
          disabled={!isCameraActive || isAnalysing}
          className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-xl bg-[#252322] px-5 py-3.5 text-base font-semibold text-white shadow-sm hover:bg-[#3A3735] disabled:cursor-not-allowed disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
        >
          {isAnalysing ? (
            <Sparkles className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Eye className="h-5 w-5 shrink-0" aria-hidden="true" />
          )}
          <span>{isAnalysing ? 'Analysing scene…' : 'Capture & Analyse'}</span>
        </button>

        <button
          type="button"
          onClick={onSwitchCamera}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#D8CFC4] bg-white px-4 py-2.5 text-sm font-semibold text-[#252322] hover:border-[#4B2E24] hover:bg-[#FAF7F2]"
        >
          <RefreshCw className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
          <span>
            Switch to {facingMode === 'environment' ? 'Front' : 'Rear'} Camera
          </span>
        </button>

        {capturedFrame && (
          <button
            type="button"
            onClick={() => {
              setViewMode('live');
              onClearFrame();
            }}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#D8CFC4] bg-white px-4 py-2.5 text-sm font-semibold text-[#252322] hover:border-[#4B2E24] hover:bg-[#FAF7F2]"
          >
            <Trash2 className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
            <span>Clear Snapshot</span>
          </button>
        )}
      </div>

      {/* Walk Mode Control & Directional Awareness Status */}
      <div
        className={`mt-4 rounded-xl border p-4 transition-colors ${
          activeMode === 'WALK'
            ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
            : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#252322]'
        }`}
      >
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3
            className={`inline-flex items-center gap-2 text-base font-semibold ${
              activeMode === 'WALK' ? 'text-white' : 'text-[#252322]'
            }`}
          >
            <Footprints
              className={`h-5 w-5 ${
                activeMode === 'WALK' ? 'text-[#E9E0D2]' : 'text-[#4B2E24]'
              }`}
              aria-hidden="true"
            />
            <span>Walk Mode (Obstacle Awareness)</span>
          </h3>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              activeMode === 'WALK'
                ? 'border-white bg-white text-[#252322]'
                : 'border-[#E3DBD0] bg-white text-[#4B2E24]'
            }`}
          >
            {activeMode === 'WALK' ? 'Walk mode on' : 'Normal mode'}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleWalkMode}
          aria-pressed={activeMode === 'WALK'}
          className={`mb-3 inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-base font-semibold transition ${
            activeMode === 'WALK'
              ? 'bg-white text-[#252322] hover:bg-[#FAF7F2]'
              : 'bg-[#4B2E24] text-white hover:bg-[#5E3B2E]'
          }`}
        >
          <Footprints className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>
            {activeMode === 'WALK'
              ? 'Stop Walk Mode'
              : 'Start Walk Mode'}
          </span>
        </button>

        {activeMode === 'WALK' ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium text-white">
              {lastWalkAlert
                ? `Latest alert: ${lastWalkAlert}`
                : 'Tracking visible obstacles across Left, Centre, and Right regions…'}
            </p>
            {walkTracks.length > 0 && (
              <p className="text-xs text-[#E9E0D2]">
                Tracked obstacles ({walkTracks.length}):{' '}
                {walkTracks
                  .slice(0, 4)
                  .map((t) => `${t.label} (${t.region}, ${t.status})`)
                  .join(' • ')}
              </p>
            )}
            <div className="flex items-start gap-2 rounded-lg border border-white/25 bg-[#252322]/40 p-2.5 text-xs text-white">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#E9E0D2]" aria-hidden="true" />
              <p>
                Experimental walking awareness prototype only. Always continue
                using your white cane, guide dog, or established mobility aids.
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm leading-relaxed text-[#5C5753]">
            Say &ldquo;Start walk mode&rdquo;, &ldquo;Enable walking assistance&rdquo;,
            or &ldquo;I am going for a walk&rdquo; for hands-free obstacle alerts.
          </p>
        )}
      </div>

      {/* Baseline Spoken Obstacle Alerts Toggle (Normal Mode) */}
      <div className="mt-4 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#252322]">
            Normal Mode Spoken Alerts
          </h3>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              spokenAlertsEnabled && isCameraActive
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                : 'border-[#E3DBD0] bg-white text-[#5C5753]'
            }`}
          >
            {spokenAlertsEnabled && isCameraActive ? 'Active' : 'Muted'}
          </span>
        </div>

        <p className="mb-3 text-sm leading-relaxed text-[#5C5753]">
          Continuous detection runs while the camera is active. Enable this to speak
          brief notices when new objects appear without interrupting active speech.
        </p>

        <button
          type="button"
          onClick={onToggleSpokenAlerts}
          disabled={!isCameraActive}
          aria-pressed={spokenAlertsEnabled}
          className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:border-[#E3DBD0] disabled:bg-[#F2ECE3] disabled:text-[#78716C] ${
            spokenAlertsEnabled
              ? 'border border-[#252322] bg-[#362019] text-white hover:bg-[#4B2E24]'
              : 'border border-[#D8CFC4] bg-white text-[#252322] hover:border-[#4B2E24]'
          }`}
        >
          {spokenAlertsEnabled ? (
            <BellOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Bell className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
          )}
          <span>
            {spokenAlertsEnabled
              ? 'Mute Spoken Alerts'
              : 'Enable Spoken Alerts'}
          </span>
        </button>
      </div>

      {capturedFrame && (
        <p className="mt-3 text-sm text-[#5C5753]">
          On-demand snapshot in memory only (
          {Math.round(capturedFrame.byteSize / 1024)} KB, {capturedFrame.width}×
          {capturedFrame.height}). Not saved to disk.
        </p>
      )}
    </section>
  );
};
