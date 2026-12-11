import type {
  BoundingBox,
  DetectedObject,
  TrackedObstacle,
  WalkRegion,
} from '../types/detection';

const WALK_OBSTACLE_LABELS = new Set([
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
  'truck',
  'traffic light',
  'fire hydrant',
  'stop sign',
  'parking meter',
  'bench',
  'dog',
  'cat',
  'backpack',
  'umbrella',
  'handbag',
  'suitcase',
  'chair',
  'couch',
  'potted plant',
  'bed',
  'dining table',
  'toilet',
  'tv',
  'refrigerator',
  'oven',
  'sink',
]);

const HIGH_PRIORITY_LABELS = new Set([
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
  'truck',
  'dog',
]);

const MAX_MISSED_FRAMES = 2;
const IOU_MATCH_THRESHOLD = 0.25;
const TRACK_ANNOUNCE_COOLDOWN_MS = 7000;
const CATEGORY_REGION_COOLDOWN_MS = 8000;

export function bboxToWalkRegion(
  bbox: BoundingBox,
  frameWidth: number
): WalkRegion {
  if (frameWidth <= 0) return 'centre';
  const centerX = bbox.x + bbox.width / 2;
  const ratio = centerX / frameWidth;
  if (ratio < 0.35) return 'left';
  if (ratio > 0.65) return 'right';
  return 'centre';
}

function computeIoU(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);

  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const unionArea = a.width * a.height + b.width * b.height - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

function centerDistanceNormalized(
  a: BoundingBox,
  b: BoundingBox,
  frameWidth: number
): number {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  return Math.hypot(ax - bx, ay - by) / Math.max(1, frameWidth);
}

export interface WalkAlertCandidate {
  trackId: string;
  label: string;
  region: WalkRegion;
  message: string;
  priority: 'high' | 'normal';
}

interface InternalTrack extends TrackedObstacle {
  lastAnnouncedAt: number;
  lastAnnouncedRegion: WalkRegion | null;
  baselineArea: number;
}

/**
 * Simple baseline temporal tracker + duplicate suppression for Walk Mode.
 * Prioritizes immediate obstacle categories, tracks identity across frames,
 * and avoids repeating alerts for stationary objects.
 */
export class WalkObstacleTracker {
  private tracks: InternalTrack[] = [];
  private nextTrackSeq = 1;
  private lastCategoryRegionAnnouncedAt = new Map<string, number>();

  reset(): void {
    this.tracks = [];
    this.lastCategoryRegionAnnouncedAt.clear();
  }

  update(
    objects: DetectedObject[],
    frameWidth: number,
    now: number = Date.now()
  ): {
    tracks: TrackedObstacle[];
    alert: WalkAlertCandidate | null;
  } {
    const relevantObjects = objects.filter(
      (obj) =>
        !obj.lowConfidence &&
        (WALK_OBSTACLE_LABELS.has(obj.label.toLowerCase()) || obj.score >= 0.55)
    );

    const matchedTrackIds = new Set<string>();
    const nextTracks: InternalTrack[] = [];

    for (const obj of relevantObjects) {
      const region = bboxToWalkRegion(obj.bbox, frameWidth);
      const area = Math.max(1, obj.bbox.width * obj.bbox.height);

      let bestTrack: InternalTrack | null = null;
      let bestScore = 0;

      for (const track of this.tracks) {
        if (matchedTrackIds.has(track.trackId)) continue;
        if (track.label !== obj.label) continue;

        const iou = computeIoU(track.bbox, obj.bbox);
        const dist = centerDistanceNormalized(track.bbox, obj.bbox, frameWidth);
        const similarityScore = iou >= IOU_MATCH_THRESHOLD ? iou : Math.max(0, 0.35 - dist);

        if ((iou >= IOU_MATCH_THRESHOLD || dist <= 0.18) && similarityScore > bestScore) {
          bestScore = similarityScore;
          bestTrack = track;
        }
      }

      if (bestTrack) {
        matchedTrackIds.add(bestTrack.trackId);
        const areaRatioChange = area / Math.max(1, bestTrack.baselineArea);
        const regionChanged = bestTrack.region !== region;
        const grewNoticeably = areaRatioChange >= 1.45;

        nextTracks.push({
          ...bestTrack,
          bbox: obj.bbox,
          region,
          confidence: obj.score,
          lastSeenAt: now,
          missedFrames: 0,
          seenCount: bestTrack.seenCount + 1,
          areaRatioChange,
          status: regionChanged || grewNoticeably ? 'moved' : 'stable',
          baselineArea: grewNoticeably ? area : bestTrack.baselineArea,
        });
      } else {
        const trackId = `trk-${this.nextTrackSeq++}`;
        nextTracks.push({
          trackId,
          label: obj.label,
          region,
          bbox: obj.bbox,
          confidence: obj.score,
          status: 'new',
          firstSeenAt: now,
          lastSeenAt: now,
          missedFrames: 0,
          seenCount: 1,
          areaRatioChange: 1,
          lastAnnouncedAt: 0,
          lastAnnouncedRegion: null,
          baselineArea: area,
        });
      }
    }

    // Keep unmatched tracks briefly for 1-2 frames to bridge detector flicker.
    for (const oldTrack of this.tracks) {
      if (matchedTrackIds.has(oldTrack.trackId)) continue;
      if (oldTrack.missedFrames + 1 <= MAX_MISSED_FRAMES) {
        nextTracks.push({
          ...oldTrack,
          missedFrames: oldTrack.missedFrames + 1,
        });
      }
    }

    this.tracks = nextTracks;

    const alert = this.selectAlertCandidate(now);
    return {
      tracks: this.tracks
        .filter((t) => t.missedFrames === 0)
        .map(({ lastAnnouncedAt: _a, lastAnnouncedRegion: _r, baselineArea: _b, ...rest }) => rest),
      alert,
    };
  }

