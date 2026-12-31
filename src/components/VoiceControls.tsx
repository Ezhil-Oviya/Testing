import React from 'react';
import { Activity, Ear, Mic, MicOff, Send, Trash2 } from 'lucide-react';
import type {
  AssistantState,
  WakeWordEngineMode,
  WakeWordMetrics,
} from '../types/calling';

const SAMPLE_QUESTIONS = [
  'What is in front of me?',
  'How many people are visible?',
  'Who can I call?',
  'Start walk mode',
];

const ASSISTANT_STATE_LABELS: Record<AssistantState, string> = {
  IDLE: 'Idle',
  WAKE_DETECTED: 'Wake detected',
  LISTENING: 'Listening',
  PROCESSING: 'Processing',
  EXECUTING: 'Executing',
  RESPONDING: 'Responding',
  ERROR: 'Error',
};

interface VoiceControlsProps {
  supported: boolean;
  isPreparing: boolean;
  isListening: boolean;
  wakeWordEnabled: boolean;
  isWakeWordListening: boolean;
  wakeWordMode: WakeWordEngineMode;
  wakeMetrics: WakeWordMetrics;
  calibratingKws: boolean;
  assistantState: AssistantState;
  transcript: string;
  onTranscriptChange: (value: string) => void;
  error: string | null;
  isProcessing: boolean;
  hasFrameOrActiveCamera: boolean;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggleWakeWord: () => void;
  onChangeWakeWordMode: (mode: WakeWordEngineMode) => void;
  onCalibrateKural: () => void;
  onClearCalibration: () => void;
  onSubmitQuestion: (question: string) => void;
}

