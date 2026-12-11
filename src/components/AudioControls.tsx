import React from 'react';
import { Headphones, RotateCcw, Square, Volume2 } from 'lucide-react';
import type { AudioSettings } from '../types/conversation';

interface AudioControlsProps {
  supported: boolean;
  isSpeaking: boolean;
  hasLastResponse: boolean;
  hasCurrentResponse: boolean;
  settings: AudioSettings;
  voices: SpeechSynthesisVoice[];
  ttsError: string | null;
  onSpeakResponse: () => void;
  onStopSpeech: () => void;
  onReplayLast: () => void;
  onUpdateSettings: (patch: Partial<AudioSettings>) => void;
}

export const AudioControls: React.FC<AudioControlsProps> = ({
  supported,
  isSpeaking,
  hasLastResponse,
  hasCurrentResponse,
  settings,
  voices,
  ttsError,
  onSpeakResponse,
  onStopSpeech,
  onReplayLast,
  onUpdateSettings,
}) => {
  return (
    <section
      aria-labelledby="audio-controls-heading"
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="audio-controls-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-white"
        >
          <Volume2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
          <span>Audio &amp; Speech Output</span>
        </h2>

        <span
          className={`rounded-full border px-3 py-1 text-xs font-bold uppercase ${
            isSpeaking
              ? 'border-emerald-400 bg-emerald-950 text-emerald-200'
              : 'border-slate-500 bg-slate-800 text-slate-200'
          }`}
          role="status"
          aria-live="polite"
        >
          {isSpeaking ? 'Speaking…' : supported ? 'Audio Ready' : 'TTS Unsupported'}
        </span>
      </div>

      {ttsError && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-rose-400 bg-rose-950/90 p-3 text-sm text-rose-100"
        >
          {ttsError}
        </p>
      )}

      {/* Primary Speech Action Buttons */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={onSpeakResponse}
          disabled={!supported || !hasCurrentResponse}
          className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 text-base font-extrabold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
        >
          <Volume2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Speak Response</span>
        </button>

        <button
          type="button"
          onClick={onStopSpeech}
          disabled={!supported || !isSpeaking}
          className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-rose-400 bg-rose-900 px-4 py-3 text-base font-extrabold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:border-slate-600 disabled:bg-slate-800 disabled:text-slate-400"
        >
          <Square className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Stop Speech</span>
        </button>

        <button
          type="button"
          onClick={onReplayLast}
          disabled={!supported || !hasLastResponse}
          className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-slate-400 bg-slate-800 px-4 py-3 text-base font-bold text-white hover:border-yellow-400 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Replay Last</span>
        </button>
      </div>

      {/* Auto-Speak Checkbox */}
      <label
        htmlFor="auto-speak-toggle"
        className="mb-4 flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-base font-semibold text-white"
      >
        <input
          id="auto-speak-toggle"
          type="checkbox"
          checked={settings.autoSpeak}
          onChange={(e) => onUpdateSettings({ autoSpeak: e.target.checked })}
          className="h-6 w-6 accent-yellow-400"
        />
        <span>Automatically speak scene descriptions and answers</span>
      </label>

      {/* Rate, Pitch, Volume & Voice Controls */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-700 bg-slate-950 p-3.5">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="speech-rate"
              className="text-base font-bold text-slate-100"
            >
              Speech Speed
            </label>
            <span className="font-mono text-sm font-bold text-yellow-300">
              {settings.rate.toFixed(1)}×
            </span>
          </div>
          <input
            id="speech-rate"
            type="range"
            min="0.6"
            max="1.8"
            step="0.1"
            value={settings.rate}
            onChange={(e) =>
              onUpdateSettings({ rate: parseFloat(e.target.value) })
            }
            className="h-8 w-full accent-yellow-400"
          />
        </div>

        <div className="rounded-xl border border-slate-700 bg-slate-950 p-3.5">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="speech-pitch"
              className="text-base font-bold text-slate-100"
            >
              Speech Pitch
            </label>
            <span className="font-mono text-sm font-bold text-yellow-300">
              {settings.pitch.toFixed(1)}
            </span>
          </div>
          <input
            id="speech-pitch"
            type="range"
            min="0.6"
            max="1.4"
            step="0.1"
            value={settings.pitch}
            onChange={(e) =>
              onUpdateSettings({ pitch: parseFloat(e.target.value) })
            }
            className="h-8 w-full accent-yellow-400"
          />
        </div>

        <div className="rounded-xl border border-slate-700 bg-slate-950 p-3.5">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="speech-volume"
              className="text-base font-bold text-slate-100"
            >
              Volume
            </label>
            <span className="font-mono text-sm font-bold text-yellow-300">
              {Math.round(settings.volume * 100)}%
            </span>
          </div>
          <input
            id="speech-volume"
            type="range"
            min="0"
            max="1"
            step="0.1"
            value={settings.volume}
            onChange={(e) =>
              onUpdateSettings({ volume: parseFloat(e.target.value) })
            }
            className="h-8 w-full accent-yellow-400"
          />
        </div>

        <div className="rounded-xl border border-slate-700 bg-slate-950 p-3.5">
          <label
            htmlFor="speech-voice"
            className="mb-1.5 block text-base font-bold text-slate-100"
          >
            English Voice
          </label>
          <select
            id="speech-voice"
            value={settings.voiceURI ?? ''}
            onChange={(e) =>
              onUpdateSettings({ voiceURI: e.target.value || null })
            }
            disabled={voices.length === 0}
            className="w-full rounded-lg border-2 border-slate-600 bg-slate-900 px-3 py-2.5 text-base text-white"
          >
            <option value="">System Default English Voice</option>
            {voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} ({voice.lang})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2 text-xs text-slate-300">
        <Headphones className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
        <p>
          Audio plays through your device&apos;s active output (phone speaker or
          Bluetooth headphones paired in Android Settings).
        </p>
      </div>
    </section>
  );
};
