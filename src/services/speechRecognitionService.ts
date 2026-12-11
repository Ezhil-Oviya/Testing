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

export interface WakeWordMatch {
  detected: boolean;
  command: string;
  exact?: boolean;
}

// Direct Tamil-origin "kural" (pronounced ku-ral: குரல் / குறள்) spellings.
const KURAL_EXACT_PATTERN =
  /(?:^|[\s"'.,!?;:(\[-])((?:k+u+[\s-]?r+[a]+l+u*|குரல்|குறள்))(?=$|[\s"'.,!?;:)\]-])/iu;

// Common English / Indian-English Web Speech API phonetic transcriptions for "ku-ral"
// (e.g. kooral, kurral, koral, kurel, coral, choral, cural, qural, quoral, gural, kurl, curl).
const KURAL_PHONETIC_PATTERN =
  /(?:^|[\s"'.,!?;:(\[-])((?:(?:k|c|q|ch)(?:u|oo|uo|o)|g(?:u|oo))[\s-]?r+(?:a|aa|e|o|u)?l+(?:u|e)?)(?=$|[\s"'.,!?;:)\]-])/iu;

/**
 * Checks whether a transcript contains the secret wake word "kural" (pronounced ku-ral)
 * or its common ASR phonetic equivalents, and extracts any trailing command.
 */
export function extractKuralWakeCommand(text: string): WakeWordMatch | null {
  const trimmed = text.normalize('NFC').trim();
  if (!trimmed) return null;

  const exactMatch = KURAL_EXACT_PATTERN.exec(trimmed);
  const match = exactMatch ?? KURAL_PHONETIC_PATTERN.exec(trimmed);
  if (!match || match.index === undefined || !match[1]) {
    return null;
  }

  const tokenStart = match.index + (match[0].length - match[1].length);
  const afterWakeWord = trimmed
    .slice(tokenStart + match[1].length)
    .replace(/^[\s,.:;!?-]+/, '')
    .trim();

  return {
    detected: true,
    command: afterWakeWord,
    exact: Boolean(exactMatch),
  };
}

export interface WakeWordCallbacks {
  onListeningChange?: (listening: boolean) => void;
  onWakeWord: (trailingCommand: string) => void;
  onFatalError?: (errorCode: string, message: string) => void;
}

class SpeechRecognitionManager {
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private latestTranscript = '';
  private emittedFinal = false;

  private wakeRecognition: SpeechRecognitionInstanceLike | null = null;
  private wakeActive = false;
  private wakeCallbacks: WakeWordCallbacks | null = null;
  private wakeRestartTimer: number | null = null;
  private wakeInterimTimer: number | null = null;
  private wakeTriggered = false;

  private clearWakeTimers(): void {
    if (this.wakeRestartTimer !== null) {
      window.clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
    if (this.wakeInterimTimer !== null) {
      window.clearTimeout(this.wakeInterimTimer);
      this.wakeInterimTimer = null;
    }
  }

  start(callbacks: SpeechRecognitionCallbacks): void {
    const Constructor = getSpeechRecognitionConstructor();
    if (!Constructor) {
      callbacks.onError?.(
        'unsupported',
        'Voice input is not supported in this browser. Please use the text input box below.'
      );
      return;
    }

    // Ensure passive wake-word listening yields the microphone cleanly.
    this.stopWakeWordListener();
    this.abort();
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

  startWakeWordListener(callbacks: WakeWordCallbacks): void {
    const Constructor = getSpeechRecognitionConstructor();
    if (!Constructor) {
      callbacks.onFatalError?.(
        'unsupported',
        'Wake word listening is not supported in this browser.'
      );
      return;
    }

    // Never run wake-word listener concurrently with active command capture.
    if (this.recognition) {
      return;
    }

    this.wakeCallbacks = callbacks;
    if (this.wakeActive && this.wakeRecognition) {
      return;
    }

    this.wakeActive = true;
    this.wakeTriggered = false;
    this.clearWakeTimers();
    this.spawnWakeRecognition(Constructor);
  }

  private spawnWakeRecognition(Constructor: SpeechRecognitionConstructor): void {
    if (!this.wakeActive || this.recognition) return;

    if (this.wakeRecognition) {
      try {
        this.wakeRecognition.abort();
      } catch {
        // Ignore cleanup errors.
      }
      this.wakeRecognition = null;
    }

    const recognition = new Constructor();
    recognition.lang =
      typeof navigator !== 'undefined' && navigator.language?.startsWith('en')
        ? navigator.language
        : 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    const triggerWake = (trailingCommand: string) => {
      if (this.wakeTriggered || !this.wakeActive) return;
      this.wakeTriggered = true;
      const cb = this.wakeCallbacks;
      this.stopWakeWordListener();
      cb?.onWakeWord(trailingCommand);
    };

    recognition.onstart = () => {
      if (this.wakeActive) {
        this.wakeCallbacks?.onListeningChange?.(true);
      }
    };

    recognition.onresult = (event) => {
      if (!this.wakeActive || this.wakeTriggered) return;

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        let matched: WakeWordMatch | null = null;

        for (let alt = 0; alt < result.length; alt++) {
          const candidate = result[alt]?.transcript ?? '';
          const parsed = extractKuralWakeCommand(candidate);
          if (parsed?.detected) {
            if (parsed.exact) {
              matched = parsed;
              break;
            }
            if (!matched) {
              matched = parsed;
            }
          }
        }

        if (!matched) continue;

        if (result.isFinal) {
          this.clearWakeTimers();
          triggerWake(matched.command);
          return;
        }

        // Brief settle delay on interim matches so "kural <command>" is not cut mid-phrase,
        // while standalone "kural" (ku-ral) still activates promptly.
        if (this.wakeInterimTimer !== null) {
          window.clearTimeout(this.wakeInterimTimer);
        }
        const capturedCommand = matched.command;
        this.wakeInterimTimer = window.setTimeout(() => {
          this.wakeInterimTimer = null;
          triggerWake(capturedCommand);
        }, 420);
        return;
      }
    };

    recognition.onerror = (event) => {
      this.clearWakeTimers();
      this.wakeCallbacks?.onListeningChange?.(false);

      if (
        event.error === 'not-allowed' ||
        event.error === 'service-not-allowed' ||
        event.error === 'audio-capture'
      ) {
        const cb = this.wakeCallbacks;
        this.stopWakeWordListener();
        cb?.onFatalError?.(event.error, mapRecognitionError(event.error));
      }
    };

    recognition.onend = () => {
      this.wakeRecognition = null;
      this.wakeCallbacks?.onListeningChange?.(false);

      if (!this.wakeActive || this.wakeTriggered || this.recognition) {
        return;
      }

      this.wakeRestartTimer = window.setTimeout(() => {
        this.wakeRestartTimer = null;
        if (!this.wakeActive || this.wakeTriggered || this.recognition) return;
        const NextCtor = getSpeechRecognitionConstructor();
        if (NextCtor) {
          this.spawnWakeRecognition(NextCtor);
        }
      }, 250);
    };

    this.wakeRecognition = recognition;
    try {
      recognition.start();
    } catch {
      this.wakeRecognition = null;
      this.wakeCallbacks?.onListeningChange?.(false);
    }
  }

  stopWakeWordListener(): void {
    this.wakeActive = false;
    this.wakeCallbacks?.onListeningChange?.(false);
    this.clearWakeTimers();
    if (!this.wakeRecognition) return;
    try {
      this.wakeRecognition.abort();
    } catch {
      // Ignore invalid state errors.
    }
    this.wakeRecognition = null;
  }
}

export const speechRecognitionService = new SpeechRecognitionManager();
