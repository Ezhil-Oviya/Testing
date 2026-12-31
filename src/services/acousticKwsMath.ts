/**
 * Pure TypeScript 16 kHz DSP, Adaptive VAD, MFCC feature extraction, and
 * Sakoe-Chiba Band Dynamic Time Warping (DTW) engine for on-device "Kural"
 * wake-word spotting. Runs identically in browser audio pipelines and Node Vitest tests.
 */

export const TARGET_SAMPLE_RATE = 16000;
const FRAME_SIZE = 400; // 25 ms at 16 kHz
const FRAME_HOP = 160; // 10 ms at 16 kHz (100 fps)
const FFT_SIZE = 512;
const NUM_MEL_FILTERS = 26;
const NUM_MFCC = 13;
const PRE_EMPHASIS = 0.97;

export interface KuralAcousticTemplate {
  id: string;
  userId: string;
  label: string;
  mfcc: number[][];
  durationMs: number;
  createdAt: number;
}

export interface KuralMatchEvaluation {
  detected: boolean;
  confidence: number;
  dtwDistance: number | null;
  syllableScore: number;
  latencyMs: number;
  reason: string;
}

let cachedHamming: Float32Array | null = null;
let cachedMelBank: Float32Array[] | null = null;
let cachedDctMatrix: Float32Array[] | null = null;

function getHammingWindow(): Float32Array {
  if (!cachedHamming) {
    const win = new Float32Array(FRAME_SIZE);
    for (let i = 0; i < FRAME_SIZE; i++) {
      win[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1));
    }
    cachedHamming = win;
  }
  return cachedHamming;
}

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

function getMelFilterbank(): Float32Array[] {
  if (cachedMelBank) return cachedMelBank;

  const lowMel = hzToMel(80);
  const highMel = hzToMel(7600);
  const numBins = FFT_SIZE / 2 + 1;
  const melPoints = new Float32Array(NUM_MEL_FILTERS + 2);
  const fftBins = new Int32Array(NUM_MEL_FILTERS + 2);

  for (let i = 0; i < NUM_MEL_FILTERS + 2; i++) {
    melPoints[i] = lowMel + ((highMel - lowMel) * i) / (NUM_MEL_FILTERS + 1);
    const hz = melToHz(melPoints[i]);
    fftBins[i] = Math.min(
      numBins - 1,
      Math.max(0, Math.floor(((FFT_SIZE + 1) * hz) / TARGET_SAMPLE_RATE))
    );
  }

  const bank: Float32Array[] = [];
  for (let m = 1; m <= NUM_MEL_FILTERS; m++) {
    const weights = new Float32Array(numBins);
    const left = fftBins[m - 1];
    const center = fftBins[m];
    const right = fftBins[m + 1];

    for (let k = left; k < center; k++) {
      weights[k] = (k - left) / Math.max(1, center - left);
    }
    for (let k = center; k <= right; k++) {
      weights[k] = (right - k) / Math.max(1, right - center);
    }
    bank.push(weights);
  }

  cachedMelBank = bank;
  return bank;
}

function getDctMatrix(): Float32Array[] {
  if (cachedDctMatrix) return cachedDctMatrix;

  const scale = Math.sqrt(2 / NUM_MEL_FILTERS);
  const matrix: Float32Array[] = [];
  for (let k = 0; k < NUM_MFCC; k++) {
    const row = new Float32Array(NUM_MEL_FILTERS);
    for (let n = 0; n < NUM_MEL_FILTERS; n++) {
      row[n] =
        scale * Math.cos((Math.PI * k * (n + 0.5)) / NUM_MEL_FILTERS);
    }
    matrix.push(row);
  }
  cachedDctMatrix = matrix;
  return matrix;
}

/**
 * In-place radix-2 Cooley-Tukey FFT returning power spectrum magnitudes for [0 .. N/2].
 */
function computePowerSpectrum(windowed: Float32Array): Float32Array {
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);
  real.set(windowed.subarray(0, Math.min(windowed.length, FFT_SIZE)));

  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < FFT_SIZE; i++) {
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
    }
    let m = FFT_SIZE >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const stepAngle = (-2 * Math.PI) / size;
    for (let start = 0; start < FFT_SIZE; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = k * stepAngle;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const idxEven = start + k;
        const idxOdd = idxEven + half;
        const tr = wr * real[idxOdd] - wi * imag[idxOdd];
        const ti = wr * imag[idxOdd] + wi * real[idxOdd];
        real[idxOdd] = real[idxEven] - tr;
        imag[idxOdd] = imag[idxEven] - ti;
        real[idxEven] += tr;
        imag[idxEven] += ti;
      }
    }
  }

  const numBins = FFT_SIZE / 2 + 1;
  const power = new Float32Array(numBins);
  for (let k = 0; k < numBins; k++) {
    power[k] = (real[k] * real[k] + imag[k] * imag[k]) / FFT_SIZE;
  }
  return power;
}

