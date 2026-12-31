import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraStatus } from '../types/camera';
import type { ContactInput, ContactRecord } from '../types/contact';
import type {
  FaceQualityReport,
  FaceRegistrationState,
} from '../types/faceRecognition';
import {
  createUserContact,
  saveContactFacialProfile,
} from '../services/contactDatabaseService';
import { detectFacesForVideoFrame } from '../services/faceDetectionService';
import { assessAndAlignFace } from '../services/faceQualityService';
import { FaceRecognitionWorkerClient } from '../services/faceRecognitionService';

const REQUIRED_SAMPLES = 6;

const SAMPLE_PROMPTS = [
  'Hold steady and look straight ahead.',
  'Great. Slightly tilt or turn the face a little for another angle.',
  'Captured. Hold under clear lighting for the next sample.',
  'Halfway there. Look slightly toward the camera again.',
  'Almost done. One more natural angle.',
  'Final sample captured.',
];

export interface UseFaceRegistrationOptions {
  userId: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraStatus: CameraStatus;
  onStartCamera: () => Promise<boolean>;
  onSpeakPrompt: (text: string, priority?: 'high' | 'normal') => void;
  ensureRecognitionWorker: () => FaceRecognitionWorkerClient;
  onEnrollmentSaved: () => Promise<void>;
}

