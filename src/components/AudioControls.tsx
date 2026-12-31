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
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="audio-controls-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-[#252322]"
        >
          <Volume2 className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
          <span>Audio &amp; Speech Output</span>
        </h2>

        <span
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${
            isSpeaking
              ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
              : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#5C5753]'
          }`}
          role="status"
          aria-live="polite"
        >
          {isSpeaking ? 'Speaking…' : supported ? 'Audio ready' : 'TTS unsupported'}
        </span>
      </div>

      {ttsError && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-[#252322] bg-[#362019] p-3 text-sm text-white"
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
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#4B2E24] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5E3B2E] disabled:cursor-not-allowed disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
        >
          <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Speak Response</span>
        </button>

        <button
          type="button"
          onClick={onStopSpeech}
          disabled={!supported || !isSpeaking}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#252322] bg-[#362019] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#4B2E24] disabled:cursor-not-allowed disabled:border-[#E3DBD0] disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
        >
          <Square className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Stop Speech</span>
        </button>

        <button
          type="button"
          onClick={onReplayLast}
          disabled={!supported || !hasLastResponse}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2.5 text-sm font-semibold text-[#252322] hover:border-[#4B2E24] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
          <span>Replay Last</span>
        </button>
      </div>

      {/* Auto-Speak Checkbox */}
      <label
        htmlFor="auto-speak-toggle"
        className="mb-4 flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] px-4 py-3 text-base font-medium text-[#252322]"
      >
        <input
          id="auto-speak-toggle"
          type="checkbox"
          checked={settings.autoSpeak}
          onChange={(e) => onUpdateSettings({ autoSpeak: e.target.checked })}
          className="h-5 w-5 accent-[#4B2E24]"
        />
        <span>Automatically speak scene descriptions and answers</span>
      </label>

      {/* Rate, Pitch, Volume & Voice Controls */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3.5">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="speech-rate"
              className="text-sm font-semibold text-[#252322]"
            >
              Speech speed
            </label>
            <span className="tabular-nums text-sm font-semibold text-[#4B2E24]">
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
            className="h-8 w-full accent-[#4B2E24]"
          />
        </div>

        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3.5">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="speech-pitch"
              className="text-sm font-semibold text-[#252322]"
            >
              Speech pitch
            </label>
            <span className="tabular-nums text-sm font-semibold text-[#4B2E24]">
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
            className="h-8 w-full accent-[#4B2E24]"
          />
        </div>

        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3.5">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="speech-volume"
              className="text-sm font-semibold text-[#252322]"
            >
              Volume
            </label>
            <span className="tabular-nums text-sm font-semibold text-[#4B2E24]">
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
            className="h-8 w-full accent-[#4B2E24]"
          />
        </div>

        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3.5">
          <label
            htmlFor="speech-voice"
            className="mb-1.5 block text-sm font-semibold text-[#252322]"
          >
            English voice
          </label>
          <select
            id="speech-voice"
            value={settings.voiceURI ?? ''}
            onChange={(e) =>
              onUpdateSettings({ voiceURI: e.target.value || null })
            }
            disabled={voices.length === 0}
            className="w-full rounded-lg border border-[#D8CFC4] bg-white px-3 py-2 text-sm font-medium text-[#252322]"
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

      <div className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-[#5C5753]">
        <Headphones className="mt-0.5 h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
        <p>
          Audio plays through your device&apos;s active output (phone speaker or
          Bluetooth headphones paired in Android Settings).
        </p>
      </div>
    </section>
  );
};