export function downsampleTo16kHz(
  input: Float32Array,
  inputRate: number
): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE || input.length === 0) {
    return input;
  }
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

export function computeFrameRmsDb(frame: Float32Array): number {
  if (frame.length === 0) return -96;
  let sumSq = 0;
  for (let i = 0; i < frame.length; i++) {
    sumSq += frame[i] * frame[i];
  }
  const rms = Math.sqrt(sumSq / frame.length);
  return 20 * Math.log10(Math.max(rms, 1e-5));
}

/**
 * Extracts Cepstral Mean & Variance Normalized (CMVN) 12-dim MFCC vectors (c1..c12)
 * per 10ms frame so matching stays invariant to volume and microphone gain.
 */
export function extractMfccMatrix(pcm16k: Float32Array): number[][] {
  if (pcm16k.length < FRAME_SIZE) {
    return [];
  }

  const hamming = getHammingWindow();
  const melBank = getMelFilterbank();
  const dct = getDctMatrix();

  // Pre-emphasis
  const pre = new Float32Array(pcm16k.length);
  pre[0] = pcm16k[0];
  for (let i = 1; i < pcm16k.length; i++) {
    pre[i] = pcm16k[i] - PRE_EMPHASIS * pcm16k[i - 1];
  }

  const rawFrames: number[][] = [];
  const frameBuf = new Float32Array(FRAME_SIZE);
  const logMel = new Float32Array(NUM_MEL_FILTERS);

  for (let start = 0; start + FRAME_SIZE <= pre.length; start += FRAME_HOP) {
    for (let i = 0; i < FRAME_SIZE; i++) {
      frameBuf[i] = pre[start + i] * hamming[i];
    }

    const power = computePowerSpectrum(frameBuf);
    for (let m = 0; m < NUM_MEL_FILTERS; m++) {
      const weights = melBank[m];
      let energy = 0;
      for (let k = 0; k < weights.length; k++) {
        energy += power[k] * weights[k];
      }
      logMel[m] = Math.log(Math.max(energy, 1e-9));
    }

    // Drop c0 (overall energy) and keep spectral envelope coefficients c1..c12
    const vec = new Array<number>(NUM_MFCC - 1);
    for (let c = 1; c < NUM_MFCC; c++) {
      let sum = 0;
      const dctRow = dct[c];
      for (let m = 0; m < NUM_MEL_FILTERS; m++) {
        sum += logMel[m] * dctRow[m];
      }
      vec[c - 1] = sum;
    }
    rawFrames.push(vec);
  }

  if (rawFrames.length === 0) return rawFrames;

  // Cepstral Mean & Variance Normalization across the utterance segment
  const dims = NUM_MFCC - 1;
  const mean = new Float64Array(dims);
  for (const vec of rawFrames) {
    for (let d = 0; d < dims; d++) mean[d] += vec[d];
  }
  for (let d = 0; d < dims; d++) mean[d] /= rawFrames.length;

  const variance = new Float64Array(dims);
  for (const vec of rawFrames) {
    for (let d = 0; d < dims; d++) {
      const diff = vec[d] - mean[d];
      variance[d] += diff * diff;
    }
  }
  const std = new Float64Array(dims);
  for (let d = 0; d < dims; d++) {
    std[d] = Math.sqrt(variance[d] / rawFrames.length) || 1;
  }

  return rawFrames.map((vec) => {
    const out = new Array<number>(dims);
    for (let d = 0; d < dims; d++) {
      out[d] = (vec[d] - mean[d]) / std[d];
    }
    return out;
  });
}

function frameCosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  const sim = denom > 0 ? dot / denom : 0;
  return (1 - sim) * 0.5; // Range [0, 1]
}

/**
 * Computes normalized Dynamic Time Warping distance between two MFCC sequences
 * with a Sakoe-Chiba warping band so natural speaking-rate shifts (0.65x-1.5x) match reliably.
 */
export function dtwCosineDistance(seqA: number[][], seqB: number[][]): number {
  const n = seqA.length;
  const m = seqB.length;
  if (n === 0 || m === 0) return 1;

  // Reject extreme length mismatches (>2.3x slower/faster)
  const ratio = Math.max(n, m) / Math.max(1, Math.min(n, m));
  if (ratio > 2.3) return 1;

  const band = Math.max(6, Math.round(Math.max(n, m) * 0.35));
  const INF = 1e9;
  const prev = new Float64Array(m + 1).fill(INF);
  const curr = new Float64Array(m + 1).fill(INF);
  prev[0] = 0;

  for (let i = 1; i <= n; i++) {
    curr.fill(INF);
    const jCenter = Math.round((i * m) / n);
    const jStart = Math.max(1, jCenter - band);
    const jEnd = Math.min(m, jCenter + band);

    for (let j = jStart; j <= jEnd; j++) {
      const dist = frameCosineDistance(seqA[i - 1], seqB[j - 1]);
      // Classic Sakoe-Chiba symmetric DP weights so every valid path sums to exact weight (n + m).
      const fromDiag = prev[j - 1] + 2 * dist;
      const fromUp = prev[j] + dist;
      const fromLeft = curr[j - 1] + dist;
      curr[j] = Math.min(fromDiag, fromUp, fromLeft);
    }
    prev.set(curr);
  }

  return prev[m] / (n + m);
}

