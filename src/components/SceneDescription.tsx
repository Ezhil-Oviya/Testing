import React from 'react';
import { AlertTriangle, ShieldAlert, Sparkles, Volume2 } from 'lucide-react';

interface SceneDescriptionProps {
  description: string | null;
  source: 'gemini' | 'local-fallback' | null;
  modelName?: string;
  isProcessing: boolean;
  processingStep: string;
  warning: string | null;
  error: string | null;
  canDescribe: boolean;
  onDescribeSurroundings: () => void;
  onSpeakCurrent: () => void;
}

export const SceneDescription: React.FC<SceneDescriptionProps> = ({
  description,
  source,
  modelName,
  isProcessing,
  processingStep,
  warning,
  error,
  canDescribe,
  onDescribeSurroundings,
  onSpeakCurrent,
}) => {
  return (
    <section
      aria-labelledby="scene-description-heading"
      className="rounded-2xl border-2 border-yellow-400/70 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="scene-description-heading"
          className="text-xl font-bold tracking-tight text-white"
        >
          Scene Description
        </h2>
        {source && (
          <span
            className={`rounded-full border px-3 py-1 text-xs font-extrabold uppercase tracking-wide ${
              source === 'gemini'
                ? 'border-sky-400 bg-sky-950 text-sky-200'
                : 'border-amber-400 bg-amber-950 text-amber-200'
            }`}
          >
            {source === 'gemini'
              ? `Gemini (${modelName || 'Vision'})`
              : 'Local Detection Fallback'}
          </span>
        )}
      </div>

      {/* Primary One-Tap Assistive Action */}
      <button
        type="button"
        onClick={onDescribeSurroundings}
        disabled={!canDescribe || isProcessing}
        className="mb-4 inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl bg-yellow-400 px-6 py-4 text-xl font-extrabold text-slate-950 shadow-md hover:bg-yellow-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300"
      >
        <Sparkles
          className={`h-7 w-7 shrink-0 ${isProcessing ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span>
          {isProcessing
            ? processingStep || 'Analysing Surroundings…'
            : 'Describe My Surroundings'}
        </span>
      </button>

      {isProcessing && (
        <div className="mb-4 space-y-2">
          <p className="text-base font-semibold text-yellow-200">
            {processingStep}
          </p>
          <progress
            aria-label="Scene analysis progress"
            className="h-2.5 w-full overflow-hidden rounded-full accent-yellow-400"
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border-2 border-rose-400 bg-rose-950/90 p-3.5 text-base font-medium text-rose-100"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {warning && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-xl border-2 border-amber-400 bg-amber-950/80 p-3.5 text-sm font-medium text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{warning}</span>
        </div>
      )}

      {description ? (
        <div className="rounded-xl border-2 border-slate-600 bg-slate-950 p-4">
          <p className="text-lg font-medium leading-relaxed text-white">
            {description}
          </p>
          <button
            type="button"
            onClick={onSpeakCurrent}
            className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-sky-400 bg-sky-950 px-4 py-2 text-base font-bold text-sky-100 hover:bg-sky-900"
          >
            <Volume2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Read Description Aloud</span>
          </button>
        </div>
      ) : (
        <p className="rounded-xl border border-slate-700 bg-slate-950/70 p-4 text-base text-slate-300">
          Start your camera and press <strong>Describe My Surroundings</strong> to
          capture one frame, run local object and face detection, and hear a spoken
          scene summary.
        </p>
      )}

      {/* Safety Disclaimer */}
      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-slate-700 bg-slate-950/80 p-3 text-sm text-slate-300">
        <ShieldAlert
          className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"
          aria-hidden="true"
        />
        <p>
          <strong>Prototype Safety Notice:</strong> SightMate is an experimental
          assistive prototype and does not replace a white cane, guide dog, or
          mobility training. It cannot reliably measure exact distances or confirm
          that a road or path is safe.
        </p>
      </div>
    </section>
  );
};
