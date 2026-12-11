import React from 'react';
import { Box, Loader2 } from 'lucide-react';
import type { DetectedObject, ModelLoadState } from '../types/detection';

interface ObjectDetectionPanelProps {
  modelState: ModelLoadState;
  modelError: string | null;
  objects: DetectedObject[];
  summaryText: string;
  hasAnalysedFrame: boolean;
}

export const ObjectDetectionPanel: React.FC<ObjectDetectionPanelProps> = ({
  modelState,
  modelError,
  objects,
  summaryText,
  hasAnalysedFrame,
}) => {
  return (
    <section
      aria-labelledby="object-detection-heading"
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="object-detection-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-white"
        >
          <Box className="h-5 w-5 text-sky-400" aria-hidden="true" />
          <span>Object Detection (COCO-SSD)</span>
        </h2>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase ${
            modelState === 'ready'
              ? 'border-emerald-400 bg-emerald-950 text-emerald-200'
              : modelState === 'loading'
              ? 'border-amber-400 bg-amber-950 text-amber-200'
              : modelState === 'error'
              ? 'border-rose-400 bg-rose-950 text-rose-200'
              : 'border-slate-500 bg-slate-800 text-slate-300'
          }`}
        >
          {modelState === 'loading' && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          )}
          <span>
            {modelState === 'ready'
              ? 'Model Ready'
              : modelState === 'loading'
              ? 'Loading Model…'
              : modelState === 'error'
              ? 'Model Error'
              : 'On-Device'}
          </span>
        </span>
      </div>

      {modelError && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-rose-400 bg-rose-950/80 p-3 text-sm text-rose-100"
        >
          {modelError}
        </p>
      )}

      {!hasAnalysedFrame ? (
        <p className="text-base text-slate-300">
          Runs locally in your browser using TensorFlow.js COCO-SSD when you capture
          a frame.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-base font-medium text-slate-100">
            {summaryText}
          </p>

          {objects.length > 0 && (
            <ul className="space-y-2" aria-label="Detected objects">
              {objects.map((obj) => (
                <li
                  key={obj.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-base"
                >
                  <div>
                    <span className="font-bold capitalize text-white">
                      {obj.label}
                    </span>
                    <span className="ml-2 text-sm text-slate-300">
                      ({obj.position})
                    </span>
                    {obj.lowConfidence && (
                      <span className="ml-2 rounded bg-amber-950 px-2 py-0.5 text-xs font-bold text-amber-200">
                        Low confidence
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-base font-extrabold text-sky-300">
                    {Math.round(obj.score * 100)}%
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
