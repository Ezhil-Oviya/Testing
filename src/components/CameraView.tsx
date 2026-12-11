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
        const stroke = obj.lowConfidence ? '#FBBF24' : '#38BDF8';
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
              fill="#0B1220"
              fillOpacity={0.85}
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

      {faces.map((face, idx) => {
        const labelY = Math.max(22, face.bbox.y - 6);
        const pct =
          face.score !== null ? ` ${Math.round(face.score * 100)}%` : '';
        const identity =
          face.matchStatus === 'recognized' && face.matchedName
            ? `${face.matchedName} (${Math.round((face.similarity ?? 0) * 100)}%)`
            : face.matchStatus === 'uncertain'
            ? `Uncertain (${Math.round((face.similarity ?? 0) * 100)}%)`
            : `Face ${idx + 1}${pct}`;
        const stroke =
          face.matchStatus === 'recognized' ? '#34D399' : '#FACC15';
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
              fill="#0B1220"
              fillOpacity={0.85}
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
          classes: 'bg-emerald-950 text-emerald-200 border-emerald-400',
          dot: 'bg-emerald-400 animate-pulse',
        };
      case 'requesting':
        return {
          label: 'Requesting Camera Permission…',
          classes: 'bg-amber-950 text-amber-200 border-amber-400',
          dot: 'bg-amber-400 animate-pulse',
        };
      case 'denied':
        return {
          label: 'Camera Permission Denied',
          classes: 'bg-rose-950 text-rose-200 border-rose-400',
          dot: 'bg-rose-400',
        };
      case 'unavailable':
        return {
          label: 'Camera Unavailable',
          classes: 'bg-rose-950 text-rose-200 border-rose-400',
          dot: 'bg-rose-400',
        };
      case 'error':
        return {
          label: 'Camera Error',
          classes: 'bg-rose-950 text-rose-200 border-rose-400',
          dot: 'bg-rose-400',
        };
      default:
        return {
          label: 'Camera Off',
          classes: 'bg-slate-800 text-slate-200 border-slate-500',
          dot: 'bg-slate-400',
        };
    }
  })();

  return (
    <section
      aria-labelledby="camera-section-heading"
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="camera-section-heading"
          className="text-xl font-bold tracking-tight text-white"
        >
          Camera View
        </h2>

        <div
          className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-1.5 text-sm font-bold ${statusBadge.classes}`}
          role="status"
          aria-live="polite"
        >
          <span
            className={`h-2.5 w-2.5 rounded-full ${statusBadge.dot}`}
            aria-hidden="true"
          />
          <span>{statusBadge.label}</span>
        </div>
      </div>

      {/* Live Video / Captured Frame Viewport with Unified Bounding-Box Overlay */}
      <div className="relative mb-4 overflow-hidden rounded-xl border-2 border-slate-700 bg-black">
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
            className="block max-h-[420px] w-full bg-black object-contain"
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
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 px-4 py-8 text-center text-slate-200">
            <CameraOff className="h-12 w-12 text-amber-300" aria-hidden="true" />
            <p className="max-w-sm text-base font-medium">
              Camera is currently off. Activate <strong>Start Camera</strong> to
              begin continuous local object and face perception.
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
            className={`flex-1 rounded-xl border-2 px-4 py-2.5 text-base font-bold transition ${
              viewMode === 'live'
                ? 'border-yellow-400 bg-yellow-400 text-slate-950'
                : 'border-slate-500 bg-slate-800 text-white hover:border-yellow-300'
            }`}
          >
            Live Feed ({liveObjects.length} obj, {liveFaces.length} face
            {liveFaces.length === 1 ? '' : 's'})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('captured')}
            aria-pressed={viewMode === 'captured'}
            className={`flex-1 rounded-xl border-2 px-4 py-2.5 text-base font-bold transition ${
              viewMode === 'captured'
                ? 'border-yellow-400 bg-yellow-400 text-slate-950'
                : 'border-slate-500 bg-slate-800 text-white hover:border-yellow-300'
            }`}
          >
            Analysed Snapshot
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-xl border-2 border-rose-400 bg-rose-950/90 p-3.5 text-base font-medium text-rose-100"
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
            className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-xl bg-yellow-400 px-5 py-3.5 text-lg font-extrabold text-slate-950 shadow hover:bg-yellow-300 disabled:opacity-60"
          >
            <Camera className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>{status === 'requesting' ? 'Starting Camera…' : 'Start Camera'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopCamera}
            className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-xl border-2 border-rose-400 bg-rose-900 px-5 py-3.5 text-lg font-extrabold text-white hover:bg-rose-800"
          >
            <CameraOff className="h-6 w-6 shrink-0" aria-hidden="true" />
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
          className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-xl bg-sky-400 px-5 py-3.5 text-lg font-extrabold text-slate-950 shadow hover:bg-sky-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
        >
          {isAnalysing ? (
            <Sparkles className="h-6 w-6 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Eye className="h-6 w-6 shrink-0" aria-hidden="true" />
          )}
          <span>{isAnalysing ? 'Analysing Scene…' : 'Capture & Analyse'}</span>
        </button>

        <button
          type="button"
          onClick={onSwitchCamera}
          className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl border-2 border-slate-400 bg-slate-800 px-4 py-3 text-base font-bold text-white hover:border-yellow-300 hover:bg-slate-700"
        >
          <RefreshCw className="h-5 w-5 shrink-0" aria-hidden="true" />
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
            className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl border-2 border-slate-500 bg-slate-800 px-4 py-3 text-base font-bold text-slate-100 hover:border-rose-400 hover:bg-slate-700"
          >
            <Trash2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Clear Snapshot</span>
          </button>
        )}
      </div>

      {/* Walk Mode Control & Directional Awareness Status */}
      <div
        className={`mt-4 rounded-xl border-2 p-3.5 ${
          activeMode === 'WALK'
            ? 'border-yellow-400 bg-yellow-950/30'
            : 'border-slate-700 bg-slate-950/90'
        }`}
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-2 text-base font-bold text-white">
            <Footprints className="h-5 w-5 text-yellow-400" aria-hidden="true" />
            <span>Walk Mode (Continuous Obstacle Awareness)</span>
          </h3>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold uppercase ${
              activeMode === 'WALK'
                ? 'border-yellow-400 bg-yellow-400 text-slate-950'
                : 'border-slate-600 bg-slate-800 text-slate-300'
            }`}
          >
            {activeMode === 'WALK' ? 'WALK MODE' : 'NORMAL MODE'}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleWalkMode}
          aria-pressed={activeMode === 'WALK'}
          className={`mb-3 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-lg font-extrabold transition ${
            activeMode === 'WALK'
              ? 'border-2 border-rose-400 bg-rose-900 text-white hover:bg-rose-800'
              : 'bg-yellow-400 text-slate-950 hover:bg-yellow-300'
          }`}
        >
          <Footprints className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>
            {activeMode === 'WALK'
              ? 'Stop Walk Mode (Switch to Normal)'
              : 'Start Walk Mode'}
          </span>
        </button>

        {activeMode === 'WALK' ? (
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-yellow-100">
              {lastWalkAlert
                ? `Latest alert: ${lastWalkAlert}`
                : 'Tracking visible obstacles across Left, Centre, and Right regions…'}
            </p>
            {walkTracks.length > 0 && (
              <p className="text-xs text-slate-200">
                Tracked obstacles ({walkTracks.length}):{' '}
                {walkTracks
                  .slice(0, 4)
                  .map((t) => `${t.label} (${t.region}, ${t.status})`)
                  .join(' • ')}
              </p>
            )}
            <div className="flex items-start gap-2 rounded-lg border border-amber-400/50 bg-slate-950/80 p-2.5 text-xs text-amber-100">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <p>
                Experimental walking awareness prototype only. Always continue
                using your white cane, guide dog, or established mobility aids.
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-300">
            Say &ldquo;Start walk mode&rdquo;, &ldquo;Enable walking assistance&rdquo;,
            or &ldquo;I am going for a walk&rdquo; to activate hands-free obstacle
            alerts.
          </p>
        )}
      </div>

      {/* Baseline Spoken Obstacle Alerts Toggle (Normal Mode) */}
      <div className="mt-4 rounded-xl border-2 border-slate-700 bg-slate-950/90 p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-white">
            Normal Mode Spoken Alerts
          </h3>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-bold uppercase ${
              spokenAlertsEnabled && isCameraActive
                ? 'border-emerald-400 bg-emerald-950 text-emerald-200'
                : 'border-slate-600 bg-slate-800 text-slate-300'
            }`}
          >
            {spokenAlertsEnabled && isCameraActive ? 'Active' : 'Muted'}
          </span>
        </div>

        <p className="mb-3 text-sm text-slate-300">
          Continuous visual perception always runs while the camera is active.
          Turn this on to speak brief obstacle notices when new items appear
          (without interrupting speech).
        </p>

        <button
          type="button"
          onClick={onToggleSpokenAlerts}
          disabled={!isCameraActive}
          aria-pressed={spokenAlertsEnabled}
          className={`inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-base font-extrabold transition disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${
            spokenAlertsEnabled
              ? 'border-2 border-rose-400 bg-rose-900 text-white hover:bg-rose-800'
              : 'border-2 border-emerald-400 bg-emerald-950 text-emerald-100 hover:bg-emerald-900'
          }`}
        >
          {spokenAlertsEnabled ? (
            <BellOff className="h-5 w-5 shrink-0" aria-hidden="true" />
          ) : (
            <Bell className="h-5 w-5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {spokenAlertsEnabled
              ? 'Mute Spoken Alerts'
              : 'Enable Spoken Alerts'}
          </span>
        </button>
      </div>

      {capturedFrame && (
        <p className="mt-3 text-sm text-slate-300">
          On-demand snapshot in memory only (
          {Math.round(capturedFrame.byteSize / 1024)} KB, {capturedFrame.width}×
          {capturedFrame.height}). Not saved to disk.
        </p>
      )}
    </section>
  );
};
