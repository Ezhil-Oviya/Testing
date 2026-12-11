interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((this: SpeechRecognitionInstanceLike, ev: Event) => void) | null;
  onresult:
    | ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionEventLike) => void)
    | null;
  onerror:
    | ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionErrorEventLike) => void)
    | null;
  onend: ((this: SpeechRecognitionInstanceLike, ev: Event) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export interface SpeechRecognitionCallbacks {
  onStart?: () => void;
  onInterimResult?: (transcript: string) => void;
  onFinalResult?: (transcript: string) => void;
  onError?: (errorCode: string, message: string) => void;
  onEnd?: () => void;
}

function mapRecognitionError(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in browser settings or type your question below.';
    case 'audio-capture':
      return 'No microphone was detected. Connect a microphone or type your question below.';
    case 'no-speech':
      return 'No speech was detected. Please try speaking again or type your question.';
    case 'network':
      return 'Speech recognition requires a network connection in this browser. You can type your question instead.';
    case 'aborted':
      return 'Speech recognition stopped.';
    default:
      return `Speech recognition error (${errorCode}). Please try again or type your question.`;
  }
}

class SpeechRecognitionManager {
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private latestTranscript = '';
  private emittedFinal = false;

  start(callbacks: SpeechRecognitionCallbacks): void {
    const Constructor = getSpeechRecognitionConstructor();
    if (!Constructor) {
      callbacks.onError?.(
        'unsupported',
        'Voice input is not supported in this browser. Please use the text input box below.'
      );
      return;
    }

    this.stop();
    this.latestTranscript = '';
    this.emittedFinal = false;

    const recognition = new Constructor();
    recognition.lang =
      typeof navigator !== 'undefined' && navigator.language?.startsWith('en')
        ? navigator.language
        : 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      callbacks.onStart?.();
    };

    recognition.onresult = (event) => {
      let interim = '';
      let finalChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalChunk += text;
        } else {
          interim += text;
        }
      }

      if (finalChunk.trim()) {
        this.latestTranscript = finalChunk.trim();
        this.emittedFinal = true;
        callbacks.onFinalResult?.(this.latestTranscript);
      } else if (interim.trim()) {
        this.latestTranscript = interim.trim();
        callbacks.onInterimResult?.(this.latestTranscript);
      }
    };

    recognition.onerror = (event) => {
      callbacks.onError?.(event.error, mapRecognitionError(event.error));
    };

    recognition.onend = () => {
      // Some mobile browsers end recognition without marking the last interim result as final.
      if (!this.emittedFinal && this.latestTranscript.trim()) {
        this.emittedFinal = true;
        callbacks.onFinalResult?.(this.latestTranscript.trim());
      }
      this.recognition = null;
      callbacks.onEnd?.();
    };

    this.recognition = recognition;
    recognition.start();
  }

  stop(): void {
    if (!this.recognition) return;
    try {
      this.recognition.stop();
    } catch {
      // Ignore invalid state errors if already stopped.
    }
  }

  abort(): void {
    if (!this.recognition) return;
    try {
      this.recognition.abort();
    } catch {
      // Ignore invalid state errors.
    }
    this.recognition = null;
  }
}

export const speechRecognitionService = new SpeechRecognitionManager();
