import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Wifi, WifiOff } from 'lucide-react';
import { AudioControls } from './components/AudioControls';
import { CameraView } from './components/CameraView';
import { ChatInterface } from './components/ChatInterface';
import { FaceDetectionPanel } from './components/FaceDetectionPanel';
import { ObjectDetectionPanel } from './components/ObjectDetectionPanel';
import { SceneDescription } from './components/SceneDescription';
import { VoiceControls } from './components/VoiceControls';
import { useCamera } from './hooks/useCamera';
import { useSpeechRecognition } from './hooks/useSpeechRecognition';
import { useTextToSpeech } from './hooks/useTextToSpeech';
import { buildScopedConversationHistory } from './services/conversationService';
import {
  detectFacesInImage,
  isFaceDetectionModelLoaded,
  loadFaceDetectionModel,
} from './services/faceDetectionService';
import {
  detectObjectsInImage,
  isObjectDetectionModelLoaded,
  loadObjectDetectionModel,
} from './services/objectDetectionService';
import {
  analyzeSceneWithBackend,
  buildLocalFallbackDescription,
} from './services/sceneAnalysisService';
import type { CapturedFrame } from './types/camera';
import type { ChatMessage } from './types/conversation';
import type { DetectionSummary, ModelLoadState } from './types/detection';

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

const ALERT_OBJECT_LABELS = new Set([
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
  'cat',
  'suitcase',
  'backpack',
  'potted plant',
  'bed',
  'toilet',
  'refrigerator',
  'oven',
]);

function buildSceneSignature(summary: DetectionSummary): string {
  const objKeys = summary.objects
    .filter((o) => !o.lowConfidence)
    .slice(0, 6)
    .map((o) => `${o.label}:${o.position}`)
    .sort();
  return `${objKeys.join(',')}|faces:${summary.faces.length}`;
}