  private selectAlertCandidate(now: number): WalkAlertCandidate | null {
    // Require >= 2 consecutive observations before speaking to avoid 1-frame noise.
    const active = this.tracks.filter(
      (t) => t.missedFrames === 0 && t.seenCount >= 2
    );
    if (active.length === 0) return null;

    // Prioritise centre-view obstacles & moving/high-priority objects.
    const sorted = [...active].sort((a, b) => {
      const aScore =
        (a.region === 'centre' ? 4 : 1) +
        (HIGH_PRIORITY_LABELS.has(a.label) ? 2 : 0) +
        (a.status === 'moved' || a.lastAnnouncedAt === 0 ? 2 : 0);
      const bScore =
        (b.region === 'centre' ? 4 : 1) +
        (HIGH_PRIORITY_LABELS.has(b.label) ? 2 : 0) +
        (b.status === 'moved' || b.lastAnnouncedAt === 0 ? 2 : 0);
      return bScore - aScore;
    });

    for (const track of sorted) {
      const catKey = `${track.label}:${track.region}`;
      const lastCatAt = this.lastCategoryRegionAnnouncedAt.get(catKey) ?? 0;

      const neverAnnounced = track.lastAnnouncedAt === 0;
      const movedRegion =
        track.lastAnnouncedRegion !== null &&
        track.lastAnnouncedRegion !== track.region;
      const trackCooldownElapsed =
        now - track.lastAnnouncedAt >= TRACK_ANNOUNCE_COOLDOWN_MS;
      const categoryCooldownElapsed =
        now - lastCatAt >= CATEGORY_REGION_COOLDOWN_MS;

      const shouldAnnounce =
        (neverAnnounced && categoryCooldownElapsed) ||
        (movedRegion && trackCooldownElapsed) ||
        (track.status === 'moved' && trackCooldownElapsed && categoryCooldownElapsed);

      if (!shouldAnnounce) continue;

      track.lastAnnouncedAt = now;
      track.lastAnnouncedRegion = track.region;
      this.lastCategoryRegionAnnouncedAt.set(catKey, now);

      const message = formatWalkAlertMessage(track.label, track.region);
      const priority: 'high' | 'normal' =
        track.region === 'centre' || HIGH_PRIORITY_LABELS.has(track.label)
          ? 'high'
          : 'normal';

      return {
        trackId: track.trackId,
        label: track.label,
        region: track.region,
        message,
        priority,
      };
    }

    return null;
  }
}

function formatWalkAlertMessage(label: string, region: WalkRegion): string {
  const lower = label.toLowerCase();
  if (lower === 'person') {
    if (region === 'centre') return 'Person visible ahead.';
    return `Person on your ${region}.`;
  }

  if (region === 'centre') {
    return `There is a ${lower} in the centre of your view.`;
  }
  return `Obstacle detected on your ${region}: ${lower}.`;
}
