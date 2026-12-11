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
import { CameraView } from './components/CameraView';
import { ChatInterface } from './components/ChatInterface';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { FaceDetectionPanel } from './components/FaceDetectionPanel';
import { FaceRegistrationPanel } from './components/FaceRegistrationPanel';
import { ObjectDetectionPanel } from './components/ObjectDetectionPanel';
import { SceneDescription } from './components/SceneDescription';
import { VoiceControls } from './components/VoiceControls';
import { useCamera } from './hooks/useCamera';
import { useContinuousPerception } from './hooks/useContinuousPerception';
import { useFaceRegistration } from './hooks/useFaceRegistration';
import { useSpeechRecognition } from './hooks/useSpeechRecognition';
import { useTextToSpeech } from './hooks/useTextToSpeech';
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
import type { CapturedFrame } from './types/camera';
import type { ChatMessage } from './types/conversation';
import type {
  AppMode,
  DetectionSummary,
  TrackedObstacle,
} from './types/detection';
import type { FaceRecognitionMatch } from './types/faceRecognition';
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
  const [showDiagnostics, setShowDiagnostics] = useState<boolean>(true);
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

  // Ref holding latest registered profiles (populated below once registration hook runs).
  const [registeredProfilesMirror, setRegisteredProfilesMirror] = useState<
    ReturnType<typeof useFaceRegistration>['decryptedProfiles']
  >([]);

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

  const handleRecognitionMatch = useCallback(
    (match: FaceRecognitionMatch) => {
      if (isRegisteringRef.current) return;
      const evaluation = identityAnnouncerRef.current.evaluate(match);
      if (!evaluation.shouldSpeak || !evaluation.message) return;

      setLiveAnnouncement(evaluation.message);
      // In Walk Mode, recognition uses normal/low priority so obstacle alerts stay dominant.
      tts.speak(evaluation.message, {
        trackAsResponse: false,
        priority: activeModeRef.current === 'WALK' ? 'low' : 'normal',
        interrupt: activeModeRef.current !== 'WALK',
      });
    },
    [tts]
  );

  const perception = useContinuousPerception({
    videoRef: camera.videoRef,
    cameraStatus: camera.status,
    activeMode,
    registeredProfiles: registeredProfilesMirror,
    recognitionEnabled,
    recognitionThreshold,
    pauseBackgroundRecognition: isRegisteringRef.current,
    onDetectionUpdate: handleContinuousDetectionUpdate,
    onRecognitionMatch: handleRecognitionMatch,
  });

  const handleStartCamera = useCallback(async () => {
    const started = await camera.startCamera();
    void refreshPermissions();
    return started;
  }, [camera, refreshPermissions]);

  const registration = useFaceRegistration({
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
  });

  isRegisteringRef.current =
    registration.regState === 'CAPTURING' ||
    registration.regState === 'PROCESSING' ||
    registration.regState === 'NAMING' ||
    registration.regState === 'SAVING';

  useEffect(() => {
    setRegisteredProfilesMirror(registration.decryptedProfiles);
  }, [registration.decryptedProfiles]);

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

      // 1. Intercept Walk Mode & Face Registration voice/text commands first.
      const command = parseVoiceCommand(trimmed, registration.regState);
      if (command) {
        switch (command.type) {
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
            await registration.submitPersonName(command.name);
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
      camera,
      capturedSummary,
      deactivateWalkMode,
      isOnline,
      isProcessing,
      messages,
      registration,
      runStaticSnapshotDetection,
      tts,
    ]
  );

  const submitRef = useRef(handleSubmitQuestion);
  submitRef.current = handleSubmitQuestion;

  const speech = useSpeechRecognition({
    audioSettings: tts.settings,
    pauseWakeWord: tts.isSpeaking || isProcessing,
    onFinalTranscript: (finalText) => {
      void submitRef.current(finalText);
      void refreshPermissions();
    },
    onStatusAnnouncement: (text, speakAloud = true) =>
      announce(text, speakAloud),
  });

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
    <div className="min-h-screen bg-[#0B1220] text-slate-50">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <header className="border-b-2 border-slate-700 bg-slate-950/90 px-4 py-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-yellow-400 sm:text-3xl">
              SightMate
            </h1>
            <p className="text-sm font-medium text-slate-300">
              Visual Assistance PWA • Walk Mode &amp; Local Face Recognition
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Active Mode Badge */}
            <div
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-2 rounded-full border-2 px-3.5 py-1.5 text-sm font-extrabold uppercase ${
                activeMode === 'WALK'
                  ? 'border-yellow-400 bg-yellow-400 text-slate-950'
                  : 'border-sky-400 bg-sky-950 text-sky-200'
              }`}
            >
              <Footprints className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{activeMode === 'WALK' ? 'Walk Mode' : 'Normal Mode'}</span>
            </div>

            {/* Online / Offline Badge */}
            <div
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-2 rounded-full border-2 px-3.5 py-1.5 text-sm font-bold ${
                isOnline
                  ? 'border-emerald-400 bg-emerald-950 text-emerald-200'
                  : 'border-amber-400 bg-amber-950 text-amber-200'
              }`}
            >
              {isOnline ? (
                <Wifi className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isOnline ? 'Online' : 'Offline (Local only)'}
              </span>
            </div>

            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-yellow-400 px-3.5 py-2 text-sm font-extrabold text-slate-950 hover:bg-yellow-300"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Install App</span>
              </button>
            )}
          </div>
        </div>

        {/* Camera & Microphone Permission Status Strip */}
        <div className="mx-auto mt-2.5 flex max-w-5xl flex-wrap items-center gap-3 text-xs font-semibold text-slate-300">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1">
            <Camera className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
            <span>
              Camera permission:{' '}
              <strong className="capitalize text-white">
                {camera.status === 'active'
                  ? 'granted (active)'
                  : camera.status === 'denied'
                  ? 'denied'
                  : cameraPermission}
              </strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1">
            <Mic className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
            <span>
              Microphone permission:{' '}
              <strong className="capitalize text-white">
                {speech.supported ? micPermission : 'unsupported'}
              </strong>
            </span>
          </span>
        </div>

        {!isOnline && (
          <p className="mx-auto mt-2 max-w-5xl rounded-xl border border-amber-400/70 bg-amber-950/70 px-3.5 py-2 text-sm text-amber-100">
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

        {/* Familiar Person Registration & Encrypted Local Management */}
        <FaceRegistrationPanel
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
          registeredPeople={registration.registeredPeople}
          recognitionEnabled={recognitionEnabled}
          onToggleRecognition={setRecognitionEnabled}
          recognitionThreshold={recognitionThreshold}
          onChangeThreshold={setRecognitionThreshold}
          lastRecognitionMatch={perception.lastRecognitionMatch}
          recognitionError={perception.recognitionError}
          onStartRegistration={(person) =>
            void registration.startRegistration({ reRegisterPerson: person })
          }
          onCancelRegistration={registration.cancelRegistration}
          onSubmitName={(name) => void registration.submitPersonName(name)}
          onRenamePerson={(id, name) => void registration.renamePerson(id, name)}
          onDeletePerson={(id, name) => void registration.deletePerson(id, name)}
          onDeleteAll={() => void registration.deleteAllPeople()}
        />

        {/* Performance & Recognition Diagnostics */}
        <DiagnosticsPanel
          enabled={showDiagnostics}
          onToggle={() => setShowDiagnostics((prev) => !prev)}
          diagnostics={perception.diagnostics}
          isPausedBecauseHidden={perception.isPausedBecauseHidden}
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

      <footer className="border-t border-slate-800 bg-slate-950 px-4 py-5 text-center text-sm text-slate-400">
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
