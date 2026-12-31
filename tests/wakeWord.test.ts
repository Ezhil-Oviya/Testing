import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DTW_MATCH_THRESHOLD,
  TARGET_SAMPLE_RATE,
  evaluateKuralAcousticCandidate,
  extractMfccMatrix,
  type KuralAcousticTemplate,
} from '../src/services/acousticKwsMath';
import { extractKuralWakeCommand } from '../src/services/speechRecognitionService';

function pseudoRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

/**
 * Synthesizes a 16 kHz two-syllable speech-like waveform modeling "ku-ral" (/kʊ.rəl/):
 * burst onset -> low-F2 syllable 1 -> short tap dip -> central/lateral syllable 2.
 */
function synthKuralWaveform(options: {
  speedFactor?: number;
  snrDb?: number;
  pitchShift?: number;
  seed?: number;
} = {}): Float32Array {
  const {
    speedFactor = 1.0,
    snrDb = 30,
    pitchShift = 1.0,
    seed = 42,
  } = options;

  const durationSec = 0.58 / speedFactor;
  const totalSamples = Math.floor(TARGET_SAMPLE_RATE * durationSec);
  const out = new Float32Array(totalSamples);
  const rng = pseudoRand(seed);

  for (let i = 0; i < totalSamples; i++) {
    const tReal = i / TARGET_SAMPLE_RATE;
    const tEnv = tReal * speedFactor; // time-scale articulation duration, keep vocal-tract formants natural
    let sig = 0;

    if (tEnv >= 0.02 && tEnv < 0.07) {
      // Unaspirated /k/ velar burst
      sig = 0.28 * Math.sin(2 * Math.PI * 1950 * pitchShift * tReal) + 0.14 * rng();
    } else if (tEnv >= 0.07 && tEnv < 0.23) {
      // Syllable 1 vowel /ʊ/
      const env = Math.sin(Math.PI * ((tEnv - 0.07) / 0.16));
      sig =
        env *
        (0.5 * Math.sin(2 * Math.PI * 340 * pitchShift * tReal) +
          0.32 * Math.sin(2 * Math.PI * 920 * pitchShift * tReal));
    } else if (tEnv >= 0.23 && tEnv < 0.28) {
      // Intervocalic tap /r/ energy dip
      sig = 0.08 * Math.sin(2 * Math.PI * 300 * tReal);
    } else if (tEnv >= 0.28 && tEnv < 0.54) {
      // Syllable 2 vowel + lateral /əl/
      const env = Math.sin(Math.PI * ((tEnv - 0.28) / 0.26));
      sig =
        env *
        (0.55 * Math.sin(2 * Math.PI * 510 * pitchShift * tReal) +
          0.3 * Math.sin(2 * Math.PI * 1450 * pitchShift * tReal) +
          0.18 * Math.sin(2 * Math.PI * 2650 * pitchShift * tReal));
    }

    out[i] = sig;
  }

  // Add controlled noise for SNR testing
  const sigPower =
    out.reduce((acc, v) => acc + v * v, 0) / Math.max(1, out.length);
  const noiseStd = Math.sqrt(sigPower / Math.pow(10, snrDb / 10));
  for (let i = 0; i < out.length; i++) {
    out[i] += rng() * 2 * noiseStd;
  }

  return out;
}

function synthNonKuralSpeech(seed = 99): Float32Array {
  // Different formant contours + 1-syllable high-frequency pattern (non-Kural speech)
  const totalSamples = Math.floor(TARGET_SAMPLE_RATE * 0.52);
  const out = new Float32Array(totalSamples);
  const rng = pseudoRand(seed);
  for (let i = 0; i < totalSamples; i++) {
    const t = i / TARGET_SAMPLE_RATE;
    const env = Math.sin(Math.PI * (t / 0.52));
    out[i] =
      env *
        (0.45 * Math.sin(2 * Math.PI * 2250 * t) +
          0.35 * Math.sin(2 * Math.PI * 3400 * t)) +
      0.04 * rng();
  }
  return out;
}

