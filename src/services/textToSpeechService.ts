import type { AudioSettings } from '../types/conversation';

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function getAvailableEnglishVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  const english = voices.filter((voice) =>
    voice.lang.toLowerCase().startsWith('en')
  );
  return english.length > 0 ? english : voices;
}

export function selectPreferredVoice(
  voiceURI: string | null
): SpeechSynthesisVoice | null {
  const voices = getAvailableEnglishVoices();
  if (voices.length === 0) return null;

  if (voiceURI) {
    const matched = voices.find((v) => v.voiceURI === voiceURI);
    if (matched) return matched;
  }

  return (
    voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('en')) ??
    voices.find((v) => v.default) ??
    voices[0] ??
    null
  );
}

export type SpeechPriority = 'low' | 'normal' | 'high';

export interface SpeakOptions {
  force?: boolean;
  priority?: SpeechPriority;
  interrupt?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

const PRIORITY_RANK: Record<SpeechPriority, number> = {
  low: 0,
  normal: 1,
  high: 2,
};

class TextToSpeechManager {
  private lastSpokenText = '';
  private lastSpokenAt = 0;
  private isCurrentlySpeaking = false;
  private activePriority: SpeechPriority = 'normal';

  speak(text: string, settings: AudioSettings, options: SpeakOptions = {}): boolean {
    const trimmed = text.trim();
    if (!trimmed) return false;

    if (!isSpeechSynthesisSupported()) {
      options.onError?.('Text-to-speech is not supported in this browser.');
      return false;
    }

    const incomingPriority: SpeechPriority = options.priority ?? 'normal';
    const shouldInterrupt = options.interrupt ?? true;

    // Never allow lower-priority chatter to interrupt ongoing higher/equal-priority speech.
    if (
      this.isCurrentlySpeaking &&
      (!shouldInterrupt ||
        PRIORITY_RANK[incomingPriority] < PRIORITY_RANK[this.activePriority])
    ) {
      return false;
    }

    const now = Date.now();
    // Prevent accidental duplicate speech of identical text within 4 seconds unless forced.
    if (
      !options.force &&
      trimmed === this.lastSpokenText &&
      now - this.lastSpokenAt < 4000
    ) {
      return false;
    }

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(trimmed);
    const voice = selectPreferredVoice(settings.voiceURI);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = 'en-US';
    }

    utterance.rate = Math.min(2, Math.max(0.5, settings.rate));
    utterance.pitch = Math.min(1.5, Math.max(0.5, settings.pitch));
    utterance.volume = Math.min(1, Math.max(0, settings.volume));

    this.activePriority = incomingPriority;

    utterance.onstart = () => {
      this.isCurrentlySpeaking = true;
      options.onStart?.();
    };
    utterance.onend = () => {
      this.isCurrentlySpeaking = false;
      this.activePriority = 'normal';
      options.onEnd?.();
    };
    utterance.onerror = (event) => {
      this.isCurrentlySpeaking = false;
      this.activePriority = 'normal';
      // 'interrupted' and 'canceled' happen normally when user stops or starts a new speech.
      if (event.error === 'interrupted' || event.error === 'canceled') {
        options.onEnd?.();
        return;
      }
      options.onError?.(`Speech output error: ${event.error}`);
      options.onEnd?.();
    };

    this.lastSpokenText = trimmed;
    this.lastSpokenAt = now;

    window.speechSynthesis.speak(utterance);
    return true;
  }

  stop(): void {
    if (!isSpeechSynthesisSupported()) return;
    this.isCurrentlySpeaking = false;
    this.activePriority = 'normal';
    window.speechSynthesis.cancel();
  }
}

export const textToSpeechService = new TextToSpeechManager();
