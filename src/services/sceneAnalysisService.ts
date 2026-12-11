import type { CapturedFrame } from '../types/camera';
import type { SceneAnalysisResponse } from '../types/conversation';
import type { DetectionSummary } from '../types/detection';
import type { ConversationTurnPayload } from './conversationService';

export interface AnalyzeSceneRequest {
  frame: CapturedFrame;
  detectionSummary: DetectionSummary;
  question?: string;
  conversationHistory?: ConversationTurnPayload[];
  mode: 'describe' | 'question' | 'alert';
}

/**
 * Generates a natural-language fallback description strictly from local
 * COCO-SSD object detection and MediaPipe face detection results when
 * the cloud vision-language API is offline, unconfigured, or rate-limited.
 */
export function buildLocalFallbackDescription(
  detectionSummary: DetectionSummary,
  question?: string,
  mode: 'describe' | 'question' | 'alert' = 'describe'
): string {
  const { objects, faces, objectSummaryText, faceSummaryText } = detectionSummary;
  const normalizedQ = (question ?? '').trim().toLowerCase();

  if (mode === 'question' && normalizedQ) {
    if (
      normalizedQ.includes('how many people') ||
      normalizedQ.includes('people') ||
      normalizedQ.includes('person') ||
      normalizedQ.includes('face')
    ) {
      const personObjects = objects.filter(
        (obj) => obj.label.toLowerCase() === 'person'
      );
      if (faces.length > 0) {
        return `${faceSummaryText} (Local detection only — cloud vision is currently unavailable.)`;
      }
      if (personObjects.length > 0) {
        return `Local object detection found ${personObjects.length} ${
          personObjects.length === 1 ? 'person' : 'people'
        } (${personObjects
          .map((p) => `${p.position} at ${Math.round(p.score * 100)}% confidence`)
          .join(', ')}). Cloud vision is currently unavailable.`;
      }
      return 'Local detection did not detect any people or faces in this frame. Cloud vision is currently unavailable for more detailed verification.';
    }

    // Check if the user asked about a specific detected object label.
    const matchingObject = objects.find((obj) =>
      normalizedQ.includes(obj.label.toLowerCase())
    );
    if (matchingObject) {
      return `Local detection spotted a ${matchingObject.label} ${matchingObject.position} (${Math.round(
        matchingObject.score * 100
      )}% confidence). Cloud vision is unavailable, so I cannot describe finer details.`;
    }
  }

  if (mode === 'alert') {
    const parts: string[] = [];
    if (objects.length > 0) parts.push(objectSummaryText);
    if (faces.length > 0) parts.push(faceSummaryText);
    return parts.join(' ');
  }

  if (objects.length === 0 && faces.length === 0) {
    return 'Using local detection only, I could not clearly identify objects or faces in this image. Cloud scene analysis is currently unavailable, so please adjust the camera angle or check your internet connection.';
  }

  const parts: string[] = [];
  if (objects.length > 0) {
    parts.push(objectSummaryText);
  }
  if (faces.length > 0) {
    parts.push(faceSummaryText);
  }

  parts.push(
    'Note: This description is based on local on-device detection only because cloud scene understanding is currently unavailable.'
  );

  return parts.join(' ');
}

export async function analyzeSceneWithBackend(
  request: AnalyzeSceneRequest
): Promise<SceneAnalysisResponse> {
  const { frame, detectionSummary, question, conversationHistory = [], mode } =
    request;

  // Skip network call immediately when the browser knows it is offline.
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      answer: buildLocalFallbackDescription(detectionSummary, question, mode),
      source: 'local-fallback',
      warning:
        'You appear to be offline. Showing a local on-device detection summary. Detailed Gemini scene understanding requires internet connectivity.',
    };
  }

  try {
    const response = await fetch('/api/describe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        imageBase64: frame.base64,
        mimeType: frame.mimeType,
        question: question?.trim() ?? '',
        mode,
        detectedObjects: detectionSummary.objects.map((o) => ({
          label: o.label,
          confidence: Number(o.score.toFixed(2)),
          position: o.position,
          lowConfidence: o.lowConfidence,
        })),
        detectedFaces: detectionSummary.faces.map((f) => ({
          confidence: f.score !== null ? Number(f.score.toFixed(2)) : null,
          position: f.position,
        })),
        conversationHistory,
      }),
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Unexpected response from server (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as Partial<SceneAnalysisResponse> & {
      error?: string;
      detail?: string;
    };

    if (!response.ok) {
      const baseError =
        payload.error ?? `Scene analysis failed (HTTP ${response.status}).`;
      const errorDetail = payload.detail
        ? `${baseError} (${payload.detail})`
        : baseError;
      return {
        answer: buildLocalFallbackDescription(detectionSummary, question, mode),
        source: 'local-fallback',
        warning: errorDetail,
      };
    }

    if (!payload.answer) {
      return {
        answer: buildLocalFallbackDescription(detectionSummary, question, mode),
        source: 'local-fallback',
        warning: 'The AI model returned an empty response. Showing local detection summary.',
      };
    }

    return {
      answer: payload.answer,
      source: payload.source === 'local-fallback' ? 'local-fallback' : 'gemini',
      model: payload.model,
      warning: payload.warning,
    };
  } catch (err) {
    const reason =
      err instanceof Error
        ? err.message
        : 'Could not reach the scene-analysis server.';
    return {
      answer: buildLocalFallbackDescription(detectionSummary, question, mode),
      source: 'local-fallback',
      warning: `${reason} Showing local on-device detection summary.`,
    };
  }
}
