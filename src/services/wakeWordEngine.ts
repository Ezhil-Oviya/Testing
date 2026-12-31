import type { WakeWordEngineMode, WakeWordMetrics } from '../types/calling';
import {
  computeFrameRmsDb,
  DEFAULT_DTW_MATCH_THRESHOLD,
  downsampleTo16kHz,
  evaluateKuralAcousticCandidate,
  extractMfccMatrix,
  TARGET_SAMPLE_RATE,
  type KuralAcousticTemplate,
} from './acousticKwsMath';
import {
  isSpeechRecognitionSupported,
  speechRecognitionService,
} from './speechRecognitionService';

export interface WakeWordEngineCallbacks {
  onWakeDetected: (info: {
    source: 'acoustic-dtw' | 'phonetic-asr';
    trailingCommand: string;
    confidence: number;
    latencyMs: number;
  }) => void;
  onMetricsUpdate?: (metrics: WakeWordMetrics) => void;
  onFatalError?: (code: string, message: string) => void;
}

const CHUNK_MS = 20;
const CHUNK_SAMPLES = (TARGET_SAMPLE_RATE * CHUNK_MS) / 1000; // 320 samples
const MAX_UTTERANCE_SAMPLES = TARGET_SAMPLE_RATE * 1.4; // 1.4 s ceiling
const PRE_ROLL_CHUNKS = 8; // 160 ms pre-onset speech context
const SILENCE_HANGOVER_CHUNKS = 11; // 220 ms end-of-word silence hangover
const MIN_SNR_TRIGGER_DB = 7.5;

/**
 * Dual-stage dedicated Kural wake-word detection engine:
 *  - Stage A (100% offline capable): 16 kHz AudioWorklet + Adaptive Noise-Floor VAD + MFCC-DTW matcher.
 *  - Stage B (online enhancement): Parallel/fallback continuous multi-alternative phonetic ASR ("kural" / "ku-ral" / "குரல்").
 * Coordinates microphone ownership cleanly so AudioContext and SpeechRecognition never fight over Android audio focus.
 */
export class KuralWakeWordEngine {
  private callbacks: WakeWordEngineCallbacks;
  private mode: WakeWordEngineMode = 'hybrid';
  private templates: KuralAcousticTemplate[] = [];
  private running = false;

  private audioStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;

  private noiseFloorDb = -52;
  private vadActive = false;
  private silenceChunks = 0;
  private preRollRing: Float32Array[] = [];
  private activeSegmentChunks: Float32Array[] = [];
  private activeSegmentSamples = 0;
  private speechStartedAtMs = 0;
  private lastMetricPublishAt = 0;

  private metrics: WakeWordMetrics = {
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

  constructor(callbacks: WakeWordEngineCallbacks) {
    this.callbacks = callbacks;
  }

  setTemplates(templates: KuralAcousticTemplate[]): void {
    this.templates = templates;
    this.metrics.calibratedTemplateCount = templates.length;
    this.publishMetrics(true);
  }

  setMode(mode: WakeWordEngineMode): void {
    this.mode = mode;
    if (this.running) {
      this.metrics.engineActive = this.resolveActiveStrategy();
      this.publishMetrics(true);
    }
  }

  getMetrics(): WakeWordMetrics {
    return { ...this.metrics };
  }

  private resolveActiveStrategy(): WakeWordEngineMode {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (this.mode === 'acoustic-offline' || (!online && this.templates.length > 0)) {
      return 'acoustic-offline';
    }
    if (this.mode === 'speech-only' || !isSpeechRecognitionSupported()) {
      return this.templates.length > 0 ? 'acoustic-offline' : 'speech-only';
    }
    return 'hybrid';
  }

  private publishMetrics(force = false): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this.lastMetricPublishAt < 180) return;
    this.lastMetricPublishAt = now;
    this.callbacks.onMetricsUpdate?.({ ...this.metrics });
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    const strategy = this.resolveActiveStrategy();
    this.metrics.engineActive = strategy;
    this.publishMetrics(true);

    // Strategy 1: Pure offline acoustic MFCC-DTW engine via 16kHz AudioWorklet.
    if (strategy === 'acoustic-offline') {
      await this.startAcousticPipeline();
      return;
    }

