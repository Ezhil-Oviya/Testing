import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Footprints,
  Mic,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AudioControls } from './components/AudioControls';
import { AuthPanel } from './components/AuthPanel';
import { CallBanner } from './components/CallBanner';
import { CameraView } from './components/CameraView';
import { ChatInterface } from './components/ChatInterface';
import { FaceDetectionPanel } from './components/FaceDetectionPanel';
import { FaceRegistrationPanel } from './components/FaceRegistrationPanel';
import { ObjectDetectionPanel } from './components/ObjectDetectionPanel';
import { SceneDescription } from './components/SceneDescription';
import { VoiceControls } from './components/VoiceControls';
import { useAuth } from './hooks/useAuth';
import { useCamera } from './hooks/useCamera';
import { useContacts } from './hooks/useContacts';
import { useContinuousPerception } from './hooks/useContinuousPerception';
import { useFaceRegistration } from './hooks/useFaceRegistration';
import { useSpeechRecognition } from './hooks/useSpeechRecognition';
import { useTextToSpeech } from './hooks/useTextToSpeech';
import {
  formatCallableContactsSummary,
  openDevicePhoneDialer,
  sanitizeAndValidatePhoneNumber,
  searchContactsForCall,
} from './services/callingService';
import { buildScopedConversationHistory } from './services/conversationService';
import { detectFacesInImage } from './services/faceDetectionService';
import {
  DEFAULT_RECOGNITION_THRESHOLD,
  FaceIdentityAnnouncer,
} from './services/faceRecognitionService';
import { detectObjectsInImage } from './services/objectDetectionService';
import { analyzeSceneWithBackend } from './services/sceneAnalysisService';
import { parseVoiceCommand } from './services/voiceCommandService';
import { WalkObstacleTracker } from './services/walkModeService';
import type { CallCandidate, PendingCallState } from './types/calling';
import type { CapturedFrame } from './types/camera';
import type { ContactRecord } from './types/contact';
import type { ChatMessage } from './types/conversation';
import type {
  AppMode,
  DetectedFace,
  DetectionSummary,
  TrackedObstacle,
} from './types/detection';
import {
  queryMediaPermission,
  type PermissionStateResult,
} from './utils/permissions';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const EMPTY_DETECTIONS: DetectionSummary = {
  objects: [],
  faces: [],
  objectSummaryText: '',
  faceSummaryText: '',
  analysedAt: 0,
};

const INITIAL_CALL_STATE: PendingCallState = {
  stage: 'IDLE',
  query: '',
  candidates: [],
  selectedCandidate: null,
  lastDialedUri: null,
  statusMessage: null,
};

const SPOKEN_ALERT_COOLDOWN_MS = 10000;
const BASELINE_ALERT_LABELS = new Set([
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
  'truck',
  'chair',
  'couch',
  'dining table',
  'bench',
  'dog',
  'suitcase',
  'backpack',
  'potted plant',
]);

function scaleSummaryToFrame(
  summary: DetectionSummary,
  targetWidth: number,
  targetHeight: number
): DetectionSummary {
  const srcW = summary.frameWidth || targetWidth;
  const srcH = summary.frameHeight || targetHeight;
  if (!srcW || !srcH || (srcW === targetWidth && srcH === targetHeight)) {
    return summary;
  }

  const sx = targetWidth / srcW;
  const sy = targetHeight / srcH;

  return {
    ...summary,
    frameWidth: targetWidth,
    frameHeight: targetHeight,
    objects: summary.objects.map((o) => ({
      ...o,
      bbox: {
        x: o.bbox.x * sx,
        y: o.bbox.y * sy,
        width: o.bbox.width * sx,
        height: o.bbox.height * sy,
      },
    })),
    faces: summary.faces.map((f) => ({
      ...f,
      bbox: {
        x: f.bbox.x * sx,
        y: f.bbox.y * sy,
        width: f.bbox.width * sx,
        height: f.bbox.height * sy,
      },
    })),
  };
}

async function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return img;
}

