import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isSpeechRecognitionSupported,
  speechRecognitionService,
} from '../services/speechRecognitionService';
import {
  isSpeechSynthesisSupported,
  textToSpeechService,
} from '../services/textToSpeechService';
import type { AudioSettings } from '../types/conversation';

export interface UseSpeechRecognitionOptions {
  audioSettings: AudioSettings;
  onFinalTranscript?: (transcript: string) => void;
  onStatusAnnouncement?: (text: string, speakAloud?: boolean) => void;
}

export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions
) {
  const [isPreparing, setIsPreparing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const supported = isSpeechRecognitionSupported();

  const startSeqRef = useRef(0);
  const cueTimerRef = useRef<number | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearCueTimer = useCallback(() => {
    if (cueTimerRef.current !== null) {
      window.clearTimeout(cueTimerRef.current);
      cueTimerRef.current = null;
    }
  }, []);

  const beginRecognition = useCallback((seq: number) => {
    if (startSeqRef.current !== seq) return;
    setIsPreparing(false);

    try {
      speechRecognitionService.start({
        onStart: () => {
          if (startSeqRef.current !== seq) {
            speechRecognitionService.abort();
            return;
          }
          setIsListening(true);
          // Do not speak aloud here so TTS never overlaps with microphone recording.
          optionsRef.current.onStatusAnnouncement?.(
            'Listening for your question.',
            false
          );
        },
        onInterimResult: (interim) => {
          setTranscript(interim);
        },
        onFinalResult: (finalText) => {
          setTranscript(finalText);
          optionsRef.current.onFinalTranscript?.(finalText);
        },
        onError: (code, message) => {
          if (code !== 'aborted') {
            setError(message);
            optionsRef.current.onStatusAnnouncement?.(message, true);
          }
          setIsListening(false);
        },
        onEnd: () => {
          setIsListening(false);
        },
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not start microphone recording. Please try again.';
      setError(msg);
      setIsListening(false);
      optionsRef.current.onStatusAnnouncement?.(msg, true);
    }
  }, []);

  const startListening = useCallback(() => {
    if (!supported) {
      const msg =
        'Voice input is not supported in this browser. Please type your question below.';
      setError(msg);
      optionsRef.current.onStatusAnnouncement?.(msg, true);
      return;
    }

    clearCueTimer();
    speechRecognitionService.abort();
    const seq = ++startSeqRef.current;

    setError(null);
    setTranscript('');
    setIsListening(false);

    if (!isSpeechSynthesisSupported()) {
      beginRecognition(seq);
      return;
    }

    setIsPreparing(true);
    optionsRef.current.onStatusAnnouncement?.('Mic started', false);

    let settled = false;
    const finishCue = () => {
      if (settled) return;
      settled = true;
      clearCueTimer();
      beginRecognition(seq);
    };

    // Safety fallback in case a browser speech engine fails to fire utterance.onend.
    cueTimerRef.current = window.setTimeout(finishCue, 4000);

    const started = textToSpeechService.speak(
      'Mic started',
      optionsRef.current.audioSettings,
      {
        force: true,
        onEnd: finishCue,
        onError: finishCue,
      }
    );

    if (!started) {
      finishCue();
    }
  }, [beginRecognition, clearCueTimer, supported]);

  const stopListening = useCallback(() => {
    startSeqRef.current += 1;
    clearCueTimer();
    if (isPreparing) {
      textToSpeechService.stop();
    }
    speechRecognitionService.stop();
    setIsPreparing(false);
    setIsListening(false);
  }, [clearCueTimer, isPreparing]);

  useEffect(() => {
    return () => {
      startSeqRef.current += 1;
      clearCueTimer();
      speechRecognitionService.abort();
    };
  }, [clearCueTimer]);

  return {
    supported,
    isPreparing,
    isListening,
    transcript,
    setTranscript,
    error,
    clearError: () => setError(null),
    startListening,
    stopListening,
  };
}
