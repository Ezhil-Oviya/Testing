import { useCallback, useEffect, useState } from 'react';
import {
  getAvailableEnglishVoices,
  isSpeechSynthesisSupported,
  type SpeechPriority,
  textToSpeechService,
} from '../services/textToSpeechService';
import type { AudioSettings } from '../types/conversation';

const SETTINGS_STORAGE_KEY = 'sightmate_audio_settings_v1';

const DEFAULT_SETTINGS: AudioSettings = {
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  voiceURI: null,
  autoSpeak: true,
};

function loadSavedSettings(): AudioSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      rate: typeof parsed.rate === 'number' ? parsed.rate : DEFAULT_SETTINGS.rate,
      pitch:
        typeof parsed.pitch === 'number' ? parsed.pitch : DEFAULT_SETTINGS.pitch,
      volume:
        typeof parsed.volume === 'number'
          ? parsed.volume
          : DEFAULT_SETTINGS.volume,
      voiceURI:
        typeof parsed.voiceURI === 'string' || parsed.voiceURI === null
          ? parsed.voiceURI
          : DEFAULT_SETTINGS.voiceURI,
      autoSpeak:
        typeof parsed.autoSpeak === 'boolean'
          ? parsed.autoSpeak
          : DEFAULT_SETTINGS.autoSpeak,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useTextToSpeech() {
  const [settings, setSettings] = useState<AudioSettings>(loadSavedSettings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [lastResponse, setLastResponse] = useState<string>('');
  const [ttsError, setTtsError] = useState<string | null>(null);
  const supported = isSpeechSynthesisSupported();

  useEffect(() => {
    if (!supported) return;

    const refreshVoices = () => {
      setVoices(getAvailableEnglishVoices());
    };

    refreshVoices();
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', refreshVoices);
    };
  }, [supported]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }, [settings]);

  const speak = useCallback(
    (
      text: string,
      options: {
        force?: boolean;
        trackAsResponse?: boolean;
        priority?: SpeechPriority;
        interrupt?: boolean;
      } = {}
    ) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      if (options.trackAsResponse !== false) {
        setLastResponse(trimmed);
      }

      setTtsError(null);
      textToSpeechService.speak(trimmed, settings, {
        force: options.force,
        priority: options.priority,
        interrupt: options.interrupt,
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
        onError: (msg) => {
          setTtsError(msg);
          setIsSpeaking(false);
        },
      });
    },
    [settings]
  );

  const stop = useCallback(() => {
    textToSpeechService.stop();
    setIsSpeaking(false);
  }, []);

  const replayLast = useCallback(() => {
    if (!lastResponse) return;
    speak(lastResponse, { force: true, trackAsResponse: false });
  }, [lastResponse, speak]);

  const updateSettings = useCallback((patch: Partial<AudioSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    return () => {
      textToSpeechService.stop();
    };
  }, []);

  return {
    supported,
    settings,
    updateSettings,
    voices,
    isSpeaking,
    lastResponse,
    ttsError,
    speak,
    stop,
    replayLast,
  };
}
