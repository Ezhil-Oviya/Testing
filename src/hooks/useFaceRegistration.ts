import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraStatus } from '../types/camera';
import type {
  DecryptedPersonProfile,
  FaceQualityReport,
  FaceRegistrationState,
  RegisteredPersonSummary,
} from '../types/faceRecognition';
import { detectFacesForVideoFrame } from '../services/faceDetectionService';
import { assessAndAlignFace } from '../services/faceQualityService';
import { FaceRecognitionWorkerClient } from '../services/faceRecognitionService';
import {
  deleteAllRegisteredPeople,
  deleteRegisteredPerson,
  listRegisteredPeople,
  loadDecryptedProfiles,
  renameRegisteredPerson,
  saveRegisteredPerson,
} from '../services/faceStorageService';

const REQUIRED_SAMPLES = 4;

export interface UseFaceRegistrationOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraStatus: CameraStatus;
  onStartCamera: () => Promise<boolean>;
  onSpeakPrompt: (text: string, priority?: 'high' | 'normal') => void;
  ensureRecognitionWorker: () => FaceRecognitionWorkerClient;
}

export function useFaceRegistration({
  videoRef,
  cameraStatus,
  onStartCamera,
  onSpeakPrompt,
  ensureRecognitionWorker,
}: UseFaceRegistrationOptions) {
  const [regState, setRegState] = useState<FaceRegistrationState>('IDLE');
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [samplesCollected, setSamplesCollected] = useState(0);
  const [qualityFeedback, setQualityFeedback] = useState<string>('');
  const [lastQuality, setLastQuality] = useState<FaceQualityReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingName, setPendingName] = useState<string>('');
  const [reRegisterId, setReRegisterId] = useState<string | undefined>(undefined);

  const [registeredPeople, setRegisteredPeople] = useState<
    RegisteredPersonSummary[]
  >([]);
  const [decryptedProfiles, setDecryptedProfiles] = useState<
    DecryptedPersonProfile[]
  >([]);

  const embeddingsRef = useRef<number[][]>([]);
  const cancelTokenRef = useRef(0);
  const lastFeedbackAtRef = useRef(0);

  const refreshProfiles = useCallback(async () => {
    try {
      const [summaries, decrypted] = await Promise.all([
        listRegisteredPeople(),
        loadDecryptedProfiles(),
      ]);
      setRegisteredPeople(summaries);
      setDecryptedProfiles(decrypted);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load local face registrations.'
      );
    }
  }, []);

  useEffect(() => {
    void refreshProfiles();
  }, [refreshProfiles]);

  const cancelRegistration = useCallback(() => {
    cancelTokenRef.current += 1;
    embeddingsRef.current = [];
    setRegState('IDLE');
    setSamplesCollected(0);
    setQualityFeedback('');
    setLastQuality(null);
    setPendingName('');
    setReRegisterId(undefined);
    setError(null);
  }, []);

  const startRegistration = useCallback(
    async (options: {
      reRegisterPerson?: RegisteredPersonSummary;
      viaVoice?: boolean;
    } = {}) => {
      if (!consentConfirmed && !options.viaVoice) {
        const msg =
          'Please confirm informed consent before registering a person.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
        return;
      }

      // Voice-driven registration explicitly initiated by the user implies consent confirmation;
      // mark consent checkbox so UI stays synchronized.
      if (options.viaVoice && !consentConfirmed) {
        setConsentConfirmed(true);
      }

      setError(null);
      embeddingsRef.current = [];
      setSamplesCollected(0);
      setLastQuality(null);
      setReRegisterId(options.reRegisterPerson?.id);
      setPendingName(options.reRegisterPerson?.name ?? '');

      if (cameraStatus !== 'active') {
        const started = await onStartCamera();
        if (!started) {
          setRegState('ERROR');
          setError('Camera could not be started for face registration.');
          return;
        }
      }

      // Ensure ArcFace ONNX worker starts loading immediately.
      ensureRecognitionWorker();

      setRegState('CAPTURING');
      setQualityFeedback("Position the person's face in front of the camera.");
      onSpeakPrompt(
        options.reRegisterPerson
          ? `Re-registering ${options.reRegisterPerson.name}. Please position their face in front of the camera.`
          : "Please position the person's face in front of the camera.",
        'high'
      );
    },
    [
      cameraStatus,
      consentConfirmed,
      ensureRecognitionWorker,
      onSpeakPrompt,
      onStartCamera,
    ]
  );

  // Capture loop during CAPTURING state — collects REQUIRED_SAMPLES quality-checked embeddings.
  useEffect(() => {
    if (regState !== 'CAPTURING') return;
    if (cameraStatus !== 'active') {
      setRegState('ERROR');
      setError('Camera stopped during registration.');
      return;
    }

    const token = ++cancelTokenRef.current;
    let timerId: number | null = null;
    const scratchCanvas = document.createElement('canvas');

    const stepCapture = async () => {
      if (cancelTokenRef.current !== token) return;

      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) {
        timerId = window.setTimeout(() => void stepCapture(), 250);
        return;
      }

      const targetW = 640;
      const scale = Math.min(1, targetW / video.videoWidth);
      const w = Math.max(160, Math.round(video.videoWidth * scale));
      const h = Math.max(120, Math.round(video.videoHeight * scale));
      scratchCanvas.width = w;
      scratchCanvas.height = h;
      const ctx = scratchCanvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, w, h);

      try {
        const faceRes = await detectFacesForVideoFrame(
          scratchCanvas,
          w,
          performance.now()
        );
        if (cancelTokenRef.current !== token) return;

        if (faceRes.faces.length === 0) {
          const msg = 'No face detected. Please hold the face inside the frame.';
          setQualityFeedback(msg);
          if (Date.now() - lastFeedbackAtRef.current > 4500) {
            lastFeedbackAtRef.current = Date.now();
            onSpeakPrompt(msg, 'normal');
          }
          timerId = window.setTimeout(() => void stepCapture(), 450);
          return;
        }

        if (faceRes.faces.length > 1) {
          const msg =
            'Multiple faces visible. Please ensure only one person is in front of the camera.';
          setQualityFeedback(msg);
          if (Date.now() - lastFeedbackAtRef.current > 4500) {
            lastFeedbackAtRef.current = Date.now();
            onSpeakPrompt(msg, 'normal');
          }
          timerId = window.setTimeout(() => void stepCapture(), 500);
          return;
        }

        const primaryFace = faceRes.faces[0];
        const aligned = assessAndAlignFace(scratchCanvas, w, h, primaryFace, true);
        if (!aligned) {
          timerId = window.setTimeout(() => void stepCapture(), 400);
          return;
        }

        setLastQuality(aligned.quality);
        if (!aligned.quality.suitable) {
          setQualityFeedback(aligned.quality.reason);
          if (Date.now() - lastFeedbackAtRef.current > 4500) {
            lastFeedbackAtRef.current = Date.now();
            onSpeakPrompt(aligned.quality.reason, 'normal');
          }
          timerId = window.setTimeout(() => void stepCapture(), 450);
          return;
        }

        setRegState('PROCESSING');
        setQualityFeedback('Extracting facial embedding…');

        const worker = ensureRecognitionWorker();
        const { embedding } = await worker.extractEmbedding(aligned.imageData);
        if (cancelTokenRef.current !== token) return;

        embeddingsRef.current.push(embedding);
        const count = embeddingsRef.current.length;
        setSamplesCollected(count);

        if (count >= REQUIRED_SAMPLES) {
          setRegState('NAMING');
          setQualityFeedback(
            'Face samples captured. Please say or type the person’s name.'
          );
          onSpeakPrompt(
            reRegisterId
              ? 'Face samples captured. Confirm or say the person’s name to save.'
              : 'Face samples captured. Please tell me the person’s name.',
            'high'
          );
          return;
        }

        setRegState('CAPTURING');
        setQualityFeedback(
          `Captured sample ${count} of ${REQUIRED_SAMPLES}. Hold steady…`
        );
        timerId = window.setTimeout(() => void stepCapture(), 450);
      } catch (err) {
        if (cancelTokenRef.current !== token) return;
        setRegState('ERROR');
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed during face registration capture.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
      }
    };

    timerId = window.setTimeout(() => void stepCapture(), 500);

    return () => {
      cancelTokenRef.current += 1;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    cameraStatus,
    ensureRecognitionWorker,
    onSpeakPrompt,
    reRegisterId,
    regState,
    videoRef,
  ]);

  const submitPersonName = useCallback(
    async (suppliedName: string) => {
      const cleanName = suppliedName.trim();
      if (!cleanName) {
        setError('Please provide a valid name.');
        return;
      }
      if (embeddingsRef.current.length === 0) {
        setRegState('ERROR');
        setError('No facial embeddings captured. Please start registration again.');
        return;
      }

      setRegState('SAVING');
      setError(null);
      setQualityFeedback(`Encrypting and saving ${cleanName} locally…`);

      try {
        await saveRegisteredPerson({
          id: reRegisterId,
          name: cleanName,
          embeddings: embeddingsRef.current,
        });
        await refreshProfiles();
        embeddingsRef.current = [];
        setRegState('COMPLETE');
        setQualityFeedback(`${cleanName} registered locally with AES-GCM encryption.`);
        onSpeakPrompt(`${cleanName} has been registered successfully.`, 'high');
      } catch (err) {
        setRegState('ERROR');
        const msg =
          err instanceof Error ? err.message : 'Failed to save registration.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
      }
    },
    [onSpeakPrompt, reRegisterId, refreshProfiles]
  );

  const renamePerson = useCallback(
    async (id: string, newName: string) => {
      try {
        await renameRegisteredPerson(id, newName);
        await refreshProfiles();
        onSpeakPrompt(`Renamed to ${newName.trim()}.`, 'normal');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to rename person.');
      }
    },
    [onSpeakPrompt, refreshProfiles]
  );

  const deletePerson = useCallback(
    async (id: string, name: string) => {
      try {
        await deleteRegisteredPerson(id);
        await refreshProfiles();
        onSpeakPrompt(`Deleted registration for ${name}.`, 'normal');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete person.');
      }
    },
    [onSpeakPrompt, refreshProfiles]
  );

  const deleteAllPeople = useCallback(async () => {
    try {
      await deleteAllRegisteredPeople();
      await refreshProfiles();
      onSpeakPrompt('All registered face data has been deleted.', 'high');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to clear registered faces.'
      );
    }
  }, [onSpeakPrompt, refreshProfiles]);

  return {
    regState,
    requiredSamples: REQUIRED_SAMPLES,
    samplesCollected,
    consentConfirmed,
    setConsentConfirmed,
    qualityFeedback,
    lastQuality,
    error,
    pendingName,
    setPendingName,
    registeredPeople,
    decryptedProfiles,
    startRegistration,
    cancelRegistration,
    submitPersonName,
    renamePerson,
    deletePerson,
    deleteAllPeople,
    resetToIdle: cancelRegistration,
  };
}
