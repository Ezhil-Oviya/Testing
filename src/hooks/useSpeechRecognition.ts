import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isSpeechRecognitionSupported,
  speechRecognitionService,
} from '../services/speechRecognitionService';
import { textToSpeechService } from '../services/textToSpeechService';
import type { AudioSettings } from '../types/conversation';
import { playMicBeep } from '../utils/audioCue';

export interface UseSpeechRecognitionOptions {
  audioSettings: AudioSettings;
  pauseWakeWord?: boolean;
  onFinalTranscript?: (transcript: string) => void;
  onStatusAnnouncement?: (text: string, speakAloud?: boolean) => void;
}

export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions
) {
  const [isPreparing, setIsPreparing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [isWakeWordListening, setIsWakeWordListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const supported = isSpeechRecognitionSupported();

  const startSeqRef = useRef(0);
  const beepAbortRef = useRef<AbortController | null>(null);
  const wakeResumeTimerRef = useRef<number | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const abortPendingBeep = useCallback(() => {
    if (beepAbortRef.current) {
      beepAbortRef.current.abort();
      beepAbortRef.current = null;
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

    abortPendingBeep();
    speechRecognitionService.stopWakeWordListener();
    setIsWakeWordListening(false);
    speechRecognitionService.abort();
    textToSpeechService.stop();

    const seq = ++startSeqRef.current;
    const controller = new AbortController();
    beepAbortRef.current = controller;

    setError(null);
    setTranscript('');
    setIsListening(false);
    setIsPreparing(true);

    const beepVolume = Math.max(
      0.08,
      Math.min(0.45, (optionsRef.current.audioSettings?.volume ?? 1) * 0.3)
    );

    void playMicBeep({
      volume: beepVolume,
      signal: controller.signal,
    }).finally(() => {
      if (beepAbortRef.current === controller) {
        beepAbortRef.current = null;
      }
      if (startSeqRef.current !== seq) {
        setIsPreparing(false);
        return;
      }
      beginRecognition(seq);
    });
  }, [abortPendingBeep, beginRecognition, supported]);

  const stopListening = useCallback(() => {
    startSeqRef.current += 1;
    abortPendingBeep();
    speechRecognitionService.stop();
    setIsPreparing(false);
    setIsListening(false);
  }, [abortPendingBeep]);

  const toggleWakeWord = useCallback(() => {
    if (!supported) {
      const msg =
        'Voice input is not supported in this browser. Please type your question below.';
      setError(msg);
      optionsRef.current.onStatusAnnouncement?.(msg, true);
      return;
    }

    setError(null);
    setWakeWordEnabled((prev) => {
      const next = !prev;
      if (!next) {
        speechRecognitionService.stopWakeWordListener();
        setIsWakeWordListening(false);
      } else {
        optionsRef.current.onStatusAnnouncement?.(
          'Wake word listening enabled. Say kural to activate the microphone.',
          false
        );
      }
      return next;
    });
  }, [supported]);

  useEffect(() => {
    if (wakeResumeTimerRef.current !== null) {
      window.clearTimeout(wakeResumeTimerRef.current);
      wakeResumeTimerRef.current = null;
    }

    const shouldPause =
      !supported ||
      !wakeWordEnabled ||
      isPreparing ||
      isListening ||
      Boolean(options.pauseWakeWord);

    if (shouldPause) {
      speechRecognitionService.stopWakeWordListener();
      setIsWakeWordListening(false);
      return;
    }

    // Small settle delay ensures recent TTS or mic stop finishes before resuming wake-word capture.
    wakeResumeTimerRef.current = window.setTimeout(() => {
      wakeResumeTimerRef.current = null;
      speechRecognitionService.startWakeWordListener({
        onListeningChange: (listening) => {
          setIsWakeWordListening(listening);
        },
        onWakeWord: (trailingCommand) => {
          setIsWakeWordListening(false);
          if (!trailingCommand) {
            startListening();
            return;
          }

          // User spoke "kural <command>" in a single breath: play confirmation beep, then run command.
          abortPendingBeep();
          textToSpeechService.stop();
          const seq = ++startSeqRef.current;
          const controller = new AbortController();
          beepAbortRef.current = controller;

          setError(null);
          setTranscript(trailingCommand);
          setIsPreparing(true);

          const beepVolume = Math.max(
            0.08,
            Math.min(0.45, (optionsRef.current.audioSettings?.volume ?? 1) * 0.3)
          );

          void playMicBeep({
            volume: beepVolume,
            signal: controller.signal,
          }).finally(() => {
            if (beepAbortRef.current === controller) {
              beepAbortRef.current = null;
            }
            setIsPreparing(false);
            if (startSeqRef.current !== seq) return;
            optionsRef.current.onFinalTranscript?.(trailingCommand);
          });
        },
        onFatalError: (_code, message) => {
          setWakeWordEnabled(false);
          setIsWakeWordListening(false);
          setError(message);
          optionsRef.current.onStatusAnnouncement?.(message, true);
        },
      });
    }, 300);

    return () => {
      if (wakeResumeTimerRef.current !== null) {
        window.clearTimeout(wakeResumeTimerRef.current);
        wakeResumeTimerRef.current = null;
      }
    };
  }, [
    abortPendingBeep,
    isListening,
    isPreparing,
    options.pauseWakeWord,
    startListening,
    supported,
    wakeWordEnabled,
  ]);

  useEffect(() => {
    return () => {
      startSeqRef.current += 1;
      abortPendingBeep();
      speechRecognitionService.stopWakeWordListener();
      speechRecognitionService.abort();
    };
  }, [abortPendingBeep]);

  return {
    supported,
    isPreparing,
    isListening,
    wakeWordEnabled,
    isWakeWordListening,
    toggleWakeWord,
    setWakeWordEnabled,
    transcript,
    setTranscript,
    error,
    clearError: () => setError(null),
    startListening,
    stopListening,
  };
}
