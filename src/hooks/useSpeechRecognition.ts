import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AssistantState,
  WakeWordEngineMode,
  WakeWordMetrics,
} from '../types/calling';
import type { AudioSettings } from '../types/conversation';
import {
  isSpeechRecognitionSupported,
  speechRecognitionService,
} from '../services/speechRecognitionService';
import { textToSpeechService } from '../services/textToSpeechService';
import {
  KuralWakeWordEngine,
  recordKuralCalibrationSample,
} from '../services/wakeWordEngine';
import {
  clearKuralTemplates,
  listKuralTemplates,
  saveKuralTemplate,
} from '../services/wakeWordTemplateStore';
import { playMicBeep } from '../utils/audioCue';

const INITIAL_WAKE_METRICS: WakeWordMetrics = {
  engineActive: 'off',
  vadSpeechActive: false,
  noiseFloorDb: -52,
  snrDb: 0,
  calibratedTemplateCount: 0,
  lastDetectionLatencyMs: null,
  lastDetectionSource: null,
  lastConfidence: null,
  detectionsCount: 0,
  falseWakeRejectsCount: 0,
};

export interface UseSpeechRecognitionOptions {
  userId?: string | null;
  audioSettings: AudioSettings;
  pauseWakeWord?: boolean;
  isSpeaking?: boolean;
  onFinalTranscript?: (transcript: string) => void;
  onStatusAnnouncement?: (text: string, speakAloud?: boolean) => void;
}