export function useFaceRegistration({
  userId,
  videoRef,
  cameraStatus,
  onStartCamera,
  onSpeakPrompt,
  ensureRecognitionWorker,
  onEnrollmentSaved,
}: UseFaceRegistrationOptions) {
  const [regState, setRegState] = useState<FaceRegistrationState>('IDLE');
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [samplesCollected, setSamplesCollected] = useState(0);
  const [qualityFeedback, setQualityFeedback] = useState<string>('');
  const [lastQuality, setLastQuality] = useState<FaceQualityReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [pendingName, setPendingName] = useState<string>('');
  const [pendingPhone, setPendingPhone] = useState<string>('');
  const [pendingRelationship, setPendingRelationship] = useState<string>('');
  const [pendingNotes, setPendingNotes] = useState<string>('');
  const [targetContactId, setTargetContactId] = useState<string | undefined>(undefined);

  const embeddingsRef = useRef<number[][]>([]);
  const cancelTokenRef = useRef(0);
  const lastFeedbackAtRef = useRef(0);

  const cancelRegistration = useCallback(() => {
    cancelTokenRef.current += 1;
    embeddingsRef.current = [];
    setRegState('IDLE');
    setSamplesCollected(0);
    setQualityFeedback('');
    setLastQuality(null);
    setPendingName('');
    setPendingPhone('');
    setPendingRelationship('');
    setPendingNotes('');
    setTargetContactId(undefined);
    setError(null);
  }, []);

  // Reset registration cleanly when authenticated user changes or signs out.
  useEffect(() => {
    cancelRegistration();
  }, [cancelRegistration, userId]);

  const startRegistration = useCallback(
    async (options: {
      contact?: ContactRecord;
      draft?: ContactInput;
      viaVoice?: boolean;
    } = {}) => {
      if (!userId) {
        const msg = 'Please sign in to register contacts and facial profiles.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
        return;
      }

      if (!consentConfirmed && !options.viaVoice && !options.draft?.consentGiven) {
        const msg =
          'Please confirm informed consent before registering a facial profile.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
        return;
      }

      if ((options.viaVoice || options.draft?.consentGiven) && !consentConfirmed) {
        setConsentConfirmed(true);
      }

      setError(null);
      embeddingsRef.current = [];
      setSamplesCollected(0);
      setLastQuality(null);

      setTargetContactId(options.contact?.id);
      setPendingName(options.contact?.fullName ?? options.draft?.fullName ?? '');
      setPendingPhone(options.contact?.phoneNumber ?? options.draft?.phoneNumber ?? '');
      setPendingRelationship(
        options.contact?.relationship ?? options.draft?.relationship ?? ''
      );
      setPendingNotes(options.contact?.notes ?? options.draft?.notes ?? '');

      if (cameraStatus !== 'active') {
        const started = await onStartCamera();
        if (!started) {
          setRegState('ERROR');
          setError('Camera could not be started for face registration.');
          return;
        }
      }

      ensureRecognitionWorker();

      setRegState('CAPTURING');
      setQualityFeedback("Position the person's face in front of the camera.");
      onSpeakPrompt(
        options.contact
          ? `Enrolling face for ${options.contact.fullName}. Please position their face in front of the camera.`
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
      userId,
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
          const msg = 'No face detected. Hold the face inside the camera frame.';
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
            'Multiple faces detected. Ensure only the contact to register is in front of the camera.';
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
          // If contact details (name + phone) were already entered before capture, save immediately!
          if (targetContactId || (pendingName.trim() && pendingPhone.trim())) {
            await persistContactAndBiometrics(
              pendingName.trim(),
              pendingPhone.trim(),
              pendingRelationship.trim(),
              pendingNotes.trim()
            );
            return;
          }

          setRegState('NAMING');
          setQualityFeedback(
            'Face samples captured. Enter the contact name and phone number below to save.'
          );
          onSpeakPrompt(
            'Face samples captured. Please enter or say the contact name and phone number.',
            'high'
          );
          return;
        }

        setRegState('CAPTURING');
        const hint = SAMPLE_PROMPTS[count] ?? 'Hold steady for next sample…';
        setQualityFeedback(
          `Captured sample ${count} of ${REQUIRED_SAMPLES}. ${hint}`
        );
        timerId = window.setTimeout(() => void stepCapture(), 550);
      } catch (err) {
        if (cancelTokenRef.current !== token) return;
        setRegState('ERROR');
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed during face enrollment capture.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
      }
    };

    const persistContactAndBiometrics = async (
      cleanName: string,
      cleanPhone: string,
      cleanRel: string,
      cleanNotes: string
    ) => {
      if (!userId) return;
      setRegState('SAVING');
      setQualityFeedback(`Encrypting and saving profile for ${cleanName}…`);
      try {
        let contactId = targetContactId;
        if (!contactId) {
          const created = await createUserContact(userId, {
            fullName: cleanName,
            phoneNumber: cleanPhone,
            relationship: cleanRel || undefined,
            notes: cleanNotes || undefined,
            consentGiven: true,
          });
          contactId = created.id;
        }
        await saveContactFacialProfile({
          userId,
          contactId,
          embeddings: embeddingsRef.current,
        });
        await onEnrollmentSaved();
        embeddingsRef.current = [];
        setRegState('COMPLETE');
        setQualityFeedback(
          `${cleanName} and their encrypted facial profile have been saved.`
        );
        onSpeakPrompt(`${cleanName} has been registered successfully.`, 'high');
      } catch (err) {
        setRegState('ERROR');
        const msg =
          err instanceof Error ? err.message : 'Failed to save contact profile.';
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
    onEnrollmentSaved,
    onSpeakPrompt,
    pendingName,
    pendingNotes,
    pendingPhone,
    pendingRelationship,
    regState,
    targetContactId,
    userId,
    videoRef,
  ]);

  const submitContactDetailsAndSave = useCallback(
    async (details: {
      fullName: string;
      phoneNumber: string;
      relationship?: string;
      notes?: string;
    }) => {
      if (!userId) {
        setError('Please sign in first.');
        return;
      }
      const cleanName = details.fullName.trim();
      const cleanPhone = details.phoneNumber.trim();
      if (!cleanName) {
        setError('Please enter the contact full name.');
        return;
      }
      if (!cleanPhone && !targetContactId) {
        setError('Please enter a valid phone number for voice calling.');
        return;
      }
      if (embeddingsRef.current.length === 0) {
        setRegState('ERROR');
        setError('No facial embeddings captured. Please start enrollment again.');
        return;
      }

      setRegState('SAVING');
      setError(null);
      setQualityFeedback(`Encrypting and saving ${cleanName}…`);

      try {
        let contactId = targetContactId;
        if (!contactId) {
          const created = await createUserContact(userId, {
            fullName: cleanName,
            phoneNumber: cleanPhone,
            relationship: details.relationship?.trim() || undefined,
            notes: details.notes?.trim() || undefined,
            consentGiven: true,
          });
          contactId = created.id;
        }
        await saveContactFacialProfile({
          userId,
          contactId,
          embeddings: embeddingsRef.current,
        });
        await onEnrollmentSaved();
        embeddingsRef.current = [];
        setRegState('COMPLETE');
        setQualityFeedback(
          `${cleanName} registered with ${REQUIRED_SAMPLES} encrypted facial embeddings.`
        );
        onSpeakPrompt(`${cleanName} has been registered successfully.`, 'high');
      } catch (err) {
        setRegState('ERROR');
        const msg =
          err instanceof Error ? err.message : 'Failed to save contact profile.';
        setError(msg);
        onSpeakPrompt(msg, 'high');
      }
    },
    [onEnrollmentSaved, onSpeakPrompt, targetContactId, userId]
  );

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
    pendingPhone,
    setPendingPhone,
    pendingRelationship,
    setPendingRelationship,
    pendingNotes,
    setPendingNotes,
    startRegistration,
    cancelRegistration,
    submitContactDetailsAndSave,
    resetToIdle: cancelRegistration,
  };
}