/**
 * Evaluates 2-syllable temporal envelope ("ku-ral") so non-speech bangs, steady hums,
 * or long multi-word chatter are filtered before template matching.
 */
export function analyzeKuralSyllableStructure(pcm16k: Float32Array): {
  validDuration: boolean;
  durationMs: number;
  syllableScore: number;
} {
  const durationMs = (pcm16k.length / TARGET_SAMPLE_RATE) * 1000;
  const validDuration = durationMs >= 260 && durationMs <= 1250;

  if (!validDuration || pcm16k.length < FRAME_SIZE * 4) {
    return { validDuration, durationMs, syllableScore: 0 };
  }

  const energies: number[] = [];
  for (let start = 0; start + FRAME_SIZE <= pcm16k.length; start += FRAME_HOP) {
    let sumSq = 0;
    for (let i = 0; i < FRAME_SIZE; i++) {
      const v = pcm16k[start + i];
      sumSq += v * v;
    }
    energies.push(Math.sqrt(sumSq / FRAME_SIZE));
  }

  const maxEnergy = Math.max(...energies, 1e-6);
  const norm = energies.map((e) => e / maxEnergy);

  // Measure energy modulation across start/middle/end thirds ("ku" -> tap "r" -> "ral").
  const third = Math.max(1, Math.floor(norm.length / 3));
  const peakEarly = Math.max(...norm.slice(0, third * 2));
  const midDip = Math.min(
    ...norm.slice(Math.floor(norm.length * 0.2), Math.ceil(norm.length * 0.7))
  );
  const peakLate = Math.max(...norm.slice(third));

  // Clear dual-energy or modulated speech segment scores high; flat hum scores low.
  const modulationDepth = Math.min(peakEarly, peakLate) - midDip;
  const syllableScore = Math.max(
    0,
    Math.min(1, 0.35 + modulationDepth * 1.15)
  );

  return {
    validDuration,
    durationMs: Math.round(durationMs),
    syllableScore: Number(syllableScore.toFixed(3)),
  };
}

export const DEFAULT_DTW_MATCH_THRESHOLD = 0.165;

export function evaluateKuralAcousticCandidate(
  pcm16k: Float32Array,
  templates: KuralAcousticTemplate[],
  dtwThreshold: number = DEFAULT_DTW_MATCH_THRESHOLD
): KuralMatchEvaluation {
  const startedAt =
    typeof performance !== 'undefined' ? performance.now() : Date.now();

  const structure = analyzeKuralSyllableStructure(pcm16k);
  if (!structure.validDuration) {
    const endAt =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      detected: false,
      confidence: 0,
      dtwDistance: null,
      syllableScore: structure.syllableScore,
      latencyMs: Number((endAt - startedAt).toFixed(2)),
      reason: `Duration ${structure.durationMs}ms outside ku-ral bounds (260-1250ms).`,
    };
  }

  const candidateMfcc = extractMfccMatrix(pcm16k);
  if (candidateMfcc.length < 18) {
    const endAt =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      detected: false,
      confidence: 0,
      dtwDistance: null,
      syllableScore: structure.syllableScore,
      latencyMs: Number((endAt - startedAt).toFixed(2)),
      reason: 'Insufficient acoustic frames.',
    };
  }

  if (templates.length > 0) {
    let bestDtw = 1;
    for (const tpl of templates) {
      const dist = dtwCosineDistance(candidateMfcc, tpl.mfcc);
      if (dist < bestDtw) {
        bestDtw = dist;
      }
    }

    const endAt =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const confidence = Math.max(
      0,
      Math.min(1, 1 - bestDtw / (dtwThreshold * 2.1))
    );
    const detected = bestDtw <= dtwThreshold && structure.syllableScore >= 0.32;

    return {
      detected,
      confidence: Number(confidence.toFixed(3)),
      dtwDistance: Number(bestDtw.toFixed(4)),
      syllableScore: structure.syllableScore,
      latencyMs: Number((endAt - startedAt).toFixed(2)),
      reason: detected
        ? `Matched calibrated Kural acoustic template (DTW=${bestDtw.toFixed(3)}).`
        : `DTW distance ${bestDtw.toFixed(3)} above threshold ${dtwThreshold.toFixed(3)}.`,
    };
  }

  const endAt =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    detected: false,
    confidence: structure.syllableScore * 0.5,
    dtwDistance: null,
    syllableScore: structure.syllableScore,
    latencyMs: Number((endAt - startedAt).toFixed(2)),
    reason: 'No calibrated offline Kural templates enrolled yet.',
  };
}
