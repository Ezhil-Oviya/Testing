import React from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import type { PerceptionDiagnostics } from '../types/detection';

interface DiagnosticsPanelProps {
  enabled: boolean;
  onToggle: () => void;
  diagnostics: PerceptionDiagnostics;
  isPausedBecauseHidden: boolean;
}

export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({
  enabled,
  onToggle,
  diagnostics,
  isPausedBecauseHidden,
}) => {
  return (
    <section
      aria-labelledby="diagnostics-heading"
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="diagnostics-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-white"
        >
          <Activity className="h-5 w-5 text-yellow-400" aria-hidden="true" />
          <span>Performance Diagnostics</span>
        </h2>

        <button
          type="button"
          onClick={onToggle}
          aria-expanded={enabled}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-400 bg-slate-800 px-4 py-2 text-sm font-bold text-white hover:border-yellow-400 hover:bg-slate-700"
        >
          <span>{enabled ? 'Hide Diagnostics' : 'Show Diagnostics'}</span>
          {enabled ? (
            <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
        </button>
      </div>

      {enabled && (
        <div className="mt-4 space-y-3">
          {isPausedBecauseHidden && (
            <p className="rounded-xl border border-amber-400 bg-amber-950/70 p-3 text-sm font-semibold text-amber-100">
              Continuous inference is paused while the app is in the background.
            </p>
          )}

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Camera FPS
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-white">
                {diagnostics.cameraFps.toFixed(1)}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Object Detection FPS
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-sky-300">
                {diagnostics.objectFps.toFixed(1)}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Face Detection FPS
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-yellow-300">
                {diagnostics.faceFps.toFixed(1)}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Avg Object Inference
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-emerald-300">
                {diagnostics.avgObjectLatencyMs} ms
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Avg Face Inference
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-emerald-300">
                {diagnostics.avgFaceLatencyMs} ms
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Frame E2E Latency
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-white">
                {diagnostics.frameProcessingLatencyMs} ms
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Dropped Frames
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-amber-300">
                {diagnostics.droppedFrames}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Object Backend
              </dt>
              <dd className="mt-1 font-mono text-lg font-extrabold uppercase text-sky-300">
                {diagnostics.objectBackend}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Worker Status
              </dt>
              <dd className="mt-1 font-mono text-base font-extrabold capitalize text-white">
                {diagnostics.objectWorkerStatus}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Model States
              </dt>
              <dd className="mt-1 text-sm font-bold text-slate-200">
                Obj: {diagnostics.objectModelState} / Face:{' '}
                {diagnostics.faceModelState} / Recog:{' '}
                {diagnostics.recognitionModelState}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Face Recognition FPS
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-emerald-300">
                {diagnostics.faceRecognitionFps.toFixed(1)}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Avg Recognition Latency
              </dt>
              <dd className="mt-1 font-mono text-xl font-extrabold text-emerald-300">
                {diagnostics.avgRecognitionLatencyMs} ms
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Recognition Backend
              </dt>
              <dd className="mt-1 font-mono text-base font-extrabold uppercase text-sky-300">
                {diagnostics.recognitionBackend}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Inference Resolution
              </dt>
              <dd className="mt-1 font-mono text-base font-extrabold text-white">
                {diagnostics.activeResolution.width}×
                {diagnostics.activeResolution.height}
              </dd>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3">
              <dt className="text-xs font-bold uppercase text-slate-400">
                Capture Loop
              </dt>
              <dd className="mt-1 font-mono text-base font-extrabold uppercase text-slate-200">
                {diagnostics.captureMethod === 'rvfc'
                  ? 'rVFC'
                  : diagnostics.captureMethod === 'raf'
                  ? 'rAF fallback'
                  : 'Idle'}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );
};
