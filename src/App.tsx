import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Footprints,
  Mic,
  Phone,
  RefreshCw,
  UserPlus,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { AudioControls } from './components/AudioControls';
import { AuthPanel } from './components/AuthPanel';
import { CallBanner } from './components/CallBanner';
import { CameraView } from './components/CameraView';
import { ChatInterface } from './components/ChatInterface';
import { FaceDetectionPanel } from './components/FaceDetectionPanel';
import { FaceRegistrationPanel } from './components/FaceRegistrationPanel';
import { HomePage } from './components/HomePage';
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
  type AssistantDialogContext,
  IDLE_CONVERSATION_CONTEXT,
  interpretYesNo,
  isConversationExpired,
  parseContactDetailUpdate,
  parseSpokenPhoneNumber,
  resolveCandidateFromSpeech,
  searchContactsForRegistration,
} from './services/assistantConversationEngine';
import {
  formatCallableContactsSummary,
  getPrimaryPhoneForContact,
  openDevicePhoneDialer,
  sanitizeAndValidatePhoneNumber,
  searchContactsForCall,
} from './services/callingService';
import {
  loadUserPreferences,
  saveUserPreferences,
} from './services/contactDatabaseService';
import { buildScopedConversationHistory } from './services/conversationService';
import { detectFacesInImage } from './services/faceDetectionService';
import {
  DEFAULT_RECOGNITION_THRESHOLD,
  FaceIdentityAnnouncer,
} from './services/faceRecognitionService';
import { GoogleContactsAuthError } from './services/googleContactsService';
import { detectObjectsInImage } from './services/objectDetectionService';
import { analyzeSceneWithBackend } from './services/sceneAnalysisService';
import {
  extractNameFromSpeech,
  parseVoiceCommand,
} from './services/voiceCommandService';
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

type AppView = 'HOME' | 'AUTH' | 'APP';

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

