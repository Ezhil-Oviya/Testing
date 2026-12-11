import React from 'react';
import { Ear, Mic, MicOff, Send } from 'lucide-react';

const SAMPLE_QUESTIONS = [
  'What is in front of me?',
  'How many people are visible?',
  'What objects are around me?',
  'What is on the table?',
];

interface VoiceControlsProps {
  supported: boolean;
  isPreparing: boolean;
  isListening: boolean;
  wakeWordEnabled: boolean;
  isWakeWordListening: boolean;
  transcript: string;
  onTranscriptChange: (value: string) => void;
  error: string | null;
  isProcessing: boolean;
  hasFrameOrActiveCamera: boolean;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggleWakeWord: () => void;
  onSubmitQuestion: (question: string) => void;
}

export const VoiceControls: React.FC<VoiceControlsProps> = ({
  supported,
  isPreparing,
  isListening,
  wakeWordEnabled,
  isWakeWordListening,
  transcript,
  onTranscriptChange,
  error,
  isProcessing,
  hasFrameOrActiveCamera,
  onStartListening,
  onStopListening,
  onToggleWakeWord,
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
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="voice-section-heading"
          className="text-xl font-bold tracking-tight text-white"
        >
          Ask by Voice or Text
        </h2>
        <span
          className={`rounded-full border px-3 py-1 text-sm font-bold ${
            isListening
              ? 'border-emerald-400 bg-emerald-950 text-emerald-200'
              : isPreparing
              ? 'border-amber-400 bg-amber-950 text-amber-200'
              : wakeWordEnabled && isWakeWordListening
              ? 'border-cyan-400 bg-cyan-950 text-cyan-200'
              : wakeWordEnabled
              ? 'border-cyan-500/60 bg-slate-800 text-cyan-200'
              : 'border-slate-500 bg-slate-800 text-slate-200'
          }`}
          role="status"
          aria-live="polite"
        >
          {isPreparing
            ? 'Beep Cue…'
            : isListening
            ? 'Listening…'
            : wakeWordEnabled && isWakeWordListening
            ? 'Wake Word "kural" Active'
            : wakeWordEnabled
            ? 'Wake Word "kural" Paused'
            : supported
            ? 'Mic Ready'
            : 'Text Mode'}
        </span>
      </div>

      {/* Large Microphone & Hands-Free Wake Word Controls */}
      <div className="mb-4 space-y-2.5">
        {!isPreparing && !isListening ? (
          <button
            type="button"
            onClick={onStartListening}
            disabled={!supported || isProcessing}
            aria-pressed={false}
            className="inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl bg-emerald-400 px-6 py-4 text-xl font-extrabold text-slate-950 shadow-md hover:bg-emerald-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300"
          >
            <Mic className="h-7 w-7 shrink-0" aria-hidden="true" />
            <span>
              {supported ? 'Start Voice Question' : 'Voice Input Unavailable'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopListening}
            aria-pressed={true}
            className={`inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl border-2 px-6 py-4 text-xl font-extrabold text-white shadow-md ${
              isPreparing
                ? 'border-amber-300 bg-amber-700 hover:bg-amber-600'
                : 'border-rose-300 bg-rose-600 hover:bg-rose-500'
            }`}
          >
            <MicOff className="h-7 w-7 shrink-0" aria-hidden="true" />
            <span>
              {isPreparing ? 'Wait for Beep… (Cancel)' : 'Stop Listening'}
            </span>
          </button>
        )}

        {supported && (
          <div>
            <button
              type="button"
              onClick={onToggleWakeWord}
              aria-pressed={wakeWordEnabled}
              className={`inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl border-2 px-4 py-3 text-base font-bold transition-colors ${
                wakeWordEnabled
                  ? 'border-cyan-400 bg-cyan-950/90 text-cyan-100 hover:bg-cyan-900'
                  : 'border-slate-500 bg-slate-800 text-slate-100 hover:border-cyan-400 hover:bg-slate-700'
              }`}
            >
              <Ear className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>
                {wakeWordEnabled
                  ? 'Disable Hands-Free "kural" Wake Word'
                  : 'Enable Hands-Free "kural" Wake Word'}
              </span>
            </button>
            <p className="mt-1.5 text-xs text-slate-300">
              {wakeWordEnabled
                ? 'Say "kural" (ku-ral) to trigger the beep and activate voice commands hands-free.'
                : 'Recording starts immediately after a short beep. Enable "kural" (ku-ral) for hands-free activation.'}
            </p>
          </div>
        )}
      </div>

      {!supported && (
        <p className="mb-3 rounded-xl border border-amber-400/60 bg-amber-950/60 p-3 text-sm text-amber-100">
          Browser speech recognition is unavailable here. Type your question below
          or use a quick question button.
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="mb-3 rounded-xl border-2 border-rose-400 bg-rose-950/90 p-3 text-base font-medium text-rose-100"
        >
          {error}
        </div>
      )}

      {/* Manual Text Input Fallback & Transcript Editor */}
      <form onSubmit={handleFormSubmit} className="space-y-3">
        <div>
          <label
            htmlFor="question-input"
            className="mb-1.5 block text-base font-bold text-slate-100"
          >
            Recognised speech or typed question
          </label>
          <p id="question-input-hint" className="mb-2 text-sm text-slate-300">
            Ask about the current captured scene, or capture a new frame first.
          </p>
          <textarea
            id="question-input"
            rows={2}
            value={transcript}
            onChange={(e) => onTranscriptChange(e.target.value)}
            aria-describedby="question-input-hint"
            placeholder="Example: What is in front of me?"
            className="w-full rounded-xl border-2 border-slate-500 bg-slate-950 px-4 py-3 text-lg text-white placeholder:text-slate-400 focus:border-yellow-400"
          />
        </div>

        <button
          type="submit"
          disabled={!transcript.trim() || isProcessing}
          className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl bg-yellow-400 px-5 py-3.5 text-lg font-extrabold text-slate-950 hover:bg-yellow-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
        >
          <Send className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{isProcessing ? 'Answering…' : 'Submit Question'}</span>
        </button>
      </form>

      {/* Accessible Quick Question Chips */}
      <div className="mt-4">
        <p className="mb-2 text-sm font-bold text-slate-300">
          Voice commands &amp; quick questions:
        </p>
        <p className="mb-2 text-xs text-slate-400">
          Voice commands: &ldquo;Start walk mode&rdquo;, &ldquo;Stop walk
          mode&rdquo;, &ldquo;Register a new person&rdquo;, &ldquo;The
          person&apos;s name is …&rdquo;
        </p>
        <div className="flex flex-wrap gap-2">
          {SAMPLE_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={isProcessing || !hasFrameOrActiveCamera}
              onClick={() => {
                onTranscriptChange(sample);
                onSubmitQuestion(sample);
              }}
              className="rounded-xl border-2 border-slate-500 bg-slate-800 px-3.5 py-2.5 text-left text-sm font-bold text-slate-100 hover:border-yellow-400 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sample}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