export function App() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  const [activeMode, setActiveMode] = useState<AppMode>('NORMAL');
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [spokenAlertsEnabled, setSpokenAlertsEnabled] = useState<boolean>(false);

  const [cameraPermission, setCameraPermission] =
    useState<PermissionStateResult>('unknown');
  const [micPermission, setMicPermission] =
    useState<PermissionStateResult>('unknown');

  const [walkTracks, setWalkTracks] = useState<TrackedObstacle[]>([]);
  const [lastWalkAlert, setLastWalkAlert] = useState<string | null>(null);

  const [recognitionEnabled, setRecognitionEnabled] = useState<boolean>(true);
  const [recognitionThreshold, setRecognitionThreshold] = useState<number>(
    DEFAULT_RECOGNITION_THRESHOLD
  );
  const [pendingCall, setPendingCall] =
    useState<PendingCallState>(INITIAL_CALL_STATE);

  const auth = useAuth();
  const contactsState = useContacts(auth.user?.id ?? null);

  const [capturedSummary, setCapturedSummary] =
    useState<DetectionSummary>(EMPTY_DETECTIONS);
  const [analysedFrameId, setAnalysedFrameId] = useState<string | null>(null);

  const [sceneDescription, setSceneDescription] = useState<string | null>(null);
  const [sceneSource, setSceneSource] = useState<
    'gemini' | 'local-fallback' | null
  >(null);
  const [sceneModelName, setSceneModelName] = useState<string | undefined>(
    undefined
  );
  const [analysisWarning, setAnalysisWarning] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const lastSpokenAlertByKeyRef = useRef<Map<string, number>>(new Map());
  const latestLiveSummaryRef = useRef<DetectionSummary>(EMPTY_DETECTIONS);
  const walkTrackerRef = useRef<WalkObstacleTracker>(new WalkObstacleTracker());
  const identityAnnouncerRef = useRef<FaceIdentityAnnouncer>(
    new FaceIdentityAnnouncer()
  );
  const activeModeRef = useRef<AppMode>(activeMode);
  activeModeRef.current = activeMode;
  const isProcessingRef = useRef<boolean>(isProcessing);
  isProcessingRef.current = isProcessing;

  const tts = useTextToSpeech();

  const announce = useCallback(
    (
      text: string,
      speakAloud = false,
      priority: 'low' | 'normal' | 'high' = 'normal',
      interrupt = true
    ) => {
      setLiveAnnouncement(text);
      if (speakAloud && (tts.settings.autoSpeak || priority === 'high')) {
        tts.speak(text, {
          trackAsResponse: false,
          priority,
          interrupt,
        });
      }
    },
    [tts]
  );

  const camera = useCamera({
    onStatusAnnouncement: (text) => announce(text, true),
  });

  const refreshPermissions = useCallback(async () => {
    const [camPerm, mPerm] = await Promise.all([
      queryMediaPermission('camera'),
      queryMediaPermission('microphone'),
    ]);
    setCameraPermission(camPerm);
    setMicPermission(mPerm);
  }, []);

  useEffect(() => {
    void refreshPermissions();
  }, [refreshPermissions, camera.status]);

  // Ref for registration hook so continuous perception can pause background matching during enrolment.
  const isRegisteringRef = useRef<boolean>(false);

  const handleContinuousDetectionUpdate = useCallback(
    (summary: DetectionSummary) => {
      latestLiveSummaryRef.current = summary;

      // Skip alerts while face registration is actively capturing.
      if (isRegisteringRef.current) return;

      // 1. Walk Mode Pipeline: continuous temporal tracking & directional alerts.
      if (activeModeRef.current === 'WALK') {
        const frameW = summary.frameWidth || 640;
        const { tracks, alert } = walkTrackerRef.current.update(
          summary.objects,
          frameW
        );
        setWalkTracks(tracks);

        if (alert) {
          setLastWalkAlert(alert.message);
          setLiveAnnouncement(alert.message);
          // High-priority obstacle alerts may interrupt lower-priority speech,
          // but should not interrupt an active high-priority warning unnecessarily.
          tts.speak(alert.message, {
            trackAsResponse: false,
            priority: alert.priority,
            interrupt: alert.priority === 'high',
          });
        }
        return;
      }

      // 2. Normal Mode optional baseline spoken alerts (muted by default).
      if (
        !spokenAlertsEnabled ||
        !tts.settings.autoSpeak ||
        tts.isSpeaking ||
        isProcessingRef.current
      ) {
        return;
      }

      const now = Date.now();
      const candidateObj = summary.objects.find(
        (obj) =>
          !obj.lowConfidence &&
          BASELINE_ALERT_LABELS.has(obj.label.toLowerCase())
      );

      let alertPhrase: string | null = null;
      let alertKey: string | null = null;

      if (candidateObj) {
        alertKey = `${candidateObj.label}:${candidateObj.position}`;
        const pos =
          candidateObj.position === 'on the right'
            ? 'towards the right'
            : candidateObj.position;
        alertPhrase = `${candidateObj.label} ${pos}`;
      } else if (summary.faces.length > 0) {
        const firstFace = summary.faces[0];
        alertKey = `face:${firstFace.position}:${summary.faces.length}`;
        alertPhrase =
          summary.faces.length === 1
            ? `One person ${firstFace.position}`
            : `${summary.faces.length} people ahead`;
      }

      if (alertKey && alertPhrase) {
        const lastAt = lastSpokenAlertByKeyRef.current.get(alertKey) ?? 0;
        if (now - lastAt >= SPOKEN_ALERT_COOLDOWN_MS) {
          lastSpokenAlertByKeyRef.current.set(alertKey, now);
          tts.speak(alertPhrase, {
            trackAsResponse: false,
            priority: 'low',
            interrupt: false,
          });
        }
      }
    },
    [spokenAlertsEnabled, tts]
  );

  const handleMultiFaceRecognition = useCallback(
    (faces: DetectedFace[]) => {
      if (isRegisteringRef.current) return;
      const evaluation = identityAnnouncerRef.current.evaluateScene(
        faces,
        recognitionThreshold
      );
      if (!evaluation.shouldSpeak || !evaluation.message) return;

      setLiveAnnouncement(evaluation.message);
      // In Walk Mode, recognition uses low priority so obstacle alerts stay dominant.
      tts.speak(evaluation.message, {
        trackAsResponse: false,
        priority: activeModeRef.current === 'WALK' ? 'low' : 'normal',
        interrupt: activeModeRef.current !== 'WALK',
      });
    },
    [recognitionThreshold, tts]
  );

  const perception = useContinuousPerception({
    videoRef: camera.videoRef,
    cameraStatus: camera.status,
    activeMode,
    registeredProfiles: contactsState.decryptedProfiles,
    recognitionEnabled,
    recognitionThreshold,
    pauseBackgroundRecognition: isRegisteringRef.current,
    onDetectionUpdate: handleContinuousDetectionUpdate,
    onMultiFaceRecognition: handleMultiFaceRecognition,
  });

  const handleStartCamera = useCallback(async () => {
    const started = await camera.startCamera();
    void refreshPermissions();
    return started;
  }, [camera, refreshPermissions]);

  const registration = useFaceRegistration({
    userId: auth.user?.id ?? null,
    videoRef: camera.videoRef,
    cameraStatus: camera.status,
    onStartCamera: handleStartCamera,
    onSpeakPrompt: (text, priority = 'normal') => {
      setLiveAnnouncement(text);
      tts.speak(text, {
        trackAsResponse: false,
        priority,
        interrupt: true,
      });
    },
    ensureRecognitionWorker: perception.ensureRecognitionWorker,
    onEnrollmentSaved: contactsState.refreshContacts,
  });

  isRegisteringRef.current =
    registration.regState === 'CAPTURING' ||
    registration.regState === 'PROCESSING' ||
    registration.regState === 'NAMING' ||
    registration.regState === 'SAVING';

  // Clear call confirmation, identity streaks, live announcements, and scene state cleanly on user switch/logout.
  useEffect(() => {
    setPendingCall(INITIAL_CALL_STATE);
    setLiveAnnouncement('');
    setMessages([]);
    setSceneDescription(null);
    setSceneSource(null);
    identityAnnouncerRef.current.reset();
    lastSpokenAlertByKeyRef.current.clear();
  }, [auth.user?.id]);

  const confirmAndDialCandidate = useCallback(
    (candidate: CallCandidate) => {
      const validation = sanitizeAndValidatePhoneNumber(candidate.phoneNumber);
      if (!validation.valid) {
        const msg = validation.error ?? 'This contact does not have a valid phone number.';
        setPendingCall({
          ...INITIAL_CALL_STATE,
          statusMessage: msg,
        });
        announce(msg, true, 'high');
        return;
      }

      const callingMsg = `Calling ${candidate.fullName}.`;
      setPendingCall({
        stage: 'DIALING',
        query: candidate.fullName,
        candidates: [],
        selectedCandidate: candidate,
        lastDialedUri: validation.telUri,
        statusMessage: `${callingMsg} Opening your phone dialler for ${validation.dialDigits}.`,
      });
      announce(callingMsg, true, 'high');
      openDevicePhoneDialer(validation.telUri);
    },
    [announce]
  );

  const cancelPendingCall = useCallback(() => {
    setPendingCall(INITIAL_CALL_STATE);
    announce('Call cancelled.', true, 'high');
  }, [announce]);

  const startCallByContactRecord = useCallback(
    (contact: ContactRecord) => {
      const validation = sanitizeAndValidatePhoneNumber(contact.phoneNumber);
      if (!validation.valid) {
        const msg =
          validation.error ?? `${contact.fullName} does not have a valid phone number.`;
        setPendingCall({ ...INITIAL_CALL_STATE, statusMessage: msg });
        announce(msg, true, 'high');
        return;
      }

      const promptMsg = `I found ${contact.fullName}. Would you like me to call?`;
      setPendingCall({
        stage: 'CONFIRMING',
        query: contact.fullName,
        candidates: [],
        selectedCandidate: {
          contactId: contact.id,
          fullName: contact.fullName,
          phoneNumber: contact.phoneNumber,
          relationship: contact.relationship,
          score: 1,
          matchReason: 'exact-name',
        },
        lastDialedUri: null,
        statusMessage: promptMsg,
      });
      announce(promptMsg, true, 'high');
    },
    [announce]
  );

  const handleVoiceCallQuery = useCallback(
    (query: string) => {
      if (!auth.user) {
        const msg = 'Please sign in first to search and call your contacts.';
        setPendingCall({ ...INITIAL_CALL_STATE, statusMessage: msg });
        announce(msg, true, 'high');
        return;
      }

      const outcome = searchContactsForCall(query, contactsState.contacts);
      if (outcome.status === 'not-found') {
        const msg = `I could not find a contact matching ${query}.`;
        setPendingCall({ ...INITIAL_CALL_STATE, query, statusMessage: msg });
        announce(msg, true, 'high');
        return;
      }

      if (outcome.status === 'ambiguous') {
        const names = outcome.candidates
          .map((c) =>
            c.relationship ? `${c.fullName} (${c.relationship})` : c.fullName
          )
          .join(', or ');
        const msg = `I found ${outcome.candidates.length} contacts matching ${query}: ${names}. Which one would you like me to call?`;
        setPendingCall({
          stage: 'DISAMBIGUATING',
          query,
          candidates: outcome.candidates,
          selectedCandidate: null,
          lastDialedUri: null,
          statusMessage: msg,
        });
        announce(msg, true, 'high');
        return;
      }

      const validation = sanitizeAndValidatePhoneNumber(
        outcome.candidate.phoneNumber
      );
      if (!validation.valid) {
        const msg = `I found ${outcome.candidate.fullName}, but ${validation.error}`;
        setPendingCall({ ...INITIAL_CALL_STATE, query, statusMessage: msg });
        announce(msg, true, 'high');
        return;
      }

      const promptMsg = `I found ${outcome.candidate.fullName}. Would you like me to call?`;
      setPendingCall({
        stage: 'CONFIRMING',
        query,
        candidates: [],
        selectedCandidate: outcome.candidate,
        lastDialedUri: null,
        statusMessage: promptMsg,
      });
      announce(promptMsg, true, 'high');
    },
    [announce, auth.user, contactsState.contacts]
  );

  // Mode activation / deactivation helpers with explicit state & spoken confirmation.
  const activateWalkMode = useCallback(async () => {
    if (activeModeRef.current === 'WALK') {
      announce('Walk mode is already active.', true, 'normal', true);
      return;
    }

    walkTrackerRef.current.reset();
    setWalkTracks([]);
    setLastWalkAlert(null);
    setActiveMode('WALK');

    if (camera.status !== 'active') {
      await handleStartCamera();
    }

    const confirmation =
      'Walk mode activated. Walking awareness is active. Please continue using your white cane or guide dog.';
    setLiveAnnouncement(confirmation);
    tts.speak(confirmation, {
      force: true,
      trackAsResponse: false,
      priority: 'high',
      interrupt: true,
    });
  }, [announce, camera.status, handleStartCamera, tts]);

  const deactivateWalkMode = useCallback(() => {
    if (activeModeRef.current === 'NORMAL') {
      announce('Already in normal mode.', true, 'normal', true);
      return;
    }

    walkTrackerRef.current.reset();
    setWalkTracks([]);
    setLastWalkAlert(null);
    setActiveMode('NORMAL');

    const confirmation = 'Walk mode deactivated. Returning to normal mode.';
    setLiveAnnouncement(confirmation);
    tts.speak(confirmation, {
      force: true,
      trackAsResponse: false,
      priority: 'high',
      interrupt: true,
    });
  }, [announce, tts]);

  // Track online/offline status and PWA install prompt.
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  useEffect(() => {
    if (camera.status !== 'active') {
      setSpokenAlertsEnabled(false);
      walkTrackerRef.current.reset();
      identityAnnouncerRef.current.reset();
      setWalkTracks([]);
      setLastWalkAlert(null);
    }
  }, [camera.status]);

  const runStaticSnapshotDetection = useCallback(
    async (frame: CapturedFrame): Promise<DetectionSummary> => {
      const img = await loadImageElement(frame.dataUrl);
      const [objResult, faceResult] = await Promise.allSettled([
        detectObjectsInImage(img, frame.width),
        detectFacesInImage(img, frame.width),
      ]);

      const objects =
        objResult.status === 'fulfilled' ? objResult.value.objects : [];
      const objectSummaryText =
        objResult.status === 'fulfilled'
          ? objResult.value.summaryText
          : 'Object detection unavailable for this frame.';

      const faces =
        faceResult.status === 'fulfilled' ? faceResult.value.faces : [];
      const faceSummaryText =
        faceResult.status === 'fulfilled'
          ? faceResult.value.summaryText
          : 'Face detection unavailable for this frame.';

      return {
        objects,
        faces,
        objectSummaryText,
        faceSummaryText,
        analysedAt: Date.now(),
        frameWidth: frame.width,
        frameHeight: frame.height,
      };
    },
    []
  );

  // Pipeline B: On-demand cloud scene understanding (does not block Pipeline A or Walk Mode).
  const handleDescribeSurroundings = useCallback(async () => {
    if (isProcessing) return;

    setAnalysisError(null);
    setAnalysisWarning(null);
    setIsProcessing(true);

    try {
      let frame: CapturedFrame | null = null;
      let isNewFrame = false;

      if (camera.status === 'active') {
        setProcessingStep('Grabbing latest camera frame…');
        frame = camera.captureFrame();
        isNewFrame = true;
      } else if (camera.capturedFrame) {
        frame = camera.capturedFrame;
      }

      if (!frame) {
        const msg =
          'Please start the camera first so SightMate can capture an image to describe.';
        setAnalysisError(msg);
        announce(msg, true, 'high');
        return;
      }

      if (isNewFrame) {
        setMessages([]);
      }

      const liveSnapshot = latestLiveSummaryRef.current;
      const hasFreshLiveDetections =
        camera.status === 'active' &&
        liveSnapshot.analysedAt > 0 &&
        Date.now() - liveSnapshot.analysedAt < 2500;

      let summary: DetectionSummary;
      if (hasFreshLiveDetections) {
        summary = scaleSummaryToFrame(liveSnapshot, frame.width, frame.height);
      } else if (!isNewFrame && analysedFrameId === frame.id) {
        summary = capturedSummary;
      } else {
        setProcessingStep('Running local detection on frame…');
        summary = await runStaticSnapshotDetection(frame);
      }

      setCapturedSummary(summary);
      setAnalysedFrameId(frame.id);

      setProcessingStep(
        isOnline
          ? 'Asking Gemini to describe surroundings…'
          : 'Offline — preparing local detection summary…'
      );

      const response = await analyzeSceneWithBackend({
        frame,
        detectionSummary: summary,
        mode: 'describe',
      });

      setSceneDescription(response.answer);
      setSceneSource(response.source);
      setSceneModelName(response.model);
      setAnalysisWarning(response.warning ?? null);

      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: response.answer,
        timestamp: Date.now(),
        source: response.source,
        frameId: frame.id,
      };
      setMessages((prev) =>
        isNewFrame ? [assistantMsg] : [...prev, assistantMsg]
      );

      setLiveAnnouncement('Scene description ready.');
      // In Walk Mode, do not interrupt active walking alerts with lengthy descriptions.
      if (tts.settings.autoSpeak && activeModeRef.current === 'NORMAL') {
        tts.speak(response.answer, { priority: 'normal' });
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unexpected error while describing surroundings.';
      setAnalysisError(msg);
      announce(msg, true);
    } finally {
      setIsProcessing(false);
      setProcessingStep('');
    }
  }, [
    analysedFrameId,
    announce,
    camera,
    capturedSummary,
    isOnline,
    isProcessing,
    runStaticSnapshotDetection,
    tts,
  ]);

  const handleSubmitQuestion = useCallback(
    async (rawQuestion: string) => {
      const trimmed = rawQuestion.trim();
      if (!trimmed || isProcessing) return;

      // 1. Intercept Walk Mode, Voice Calling, and Face Registration commands first.
      const command = parseVoiceCommand(
        trimmed,
        registration.regState,
        pendingCall.stage
      );
      if (command) {
        switch (command.type) {
          case 'CALL_CONTACT':
            handleVoiceCallQuery(command.query);
            return;
          case 'LIST_CALLABLE_CONTACTS': {
            if (!auth.user) {
              announce(
                'Please sign in first to hear your saved contacts.',
                true,
                'high'
              );
              return;
            }
            const summaryMsg = formatCallableContactsSummary(
              contactsState.contacts
            );
            setPendingCall({
              ...INITIAL_CALL_STATE,
              statusMessage: summaryMsg,
            });
            announce(summaryMsg, true, 'high');
            return;
          }
          case 'CONFIRM_CALL':
            if (pendingCall.selectedCandidate) {
              confirmAndDialCandidate(pendingCall.selectedCandidate);
            }
            return;
          case 'CANCEL_CALL':
            cancelPendingCall();
            return;
          case 'SELECT_CALL_CANDIDATE': {
            let chosen: CallCandidate | undefined;
            if (
              command.indexHint !== undefined &&
              pendingCall.candidates[command.indexHint]
            ) {
              chosen = pendingCall.candidates[command.indexHint];
            } else {
              chosen = pendingCall.candidates.find((c) =>
                c.fullName.toLowerCase().includes(command.selection)
              );
            }
            if (chosen) {
              const validation = sanitizeAndValidatePhoneNumber(
                chosen.phoneNumber
              );
              if (!validation.valid) {
                const msg = `I selected ${chosen.fullName}, but ${validation.error}`;
                setPendingCall({ ...INITIAL_CALL_STATE, statusMessage: msg });
                announce(msg, true, 'high');
                return;
              }
              const promptMsg = `I found ${chosen.fullName}. Would you like me to call?`;
              setPendingCall({
                stage: 'CONFIRMING',
                query: chosen.fullName,
                candidates: [],
                selectedCandidate: chosen,
                lastDialedUri: null,
                statusMessage: promptMsg,
              });
              announce(promptMsg, true, 'high');
            } else {
              announce(
                'I did not catch which contact you meant. Please say the full name or say cancel.',
                true,
                'high'
              );
            }
            return;
          }
          case 'ACTIVATE_WALK_MODE':
            await activateWalkMode();
            return;
          case 'DEACTIVATE_WALK_MODE':
            deactivateWalkMode();
            return;
          case 'START_FACE_REGISTRATION':
            await registration.startRegistration({ viaVoice: true });
            return;
          case 'CANCEL_FACE_REGISTRATION':
            registration.cancelRegistration();
            announce('Face registration cancelled.', true, 'high');
            return;
          case 'PROVIDE_PERSON_NAME':
            registration.setPendingName(command.name);
            announce(
              `Got the name ${command.name}. Please enter or confirm their phone number below to save.`,
              true,
              'high'
            );
            return;
        }
      }

      // 2. Otherwise process as a normal scene Q&A request (Pipeline B).
      setAnalysisError(null);
      setAnalysisWarning(null);
      setIsProcessing(true);

      try {
        let frame = camera.capturedFrame;
        let summary = capturedSummary;
        let startedNewScene = false;

        if (!frame && camera.status === 'active') {
          setProcessingStep('Grabbing latest camera frame…');
          frame = camera.captureFrame();
          if (frame) {
            startedNewScene = true;
            setMessages([]);
          }
        }

        if (!frame) {
          const msg =
            'No image is available yet. Please start the camera and capture a frame first.';
          setAnalysisError(msg);
          announce(msg, true, 'high');
          return;
        }

        if (analysedFrameId !== frame.id) {
          const liveSnapshot = latestLiveSummaryRef.current;
          const hasFreshLive =
            camera.status === 'active' &&
            liveSnapshot.analysedAt > 0 &&
            Date.now() - liveSnapshot.analysedAt < 2500;

          if (hasFreshLive) {
            summary = scaleSummaryToFrame(liveSnapshot, frame.width, frame.height);
          } else {
            setProcessingStep('Running local detection on frame…');
            summary = await runStaticSnapshotDetection(frame);
          }
          setCapturedSummary(summary);
          setAnalysedFrameId(frame.id);
        }

        const activeHistory = startedNewScene
          ? []
          : buildScopedConversationHistory(messages, frame.id);

        const userMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'user',
          text: trimmed,
          timestamp: Date.now(),
          frameId: frame.id,
        };

        setMessages((prev) => (startedNewScene ? [userMsg] : [...prev, userMsg]));

        setProcessingStep(
          isOnline
            ? 'Thinking about your question…'
            : 'Offline — checking local detections…'
        );

        const response = await analyzeSceneWithBackend({
          frame,
          detectionSummary: summary,
          question: trimmed,
          conversationHistory: activeHistory,
          mode: 'question',
        });

        setAnalysisWarning(response.warning ?? null);

        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: response.answer,
          timestamp: Date.now(),
          source: response.source,
          frameId: frame.id,
        };

        setMessages((prev) => [...prev, assistantMsg]);
        setLiveAnnouncement('Answer ready.');

        if (tts.settings.autoSpeak) {
          tts.speak(response.answer, { priority: 'normal' });
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unexpected error while answering your question.';
        setAnalysisError(msg);
        announce(msg, true);
      } finally {
        setIsProcessing(false);
        setProcessingStep('');
      }
    },
    [
      activateWalkMode,
      analysedFrameId,
      announce,
      auth.user,
      camera,
      cancelPendingCall,
      capturedSummary,
      confirmAndDialCandidate,
      contactsState.contacts,
      deactivateWalkMode,
      handleVoiceCallQuery,
      isOnline,
      isProcessing,
      messages,
      pendingCall.candidates,
      pendingCall.selectedCandidate,
      pendingCall.stage,
      registration,
      runStaticSnapshotDetection,
      tts,
    ]
  );

  const submitRef = useRef(handleSubmitQuestion);
  submitRef.current = handleSubmitQuestion;

  const speech = useSpeechRecognition({
    userId: auth.user?.id ?? null,
    audioSettings: tts.settings,
    pauseWakeWord: tts.isSpeaking || isProcessing,
    onFinalTranscript: (finalText) => {
      speech.setAssistantState('EXECUTING');
      void submitRef.current(finalText).finally(() => {
        speech.setAssistantState(tts.isSpeaking ? 'RESPONDING' : 'IDLE');
      });
      void refreshPermissions();
    },
    onStatusAnnouncement: (text, speakAloud = true) =>
      announce(text, speakAloud),
  });

  // Synchronize RESPONDING <-> IDLE assistant state with active TTS playback.
  useEffect(() => {
    if (tts.isSpeaking && speech.assistantState !== 'LISTENING') {
      speech.setAssistantState('RESPONDING');
    } else if (!tts.isSpeaking && speech.assistantState === 'RESPONDING') {
      speech.setAssistantState('IDLE');
    }
  }, [speech, tts.isSpeaking]);

  const handleClearFrame = useCallback(() => {
    camera.clearCapturedFrame();
    setCapturedSummary(EMPTY_DETECTIONS);
    setAnalysedFrameId(null);
    setSceneDescription(null);
    setSceneSource(null);
    setSceneModelName(undefined);
    setAnalysisWarning(null);
    setAnalysisError(null);
    setMessages([]);
    announce('Cleared captured snapshot and scene conversation.', true);
  }, [announce, camera]);

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const canDescribe = camera.status === 'active' || Boolean(camera.capturedFrame);
  const isLiveMode = camera.status === 'active';

  const displayObjects = isLiveMode
    ? perception.liveObjects
    : capturedSummary.objects;
  const displayObjectSummary = isLiveMode
    ? perception.objectSummaryText
    : capturedSummary.objectSummaryText;
  const displayFaces = isLiveMode
    ? perception.liveFaces
    : capturedSummary.faces;
  const displayFaceSummary = isLiveMode
    ? perception.faceSummaryText
    : capturedSummary.faceSummaryText;
  const hasDetectionResults =
    isLiveMode
      ? perception.diagnostics.objectModelState === 'ready' ||
        perception.liveObjects.length > 0 ||
        perception.liveFaces.length > 0
      : analysedFrameId !== null;

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#252322]">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <header className="border-b border-[#E3DBD0] bg-white/95 px-4 py-4 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#4B2E24] sm:text-3xl">
              SightMate
            </h1>
            <p className="text-sm font-normal text-[#5C5753]">
              Visual assistance with Walk Mode &amp; local face recognition
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Active Mode Badge */}
            <div
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-semibold ${
                activeMode === 'WALK'
                  ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                  : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#4B2E24]'
              }`}
            >
              <Footprints className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{activeMode === 'WALK' ? 'Walk mode' : 'Normal mode'}</span>
            </div>

            {/* Online / Offline Badge */}
            <div
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium ${
                isOnline
                  ? 'border-[#E3DBD0] bg-white text-[#252322]'
                  : 'border-[#4B2E24] bg-[#4B2E24] text-white'
              }`}
            >
              {isOnline ? (
                <Wifi className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
              ) : (
                <WifiOff className="h-4 w-4 shrink-0 text-white" aria-hidden="true" />
              )}
              <span>
                {isOnline ? 'Online' : 'Offline (Local only)'}
              </span>
            </div>

            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#4B2E24] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#5E3B2E]"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Install app</span>
              </button>
            )}
          </div>
        </div>

        {/* Camera & Microphone Permission Status Strip */}
        <div className="mx-auto mt-3 flex max-w-5xl flex-wrap items-center gap-2.5 text-xs font-medium text-[#5C5753]">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3DBD0] bg-[#FAF7F2] px-2.5 py-1">
            <Camera className="h-3.5 w-3.5 text-[#4B2E24]" aria-hidden="true" />
            <span>
              Camera:{' '}
              <strong className="font-semibold capitalize text-[#252322]">
                {camera.status === 'active'
                  ? 'active'
                  : camera.status === 'denied'
                  ? 'denied'
                  : cameraPermission}
              </strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3DBD0] bg-[#FAF7F2] px-2.5 py-1">
            <Mic className="h-3.5 w-3.5 text-[#4B2E24]" aria-hidden="true" />
            <span>
              Microphone:{' '}
              <strong className="font-semibold capitalize text-[#252322]">
                {speech.supported ? micPermission : 'unsupported'}
              </strong>
            </span>
          </span>
        </div>

        {!isOnline && (
          <p className="mx-auto mt-2.5 max-w-5xl rounded-xl border border-[#4B2E24]/30 bg-[#E9E0D2] px-3.5 py-2 text-sm text-[#252322]">
            Detailed Gemini scene understanding requires internet connectivity. Local
            continuous object, walk-mode obstacle alerts, and familiar face matching
            continue offline once models are loaded.
          </p>
        )}
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-5xl space-y-5 px-4 py-5 pb-12"
      >
        <AuthPanel
          user={auth.user}
          loading={auth.loading}
          isSupabaseBackend={auth.isSupabaseBackend}
          authError={auth.authError}
          authNotice={auth.authNotice}
          onRegister={auth.register}
          onLogin={auth.login}
          onLogout={auth.logout}
          onClearError={() => auth.setAuthError(null)}
        />

        <CallBanner
          pendingCall={pendingCall}
          onConfirmCall={() => {
            if (pendingCall.selectedCandidate) {
              confirmAndDialCandidate(pendingCall.selectedCandidate);
            }
          }}
          onCancelCall={cancelPendingCall}
          onSelectCandidate={(cand) => {
            const promptMsg = `I found ${cand.fullName}. Would you like me to call?`;
            setPendingCall({
              stage: 'CONFIRMING',
              query: cand.fullName,
              candidates: [],
              selectedCandidate: cand,
              lastDialedUri: null,
              statusMessage: promptMsg,
            });
            announce(promptMsg, true, 'high');
          }}
          onDismiss={() => setPendingCall(INITIAL_CALL_STATE)}
        />

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <CameraView
            videoRef={camera.videoRef}
            status={camera.status}
            facingMode={camera.facingMode}
            activeMode={activeMode}
            error={camera.error}
            capturedFrame={camera.capturedFrame}
            liveObjects={perception.liveObjects}
            liveFaces={perception.liveFaces}
            liveDimensions={perception.frameDimensions}
            walkTracks={walkTracks}
            lastWalkAlert={lastWalkAlert}
            capturedObjects={capturedSummary.objects}
            capturedFaces={capturedSummary.faces}
            isAnalysing={isProcessing}
            spokenAlertsEnabled={spokenAlertsEnabled}
            objectFps={perception.diagnostics.objectFps}
            onStartCamera={() => void handleStartCamera()}
            onStopCamera={() => {
              setSpokenAlertsEnabled(false);
              camera.stopCamera();
            }}
            onSwitchCamera={() => void camera.switchCamera()}
            onCaptureAndAnalyse={() => void handleDescribeSurroundings()}
            onClearFrame={handleClearFrame}
            onToggleSpokenAlerts={() => {
              setSpokenAlertsEnabled((prev) => {
                const next = !prev;
                lastSpokenAlertByKeyRef.current.clear();
                announce(
                  next ? 'Spoken alerts enabled.' : 'Spoken alerts muted.',
                  true
                );
                return next;
              });
            }}
            onToggleWalkMode={() => {
              if (activeMode === 'WALK') {
                deactivateWalkMode();
              } else {
                void activateWalkMode();
              }
            }}
          />

          <div className="space-y-5">
            <VoiceControls
              supported={speech.supported}
              isPreparing={speech.isPreparing}
              isListening={speech.isListening}
              wakeWordEnabled={speech.wakeWordEnabled}
              isWakeWordListening={speech.isWakeWordListening}
              wakeWordMode={speech.wakeWordMode}
              wakeMetrics={speech.wakeMetrics}
              calibratingKws={speech.calibratingKws}
              assistantState={speech.assistantState}
              transcript={speech.transcript}
              onTranscriptChange={speech.setTranscript}
              error={speech.error}
              isProcessing={isProcessing}
              hasFrameOrActiveCamera={
                canDescribe || registration.regState === 'NAMING'
              }
              onStartListening={speech.startListening}
              onStopListening={speech.stopListening}
              onToggleWakeWord={() => {
                speech.toggleWakeWord();
                void refreshPermissions();
              }}
              onChangeWakeWordMode={speech.setWakeWordMode}
              onCalibrateKural={() => void speech.recordKuralCalibration()}
              onClearCalibration={() => void speech.clearKuralCalibration()}
              onSubmitQuestion={(q) => void handleSubmitQuestion(q)}
            />

            <SceneDescription
              description={sceneDescription}
              source={sceneSource}
              modelName={sceneModelName}
              isProcessing={isProcessing}
              processingStep={processingStep}
              warning={analysisWarning}
              error={analysisError}
              canDescribe={canDescribe}
              onDescribeSurroundings={() => void handleDescribeSurroundings()}
              onSpeakCurrent={() => {
                if (sceneDescription) {
                  tts.speak(sceneDescription, { force: true });
                }
              }}
            />
          </div>
        </div>

        {/* Personal Contact Vault & Familiar Face Enrollment */}
        <FaceRegistrationPanel
          userId={auth.user?.id ?? null}
          contacts={contactsState.contacts}
          contactsError={contactsState.error}
          regState={registration.regState}
          requiredSamples={registration.requiredSamples}
          samplesCollected={registration.samplesCollected}
          consentConfirmed={registration.consentConfirmed}
          onConsentChange={registration.setConsentConfirmed}
          qualityFeedback={registration.qualityFeedback}
          lastQuality={registration.lastQuality}
          error={registration.error}
          pendingName={registration.pendingName}
          onPendingNameChange={registration.setPendingName}
          pendingPhone={registration.pendingPhone}
          onPendingPhoneChange={registration.setPendingPhone}
          pendingRelationship={registration.pendingRelationship}
          onPendingRelationshipChange={registration.setPendingRelationship}
          pendingNotes={registration.pendingNotes}
          onPendingNotesChange={registration.setPendingNotes}
          recognitionEnabled={recognitionEnabled}
          onToggleRecognition={setRecognitionEnabled}
          recognitionThreshold={recognitionThreshold}
          onChangeThreshold={setRecognitionThreshold}
          lastRecognitionMatch={perception.lastRecognitionMatch}
          recognitionError={perception.recognitionError}
          onSaveContactOnly={async (input) => {
            await contactsState.addContact(input);
            announce(`Saved contact ${input.fullName}.`, true, 'normal');
          }}
          onStartEnrollment={(opts) =>
            void registration.startRegistration(opts)
          }
          onCancelEnrollment={registration.cancelRegistration}
          onSubmitPostCaptureDetails={(details) =>
            void registration.submitContactDetailsAndSave(details)
          }
          onUpdateContact={async (id, patch) => {
            await contactsState.editContact(id, patch);
            announce('Contact updated.', true, 'normal');
          }}
          onDeleteContact={async (contact) => {
            await contactsState.removeContact(contact.id);
            announce(`Deleted contact ${contact.fullName}.`, true, 'normal');
          }}
          onDeleteFacialProfile={async (contact) => {
            await contactsState.removeFacialProfile(contact.id);
            announce(
              `Deleted facial profile for ${contact.fullName}.`,
              true,
              'normal'
            );
          }}
          onDeleteAllFaces={async () => {
            await contactsState.removeAllFacialProfiles();
            announce('All facial profiles deleted.', true, 'high');
          }}
          onCallContact={startCallByContactRecord}
        />

        {/* Audio Output & Conversation */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <AudioControls
            supported={tts.supported}
            isSpeaking={tts.isSpeaking}
            hasLastResponse={Boolean(tts.lastResponse)}
            hasCurrentResponse={Boolean(sceneDescription || messages.length > 0)}
            settings={tts.settings}
            voices={tts.voices}
            ttsError={tts.ttsError}
            onSpeakResponse={() => {
              const latestAssistant = [...messages]
                .reverse()
                .find((m) => m.role === 'assistant')?.text;
              const target = latestAssistant ?? sceneDescription;
              if (target) tts.speak(target, { force: true });
            }}
            onStopSpeech={tts.stop}
            onReplayLast={tts.replayLast}
            onUpdateSettings={tts.updateSettings}
          />

          <ChatInterface
            messages={messages}
            activeFrameId={analysedFrameId ?? camera.capturedFrame?.id ?? null}
            onSpeakMessage={(text) => tts.speak(text, { force: true })}
            onClearConversation={() => setMessages([])}
          />
        </div>

        {/* Continuous Local On-Device Computer Vision Panels */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <ObjectDetectionPanel
            modelState={
              isLiveMode
                ? perception.diagnostics.objectModelState
                : analysedFrameId
                ? 'ready'
                : 'idle'
            }
            modelError={perception.objectModelError}
            objects={displayObjects}
            summaryText={displayObjectSummary}
            hasAnalysedFrame={hasDetectionResults}
          />

          <FaceDetectionPanel
            modelState={
              isLiveMode
                ? perception.diagnostics.faceModelState
                : analysedFrameId
                ? 'ready'
                : 'idle'
            }
            modelError={perception.faceModelError}
            faces={displayFaces}
            summaryText={displayFaceSummary}
            hasAnalysedFrame={hasDetectionResults}
          />
        </div>
      </main>

      <footer className="border-t border-[#E3DBD0] bg-white px-4 py-6 text-center text-sm text-[#5C5753]">
        <p className="mx-auto max-w-3xl">
          SightMate Prototype — Walk Mode obstacle tracking and ArcFace
          familiar-person recognition run locally in Web Workers. Registered facial
          embeddings are AES-GCM encrypted in IndexedDB and never uploaded to
          cloud services.
        </p>
      </footer>
    </div>
  );
}

export default App;