export function useSpeechRecognition(options: UseSpeechRecognitionOptions) {
  const [isPreparing, setIsPreparing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [isWakeWordListening, setIsWakeWordListening] = useState(false);
  const [wakeWordMode, setWakeWordMode] = useState<WakeWordEngineMode>('hybrid');
  const [wakeMetrics, setWakeMetrics] =
    useState<WakeWordMetrics>(INITIAL_WAKE_METRICS);
  const [calibratingKws, setCalibratingKws] = useState(false);
  const [assistantState, setAssistantState] = useState<AssistantState>('IDLE');

  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const supported = isSpeechRecognitionSupported();

  const startSeqRef = useRef(0);
  const beepAbortRef = useRef<AbortController | null>(null);
  const wakeResumeTimerRef = useRef<number | null>(null);
  const wakeEngineRef = useRef<KuralWakeWordEngine | null>(null);
  const pendingFollowUpRef = useRef(false);
  const wasSpeakingRef = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const templateOwnerId = options.userId ?? 'default';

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
          setAssistantState('LISTENING');
          optionsRef.current.onStatusAnnouncement?.(
            'Listening for your command.',
            false
          );
        },
        onInterimResult: (interim) => {
          setTranscript(interim);
        },
        onFinalResult: (finalText) => {
          setTranscript(finalText);
          setAssistantState('PROCESSING');
          optionsRef.current.onFinalTranscript?.(finalText);
        },
        onError: (code, message) => {
          if (code !== 'aborted') {
            setError(message);
            setAssistantState('ERROR');
            optionsRef.current.onStatusAnnouncement?.(message, true);
          } else {
            setAssistantState('IDLE');
          }
          setIsListening(false);
        },
        onEnd: () => {
          setIsListening(false);
          setAssistantState((prev) =>
            prev === 'LISTENING' ? 'IDLE' : prev
          );
        },
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not start microphone recording. Please try again.';
      setError(msg);
      setIsListening(false);
      setAssistantState('ERROR');
      optionsRef.current.onStatusAnnouncement?.(msg, true);
    }
  }, []);

  const startListening = useCallback(() => {
    if (!supported) {
      const msg =
        'Voice input is not supported in this browser. Please type your question below.';
      setError(msg);
      setAssistantState('ERROR');
      optionsRef.current.onStatusAnnouncement?.(msg, true);
      return;
    }

    abortPendingBeep();
    wakeEngineRef.current?.stop();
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
    setAssistantState('WAKE_DETECTED');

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
        setAssistantState('IDLE');
        return;
      }
      beginRecognition(seq);
    });
  }, [abortPendingBeep, beginRecognition, supported]);

  const stopListening = useCallback(() => {
    startSeqRef.current += 1;
    pendingFollowUpRef.current = false;
    abortPendingBeep();
    speechRecognitionService.stop();
    setIsPreparing(false);
    setIsListening(false);
    setAssistantState('IDLE');
  }, [abortPendingBeep]);

  const scheduleFollowUpListen = useCallback(() => {
    pendingFollowUpRef.current = true;
  }, []);

  const cancelFollowUpListen = useCallback(() => {
    pendingFollowUpRef.current = false;
  }, []);

  // Automatically open mic after assistant finishes asking a conversational question.
  useEffect(() => {
    const speaking = Boolean(options.isSpeaking);
    const endedSpeaking = wasSpeakingRef.current && !speaking;
    wasSpeakingRef.current = speaking;

    if (!pendingFollowUpRef.current || speaking || isListening || isPreparing) {
      return undefined;
    }

    // If speech just finished, open the mic promptly; otherwise wait briefly for TTS onstart.
    const delayMs = endedSpeaking ? 260 : 950;
    const timer = window.setTimeout(() => {
      if (!pendingFollowUpRef.current) return;
      pendingFollowUpRef.current = false;
      if (supported) {
        startListening();
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    isListening,
    isPreparing,
    options.isSpeaking,
    startListening,
    supported,
  ]);

  // Load saved offline acoustic templates for current user.
  useEffect(() => {
    let active = true;
    void listKuralTemplates(templateOwnerId)
      .then((list) => {
        if (!active) return;
        wakeEngineRef.current?.setTemplates(list);
        setWakeMetrics((prev) => ({
          ...prev,
          calibratedTemplateCount: list.length,
        }));
      })
      .catch(() => {
        // Ignore IndexedDB unavailable in restricted environments.
      });
    return () => {
      active = false;
    };
  }, [templateOwnerId]);

  const toggleWakeWord = useCallback(() => {
    if (!supported && wakeMetrics.calibratedTemplateCount === 0 && wakeWordMode !== 'acoustic-offline') {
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
        wakeEngineRef.current?.stop();
        setIsWakeWordListening(false);
        setAssistantState('IDLE');
      } else {
        optionsRef.current.onStatusAnnouncement?.(
          'Wake word listening enabled. Say Kural to activate the microphone.',
          false
        );
      }
      return next;
    });
  }, [supported, wakeMetrics.calibratedTemplateCount, wakeWordMode]);

  const recordKuralCalibration = useCallback(async () => {
    setError(null);
    setCalibratingKws(true);
    wakeEngineRef.current?.stop();
    setIsWakeWordListening(false);
    speechRecognitionService.abort();
    textToSpeechService.stop();

    try {
      await playMicBeep({ volume: 0.22 });
      const tpl = await recordKuralCalibrationSample(templateOwnerId);
      await saveKuralTemplate(tpl);
      const updated = await listKuralTemplates(templateOwnerId);
      wakeEngineRef.current?.setTemplates(updated);
      setWakeMetrics((prev) => ({
        ...prev,
        calibratedTemplateCount: updated.length,
      }));
      optionsRef.current.onStatusAnnouncement?.(
        `Saved Kural voice calibration sample ${updated.length}.`,
        true
      );
      return updated.length;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to record Kural calibration sample.';
      setError(msg);
      optionsRef.current.onStatusAnnouncement?.(msg, true);
      return null;
    } finally {
      setCalibratingKws(false);
    }
  }, [templateOwnerId]);

  const clearKuralCalibration = useCallback(async () => {
    await clearKuralTemplates(templateOwnerId);
    wakeEngineRef.current?.setTemplates([]);
    setWakeMetrics((prev) => ({ ...prev, calibratedTemplateCount: 0 }));
    optionsRef.current.onStatusAnnouncement?.(
      'Cleared saved Kural acoustic calibration samples.',
      false
    );
  }, [templateOwnerId]);

  // Manage dedicated Kural wake-word engine lifecycle cleanly without mic conflicts.
  useEffect(() => {
    if (wakeResumeTimerRef.current !== null) {
      window.clearTimeout(wakeResumeTimerRef.current);
      wakeResumeTimerRef.current = null;
    }

    const canListenAcousticOffline =
      wakeWordMode === 'acoustic-offline' &&
      wakeMetrics.calibratedTemplateCount > 0;
    const shouldPause =
      (!supported && !canListenAcousticOffline) ||
      !wakeWordEnabled ||
      isPreparing ||
      isListening ||
      calibratingKws ||
      Boolean(options.pauseWakeWord);

    if (shouldPause) {
      wakeEngineRef.current?.stop();
      setIsWakeWordListening(false);
      return;
    }

    if (!wakeEngineRef.current) {
      wakeEngineRef.current = new KuralWakeWordEngine({
        onMetricsUpdate: (m) => {
          setWakeMetrics(m);
          setIsWakeWordListening(m.engineActive !== 'off');
        },
        onWakeDetected: ({ source, trailingCommand }) => {
          setIsWakeWordListening(false);
          setAssistantState('WAKE_DETECTED');

          if (!trailingCommand) {
            startListening();
            return;
          }

          // Inline command like "Kural, call Rahul": play activation beep, then dispatch intent.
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
            if (startSeqRef.current !== seq) {
              setAssistantState('IDLE');
              return;
            }
            setAssistantState(
              source === 'acoustic-dtw' ? 'LISTENING' : 'PROCESSING'
            );
            optionsRef.current.onFinalTranscript?.(trailingCommand);
          });
        },
        onFatalError: (_code, message) => {
          setWakeWordEnabled(false);
          setIsWakeWordListening(false);
          setError(message);
          setAssistantState('ERROR');
          optionsRef.current.onStatusAnnouncement?.(message, true);
        },
      });
    }

    wakeEngineRef.current.setMode(wakeWordMode);

    wakeResumeTimerRef.current = window.setTimeout(() => {
      wakeResumeTimerRef.current = null;
      void wakeEngineRef.current?.start().then(() => {
        setIsWakeWordListening(true);
      }).catch((err) => {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not start Kural wake-word listener.';
        setWakeWordEnabled(false);
        setIsWakeWordListening(false);
        setError(msg);
        setAssistantState('ERROR');
      });
    }, 280);

    return () => {
      if (wakeResumeTimerRef.current !== null) {
        window.clearTimeout(wakeResumeTimerRef.current);
        wakeResumeTimerRef.current = null;
      }
    };
  }, [
    abortPendingBeep,
    calibratingKws,
    isListening,
    isPreparing,
    options.pauseWakeWord,
    startListening,
    supported,
    wakeMetrics.calibratedTemplateCount,
    wakeWordEnabled,
    wakeWordMode,
  ]);

  useEffect(() => {
    return () => {
      startSeqRef.current += 1;
      abortPendingBeep();
      wakeEngineRef.current?.stop();
      speechRecognitionService.abort();
    };
  }, [abortPendingBeep]);

  return {
    supported,
    isPreparing,
    isListening,
    wakeWordEnabled,
    isWakeWordListening,
    wakeWordMode,
    setWakeWordMode,
    wakeMetrics,
    calibratingKws,
    assistantState,
    setAssistantState,
    toggleWakeWord,
    setWakeWordEnabled,
    recordKuralCalibration,
    clearKuralCalibration,
    transcript,
    setTranscript,
    error,
    clearError: () => setError(null),
    startListening,
    stopListening,
    scheduleFollowUpListen,
    cancelFollowUpListen,
  };
}
