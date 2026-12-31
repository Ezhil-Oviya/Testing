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
      className="rounded-2xl border border-[#4B2E24]/30 border-t-4 border-t-[#4B2E24] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="scene-description-heading"
          className="text-xl font-bold tracking-tight text-[#252322]"
        >
          Scene Description
        </h2>
        {source && (
          <span
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${
              source === 'gemini'
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#4B2E24]'
            }`}
          >
            {source === 'gemini'
              ? `Gemini (${modelName || 'Vision'})`
              : 'Local detection'}
          </span>
        )}
      </div>

      {/* Primary One-Tap Assistive Action */}
      <button
        type="button"
        onClick={onDescribeSurroundings}
        disabled={!canDescribe || isProcessing}
        className="mb-4 inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-[#4B2E24] px-6 py-3.5 text-lg font-semibold text-white shadow-sm hover:bg-[#5E3B2E] disabled:cursor-not-allowed disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
      >
        <Sparkles
          className={`h-6 w-6 shrink-0 ${isProcessing ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span>
          {isProcessing
            ? processingStep || 'Analysing surroundings…'
            : 'Describe My Surroundings'}
        </span>
      </button>

      {isProcessing && (
        <div className="mb-4 space-y-2">
          <p className="text-base font-medium text-[#4B2E24]">
            {processingStep}
          </p>
          <progress
            aria-label="Scene analysis progress"
            className="h-2.5 w-full overflow-hidden rounded-full accent-[#4B2E24]"
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#252322] bg-[#362019] p-3.5 text-base font-medium text-white"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-white" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {warning && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#4B2E24]/30 bg-[#E9E0D2] p-3.5 text-sm font-medium text-[#252322]"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#4B2E24]" aria-hidden="true" />
          <span>{warning}</span>
        </div>
      )}

      {description ? (
        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4">
          <p className="text-lg font-normal leading-relaxed text-[#252322]">
            {description}
          </p>
          <button
            type="button"
            onClick={onSpeakCurrent}
            className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#252322] px-4 py-2 text-sm font-semibold text-white hover:bg-[#3A3735]"
          >
            <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Read Description Aloud</span>
          </button>
        </div>
      ) : (
        <p className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4 text-base leading-relaxed text-[#5C5753]">
          Start your camera and select <strong className="font-semibold text-[#252322]">Describe My Surroundings</strong> to
          capture a frame, run local object and face detection, and hear a spoken
          summary.
        </p>
      )}

      {/* Safety Disclaimer */}
      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3 text-sm leading-relaxed text-[#5C5753]">
        <ShieldAlert
          className="mt-0.5 h-5 w-5 shrink-0 text-[#4B2E24]"
          aria-hidden="true"
        />
        <p>
          <strong className="font-semibold text-[#252322]">Prototype safety notice:</strong> SightMate is an experimental
          assistive prototype and does not replace a white cane, guide dog, or
          mobility training. It cannot measure exact distances or confirm
          that a road or path is safe.
        </p>
      </div>
    </section>
  );
};
