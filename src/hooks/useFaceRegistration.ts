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

const REQUIRED_SAMPLES = 5;

const SAMPLE_PROMPTS = [
  'Perfect. I have detected a face. Hold steady for a moment.',
  'Great. Keep facing the camera slightly turned if needed.',
  'Capturing additional facial angles for reliability.',
  'Almost done. Hold steady.',
  'Final sample captured.',
];

export interface UseFaceRegistrationOptions {
  userId: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraStatus: CameraStatus;
  onStartCamera: () => Promise<boolean>;
  onSpeakPrompt: (
    text: string,
    priority?: 'high' | 'normal',
    expectReply?: boolean
  ) => void;
  ensureRecognitionWorker: () => FaceRecognitionWorkerClient;
  onEnrollmentSaved: () => Promise<void>;
  onSamplesCapturedForNaming?: () => void;
}

export function useFaceRegistration({
  userId,
  videoRef,
  cameraStatus,
  onStartCamera,
  onSpeakPrompt,
  ensureRecognitionWorker,
  onEnrollmentSaved,
  onSamplesCapturedForNaming,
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
  const [targetContactId, setTargetContactId] = useState<string | undefined>(
    undefined
  );

  const embeddingsRef = useRef<number[][]>([]);
  const qualityWeightsRef = useRef<number[]>([]);
  const cancelTokenRef = useRef(0);
  const lastFeedbackAtRef = useRef(0);
  const onSamplesReadyRef = useRef(onSamplesCapturedForNaming);
  onSamplesReadyRef.current = onSamplesCapturedForNaming;

  const cancelRegistration = useCallback(() => {
    cancelTokenRef.current += 1;
    embeddingsRef.current = [];
    qualityWeightsRef.current = [];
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

  const persistExistingOrNewContact = useCallback(
    async (details: {
      contactId?: string;
      fullName: string;
      phoneNumber?: string;
      relationship?: string;
      notes?: string;
    }) => {
      if (!userId) {
        throw new Error('Please sign in first.');
      }
      if (embeddingsRef.current.length === 0) {
        throw new Error(
          'No facial embeddings captured. Please start registration again.'
        );
      }

      const cleanName = details.fullName.trim();
      if (!cleanName) {
        throw new Error('Please provide the person’s name.');
      }

      setRegState('SAVING');
      setError(null);
      setQualityFeedback(`Encrypting and saving profile for ${cleanName}…`);

      try {
        let contactId = details.contactId ?? targetContactId;
        if (!contactId) {
          const created = await createUserContact(userId, {
            fullName: cleanName,
            phoneNumber: details.phoneNumber?.trim() ?? '',
            relationship: details.relationship?.trim() || undefined,
            notes: details.notes?.trim() || undefined,
            contactSource: 'sightmate',
            consentGiven: true,
          });
          contactId = created.id;
        }

        await saveContactFacialProfile({
          userId,
          contactId,
          embeddings: embeddingsRef.current,
          qualityWeights: qualityWeightsRef.current,
        });
        await onEnrollmentSaved();

        embeddingsRef.current = [];
        qualityWeightsRef.current = [];
        setTargetContactId(undefined);
        setRegState('COMPLETE');
        setQualityFeedback(
          `${cleanName} has been successfully registered with encrypted facial recognition.`
        );
        onSpeakPrompt(
          `${cleanName} has been successfully registered. I will now recognise them whenever I detect them.`,
          'high',
          false
        );
      } catch (err) {
        setRegState('ERROR');
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to save contact profile.';
        setError(msg);
        onSpeakPrompt(msg, 'high', false);
      }
    },
    [onEnrollmentSaved, onSpeakPrompt, targetContactId, userId]
  );

  const startRegistration = useCallback(
    async (
      options: {
        contact?: ContactRecord;
        draft?: ContactInput;
        viaVoice?: boolean;
      } = {}
    ) => {
      if (!userId) {
        const msg = 'Please sign in to register contacts and facial profiles.';
        setError(msg);
        onSpeakPrompt(msg, 'high', false);
        return;
      }

      if (
        !consentConfirmed &&
        !options.viaVoice &&
        !options.draft?.consentGiven
      ) {
        const msg =
          'Please confirm informed consent before registering a facial profile.';
        setError(msg);
        onSpeakPrompt(msg, 'high', false);
        return;
      }

      if ((options.viaVoice || options.draft?.consentGiven) && !consentConfirmed) {
        setConsentConfirmed(true);
      }

      setError(null);
      embeddingsRef.current = [];
      qualityWeightsRef.current = [];
      setSamplesCollected(0);
      setLastQuality(null);

      setTargetContactId(options.contact?.id);
      setPendingName(
        options.contact?.fullName ?? options.draft?.fullName ?? ''
      );
      setPendingPhone(
        options.contact?.phoneNumber ?? options.draft?.phoneNumber ?? ''
      );
      setPendingRelationship(
        options.contact?.relationship ?? options.draft?.relationship ?? ''
      );
      setPendingNotes(options.contact?.notes ?? options.draft?.notes ?? '');

      if (cameraStatus !== 'active') {
        const started = await onStartCamera();
        if (!started) {
          setRegState('ERROR');
          const msg =
            'Camera could not be started for face registration. Please allow camera access.';
          setError(msg);
          onSpeakPrompt(msg, 'high', false);
          return;
        }
      }

      ensureRecognitionWorker();

      setRegState('CAPTURING');
      setQualityFeedback(
        'Please ask the person to stand in front of the camera.'
      );
      onSpeakPrompt(
        options.contact
          ? `Sure. Enrolling face for ${options.contact.fullName}. Please ask them to stand in front of the camera.`
          : 'Sure. Please ask the person to stand in front of the camera. I will try to detect their face.',
        'high',
        false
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
          const msg =
            'I cannot see a face clearly. Please move slightly towards the camera.';
          setQualityFeedback(msg);
          if (Date.now() - lastFeedbackAtRef.current > 4500) {
            lastFeedbackAtRef.current = Date.now();
            onSpeakPrompt(msg, 'normal', false);
          }
          timerId = window.setTimeout(() => void stepCapture(), 450);
          return;
        }

        if (faceRes.faces.length > 1) {
          const msg = `I can see ${faceRes.faces.length} people. Please make sure only the person you want to register is in front of the camera.`;
          setQualityFeedback(msg);
          if (Date.now() - lastFeedbackAtRef.current > 4500) {
            lastFeedbackAtRef.current = Date.now();
            onSpeakPrompt(msg, 'normal', false);
          }
          timerId = window.setTimeout(() => void stepCapture(), 500);
          return;
        }

        const primaryFace = faceRes.faces[0];
        const aligned = assessAndAlignFace(
          scratchCanvas,
          w,
          h,
          primaryFace,
          true
        );
        if (!aligned) {
          timerId = window.setTimeout(() => void stepCapture(), 400);
          return;
        }

        setLastQuality(aligned.quality);
        if (!aligned.quality.suitable) {
          setQualityFeedback(aligned.quality.reason);
          if (Date.now() - lastFeedbackAtRef.current > 4500) {
            lastFeedbackAtRef.current = Date.now();
            onSpeakPrompt(aligned.quality.reason, 'normal', false);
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
        qualityWeightsRef.current.push(aligned.quality.qualityScore || 0.7);
        const count = embeddingsRef.current.length;
        setSamplesCollected(count);

        if (count === 1 && !targetContactId && !pendingName.trim()) {
          lastFeedbackAtRef.current = Date.now();
          onSpeakPrompt('Perfect. I have detected a face.', 'normal', false);
        }

        if (count >= REQUIRED_SAMPLES) {
          // Pre-selected existing contact or pre-filled manual form saves immediately.
          if (targetContactId || pendingName.trim()) {
            await persistExistingOrNewContact({
              contactId: targetContactId,
              fullName: pendingName.trim(),
              phoneNumber: pendingPhone.trim(),
              relationship: pendingRelationship.trim(),
              notes: pendingNotes.trim(),
            });
            return;
          }

          setRegState('NAMING');
          setQualityFeedback(
            'Face samples captured. Waiting for contact name…'
          );
          if (onSamplesReadyRef.current) {
            onSamplesReadyRef.current();
          } else {
            onSpeakPrompt("What is this person's name?", 'high', true);
          }
          return;
        }

        setRegState('CAPTURING');
        const hint =
          SAMPLE_PROMPTS[count] ?? 'Hold steady for next sample…';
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
        onSpeakPrompt(msg, 'high', false);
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
    pendingName,
    pendingNotes,
    pendingPhone,
    pendingRelationship,
    persistExistingOrNewContact,
    regState,
    targetContactId,
    videoRef,
  ]);

  const submitContactDetailsAndSave = useCallback(
    async (details: {
      contactId?: string;
      fullName: string;
      phoneNumber?: string;
      relationship?: string;
      notes?: string;
    }) => {
      await persistExistingOrNewContact(details);
    },
    [persistExistingOrNewContact]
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
