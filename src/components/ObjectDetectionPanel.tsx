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
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="object-detection-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-[#252322]"
        >
          <Box className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
          <span>Object Detection (COCO-SSD)</span>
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
          Runs locally in your browser using TensorFlow.js COCO-SSD when you capture
          a frame.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3 text-base font-medium text-[#252322]">
            {summaryText}
          </p>

          {objects.length > 0 && (
            <ul className="space-y-2" aria-label="Detected objects">
              {objects.map((obj) => (
                <li
                  key={obj.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] px-3.5 py-2.5 text-base"
                >
                  <div>
                    <span className="font-semibold capitalize text-[#252322]">
                      {obj.label}
                    </span>
                    <span className="ml-2 text-sm text-[#5C5753]">
                      ({obj.position})
                    </span>
                    {obj.lowConfidence && (
                      <span className="ml-2 rounded border border-[#E3DBD0] bg-white px-2 py-0.5 text-xs font-medium text-[#4B2E24]">
                        Low confidence
                      </span>
                    )}
                  </div>
                  <span className="tabular-nums text-base font-bold text-[#4B2E24]">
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