    // Strategy 2: Hybrid mode -> run continuous phonetic ASR with multi-alternatives,
    // and optionally run non-blocking acoustic telemetry when calibrated templates exist.
    if (isSpeechRecognitionSupported()) {
      if (this.templates.length > 0 && !this.isMobileBrowser()) {
        // Desktop browsers allow concurrent getUserMedia + SpeechRecognition cleanly.
        void this.startAcousticPipeline().catch(() => {
          // Non-fatal: phonetic ASR still listens reliably.
        });
      }

      speechRecognitionService.startWakeWordListener({
        onListeningChange: () => {
          this.publishMetrics(true);
        },
        onWakeWord: (trailingCommand) => {
          if (!this.running) return;
          const now = performance.now();
          const latencyMs =
            this.speechStartedAtMs > 0
              ? Math.max(15, Math.min(900, Math.round(now - this.speechStartedAtMs)))
              : 140;

          this.metrics.lastDetectionLatencyMs = latencyMs;
          this.metrics.lastDetectionSource = 'phonetic-asr';
          this.metrics.lastConfidence = 0.88;
          this.metrics.detectionsCount += 1;
          this.stop();
          this.callbacks.onWakeDetected({
            source: 'phonetic-asr',
            trailingCommand,
            confidence: 0.88,
            latencyMs,
          });
        },
        onFatalError: (code, msg) => {
          this.stop();
          this.callbacks.onFatalError?.(code, msg);
        },
      });
    } else if (this.templates.length > 0) {
      await this.startAcousticPipeline();
    } else {
      this.stop();
      this.callbacks.onFatalError?.(
        'unsupported',
        'Wake word listening requires Web Speech API or calibrated offline acoustic templates.'
      );
    }
  }

  private isMobileBrowser(): boolean {
    if (typeof navigator === 'undefined') return false;
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  }

  private async startAcousticPipeline(): Promise<void> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error('Microphone audio stream API is unavailable.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });

    if (!this.running) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('Web Audio API is not supported.');
    }

    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.audioStream = stream;
    this.audioCtx = ctx;
    this.sourceNode = ctx.createMediaStreamSource(stream);
    this.preRollRing = [];
    this.activeSegmentChunks = [];
    this.activeSegmentSamples = 0;
    this.vadActive = false;
    this.silenceChunks = 0;

    if (ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule('/audio/kural-kws-processor.js');
        if (!this.running) return;
        const worklet = new AudioWorkletNode(ctx, 'kural-kws-processor');
        worklet.port.onmessage = (event: MessageEvent<{ type: string; pcm?: Float32Array }>) => {
          if (event.data?.type === 'PCM_CHUNK' && event.data.pcm) {
            this.process16kChunk(event.data.pcm);
          }
        };
        const muteGain = ctx.createGain();
        muteGain.gain.value = 0;
        this.sourceNode.connect(worklet);
        worklet.connect(muteGain);
        muteGain.connect(ctx.destination);
        this.workletNode = worklet;
        return;
      } catch {
        // Fall through cleanly to ScriptProcessorNode fallback.
      }
    }

    const scriptNode = ctx.createScriptProcessor(2048, 1, 1);
    scriptNode.onaudioprocess = (evt) => {
      if (!this.running) return;
      const input = evt.inputBuffer.getChannelData(0);
      const pcm16k = downsampleTo16kHz(input, ctx.sampleRate);
      for (let off = 0; off + CHUNK_SAMPLES <= pcm16k.length; off += CHUNK_SAMPLES) {
        this.process16kChunk(pcm16k.slice(off, off + CHUNK_SAMPLES));
      }
    };
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;
    this.sourceNode.connect(scriptNode);
    scriptNode.connect(muteGain);
    muteGain.connect(ctx.destination);
    this.scriptNode = scriptNode;
  }

  private process16kChunk(chunk: Float32Array): void {
    if (!this.running) return;

    const frameDb = computeFrameRmsDb(chunk);
    const snrDb = frameDb - this.noiseFloorDb;

    if (!this.vadActive) {
      // Exponential noise-floor adaptation during quiet frames.
      if (snrDb < MIN_SNR_TRIGGER_DB + 2) {
        this.noiseFloorDb = this.noiseFloorDb * 0.96 + frameDb * 0.04;
      }

      this.preRollRing.push(chunk);
      if (this.preRollRing.length > PRE_ROLL_CHUNKS) {
        this.preRollRing.shift();
      }

      if (snrDb >= MIN_SNR_TRIGGER_DB && frameDb > -48) {
        this.vadActive = true;
        this.silenceChunks = 0;
        this.speechStartedAtMs = performance.now();
        this.activeSegmentChunks = [...this.preRollRing, chunk];
        this.activeSegmentSamples = this.activeSegmentChunks.reduce(
          (acc, c) => acc + c.length,
          0
        );
      }
    } else {
      this.activeSegmentChunks.push(chunk);
      this.activeSegmentSamples += chunk.length;

      if (snrDb < MIN_SNR_TRIGGER_DB * 0.65) {
        this.silenceChunks += 1;
      } else {
        this.silenceChunks = 0;
      }

      const endedBySilence = this.silenceChunks >= SILENCE_HANGOVER_CHUNKS;
      const endedByMaxLen = this.activeSegmentSamples >= MAX_UTTERANCE_SAMPLES;

      if (endedBySilence || endedByMaxLen) {
        const merged = mergeFloatChunks(
          this.activeSegmentChunks,
          this.activeSegmentSamples
        );
        this.vadActive = false;
        this.activeSegmentChunks = [];
        this.activeSegmentSamples = 0;
        this.silenceChunks = 0;

        if (this.templates.length > 0) {
          const evalRes = evaluateKuralAcousticCandidate(
            merged,
            this.templates,
            DEFAULT_DTW_MATCH_THRESHOLD
          );
          if (evalRes.detected) {
            this.metrics.lastDetectionLatencyMs = evalRes.latencyMs;
            this.metrics.lastDetectionSource = 'acoustic-dtw';
            this.metrics.lastConfidence = evalRes.confidence;
            this.metrics.detectionsCount += 1;
            this.stop();
            this.callbacks.onWakeDetected({
              source: 'acoustic-dtw',
              trailingCommand: '',
              confidence: evalRes.confidence,
              latencyMs: evalRes.latencyMs,
            });
            return;
          } else {
            this.metrics.falseWakeRejectsCount += 1;
          }
        }
      }
    }

    this.metrics.vadSpeechActive = this.vadActive;
    this.metrics.noiseFloorDb = Number(this.noiseFloorDb.toFixed(1));
    this.metrics.snrDb = Number(Math.max(0, snrDb).toFixed(1));
    this.publishMetrics();
  }

  stop(): void {
    this.running = false;
    this.vadActive = false;
    this.activeSegmentChunks = [];
    this.activeSegmentSamples = 0;
    this.preRollRing = [];
    this.metrics.engineActive = 'off';
    this.metrics.vadSpeechActive = false;

    speechRecognitionService.stopWakeWordListener();

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
    if (this.audioStream) {
      this.audioStream.getTracks().forEach((t) => t.stop());
      this.audioStream = null;
    }

    this.publishMetrics(true);
  }
}