const HOME_VOICE_GUIDE_TEXT =
  'Welcome to SightMate, your voice-first visual assistant. Select Get Started to sign in with Google, synchronise your Google Contacts, register familiar faces by voice, and call people hands-free using the wake word Kural.';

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
  const auth = useAuth();
  const contactsState = useContacts(auth.user?.id ?? null);

  const [currentView, setCurrentView] = useState<AppView>(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#auth') {
      return 'AUTH';
    }
    return 'HOME';
  });
  const [isSpeakingHomeGuide, setIsSpeakingHomeGuide] = useState(false);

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
  const [dialogContext, setDialogContext] = useState<AssistantDialogContext>(
    IDLE_CONVERSATION_CONTEXT
  );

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
  const lastRecognizedPersonRef = useRef<{
    contactId?: string;
    fullName: string;
    relationship?: string;
    recognizedAt: number;
  } | null>(null);

  const activeModeRef = useRef<AppMode>(activeMode);
  activeModeRef.current = activeMode;
  const isProcessingRef = useRef<boolean>(isProcessing);
  isProcessingRef.current = isProcessing;
  const dialogContextRef = useRef<AssistantDialogContext>(dialogContext);
  dialogContextRef.current = dialogContext;

  const welcomedUserRef = useRef<string | null>(null);
  const autoSyncedUserRef = useRef<string | null>(null);
  const prefsHydratedUserRef = useRef<string | null>(null);
  const scheduleFollowUpRef = useRef<() => void>(() => undefined);
  const cancelFollowUpRef = useRef<() => void>(() => undefined);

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

  const askUserWithFollowUp = useCallback(
    (promptText: string, nextContext?: AssistantDialogContext) => {
      if (nextContext) {
        setDialogContext(nextContext);
      }
      setLiveAnnouncement(promptText);
      scheduleFollowUpRef.current();
      tts.speak(promptText, {
        force: true,
        trackAsResponse: false,
        priority: 'high',
        interrupt: true,
      });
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

  // Update document <title> dynamically for screen readers on route changes.
  useEffect(() => {
    if (currentView === 'HOME') {
      document.title = 'SightMate | Voice-First Visual Assistant';
    } else if (currentView === 'AUTH') {
      document.title = 'Sign In | SightMate';
    } else {
      document.title = 'Assistant | SightMate';
    }
  }, [currentView]);

  // Protected route enforcement: HOME -> AUTH -> APP (never enter APP without user).
  useEffect(() => {
    if (auth.loading) return;

    if (auth.user) {
      setCurrentView('APP');
      setIsSpeakingHomeGuide(false);
    } else if (currentView === 'APP') {
      setCurrentView('AUTH');
      camera.stopCamera();
      tts.stop();
    }
  }, [auth.loading, auth.user, camera, currentView, tts]);

  // Announce auth errors accessibly when on AUTH view.
  useEffect(() => {
    if (currentView === 'AUTH' && auth.authError) {
      announce(auth.authError, true, 'high', true);
    }
  }, [announce, auth.authError, currentView]);

  const isRegisteringRef = useRef<boolean>(false);

  const handleContinuousDetectionUpdate = useCallback(
    (summary: DetectionSummary) => {
      latestLiveSummaryRef.current = summary;
      if (currentView !== 'APP' || !auth.user) return;
      if (isRegisteringRef.current) return;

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
          tts.speak(alert.message, {
            trackAsResponse: false,
            priority: alert.priority,
            interrupt: alert.priority === 'high',
          });
        }
        return;
      }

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
    [auth.user, currentView, spokenAlertsEnabled, tts]
  );

  const handleMultiFaceRecognition = useCallback(
    (faces: DetectedFace[]) => {
      if (currentView !== 'APP' || !auth.user || isRegisteringRef.current) return;

      const recognizedPrimary = faces.find(
        (f) => f.matchStatus === 'recognized' && f.matchedName
      );
      if (recognizedPrimary && recognizedPrimary.matchedName) {
        lastRecognizedPersonRef.current = {
          contactId: recognizedPrimary.contactId,
          fullName: recognizedPrimary.matchedName,
          relationship: recognizedPrimary.relationship,
          recognizedAt: Date.now(),
        };
      }

      const evaluation = identityAnnouncerRef.current.evaluateScene(
        faces,
        recognitionThreshold
      );
      if (!evaluation.shouldSpeak || !evaluation.message) return;

      setLiveAnnouncement(evaluation.message);
      tts.speak(evaluation.message, {
        trackAsResponse: false,
        priority: activeModeRef.current === 'WALK' ? 'low' : 'normal',
        interrupt: activeModeRef.current !== 'WALK',
      });
    },
    [auth.user, currentView, recognitionThreshold, tts]
  );

  const perception = useContinuousPerception({
    videoRef: camera.videoRef,
    cameraStatus: currentView === 'APP' && auth.user ? camera.status : 'idle',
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
    onSpeakPrompt: (text, priority = 'normal', expectReply = false) => {
      setLiveAnnouncement(text);
      if (expectReply) {
        scheduleFollowUpRef.current();
      }
      tts.speak(text, {
        force: expectReply,
        trackAsResponse: false,
        priority,
        interrupt: true,
      });
    },
    ensureRecognitionWorker: perception.ensureRecognitionWorker,
    onEnrollmentSaved: contactsState.refreshContacts,
    onSamplesCapturedForNaming: () => {
      askUserWithFollowUp("What is this person's name?", {
        type: 'REG_AWAITING_NAME',
        updatedAt: Date.now(),
      });
    },
  });

  isRegisteringRef.current =
    registration.regState === 'CAPTURING' ||
    registration.regState === 'PROCESSING' ||
    registration.regState === 'NAMING' ||
    registration.regState === 'SAVING';

  // Reset sensitive per-user session state when user signs out or switches accounts.
  useEffect(() => {
    setPendingCall(INITIAL_CALL_STATE);
    setDialogContext(IDLE_CONVERSATION_CONTEXT);
    cancelFollowUpRef.current();
    setLiveAnnouncement('');
    setMessages([]);
    setSceneDescription(null);
    setSceneSource(null);
    lastRecognizedPersonRef.current = null;
    identityAnnouncerRef.current.reset();
    lastSpokenAlertByKeyRef.current.clear();
    if (!auth.user) {
      welcomedUserRef.current = null;
      autoSyncedUserRef.current = null;
      prefsHydratedUserRef.current = null;
    }
  }, [auth.user]);

  const handleSyncGoogleContacts = useCallback(
    async (spoken = true) => {
      try {
        const res = await contactsState.syncGoogleContacts();
        if (spoken) {
          announce(res.spokenSummary, true, 'high', true);
        }
        return res;
      } catch (err) {
        const detail = err instanceof Error ? err.message : '';
        if (err instanceof GoogleContactsAuthError) {
          const msg =
            detail ||
            'Google Contacts permission is needed. Please select Connect Google Contacts and allow contacts access.';
          announce(msg, spoken, 'high', true);
          return null;
        }
        const failMsg = detail
          ? `Google Contacts synchronisation failed: ${detail}`
          : "I couldn't synchronise your contacts right now. Please try again.";
        announce(failMsg, spoken, 'high', true);
        return null;
      }
    },
    [announce, contactsState]
  );

  // Welcome the user when arriving inside the Main App and auto-sync Google Contacts once per login.
  useEffect(() => {
    if (!auth.user || currentView !== 'APP') return;
    const uid = auth.user.id;

    if (welcomedUserRef.current !== uid) {
      welcomedUserRef.current = uid;
      const welcomeMsg =
        'Welcome to SightMate. Your assistant is ready. Say Kural whenever you need me.';
      setLiveAnnouncement(welcomeMsg);
      tts.speak(welcomeMsg, {
        force: true,
        trackAsResponse: false,
        priority: 'normal',
        interrupt: false,
      });
    }

    if (
      auth.googleContactsAuthorized &&
      autoSyncedUserRef.current !== uid
    ) {
      autoSyncedUserRef.current = uid;
      void handleSyncGoogleContacts(true);
    }
  }, [auth.googleContactsAuthorized, auth.user, currentView, handleSyncGoogleContacts, tts]);

  // Hydrate persisted user preferences from Supabase / IndexedDB once per user.
  useEffect(() => {
    const uid = auth.user?.id;
    if (!uid || prefsHydratedUserRef.current === uid) return;
    prefsHydratedUserRef.current = uid;

    void loadUserPreferences(uid)
      .then((prefs) => {
        if (!prefs) return;
        tts.updateSettings({
          rate: prefs.speechRate,
          pitch: prefs.speechPitch,
          volume: prefs.speechVolume,
          voiceURI: prefs.preferredVoiceUri ?? null,
          autoSpeak: prefs.autoSpeak,
        });
        setRecognitionThreshold(prefs.recognitionThreshold);
      })
      .catch(() => undefined);
  }, [auth.user?.id, tts]);

  const confirmAndDialCandidate = useCallback(
    (candidate: CallCandidate) => {
      const validation = sanitizeAndValidatePhoneNumber(candidate.phoneNumber);
      if (!validation.valid) {
        const msg =
          validation.error ??
          `${candidate.fullName} does not have a valid phone number saved.`;
        setPendingCall({
          ...INITIAL_CALL_STATE,
          statusMessage: msg,
        });
        announce(msg, true, 'high');
        return;
      }

      const callingMsg = `Opening the dialler to call ${candidate.fullName}.`;
      setPendingCall({
        stage: 'DIALING',
        query: candidate.fullName,
        candidates: [],
        selectedCandidate: candidate,
        lastDialedUri: validation.telUri,
        statusMessage: `${callingMsg} (${validation.dialDigits})`,
      });
      announce(callingMsg, true, 'high');
      openDevicePhoneDialer(validation.telUri);
    },
    [announce]
  );

  const cancelPendingCall = useCallback(() => {
    cancelFollowUpRef.current();
    setPendingCall(INITIAL_CALL_STATE);
    announce('Call cancelled.', true, 'high');
  }, [announce]);

  const startCallByContactRecord = useCallback(
    (contact: ContactRecord) => {
      const primaryPhone = getPrimaryPhoneForContact(contact);
      const validation = sanitizeAndValidatePhoneNumber(primaryPhone);
      if (!validation.valid) {
        const msg =
          validation.error ??
          `${contact.fullName} does not have a valid phone number.`;
        setPendingCall({ ...INITIAL_CALL_STATE, statusMessage: msg });
        announce(msg, true, 'high');
        return;
      }

      const promptMsg = `I found ${contact.fullName}. Would you like me to call them?`;
      setPendingCall({
        stage: 'CONFIRMING',
        query: contact.fullName,
        candidates: [],
        selectedCandidate: {
          contactId: contact.id,
          fullName: contact.fullName,
          phoneNumber: primaryPhone,
          phoneNumbers: contact.phoneNumbers.map((p) => p.value),
          relationship: contact.relationship,
          score: 1,
          matchReason: 'exact-name',
        },
        lastDialedUri: null,
        statusMessage: promptMsg,
      });
      askUserWithFollowUp(promptMsg);
    },
    [announce, askUserWithFollowUp]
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
        askUserWithFollowUp(msg);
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
      askUserWithFollowUp(promptMsg);
    },
    [announce, askUserWithFollowUp, auth.user, contactsState.contacts]
  );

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

  const handleActiveConversationTurn = useCallback(
    async (
      rawInput: string,
      ctx: AssistantDialogContext
    ): Promise<boolean> => {
      if (ctx.type === 'IDLE') return false;
      const now = Date.now();
      const yn = interpretYesNo(rawInput);

      if (yn === 'cancel') {
        cancelFollowUpRef.current();
        setDialogContext(IDLE_CONVERSATION_CONTEXT);
        registration.cancelRegistration();
        announce('Cancelled.', true, 'high');
        return true;
      }

      switch (ctx.type) {
        case 'REG_AWAITING_NAME': {
          const spokenName = extractNameFromSpeech(rawInput);
          if (!spokenName) {
            askUserWithFollowUp(
              'I did not catch the name. Please say the person’s name.',
              { type: 'REG_AWAITING_NAME', updatedAt: now }
            );
            return true;
          }

          registration.setPendingName(spokenName);
          const lookup = searchContactsForRegistration(
            spokenName,
            contactsState.contacts
          );

          if (lookup.status === 'single') {
            askUserWithFollowUp(
              `I found ${lookup.contact.fullName} in your contacts. Is this the person you want to register?`,
              {
                type: 'REG_CONFIRM_EXISTING_CONTACT',
                contact: lookup.contact,
                spokenName,
                updatedAt: now,
              }
            );
            return true;
          }

          if (lookup.status === 'multiple') {
            const listed = lookup.contacts
              .map((c) => c.fullName)
              .join(' and ');
            askUserWithFollowUp(
              `I found ${lookup.contacts.length} contacts matching ${spokenName}: ${listed}. Which person is standing in front of you?`,
              {
                type: 'REG_DISAMBIGUATE_CONTACT',
                candidates: lookup.contacts,
                spokenName,
                updatedAt: now,
              }
            );
            return true;
          }

          askUserWithFollowUp(
            `I couldn't find ${spokenName} in your contacts. Would you like me to create a new contact for ${spokenName}?`,
            {
              type: 'REG_CONFIRM_CREATE_CONTACT',
              pendingName: spokenName,
              updatedAt: now,
            }
          );
          return true;
        }

        case 'REG_CONFIRM_EXISTING_CONTACT': {
          if (yn === 'yes') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await registration.submitContactDetailsAndSave({
              contactId: ctx.contact.id,
              fullName: ctx.contact.fullName,
              phoneNumber: getPrimaryPhoneForContact(ctx.contact),
              relationship: ctx.contact.relationship,
            });
            return true;
          }
          if (yn === 'no') {
            askUserWithFollowUp(
              `Okay. Would you like me to create a new contact for ${ctx.spokenName} instead?`,
              {
                type: 'REG_CONFIRM_CREATE_CONTACT',
                pendingName: ctx.spokenName,
                updatedAt: now,
              }
            );
            return true;
          }
          askUserWithFollowUp(
            `Please say yes to save to ${ctx.contact.fullName}, or no to create a new contact.`,
            { ...ctx, updatedAt: now }
          );
          return true;
        }

        case 'REG_DISAMBIGUATE_CONTACT': {
          const picked = resolveCandidateFromSpeech(rawInput, ctx.candidates);
          if (picked === 'create-new') {
            askUserWithFollowUp(
              `Okay. Would you like me to create a new contact for ${ctx.spokenName}?`,
              {
                type: 'REG_CONFIRM_CREATE_CONTACT',
                pendingName: ctx.spokenName,
                updatedAt: now,
              }
            );
            return true;
          }
          if (picked) {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await registration.submitContactDetailsAndSave({
              contactId: picked.id,
              fullName: picked.fullName,
              phoneNumber: getPrimaryPhoneForContact(picked),
              relationship: picked.relationship,
            });
            return true;
          }
          const names = ctx.candidates.map((c) => c.fullName).join(', or ');
          askUserWithFollowUp(
            `Please say ${names}, or say create a new contact.`,
            { ...ctx, updatedAt: now }
          );
          return true;
        }

        case 'REG_CONFIRM_CREATE_CONTACT': {
          if (yn === 'yes') {
            askUserWithFollowUp(
              `Would you also like to save ${ctx.pendingName}'s phone number?`,
              {
                type: 'REG_ASK_PHONE_WANTED',
                pendingName: ctx.pendingName,
                updatedAt: now,
              }
            );
            return true;
          }
          if (yn === 'no') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            registration.cancelRegistration();
            announce('Registration cancelled.', true, 'high');
            return true;
          }
          askUserWithFollowUp(
            `Please say yes to create a new contact for ${ctx.pendingName}, or no to cancel.`,
            { ...ctx, updatedAt: now }
          );
          return true;
        }

        case 'REG_ASK_PHONE_WANTED': {
          const directPhone = parseSpokenPhoneNumber(rawInput);
          if (directPhone.valid) {
            registration.setPendingPhone(directPhone.normalized);
            askUserWithFollowUp(
              `Is ${directPhone.spokenDigits} correct?`,
              {
                type: 'REG_CONFIRM_PHONE',
                pendingName: ctx.pendingName,
                pendingPhone: directPhone.normalized,
                updatedAt: now,
              }
            );
            return true;
          }
          if (yn === 'yes') {
            askUserWithFollowUp(
              `Please tell me ${ctx.pendingName}'s phone number.`,
              {
                type: 'REG_AWAITING_PHONE',
                pendingName: ctx.pendingName,
                updatedAt: now,
              }
            );
            return true;
          }
          if (yn === 'no') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await registration.submitContactDetailsAndSave({
              fullName: ctx.pendingName,
              phoneNumber: '',
            });
            return true;
          }
          askUserWithFollowUp(
            `Would you like to save ${ctx.pendingName}'s phone number? Say yes or no.`,
            { ...ctx, updatedAt: now }
          );
          return true;
        }

        case 'REG_AWAITING_PHONE': {
          if (yn === 'no') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await registration.submitContactDetailsAndSave({
              fullName: ctx.pendingName,
              phoneNumber: '',
            });
            return true;
          }
          const parsed = parseSpokenPhoneNumber(rawInput);
          if (!parsed.valid) {
            askUserWithFollowUp(
              `${parsed.error ?? 'I did not hear a valid phone number.'} Please say the digits clearly.`,
              { ...ctx, updatedAt: now }
            );
            return true;
          }
          registration.setPendingPhone(parsed.normalized);
          askUserWithFollowUp(`Is ${parsed.spokenDigits} correct?`, {
            type: 'REG_CONFIRM_PHONE',
            pendingName: ctx.pendingName,
            pendingPhone: parsed.normalized,
            updatedAt: now,
          });
          return true;
        }

        case 'REG_CONFIRM_PHONE': {
          if (yn === 'yes') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await registration.submitContactDetailsAndSave({
              fullName: ctx.pendingName,
              phoneNumber: ctx.pendingPhone,
            });
            return true;
          }
          if (yn === 'no') {
            askUserWithFollowUp(
              `Okay. Please tell me ${ctx.pendingName}'s phone number again.`,
              {
                type: 'REG_AWAITING_PHONE',
                pendingName: ctx.pendingName,
                updatedAt: now,
              }
            );
            return true;
          }
          askUserWithFollowUp('Please say yes to save or no to re-enter.', {
            ...ctx,
            updatedAt: now,
          });
          return true;
        }

        case 'DELETE_PROFILE_CONFIRMING': {
          if (yn === 'yes') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await contactsState.removeFacialProfile(ctx.contact.id);
            announce(
              `${ctx.contact.fullName}'s facial profile has been removed.`,
              true,
              'high'
            );
            return true;
          }
          if (yn === 'no') {
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            announce(
              `Kept ${ctx.contact.fullName}'s facial profile.`,
              true,
              'normal'
            );
            return true;
          }
          askUserWithFollowUp(
            `Say yes to remove ${ctx.contact.fullName}'s facial profile, or no to keep it.`,
            { ...ctx, updatedAt: now }
          );
          return true;
        }

        case 'UPDATE_CONTACT_DETAIL': {
          const patch = parseContactDetailUpdate(rawInput);
          if (!patch) {
            askUserWithFollowUp(
              'Please say the updated phone number or relationship, or say cancel.',
              { ...ctx, updatedAt: now }
            );
            return true;
          }
          setDialogContext(IDLE_CONVERSATION_CONTEXT);
          await contactsState.editContact(ctx.contact.id, patch);
          announce(`Updated ${ctx.contact.fullName}'s contact details.`, true, 'high');
          return true;
        }
      }
    },
    [announce, askUserWithFollowUp, contactsState, registration]
  );

  const handleSubmitQuestion = useCallback(
    async (rawQuestion: string) => {
      const trimmed = rawQuestion.trim();
      if (!trimmed || isProcessing) return;

      // Expire stale multi-turn contexts automatically
      const activeCtx = isConversationExpired(dialogContextRef.current)
        ? IDLE_CONVERSATION_CONTEXT
        : dialogContextRef.current;
      if (
        dialogContextRef.current.type !== 'IDLE' &&
        activeCtx.type === 'IDLE'
      ) {
        setDialogContext(IDLE_CONVERSATION_CONTEXT);
      }

      // 0. If user isn't inside main app, route Home/Auth voice commands cleanly
      if (currentView !== 'APP' || !auth.user) {
        const lower = trimmed.toLowerCase();
        if (currentView === 'HOME' && (lower.includes('get started') || lower.includes('start'))) {
          setIsSpeakingHomeGuide(false);
          tts.stop();
          setCurrentView('AUTH');
          return;
        }
        if (currentView === 'AUTH' && lower.includes('google')) {
          await auth.loginWithGoogle({ includeContactsScope: true, promptConsent: false });
          return;
        }
        return;
      }

      // 1. Handle active conversational follow-ups first (no "Kural" repeat required).
      if (activeCtx.type !== 'IDLE') {
        const handled = await handleActiveConversationTurn(trimmed, activeCtx);
        if (handled) return;
      }

      // 2. Parse structured single-turn assistant commands.
      const command = parseVoiceCommand(
        trimmed,
        registration.regState,
        pendingCall.stage
      );
      if (command) {
        switch (command.type) {
          case 'SYNC_GOOGLE_CONTACTS':
            await handleSyncGoogleContacts(true);
            return;
          case 'CONNECT_GOOGLE_CONTACTS':
            await auth.loginWithGoogle({
              includeContactsScope: true,
              promptConsent: true,
            });
            return;
          case 'COUNT_REGISTERED_PEOPLE':
          case 'LIST_REGISTERED_PEOPLE': {
            const enrolled = contactsState.contacts.filter(
              (c) => c.hasFacialProfile
            );
            const msg =
              enrolled.length === 0
                ? `You have ${contactsState.contacts.length} contacts and 0 familiar faces registered yet. Say register a new person to begin.`
                : `You have registered ${enrolled.length} ${
                    enrolled.length === 1 ? 'person' : 'people'
                  }: ${enrolled
                    .slice(0, 8)
                    .map((c) => c.fullName)
                    .join(', ')}.`;
            announce(msg, true, 'high');
            return;
          }
          case 'CHECK_RECOGNISES_PERSON': {
            const outcome = searchContactsForRegistration(
              command.query,
              contactsState.contacts
            );
            if (outcome.status === 'not-found') {
              announce(
                `No contact named ${command.query} was found.`,
                true,
                'high'
              );
            } else if (outcome.status === 'single') {
              const c = outcome.contact;
              announce(
                c.hasFacialProfile
                  ? `Yes, ${c.fullName} is registered with ${c.faceSampleCount} facial samples.`
                  : `${c.fullName} is in your contacts, but does not have a registered face profile yet.`,
                true,
                'high'
              );
            } else {
              announce(
                `You have ${outcome.contacts.length} contacts matching ${command.query}. ${outcome.contacts
                  .map(
                    (c) =>
                      `${c.fullName} is ${
                        c.hasFacialProfile ? 'registered' : 'not yet registered'
                      }`
                  )
                  .join('. ')}.`,
                true,
                'high'
              );
            }
            return;
          }
          case 'REMOVE_FACE_PROFILE': {
            const outcome = searchContactsForRegistration(
              command.query,
              contactsState.contacts
            );
            if (outcome.status === 'not-found') {
              announce(
                `I couldn't find ${command.query} in your contacts.`,
                true,
                'high'
              );
              return;
            }
            const target =
              outcome.status === 'single'
                ? outcome.contact
                : outcome.contacts[0];
            if (!target.hasFacialProfile) {
              announce(
                `${target.fullName} does not have a saved facial profile.`,
                true,
                'high'
              );
              return;
            }
            askUserWithFollowUp(
              `Are you sure you want to remove the facial profile for ${target.fullName}?`,
              {
                type: 'DELETE_PROFILE_CONFIRMING',
                contact: target,
                updatedAt: Date.now(),
              }
            );
            return;
          }
          case 'UPDATE_CONTACT_DETAILS': {
            const outcome = searchContactsForRegistration(
              command.query,
              contactsState.contacts
            );
            if (outcome.status === 'not-found') {
              announce(
                `I couldn't find ${command.query} in your contacts.`,
                true,
                'high'
              );
              return;
            }
            const target =
              outcome.status === 'single'
                ? outcome.contact
                : outcome.contacts[0];
            askUserWithFollowUp(
              `Updating ${target.fullName}. Tell me the new phone number or relationship, or say cancel.`,
              {
                type: 'UPDATE_CONTACT_DETAIL',
                contact: target,
                updatedAt: Date.now(),
              }
            );
            return;
          }
          case 'CALL_LAST_RECOGNIZED': {
            const recent = lastRecognizedPersonRef.current;
            if (recent && Date.now() - recent.recognizedAt < 120_000) {
              handleVoiceCallQuery(recent.fullName);
            } else {
              announce(
                'No familiar person was recognised recently. Please say call followed by the contact name.',
                true,
                'high'
              );
            }
            return;
          }
          case 'CALL_CONTACT':
            handleVoiceCallQuery(command.query);
            return;
          case 'LIST_CALLABLE_CONTACTS': {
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
              askUserWithFollowUp(promptMsg);
            } else {
              askUserWithFollowUp(
                'I did not catch which contact you meant. Please say the full name or say cancel.'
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
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            await registration.startRegistration({ viaVoice: true });
            return;
          case 'CANCEL_FACE_REGISTRATION':
            setDialogContext(IDLE_CONVERSATION_CONTEXT);
            registration.cancelRegistration();
            announce('Face registration cancelled.', true, 'high');
            return;
          case 'PROVIDE_PERSON_NAME':
            await handleActiveConversationTurn(trimmed, {
              type: 'REG_AWAITING_NAME',
              updatedAt: Date.now(),
            });
            return;
          case 'START_CAMERA':
            await handleStartCamera();
            return;
          case 'STOP_CAMERA':
            camera.stopCamera();
            return;
          case 'DESCRIBE_SURROUNDINGS':
            await handleDescribeSurroundings();
            return;
          case 'SIGN_OUT':
            await auth.logout();
            setCurrentView('HOME');
            announce('Signed out of SightMate.', true, 'high');
            return;
        }
      }

      // 3. Otherwise process as a scene Q&A request (Pipeline B).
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
            'No image is available yet. Say open camera or start the camera first.';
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
      askUserWithFollowUp,
      auth,
      camera,
      cancelPendingCall,
      capturedSummary,
      confirmAndDialCandidate,
      contactsState,
      currentView,
      deactivateWalkMode,
      handleActiveConversationTurn,
      handleDescribeSurroundings,
      handleStartCamera,
      handleSyncGoogleContacts,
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
    pauseWakeWord: tts.isSpeaking || isProcessing || currentView !== 'APP',
    isSpeaking: tts.isSpeaking,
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

  scheduleFollowUpRef.current = speech.scheduleFollowUpListen;
  cancelFollowUpRef.current = speech.cancelFollowUpListen;

  useEffect(() => {
    if (tts.isSpeaking && speech.assistantState !== 'LISTENING') {
      speech.setAssistantState('RESPONDING');
    } else if (!tts.isSpeaking && speech.assistantState === 'RESPONDING') {
      speech.setAssistantState('IDLE');
    }
  }, [speech, tts.isSpeaking]);

  useEffect(() => {
    if (!tts.isSpeaking && isSpeakingHomeGuide) {
      setIsSpeakingHomeGuide(false);
    }
  }, [isSpeakingHomeGuide, tts.isSpeaking]);

  const handlePersistPreferences = useCallback(
    (patch: {
      threshold?: number;
      wakeWordMode?: 'hybrid' | 'acoustic-offline' | 'speech-only';
    }) => {
      const uid = auth.user?.id;
      if (!uid) return;
      void saveUserPreferences({
        userId: uid,
        speechRate: tts.settings.rate,
        speechPitch: tts.settings.pitch,
        speechVolume: tts.settings.volume,
        preferredVoiceUri: tts.settings.voiceURI ?? null,
        autoSpeak: tts.settings.autoSpeak,
        recognitionThreshold: patch.threshold ?? recognitionThreshold,
        wakeWordMode: patch.wakeWordMode ?? speech.wakeWordMode,
        updatedAt: Date.now(),
      }).catch(() => undefined);
    },
    [auth.user?.id, recognitionThreshold, speech.wakeWordMode, tts.settings]
  );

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

  // 1. HOME PAGE VIEW
  if (currentView === 'HOME' && !auth.user) {
    return (
      <>
        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>
        <HomePage
          isSpeakingGuide={isSpeakingHomeGuide}
          speechSupported={speech.supported}
          onGetStarted={() => {
            tts.stop();
            setIsSpeakingHomeGuide(false);
            setCurrentView('AUTH');
            if (typeof window !== 'undefined') {
              window.location.hash = 'auth';
            }
          }}
          onToggleVoiceGuide={() => {
            if (isSpeakingHomeGuide) {
              tts.stop();
              setIsSpeakingHomeGuide(false);
            } else {
              setIsSpeakingHomeGuide(true);
              setLiveAnnouncement(HOME_VOICE_GUIDE_TEXT);
              tts.speak(HOME_VOICE_GUIDE_TEXT, {
                force: true,
                trackAsResponse: false,
                priority: 'high',
                interrupt: true,
              });
            }
          }}
          onVoiceActivate={() => {
            tts.stop();
            setIsSpeakingHomeGuide(false);
            speech.startListening();
          }}
        />
      </>
    );
  }

  // 2. PROTECTED AUTHENTICATION VIEW
  if (!auth.user || currentView === 'AUTH') {
    return (
      <>
        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>
        <AuthPanel
          user={null}
          loading={auth.loading}
          isSupabaseBackend={auth.isSupabaseBackend}
          googleContactsAuthorized={
            auth.googleContactsAuthorized &&
            !contactsState.needsGoogleContactsAuth
          }
          authError={auth.authError}
          authNotice={auth.authNotice}
          speechSupported={speech.supported}
          onGoogleLogin={auth.loginWithGoogle}
          onRegister={auth.register}
          onLogin={auth.login}
          onLogout={auth.logout}
          onClearError={() => auth.setAuthError(null)}
          onBackHome={() => {
            tts.stop();
            setCurrentView('HOME');
            if (typeof window !== 'undefined') {
              window.location.hash = '';
            }
          }}
          onVoiceAuthCommand={() => speech.startListening()}
          onSpeakStatus={(text) => announce(text, true, 'high', true)}
        />
      </>
    );
  }

  // 3. AUTHENTICATED MAIN APPLICATION VIEW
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
              Voice-First Personal Visual Assistant
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              <span>{isOnline ? 'Online' : 'Offline (Local only)'}</span>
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

        {/* Accessible Quick-Action Voice & Navigation Strip */}
        <nav
          aria-label="Primary assistant shortcuts"
          className="mx-auto mt-3 flex max-w-5xl flex-wrap items-center gap-2"
        >
          <button
            type="button"
            onClick={() => {
              if (!speech.wakeWordEnabled) {
                speech.toggleWakeWord();
              } else {
                speech.startListening();
              }
            }}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#4B2E24] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5E3B2E]"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>
              {speech.wakeWordEnabled ? 'Ask Kural Now' : 'Enable “Kural” Assistant'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void registration.startRegistration({ viaVoice: true })}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-3.5 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
          >
            <UserPlus className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
            <span>Register Face</span>
          </button>

          {auth.isSupabaseBackend && (
            <button
              type="button"
              disabled={contactsState.syncingGoogle}
              onClick={() => {
                if (
                  auth.googleContactsAuthorized &&
                  !contactsState.needsGoogleContactsAuth
                ) {
                  void handleSyncGoogleContacts(true);
                } else {
                  void auth.loginWithGoogle({
                    includeContactsScope: true,
                    promptConsent: true,
                  });
                }
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-3.5 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 text-[#4B2E24] ${
                  contactsState.syncingGoogle ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {auth.googleContactsAuthorized &&
                !contactsState.needsGoogleContactsAuth
                  ? contactsState.syncingGoogle
                    ? 'Syncing…'
                    : 'Sync Contacts'
                  : 'Connect Google Contacts'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const msg = formatCallableContactsSummary(contactsState.contacts);
              announce(msg, true, 'high');
            }}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-3.5 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
          >
            <Phone className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
            <span>Who Can I Call?</span>
          </button>
        </nav>

        {/* Camera & Microphone Permission Status Strip */}
        <div className="mx-auto mt-2.5 flex max-w-5xl flex-wrap items-center gap-2.5 text-xs font-medium text-[#5C5753]">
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
            Detailed Gemini scene understanding and Google Contacts sync require
            internet connectivity. Local object detection, Walk Mode, face
            matching, and saved contacts continue working offline.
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
          googleContactsAuthorized={
            auth.googleContactsAuthorized &&
            !contactsState.needsGoogleContactsAuth
          }
          syncingGoogle={contactsState.syncingGoogle}
          syncMetadata={contactsState.syncMetadata}
          authError={auth.authError}
          authNotice={auth.authNotice}
          onGoogleLogin={auth.loginWithGoogle}
          onSyncGoogleContacts={() => {
            if (contactsState.needsGoogleContactsAuth) {
              return auth.loginWithGoogle({
                includeContactsScope: true,
                promptConsent: true,
              });
            }
            return handleSyncGoogleContacts(true);
          }}
          onRegister={auth.register}
          onLogin={auth.login}
          onLogout={async () => {
            await auth.logout();
            setCurrentView('HOME');
            if (typeof window !== 'undefined') {
              window.location.hash = '';
            }
          }}
          onClearError={() => auth.setAuthError(null)}
        />

        {contactsState.error && (
          <section
            role="alert"
            aria-label="Google Contacts sync status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#252322] bg-[#362019] p-4 text-sm font-medium text-white shadow-sm"
          >
            <p className="flex-1">{contactsState.error}</p>
            {auth.isSupabaseBackend && (
              <button
                type="button"
                onClick={() =>
                  void auth.loginWithGoogle({
                    includeContactsScope: true,
                    promptConsent: true,
                  })
                }
                className="min-h-10 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-[#252322] hover:bg-[#FAF7F2]"
              >
                Reconnect Google Contacts
              </button>
            )}
          </section>
        )}

        {/* Active Multi-Turn Assistant Dialog Banner */}
        {dialogContext.type !== 'IDLE' && (
          <section
            aria-live="polite"
            aria-label="Active voice conversation"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#4B2E24] bg-[#E9E0D2] p-4 shadow-sm"
          >
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-[#4B2E24]">
                Voice Conversation Active — Speak naturally (no need to repeat
                “Kural”)
              </p>
              <p className="mt-1 text-base font-semibold text-[#252322]">
                {liveAnnouncement || 'Listening for your reply…'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                cancelFollowUpRef.current();
                setDialogContext(IDLE_CONVERSATION_CONTEXT);
                registration.cancelRegistration();
                announce('Cancelled.', true, 'high');
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#362019] px-4 py-2 text-sm font-semibold text-white hover:bg-[#4B2E24]"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          </section>
        )}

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
            askUserWithFollowUp(promptMsg);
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
                canDescribe ||
                registration.regState === 'NAMING' ||
                dialogContext.type !== 'IDLE'
              }
              onStartListening={speech.startListening}
              onStopListening={speech.stopListening}
              onToggleWakeWord={() => {
                speech.toggleWakeWord();
                void refreshPermissions();
              }}
              onChangeWakeWordMode={(mode) => {
                speech.setWakeWordMode(mode);
                handlePersistPreferences({ wakeWordMode: mode });
              }}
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

        <FaceRegistrationPanel
          userId={auth.user.id}
          contacts={contactsState.contacts}
          contactsError={contactsState.error}
          syncMetadata={contactsState.syncMetadata}
          syncingGoogle={contactsState.syncingGoogle}
          googleContactsAuthorized={auth.googleContactsAuthorized}
          isSupabaseBackend={auth.isSupabaseBackend}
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
          onChangeThreshold={(val) => {
            setRecognitionThreshold(val);
            handlePersistPreferences({ threshold: val });
          }}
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
          onSyncGoogleContacts={() => handleSyncGoogleContacts(true)}
          onConnectGoogleContacts={() =>
            auth.loginWithGoogle({
              includeContactsScope: true,
              promptConsent: true,
            })
          }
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
            onUpdateSettings={(patch) => {
              tts.updateSettings(patch);
              handlePersistPreferences({});
            }}
          />

          <ChatInterface
            messages={messages}
            activeFrameId={analysedFrameId ?? camera.capturedFrame?.id ?? null}
            onSpeakMessage={(text) => tts.speak(text, { force: true })}
            onClearConversation={() => setMessages([])}
          />
        </div>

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
    </div>
  );
}

export default App;