describe('Module 3: Dedicated Kural Wake-Word Detection (Acoustic DTW & Phonetic ASR)', () => {
  it('detects "Kural" offline via MFCC-DTW across speaking speeds, pitch variations, and background noise', () => {
    const referencePcm = synthKuralWaveform({ speedFactor: 1.0, snrDb: 30, pitchShift: 1.0, seed: 10 });
    const template: KuralAcousticTemplate = {
      id: 'tpl-1',
      userId: 'u1',
      label: 'Reference',
      mfcc: extractMfccMatrix(referencePcm),
      durationMs: 580,
      createdAt: Date.now(),
    };

    const scenarios = [
      { label: 'normal 30dB', speedFactor: 1.0, snrDb: 30, pitchShift: 1.02, seed: 11 },
      { label: 'fast 1.28x', speedFactor: 1.28, snrDb: 22, pitchShift: 1.0, seed: 12 },
      { label: 'slow 0.78x', speedFactor: 0.78, snrDb: 20, pitchShift: 0.96, seed: 13 },
      { label: 'noisy 14dB', speedFactor: 1.0, snrDb: 14, pitchShift: 1.04, seed: 14 },
    ];

    for (const s of scenarios) {
      const candidate = synthKuralWaveform(s);
      const res = evaluateKuralAcousticCandidate(
        candidate,
        [template],
        DEFAULT_DTW_MATCH_THRESHOLD
      );
      expect(res.detected, `Expected detection for ${s.label}: ${res.reason}`).toBe(true);
      expect(res.latencyMs).toBeLessThan(150);
    }
  });

  it('rejects non-Kural acoustic waveforms, short clicks, and steady background noise (false-positive check)', () => {
    const referencePcm = synthKuralWaveform({ seed: 20 });
    const template: KuralAcousticTemplate = {
      id: 'tpl-2',
      userId: 'u1',
      label: 'Reference',
      mfcc: extractMfccMatrix(referencePcm),
      durationMs: 580,
      createdAt: Date.now(),
    };

    // Short 80ms impulse click
    const shortClick = new Float32Array(Math.floor(TARGET_SAMPLE_RATE * 0.08)).fill(0.5);
    expect(evaluateKuralAcousticCandidate(shortClick, [template]).detected).toBe(false);

    // Steady flat hum / room noise
    const flatHum = new Float32Array(Math.floor(TARGET_SAMPLE_RATE * 0.6));
    for (let i = 0; i < flatHum.length; i++) {
      flatHum[i] = 0.25 * Math.sin((2 * Math.PI * 120 * i) / TARGET_SAMPLE_RATE);
    }
    expect(evaluateKuralAcousticCandidate(flatHum, [template]).detected).toBe(false);

    // Different speech-like formant signal
    const unrelatedSpeech = synthNonKuralSpeech(77);
    expect(evaluateKuralAcousticCandidate(unrelatedSpeech, [template]).detected).toBe(false);
  });

  it('detects "Kural" phonetic/Tamil ASR realizations without leaking wake word into the command', () => {
    const positives: Array<[string, string]> = [
      ['Kural', ''],
      ['Kural, call Rahul', 'call Rahul'],
      ['ku-ral start walk mode', 'start walk mode'],
      ['ku ral, what is in front of me', 'what is in front of me'],
      ['coral call my mother', 'call my mother'],
      ['kooral', ''],
      ['gural call Priya', 'call Priya'],
      ['குரல் call Rahul', 'call Rahul'],
      ['குறள்', ''],
    ];

    for (const [input, expectedCmd] of positives) {
      const match = extractKuralWakeCommand(input);
      expect(match?.detected, `Expected match for "${input}"`).toBe(true);
      expect(match?.command).toBe(expectedCmd);
    }

    const negatives = [
      'hello there',
      'what color is this chair',
      'girl walking ahead',
      'start walk mode',
      'control room',
    ];
    for (const neg of negatives) {
      expect(extractKuralWakeCommand(neg), `Unexpected wake match for "${neg}"`).toBeNull();
    }
  });
});