/**
 * Records a short spoken "Kural" calibration sample via the microphone and
 * extracts its normalized MFCC template for local offline DTW matching.
 */
export async function recordKuralCalibrationSample(
  userId: string,
  label: string = 'Kural calibration',
  captureMs: number = 1450
): Promise<KuralAcousticTemplate> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    throw new Error('Microphone capture is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
    video: false,
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio API is unavailable.');
  }

  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const chunks: Float32Array[] = [];
  let totalSamples = 0;

  try {
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;
    processor.onaudioprocess = (evt) => {
      const ch = evt.inputBuffer.getChannelData(0);
      const down = downsampleTo16kHz(ch, ctx.sampleRate);
      chunks.push(down);
      totalSamples += down.length;
    };
    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(ctx.destination);

    await new Promise<void>((resolve) => window.setTimeout(resolve, captureMs));

    processor.disconnect();
    muteGain.disconnect();
    source.disconnect();

    const merged = mergeFloatChunks(chunks, totalSamples);
    const trimmed = trimSilenceBounds(merged);
    if (trimmed.length < TARGET_SAMPLE_RATE * 0.25) {
      throw new Error(
        'No clear speech detected. Please say "Kural" clearly right after clicking Record.'
      );
    }

    const mfcc = extractMfccMatrix(trimmed);
    if (mfcc.length < 18) {
      throw new Error('Captured audio sample was too short. Please try again.');
    }

    return {
      id: `kws-${crypto.randomUUID()}`,
      userId,
      label,
      mfcc,
      durationMs: Math.round((trimmed.length / TARGET_SAMPLE_RATE) * 1000),
      createdAt: Date.now(),
    };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close().catch(() => {});
  }
}

function mergeFloatChunks(chunks: Float32Array[], totalLength: number): Float32Array {
  const out = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function trimSilenceBounds(pcm16k: Float32Array): Float32Array {
  const step = 160;
  const energies: number[] = [];
  for (let i = 0; i + step <= pcm16k.length; i += step) {
    let s = 0;
    for (let j = 0; j < step; j++) {
      s += pcm16k[i + j] * pcm16k[i + j];
    }
    energies.push(Math.sqrt(s / step));
  }
  if (energies.length === 0) return pcm16k;

  const peak = Math.max(...energies);
  const gate = Math.max(peak * 0.14, 0.008);
  let startIdx = 0;
  let endIdx = energies.length - 1;
  while (startIdx < energies.length && energies[startIdx] < gate) startIdx++;
  while (endIdx > startIdx && energies[endIdx] < gate) endIdx--;

  const pad = 2;
  const fromSample = Math.max(0, (startIdx - pad) * step);
  const toSample = Math.min(pcm16k.length, (endIdx + pad + 1) * step);
  return pcm16k.slice(fromSample, toSample);
}
