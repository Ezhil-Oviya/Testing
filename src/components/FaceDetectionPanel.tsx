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
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="face-detection-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-[#252322]"
        >
          <Users className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
          <span>Face Detection (MediaPipe)</span>
        </h2>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
            modelState === 'ready'
              ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
              : modelState === 'loading'
              ? 'border-[#4B2E24]/40 bg-[#E9E0D2] text-[#252322]'
              : modelState === 'error'
              ? 'border-[#252322] bg-[#362019] text-white'
              : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#5C5753]'
          }`}
        >
          {modelState === 'loading' && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          )}
          <span>
            {modelState === 'ready'
              ? 'Model ready'
              : modelState === 'loading'
              ? 'Loading model…'
              : modelState === 'error'
              ? 'Model error'
              : 'On-device'}
          </span>
        </span>
      </div>

      {modelError && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-[#252322] bg-[#362019] p-3 text-sm text-white"
        >
          {modelError}
        </p>
      )}

      {!hasAnalysedFrame ? (
        <p className="text-base leading-relaxed text-[#5C5753]">
          Detects visible faces locally using MediaPipe Face Detector without
          recognising identities or storing facial images.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3">
            <span className="text-base font-medium text-[#252322]">
              {summaryText}
            </span>
            <span className="rounded-lg bg-[#4B2E24] px-3 py-1 text-sm font-semibold text-white">
              {faces.length} {faces.length === 1 ? 'Face' : 'Faces'}
            </span>
          </div>

          {faces.length > 0 && (
            <ul className="space-y-2" aria-label="Detected faces">
              {faces.map((face, index) => (
                <li
                  key={face.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] px-3.5 py-2.5 text-base"
                >
                  <div>
                    <span className="font-semibold text-[#252322]">
                      {face.matchStatus === 'recognized' && face.matchedName
                        ? face.matchedName
                        : `Face ${index + 1}`}
                    </span>
                    <span className="ml-2 text-sm text-[#5C5753]">
                      ({face.position})
                    </span>
                    {face.matchStatus === 'uncertain' && (
                      <span className="ml-2 rounded border border-[#E3DBD0] bg-white px-2 py-0.5 text-xs font-medium text-[#4B2E24]">
                        Uncertain match
                      </span>
                    )}
                  </div>
                  <span className="tabular-nums text-base font-bold text-[#4B2E24]">
                    {face.score !== null
                      ? `${Math.round(face.score * 100)}%`
                      : 'Detected'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <p className="text-xs leading-relaxed text-[#5C5753]">
            Privacy notice: Face detection and optional familiar-person matching
            run strictly locally in your browser. No raw facial images are saved or
            uploaded to the cloud.
          </p>
        </div>
      )}
    </section>
  );
};
