import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RECOGNITION_THRESHOLD,
  FaceIdentityAnnouncer,
  matchFaceEmbedding,
} from '../src/services/faceRecognitionService';
import { computeRepresentativeEmbeddings } from '../src/services/contactDatabaseService';
import type { DecryptedContactFaceProfile } from '../src/types/contact';
import type { DetectedFace } from '../src/types/detection';

function makeUnitVec(seed: number, dims = 64): number[] {
  const raw = Array.from({ length: dims }, (_, i) =>
    Math.sin((i + 1) * (seed + 1.37)) + Math.cos((i + 3) * (seed * 0.7 + 0.4))
  );
  const norm = Math.sqrt(raw.reduce((acc, v) => acc + v * v, 0)) || 1;
  return raw.map((v) => v / norm);
}

function perturbVec(base: number[], noiseAmplitude: number, seed: number): number[] {
  const noisy = base.map((v, i) => v + Math.sin((i + 1) * (seed + 2.1)) * noiseAmplitude);
  const norm = Math.sqrt(noisy.reduce((acc, v) => acc + v * v, 0)) || 1;
  return noisy.map((v) => v / norm);
}

describe('Module 1: Multi-Face Recognition & Spatial Announcements', () => {
  const rahulBase = makeUnitVec(1);
  const priyaBase = makeUnitVec(17);
  const strangerVec = makeUnitVec(91);

  const rahulBundle = computeRepresentativeEmbeddings([
    rahulBase,
    perturbVec(rahulBase, 0.14, 3), // slight angle variation
    perturbVec(rahulBase, 0.18, 7), // slight lighting variation
  ]);

  const priyaBundle = computeRepresentativeEmbeddings([
    priyaBase,
    perturbVec(priyaBase, 0.12, 5),
  ]);

  const profiles: DecryptedContactFaceProfile[] = [
    {
      contactId: 'c-rahul',
      userId: 'u-1',
      fullName: 'Rahul',
      relationship: 'friend',
      phoneNumber: '+919876543210',
      sampleCount: 3,
      modelVersion: 'insightface-w600k_mbf-v1',
      centroidEmbedding: rahulBundle.centroid,
      sampleEmbeddings: rahulBundle.samples,
      updatedAt: Date.now(),
    },
    {
      contactId: 'c-priya',
      userId: 'u-1',
      fullName: 'Priya',
      relationship: 'sister',
      phoneNumber: '+919811112222',
      sampleCount: 2,
      modelVersion: 'insightface-w600k_mbf-v1',
      centroidEmbedding: priyaBundle.centroid,
      sampleEmbeddings: priyaBundle.samples,
      updatedAt: Date.now(),
    },
  ];

  it('recognises registered individual across angle/lighting perturbation and rejects unknown strangers', () => {
    const queryRahulAngle = perturbVec(rahulBase, 0.16, 11);
    const hit = matchFaceEmbedding(queryRahulAngle, profiles, DEFAULT_RECOGNITION_THRESHOLD);
    expect(hit.status).toBe('recognized');
    expect(hit.name).toBe('Rahul');
    expect(hit.relationship).toBe('friend');
    expect(hit.similarity).toBeGreaterThanOrEqual(DEFAULT_RECOGNITION_THRESHOLD);

    const miss = matchFaceEmbedding(strangerVec, profiles, DEFAULT_RECOGNITION_THRESHOLD);
    expect(miss.status).not.toBe('recognized');
    expect(miss.name).toBeUndefined();
  });

  it('announces single familiar person with relationship and spatial region after consistent frames and enforces cooldown', () => {
    const announcer = new FaceIdentityAnnouncer();
    const t0 = 100_000;

    const frameFaces: DetectedFace[] = [
      {
        id: 'f1',
        score: 0.94,
        bbox: { x: 250, y: 100, width: 120, height: 140 },
        position: 'near the centre',
        matchStatus: 'recognized',
        matchedName: 'Rahul',
        relationship: 'friend',
        contactId: 'c-rahul',
        similarity: 0.45, // just above threshold 0.42 -> requires 2 observations
      },
    ];

    const obs1 = announcer.evaluateScene(frameFaces, DEFAULT_RECOGNITION_THRESHOLD, t0);
    expect(obs1.shouldSpeak).toBe(false);

    const obs2 = announcer.evaluateScene(frameFaces, DEFAULT_RECOGNITION_THRESHOLD, t0 + 500);
    expect(obs2.shouldSpeak).toBe(true);
    expect(obs2.message).toBe('Your friend Rahul is standing in front of you.');

    // Consecutive frame within cooldown window must be suppressed.
    const obs3 = announcer.evaluateScene(frameFaces, DEFAULT_RECOGNITION_THRESHOLD, t0 + 3000);
    expect(obs3.shouldSpeak).toBe(false);
  });

  it('announces multiple familiar people simultaneously and handles unknown individuals cleanly', () => {
    const announcer = new FaceIdentityAnnouncer();
    const t0 = 200_000;

    const multiFaces: DetectedFace[] = [
      {
        id: 'f1',
        score: 0.95,
        bbox: { x: 80, y: 100, width: 110, height: 130 },
        position: 'on the left',
        matchStatus: 'recognized',
        matchedName: 'Rahul',
        relationship: 'friend',
        contactId: 'c-rahul',
        similarity: 0.75,
      },
      {
        id: 'f2',
        score: 0.93,
        bbox: { x: 420, y: 110, width: 110, height: 130 },
        position: 'on the right',
        matchStatus: 'recognized',
        matchedName: 'Priya',
        relationship: 'sister',
        contactId: 'c-priya',
        similarity: 0.72,
      },
    ];

    const res = announcer.evaluateScene(multiFaces, DEFAULT_RECOGNITION_THRESHOLD, t0);
    expect(res.shouldSpeak).toBe(true);
    expect(res.message).toBe('Your friend Rahul and your sister Priya are nearby.');

    // Unknown individual scene
    const unknownAnnouncer = new FaceIdentityAnnouncer();
    const unknownFrame: DetectedFace[] = [
      {
        id: 'u1',
        score: 0.9,
        bbox: { x: 240, y: 120, width: 120, height: 130 },
        position: 'near the centre',
        matchStatus: 'unknown',
        similarity: 0.12,
      },
    ];
    expect(unknownAnnouncer.evaluateScene(unknownFrame, DEFAULT_RECOGNITION_THRESHOLD, t0).shouldSpeak).toBe(false);
    const secondUnknown = unknownAnnouncer.evaluateScene(
      unknownFrame,
      DEFAULT_RECOGNITION_THRESHOLD,
      t0 + 600
    );
    expect(secondUnknown.shouldSpeak).toBe(true);
    expect(secondUnknown.message).toBe('There is a person standing in front of you.');
  });
});