export const VoiceControls: React.FC<VoiceControlsProps> = ({
  supported,
  isPreparing,
  isListening,
  wakeWordEnabled,
  isWakeWordListening,
  wakeWordMode,
  wakeMetrics,
  calibratingKws,
  assistantState,
  transcript,
  onTranscriptChange,
  error,
  isProcessing,
  hasFrameOrActiveCamera,
  onStartListening,
  onStopListening,
  onToggleWakeWord,
  onChangeWakeWordMode,
  onCalibrateKural,
  onClearCalibration,
  onSubmitQuestion,
}) => {
  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!transcript.trim() || isProcessing) return;
    onSubmitQuestion(transcript.trim());
  };

  return (
    <section
      aria-labelledby="voice-section-heading"
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="voice-section-heading"
          className="text-xl font-bold tracking-tight text-[#252322]"
        >
          Ask by Voice or Text
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="rounded-full border border-[#E3DBD0] bg-[#FAF7F2] px-2.5 py-1 text-xs font-medium text-[#5C5753]"
            title="Assistant pipeline state"
          >
            State: {ASSISTANT_STATE_LABELS[assistantState]}
          </span>
          <span
            className={`rounded-full border px-3 py-1 text-sm font-medium ${
              isListening
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                : isPreparing
                ? 'border-[#4B2E24]/40 bg-[#E9E0D2] text-[#252322]'
                : wakeWordEnabled && isWakeWordListening
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                : wakeWordEnabled
                ? 'border-[#E3DBD0] bg-[#FAF7F2] text-[#4B2E24]'
                : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#5C5753]'
            }`}
            role="status"
            aria-live="polite"
          >
            {isPreparing
              ? 'Beep cue…'
              : isListening
              ? 'Listening…'
              : wakeWordEnabled && isWakeWordListening
              ? 'Wake word "Kural" active'
              : wakeWordEnabled
              ? 'Wake word "Kural" paused'
              : supported
              ? 'Mic ready'
              : 'Text mode'}
          </span>
        </div>
      </div>

      {/* Large Microphone & Hands-Free Wake Word Controls */}
      <div className="mb-5 space-y-3">
        {!isPreparing && !isListening ? (
          <button
            type="button"
            onClick={onStartListening}
            disabled={!supported || isProcessing || calibratingKws}
            aria-pressed={false}
            className="inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-[#252322] px-6 py-3.5 text-lg font-semibold text-white shadow-sm hover:bg-[#3A3735] disabled:cursor-not-allowed disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
          >
            <Mic className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>
              {supported ? 'Start Voice Question' : 'Voice Input Unavailable'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopListening}
            aria-pressed={true}
            className="inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-xl border border-[#252322] bg-[#362019] px-6 py-3.5 text-lg font-semibold text-white shadow-sm hover:bg-[#4B2E24]"
          >
            <MicOff className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>
              {isPreparing ? 'Wait for Beep… (Cancel)' : 'Stop Listening'}
            </span>
          </button>
        )}

        <div>
          <button
            type="button"
            onClick={onToggleWakeWord}
            disabled={calibratingKws}
            aria-pressed={wakeWordEnabled}
            className={`inline-flex min-h-12 w-full items-center justify-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${
              wakeWordEnabled
                ? 'border-[#4B2E24] bg-[#4B2E24] text-white hover:bg-[#5E3B2E]'
                : 'border-[#D8CFC4] bg-[#FAF7F2] text-[#252322] hover:border-[#4B2E24]'
            }`}
          >
            <Ear
              className={`h-4 w-4 shrink-0 ${
                wakeWordEnabled ? 'text-white' : 'text-[#4B2E24]'
              }`}
              aria-hidden="true"
            />
            <span>
              {wakeWordEnabled
                ? 'Disable Hands-Free "kural" Wake Word'
                : 'Enable Hands-Free "kural" Wake Word'}
            </span>
          </button>
          <p className="mt-1.5 text-xs leading-relaxed text-[#5C5753]">
            {wakeWordEnabled
              ? 'Say "Kural" (ku-ral) or "Kural, call Rahul" to activate hands-free.'
              : 'Recording starts right after a short beep. Enable "kural" (ku-ral) for hands-free voice activation.'}
          </p>
        </div>

        {/* Dedicated Kural KWS Engine & Offline Calibration */}
        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="wake-engine-mode"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#252322]"
            >
              <Activity className="h-3.5 w-3.5 text-[#4B2E24]" aria-hidden="true" />
              <span>Kural detection engine</span>
            </label>

            <select
              id="wake-engine-mode"
              value={wakeWordMode}
              onChange={(e) =>
                onChangeWakeWordMode(e.target.value as WakeWordEngineMode)
              }
              className="rounded-lg border border-[#D8CFC4] bg-white px-2.5 py-1.5 text-xs font-medium text-[#252322]"
            >
              <option value="hybrid">Hybrid (Phonetic ASR + Acoustic VAD)</option>
              <option value="acoustic-offline">Offline Acoustic MFCC-DTW</option>
              <option value="speech-only">Browser Phonetic ASR Only</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onCalibrateKural}
              disabled={calibratingKws || isListening || isPreparing}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-[#D8CFC4] bg-white px-3 py-1.5 text-xs font-semibold text-[#252322] hover:border-[#4B2E24] disabled:opacity-50"
            >
              <Mic className="h-3.5 w-3.5 text-[#4B2E24]" aria-hidden="true" />
              <span>
                {calibratingKws
                  ? 'Listening… Say "Kural"'
                  : `Calibrate Offline "Kural" (${wakeMetrics.calibratedTemplateCount} saved)`}
              </span>
            </button>

            {wakeMetrics.calibratedTemplateCount > 0 && (
              <button
                type="button"
                onClick={onClearCalibration}
                aria-label="Clear Kural voice calibration samples"
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-[#D8CFC4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#4B2E24] hover:border-[#4B2E24]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>

          <p className="tabular-nums text-[11px] text-[#5C5753]">
            Engine: {wakeMetrics.engineActive} • Noise floor:{' '}
            {wakeMetrics.noiseFloorDb} dB • SNR: {wakeMetrics.snrDb} dB
            {wakeMetrics.lastDetectionLatencyMs !== null
              ? ` • Last wake: ${wakeMetrics.lastDetectionLatencyMs} ms (${wakeMetrics.lastDetectionSource})`
              : ''}
          </p>
        </div>
      </div>

      {!supported && (
        <p className="mb-3 rounded-xl border border-[#4B2E24]/30 bg-[#E9E0D2] p-3 text-sm text-[#252322]">
          Browser speech recognition is unavailable here. Type your command below
          or calibrate offline acoustic "Kural" templates.
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-[#252322] bg-[#362019] p-3 text-base font-medium text-white"
        >
          {error}
        </div>
      )}

      {/* Manual Text Input Fallback & Transcript Editor */}
      <form onSubmit={handleFormSubmit} className="space-y-3">
        <div>
          <label
            htmlFor="question-input"
            className="mb-1 block text-base font-semibold text-[#252322]"
          >
            Recognised speech or typed command
          </label>
          <p id="question-input-hint" className="mb-2 text-sm text-[#5C5753]">
            Ask about the scene, or say &ldquo;Call Rahul&rdquo; / &ldquo;Who
            can I call?&rdquo;.
          </p>
          <textarea
            id="question-input"
            rows={2}
            value={transcript}
            onChange={(e) => onTranscriptChange(e.target.value)}
            aria-describedby="question-input-hint"
            placeholder="Example: Call Rahul or What is in front of me?"
            className="w-full rounded-xl border border-[#D8CFC4] bg-white px-4 py-3 text-base text-[#252322] placeholder:text-[#78716C] focus:border-[#4B2E24]"
          />
        </div>

        <button
          type="submit"
          disabled={!transcript.trim() || isProcessing}
          className="inline-flex min-h-13 w-full items-center justify-center gap-2.5 rounded-xl bg-[#4B2E24] px-5 py-3 text-base font-semibold text-white shadow-sm hover:bg-[#5E3B2E] disabled:cursor-not-allowed disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
        >
          <Send className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{isProcessing ? 'Answering…' : 'Submit Command or Question'}</span>
        </button>
      </form>

      {/* Accessible Quick Command & Question Chips */}
      <div className="mt-5">
        <p className="mb-1.5 text-sm font-semibold text-[#252322]">
          Voice commands &amp; quick actions
        </p>
        <p className="mb-2.5 text-xs leading-relaxed text-[#5C5753]">
          Try: &ldquo;Kural, call Rahul&rdquo;, &ldquo;Kural, call my mother&rdquo;,
          &ldquo;Kural, who can I call?&rdquo;, &ldquo;Start walk mode&rdquo;
        </p>
        <div className="flex flex-wrap gap-2">
          {SAMPLE_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={
                isProcessing ||
                (!hasFrameOrActiveCamera &&
                  sample !== 'Who can I call?' &&
                  sample !== 'Start walk mode')
              }
              onClick={() => {
                onTranscriptChange(sample);
                onSubmitQuestion(sample);
              }}
              className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] px-3.5 py-2 text-left text-sm font-medium text-[#252322] hover:border-[#4B2E24] hover:bg-[#E9E0D2] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sample}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
