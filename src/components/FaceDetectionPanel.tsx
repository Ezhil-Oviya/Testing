import React from 'react';
import { Loader2, Users } from 'lucide-react';
import type { DetectedFace, ModelLoadState } from '../types/detection';

interface FaceDetectionPanelProps {
  modelState: ModelLoadState;
  modelError: string | null;
  faces: DetectedFace[];
  summaryText: string;
  hasAnalysedFrame: boolean;
}

export const FaceDetectionPanel: React.FC<FaceDetectionPanelProps> = ({
  modelState,
  modelError,
  faces,
  summaryText,
  hasAnalysedFrame,
}) => {
  return (
    <section
      aria-labelledby="face-detection-heading"
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="face-detection-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-white"
        >
          <Users className="h-5 w-5 text-yellow-400" aria-hidden="true" />
          <span>Face Detection (MediaPipe)</span>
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
          Detects visible faces locally using MediaPipe Face Detector without
          recognising identities or storing facial images.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-950 p-3">
            <span className="text-base font-medium text-slate-100">
              {summaryText}
            </span>
            <span className="rounded-lg bg-yellow-400 px-3 py-1 text-sm font-extrabold text-slate-950">
              {faces.length} {faces.length === 1 ? 'Face' : 'Faces'}
            </span>
          </div>

          {faces.length > 0 && (
            <ul className="space-y-2" aria-label="Detected faces">
              {faces.map((face, index) => (
                <li
                  key={face.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-base"
                >
                  <div>
                    <span className="font-bold text-white">
                      {face.matchStatus === 'recognized' && face.matchedName
                        ? face.matchedName
                        : `Face ${index + 1}`}
                    </span>
                    <span className="ml-2 text-sm text-slate-300">
                      ({face.position})
                    </span>
                    {face.matchStatus === 'uncertain' && (
                      <span className="ml-2 rounded bg-amber-950 px-2 py-0.5 text-xs font-bold text-amber-200">
                        Uncertain match
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-base font-extrabold text-yellow-300">
                    {face.score !== null
                      ? `${Math.round(face.score * 100)}%`
                      : 'Detected'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <p className="text-xs text-slate-400">
            Privacy notice: Face detection and optional familiar-person matching
            run strictly locally in your browser. No raw facial images are saved or
            uploaded to the cloud.
          </p>
        </div>
      )}
    </section>
  );
};