function hasAlertWorthyDetections(summary: DetectionSummary): boolean {
  if (summary.faces.length > 0) return true;
  return summary.objects.some(
    (o) =>
      (!o.lowConfidence && ALERT_OBJECT_LABELS.has(o.label.toLowerCase())) ||
      o.score >= 0.6
  );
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

  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [objectModelState, setObjectModelState] = useState<ModelLoadState>('idle');
  const [objectModelError, setObjectModelError] = useState<string | null>(null);
  const [faceModelState, setFaceModelState] = useState<ModelLoadState>('idle');
  const [faceModelError, setFaceModelError] = useState<string | null>(null);

  const [detectionSummary, setDetectionSummary] =
    useState<DetectionSummary>(EMPTY_DETECTIONS);
  const [analysedFrameId, setAnalysedFrameId] = useState<string | null>(null);

  const [sceneDescription, setSceneDescription] = useState<string | null>(null);
  const [sceneSource, setSceneSource] = useState<'gemini' | 'local-fallback' | null>(
    null
  );
  const [sceneModelName, setSceneModelName] = useState<string | undefined>(
    undefined
  );
  const [analysisWarning, setAnalysisWarning] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [continuousEnabled, setContinuousEnabled] = useState(false);
  const [continuousIntervalSec, setContinuousIntervalSec] = useState(6);
  const [continuousCloudEnabled, setContinuousCloudEnabled] = useState(false);

  const lastAlertSignatureRef = useRef<string>('');
  const lastCloudAlertAtRef = useRef<number>(0);
  const isScanTickRunningRef = useRef<boolean>(false);

  const tts = useTextToSpeech();

  const announce = useCallback(
    (text: string, speakAloud = false) => {
      setLiveAnnouncement(text);
      if (speakAloud && tts.settings.autoSpeak) {
        tts.speak(text, { trackAsResponse: false });
      }
    },
    [tts]
  );

  const camera = useCamera({
    onStatusAnnouncement: (text) => announce(text, true),
  });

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

  const warmUpLocalModels = useCallback(async () => {
    if (!isObjectDetectionModelLoaded()) {
      setObjectModelState('loading');
      setObjectModelError(null);
      loadObjectDetectionModel()
        .then(() => setObjectModelState('ready'))
        .catch((err) => {
          setObjectModelState('error');
          setObjectModelError(
            err instanceof Error
              ? err.message
              : 'Failed to load COCO-SSD object detection model.'
          );
        });
    } else {
      setObjectModelState('ready');
    }

    if (!isFaceDetectionModelLoaded()) {
      setFaceModelState('loading');
      setFaceModelError(null);
      loadFaceDetectionModel()
        .then(() => setFaceModelState('ready'))
        .catch((err) => {
          setFaceModelState('error');
          setFaceModelError(
            err instanceof Error
              ? err.message
              : 'Failed to load MediaPipe face detector.'
          );
        });
    } else {
      setFaceModelState('ready');
    }
  }, []);

  const handleStartCamera = useCallback(async () => {
    const started = await camera.startCamera();
    if (started) {
      void warmUpLocalModels();
    }
  }, [camera, warmUpLocalModels]);

  const runLocalDetections = useCallback(
    async (frame: CapturedFrame): Promise<DetectionSummary> => {
      const img = await loadImageElement(frame.dataUrl);

      if (!isObjectDetectionModelLoaded()) setObjectModelState('loading');
      if (!isFaceDetectionModelLoaded()) setFaceModelState('loading');

      const [objResult, faceResult] = await Promise.allSettled([
        detectObjectsInImage(img, frame.width),
        detectFacesInImage(img, frame.width),
      ]);

      let objects = EMPTY_DETECTIONS.objects;
      let objectSummaryText = 'Object detection unavailable for this frame.';

      if (objResult.status === 'fulfilled') {
        objects = objResult.value.objects;
        objectSummaryText = objResult.value.summaryText;
        setObjectModelState('ready');
        setObjectModelError(null);
      } else {
        setObjectModelState('error');
        setObjectModelError(
          objResult.reason instanceof Error
            ? objResult.reason.message
            : 'Object detection failed.'
        );
      }

      let faces = EMPTY_DETECTIONS.faces;
      let faceSummaryText = 'Face detection unavailable for this frame.';

      if (faceResult.status === 'fulfilled') {
        faces = faceResult.value.faces;
        faceSummaryText = faceResult.value.summaryText;
        setFaceModelState('ready');
        setFaceModelError(null);
      } else {
        setFaceModelState('error');
        setFaceModelError(
          faceResult.reason instanceof Error
            ? faceResult.reason.message
            : 'Face detection failed.'
        );
      }

      const summary: DetectionSummary = {
        objects,
        faces,
        objectSummaryText,
        faceSummaryText,
        analysedAt: Date.now(),
      };

      setDetectionSummary(summary);
      setAnalysedFrameId(frame.id);
      return summary;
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
        setProcessingStep('Capturing camera frame…');
        frame = camera.captureFrame();
        isNewFrame = true;
      } else if (camera.capturedFrame) {
        frame = camera.capturedFrame;
      }

      if (!frame) {
        const msg =
          'Please start the camera first so SightMate can capture an image to describe.';
        setAnalysisError(msg);
        announce(msg, true);
        return;
      }

      if (isNewFrame) {
        // Associate a fresh conversation with each newly captured image.
        setMessages([]);
      }

      setProcessingStep('Running on-device object & face detection…');
      const summary =
        !isNewFrame && analysedFrameId === frame.id
          ? detectionSummary
          : await runLocalDetections(frame);

      setProcessingStep(
        isOnline
          ? 'Generating scene description…'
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
      if (tts.settings.autoSpeak) {
        tts.speak(response.answer);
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
    detectionSummary,
    isOnline,
    isProcessing,
    runLocalDetections,
    tts,
  ]);

  const handleSubmitQuestion = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question || isProcessing) return;

      setAnalysisError(null);
      setAnalysisWarning(null);
      setIsProcessing(true);

      try {
        let frame = camera.capturedFrame;
        let summary = detectionSummary;
        let startedNewScene = false;

        // If no image has been captured yet, capture one now if the camera is active.
        if (!frame) {
          if (camera.status === 'active') {
            setProcessingStep('Capturing camera frame…');
            frame = camera.captureFrame();
            if (frame) {
              startedNewScene = true;
              setMessages([]);
            }
          }
        }

        if (!frame) {
          const msg =
            'No image is available yet. Please start the camera and capture a frame first.';
          setAnalysisError(msg);
          announce(msg, true);
          return;
        }

        if (analysedFrameId !== frame.id) {
          setProcessingStep('Running on-device object & face detection…');
          summary = await runLocalDetections(frame);
        }

        const activeHistory = startedNewScene
          ? []
          : buildScopedConversationHistory(messages, frame.id);

        const userMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'user',
          text: question,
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
          question,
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
          tts.speak(response.answer);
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
      analysedFrameId,
      announce,
      camera,
      detectionSummary,
      isOnline,
      isProcessing,
      messages,
      runLocalDetections,
      tts,
    ]
  );

  // Keep a ref to latest submit handler so speech recognition callback never goes stale.
  const submitRef = useRef(handleSubmitQuestion);
  submitRef.current = handleSubmitQuestion;

  const speech = useSpeechRecognition({
    audioSettings: tts.settings,
    onFinalTranscript: (finalText) => {
      void submitRef.current(finalText);
    },
    onStatusAnnouncement: (text, speakAloud = true) =>
      announce(text, speakAloud),
  });

  const handleClearFrame = useCallback(() => {
    camera.clearCapturedFrame();
    setDetectionSummary(EMPTY_DETECTIONS);
    setAnalysedFrameId(null);
    setSceneDescription(null);
    setSceneSource(null);
    setSceneModelName(undefined);
    setAnalysisWarning(null);
    setAnalysisError(null);
    setMessages([]);
    lastAlertSignatureRef.current = '';
    announce('Cleared captured image and scene conversation.', true);
  }, [announce, camera]);

  // Stop continuous alerts automatically if camera turns off.
  useEffect(() => {
    if (camera.status !== 'active' && continuousEnabled) {
      setContinuousEnabled(false);
    }
  }, [camera.status, continuousEnabled]);

  // Opt-in sequential continuous monitoring loop (never overlaps frames).
  useEffect(() => {
    if (!continuousEnabled || camera.status !== 'active') {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const runTick = async () => {
      if (cancelled) return;

      if (!isProcessing && !isScanTickRunningRef.current) {
        isScanTickRunningRef.current = true;
        try {
          const frame = camera.captureFrame();
          if (frame && !cancelled) {
            const summary = await runLocalDetections(frame);
            if (!cancelled && hasAlertWorthyDetections(summary)) {
              const signature = buildSceneSignature(summary);
              if (signature !== lastAlertSignatureRef.current) {
                lastAlertSignatureRef.current = signature;
                const now = Date.now();
                const canUseCloud =
                  continuousCloudEnabled &&
                  isOnline &&
                  now - lastCloudAlertAtRef.current >= 10000;

                if (canUseCloud) {
                  lastCloudAlertAtRef.current = now;
                  const response = await analyzeSceneWithBackend({
                    frame,
                    detectionSummary: summary,
                    mode: 'alert',
                  });
                  if (!cancelled) {
                    setSceneDescription(response.answer);
                    setSceneSource(response.source);
                    setSceneModelName(response.model);
                    setAnalysisWarning(response.warning ?? null);
                    if (tts.settings.autoSpeak) {
                      tts.speak(response.answer);
                    }
                  }
                } else {
                  const localAlert = buildLocalFallbackDescription(
                    summary,
                    undefined,
                    'alert'
                  );
                  if (localAlert && !cancelled) {
                    setSceneDescription(localAlert);
                    setSceneSource('local-fallback');
                    setSceneModelName(undefined);
                    setAnalysisWarning(null);
                    if (tts.settings.autoSpeak) {
                      tts.speak(localAlert);
                    }
                  }
                }
              }
            }
          }
        } catch {
          // Keep continuous scan loop resilient on transient frame capture errors.
        } finally {
          isScanTickRunningRef.current = false;
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(
          () => void runTick(),
          continuousIntervalSec * 1000
        );
      }
    };

    timerId = window.setTimeout(() => void runTick(), 1500);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    camera,
    continuousCloudEnabled,
    continuousEnabled,
    continuousIntervalSec,
    isOnline,
    isProcessing,
    runLocalDetections,
    tts,
  ]);

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const canDescribe = camera.status === 'active' || Boolean(camera.capturedFrame);

  return (
    <div className="min-h-screen bg-[#0B1220] text-slate-50">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      {/* Centralized Polite Live Region */}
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
              Visual Assistance Prototype (Camera → Detection → AI → Speech)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
                {isOnline
                  ? 'Online'
                  : 'Offline (Local detection only)'}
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

        {!isOnline && (
          <p className="mx-auto mt-2 max-w-5xl rounded-xl border border-amber-400/70 bg-amber-950/70 px-3.5 py-2 text-sm text-amber-100">
            Detailed Gemini scene understanding requires internet connectivity. Local
            object and face detection continue offline once models are loaded.
          </p>
        )}
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-5xl space-y-5 px-4 py-5 pb-12"
      >
        {/* Top Priority Assistive Actions: Camera + Describe Surroundings */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <CameraView
            videoRef={camera.videoRef}
            status={camera.status}
            facingMode={camera.facingMode}
            error={camera.error}
            capturedFrame={camera.capturedFrame}
            detectedObjects={detectionSummary.objects}
            detectedFaces={detectionSummary.faces}
            isAnalysing={isProcessing}
            continuousEnabled={continuousEnabled}
            continuousIntervalSec={continuousIntervalSec}
            continuousCloudEnabled={continuousCloudEnabled}
            onStartCamera={handleStartCamera}
            onStopCamera={() => {
              setContinuousEnabled(false);
              camera.stopCamera();
            }}
            onSwitchCamera={() => void camera.switchCamera()}
            onCaptureAndAnalyse={() => void handleDescribeSurroundings()}
            onClearFrame={handleClearFrame}
            onToggleContinuous={() => {
              setContinuousEnabled((prev) => {
                const next = !prev;
                lastAlertSignatureRef.current = '';
                announce(
                  next
                    ? `Continuous alert mode started, scanning every ${continuousIntervalSec} seconds.`
                    : 'Continuous alert mode stopped.',
                  true
                );
                return next;
              });
            }}
            onChangeContinuousInterval={(sec) => setContinuousIntervalSec(sec)}
            onToggleContinuousCloud={(enabled) =>
              setContinuousCloudEnabled(enabled)
            }
          />

          <div className="space-y-5">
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

            <VoiceControls
              supported={speech.supported}
              isPreparing={speech.isPreparing}
              isListening={speech.isListening}
              transcript={speech.transcript}
              onTranscriptChange={speech.setTranscript}
              error={speech.error}
              isProcessing={isProcessing}
              hasFrameOrActiveCamera={canDescribe}
              onStartListening={speech.startListening}
              onStopListening={speech.stopListening}
              onSubmitQuestion={(q) => void handleSubmitQuestion(q)}
            />
          </div>
        </div>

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

        {/* Local On-Device Computer Vision Panels */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <ObjectDetectionPanel
            modelState={objectModelState}
            modelError={objectModelError}
            objects={detectionSummary.objects}
            summaryText={detectionSummary.objectSummaryText}
            hasAnalysedFrame={analysedFrameId !== null}
          />

          <FaceDetectionPanel
            modelState={faceModelState}
            modelError={faceModelError}
            faces={detectionSummary.faces}
            summaryText={detectionSummary.faceSummaryText}
            hasAnalysedFrame={analysedFrameId !== null}
          />
        </div>
      </main>

      <footer className="border-t border-slate-800 bg-slate-950 px-4 py-5 text-center text-sm text-slate-400">
        <p className="mx-auto max-w-3xl">
          SightMate Base Prototype — Privacy-first on-device detection with optional
          Gemini scene understanding. Captured frames remain in browser memory only
          and are never stored persistently.
        </p>
      </footer>
    </div>
  );
}

export default App;
