import React, { useState } from 'react';
import {
  Bell,
  BellOff,
  Camera,
  CameraOff,
  Eye,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CameraFacingMode,
  CameraStatus,
  CapturedFrame,
} from '../types/camera';
import type { DetectedFace, DetectedObject } from '../types/detection';

interface CameraViewProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  facingMode: CameraFacingMode;
  error: string | null;
  capturedFrame: CapturedFrame | null;
  detectedObjects: DetectedObject[];
  detectedFaces: DetectedFace[];
  isAnalysing: boolean;
  continuousEnabled: boolean;
  continuousIntervalSec: number;
  continuousCloudEnabled: boolean;
  onStartCamera: () => void;
  onStopCamera: () => void;
  onSwitchCamera: () => void;
  onCaptureAndAnalyse: () => void;
  onClearFrame: () => void;
  onToggleContinuous: () => void;
  onChangeContinuousInterval: (seconds: number) => void;
  onToggleContinuousCloud: (enabled: boolean) => void;
}

export const CameraView: React.FC<CameraViewProps> = ({
  videoRef,
  status,
  facingMode,
  error,
  capturedFrame,
  detectedObjects,
  detectedFaces,
  isAnalysing,
  continuousEnabled,
  continuousIntervalSec,
  continuousCloudEnabled,
  onStartCamera,
  onStopCamera,
  onSwitchCamera,
  onCaptureAndAnalyse,
  onClearFrame,
  onToggleContinuous,
  onChangeContinuousInterval,
  onToggleContinuousCloud,
}) => {
  const [viewMode, setViewMode] = useState<'live' | 'captured'>('live');

  const isCameraActive = status === 'active';
  const showCaptured =
    Boolean(capturedFrame) && (viewMode === 'captured' || !isCameraActive);

  const statusBadge = (() => {
    switch (status) {
      case 'active':
        return {
          label: `Camera On (${facingMode === 'environment' ? 'Rear' : 'Front'})`,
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

      {/* Live Video / Captured Frame Viewport */}
      <div className="relative mb-4 overflow-hidden rounded-xl border-2 border-slate-700 bg-black">
        {/* Live Video Element (hidden visually when inspecting captured snapshot, kept mounted while active) */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Live camera preview"
          className={`w-full bg-black object-cover ${
            isCameraActive && !showCaptured ? 'block min-h-[240px]' : 'hidden'
          }`}
        />

        {/* Captured Snapshot + SVG Bounding Boxes */}
        {showCaptured && capturedFrame && (
          <div className="relative w-full">
            <img
              src={capturedFrame.dataUrl}
              alt={`Captured scene frame (${capturedFrame.width} by ${capturedFrame.height} pixels)`}
              className="block w-full object-contain"
            />
            <svg
              viewBox={`0 0 ${capturedFrame.width} ${capturedFrame.height}`}
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              {detectedObjects.map((obj) => {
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
                      strokeWidth={Math.max(3, capturedFrame.width * 0.005)}
                      strokeDasharray={obj.lowConfidence ? '8 5' : undefined}
                    />
                    <rect
                      x={obj.bbox.x}
                      y={Math.max(0, labelY - 20)}
                      width={Math.max(90, text.length * 10)}
                      height={24}
                      fill="#0B1220"
                      fillOpacity={0.85}
                    />
                    <text
                      x={obj.bbox.x + 6}
                      y={Math.max(16, labelY - 3)}
                      fill={stroke}
                      fontSize={Math.max(14, capturedFrame.width * 0.022)}
                      fontWeight="700"
                    >
                      {text}
                    </text>
                  </g>
                );
              })}

              {detectedFaces.map((face, idx) => {
                const labelY = Math.max(22, face.bbox.y - 6);
                const pct =
                  face.score !== null ? ` ${Math.round(face.score * 100)}%` : '';
                const text = `Face ${idx + 1}${pct}`;
                return (
                  <g key={face.id}>
                    <rect
                      x={face.bbox.x}
                      y={face.bbox.y}
                      width={face.bbox.width}
                      height={face.bbox.height}
                      fill="none"
                      stroke="#FACC15"
                      strokeWidth={Math.max(3, capturedFrame.width * 0.005)}
                    />
                    <rect
                      x={face.bbox.x}
                      y={Math.max(0, labelY - 20)}
                      width={Math.max(84, text.length * 10)}
                      height={24}
                      fill="#0B1220"
                      fillOpacity={0.85}
                    />
                    <text
                      x={face.bbox.x + 6}
                      y={Math.max(16, labelY - 3)}
                      fill="#FACC15"
                      fontSize={Math.max(14, capturedFrame.width * 0.022)}
                      fontWeight="700"
                    >
                      {text}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Placeholder when camera is off and no captured frame */}
        {!isCameraActive && !showCaptured && (
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 px-4 py-8 text-center text-slate-200">
            <CameraOff className="h-12 w-12 text-amber-300" aria-hidden="true" />
            <p className="max-w-sm text-base font-medium">
              Camera is currently off. Activate <strong>Start Camera</strong> to
              preview your surroundings. Frames are only analysed when you request it.
            </p>
          </div>
        )}
      </div>

      {/* View Mode Switcher if both live stream and captured frame exist */}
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
            Live Preview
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
            Analysed Frame ({detectedObjects.length} obj, {detectedFaces.length}{' '}
            face{detectedFaces.length === 1 ? '' : 's'})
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
            setViewMode('captured');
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
          <span>{isAnalysing ? 'Analysing Frame…' : 'Capture & Analyse'}</span>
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
            <span>Clear Captured Frame</span>
          </button>
        )}
      </div>

      {/* Opt-In Continuous Alert Monitoring */}
      <div className="mt-4 rounded-xl border-2 border-slate-700 bg-slate-950/90 p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-white">
            Continuous Alert Mode
          </h3>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-bold uppercase ${
              continuousEnabled && isCameraActive
                ? 'border-emerald-400 bg-emerald-950 text-emerald-200'
                : 'border-slate-600 bg-slate-800 text-slate-300'
            }`}
          >
            {continuousEnabled && isCameraActive ? 'Scanning' : 'Off'}
          </span>
        </div>

        <p className="mb-3 text-sm text-slate-300">
          Periodically checks frames on-device and speaks an alert only when new
          people or obstacles appear. Off by default.
        </p>

        <div className="space-y-3">
          <button
            type="button"
            onClick={onToggleContinuous}
            disabled={!isCameraActive}
            aria-pressed={continuousEnabled}
            className={`inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-base font-extrabold transition disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${
              continuousEnabled
                ? 'border-2 border-rose-400 bg-rose-900 text-white hover:bg-rose-800'
                : 'border-2 border-emerald-400 bg-emerald-950 text-emerald-100 hover:bg-emerald-900'
            }`}
          >
            {continuousEnabled ? (
              <BellOff className="h-5 w-5 shrink-0" aria-hidden="true" />
            ) : (
              <Bell className="h-5 w-5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {continuousEnabled
                ? 'Stop Continuous Alerts'
                : 'Start Continuous Alerts'}
            </span>
          </button>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="continuous-interval"
                className="mb-1 block text-sm font-bold text-slate-200"
              >
                Scan interval
              </label>
              <select
                id="continuous-interval"
                value={continuousIntervalSec}
                onChange={(e) =>
                  onChangeContinuousInterval(Number(e.target.value))
                }
                className="w-full rounded-lg border-2 border-slate-600 bg-slate-900 px-3 py-2 text-sm font-semibold text-white"
              >
                <option value={4}>Every 4 seconds</option>
                <option value={6}>Every 6 seconds</option>
                <option value={10}>Every 10 seconds</option>
              </select>
            </div>

            <label
              htmlFor="continuous-cloud-toggle"
              className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-100"
            >
              <input
                id="continuous-cloud-toggle"
                type="checkbox"
                checked={continuousCloudEnabled}
                onChange={(e) => onToggleContinuousCloud(e.target.checked)}
                className="h-5 w-5 accent-yellow-400"
              />
              <span>Use Gemini on scene change</span>
            </label>
          </div>
        </div>
      </div>

      {capturedFrame && (
        <p className="mt-3 text-sm text-slate-300">
          Captured frame in memory only ({Math.round(capturedFrame.byteSize / 1024)}{' '}
          KB, {capturedFrame.width}×{capturedFrame.height}). Not saved to disk.
        </p>
      )}
    </section>
  );
};
