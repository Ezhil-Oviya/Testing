import type { VercelRequest, VercelResponse } from '@vercel/node';
import { GeminiVisionProvider } from './_providers/geminiProvider.js';
import type {
  ConversationTurn,
  DetectedFaceContext,
  DetectedObjectContext,
  VisionAnalysisInput,
  VisionLanguageProvider,
} from './_providers/visionProvider.js';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB decoded limit
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/webp', 'image/png']);

interface DescribeRequestBody {
  imageBase64?: unknown;
  mimeType?: unknown;
  question?: unknown;
  mode?: unknown;
  detectedObjects?: unknown;
  detectedFaces?: unknown;
  conversationHistory?: unknown;
}

function buildFallbackAnswer(input: VisionAnalysisInput): string {
  const { detectedObjects, detectedFaces, mode, question } = input;
  const q = (question ?? '').toLowerCase();

  if (mode === 'question' && (q.includes('people') || q.includes('person') || q.includes('face'))) {
    if (detectedFaces.length > 0) {
      const positions = detectedFaces.map((f) => f.position).join(', ');
      return `Local face detection found ${detectedFaces.length} ${
        detectedFaces.length === 1 ? 'person' : 'people'
      } (${positions}). Cloud scene analysis is not configured.`;
    }
    const personCount = detectedObjects.filter(
      (o) => o.label.toLowerCase() === 'person'
    ).length;
    if (personCount > 0) {
      return `Local object detection spotted ${personCount} ${
        personCount === 1 ? 'person' : 'people'
      }. Cloud scene analysis is not configured.`;
    }
    return 'Local detection did not spot any people in this image, and cloud scene analysis is not configured.';
  }

  if (detectedObjects.length === 0 && detectedFaces.length === 0) {
    return 'No objects or faces were confidently detected locally, and cloud scene analysis is not configured on the server.';
  }

  const objectDesc =
    detectedObjects.length > 0
      ? `Local detection sees ${detectedObjects
          .slice(0, 6)
          .map((o) => `${o.label} ${o.position}`)
          .join(', ')}.`
      : '';

  const faceDesc =
    detectedFaces.length > 0
      ? `I can detect ${detectedFaces.length} ${
          detectedFaces.length === 1 ? 'face' : 'faces'
        } (${detectedFaces.map((f) => f.position).join(', ')}).`
      : '';

  return [
    objectDesc,
    faceDesc,
    'Note: Using local detection fallback because GEMINI_API_KEY is not configured.',
  ]
    .filter(Boolean)
    .join(' ');
}

function sanitizeObjects(raw: unknown): DetectedObjectContext[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 20)
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null
    )
    .map((item) => ({
      label: String(item.label ?? 'object').slice(0, 40),
      confidence:
        typeof item.confidence === 'number' && Number.isFinite(item.confidence)
          ? Math.min(1, Math.max(0, item.confidence))
          : 0,
      position: String(item.position ?? 'near the centre').slice(0, 40),
      lowConfidence: Boolean(item.lowConfidence),
    }));
}

function sanitizeFaces(raw: unknown): DetectedFaceContext[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 15)
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null
    )
    .map((item) => ({
      confidence:
        typeof item.confidence === 'number' && Number.isFinite(item.confidence)
          ? Math.min(1, Math.max(0, item.confidence))
          : null,
      position: String(item.position ?? 'near the centre').slice(0, 40),
    }));
}

function sanitizeHistory(raw: unknown): ConversationTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-8)
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null
    )
    .map((item) => ({
      role: item.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      text: String(item.text ?? '').slice(0, 800),
    }))
    .filter((item) => item.text.trim().length > 0);
}

function extractHttpStatus(err: unknown): number {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return 504;
  }
  if (typeof err === 'object' && err !== null) {
    const maybeStatus =
      (err as { status?: unknown; statusCode?: unknown }).status ??
      (err as { statusCode?: unknown }).statusCode;
    if (typeof maybeStatus === 'number' && maybeStatus >= 400 && maybeStatus < 600) {
      return maybeStatus;
    }
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  if (msg.includes('429') || msg.includes('quota') || msg.includes('rate limit')) {
    return 429;
  }
  if (msg.includes('504') || msg.includes('deadline') || msg.includes('timed out') || msg.includes('aborted')) {
    return 504;
  }
  if (msg.includes('api key') || msg.includes('401') || msg.includes('403')) {
    return 502;
  }
  return 500;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  let body: DescribeRequestBody;
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body) as DescribeRequestBody;
    } catch {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
  } else if (typeof req.body === 'object' && req.body !== null) {
    body = req.body as DescribeRequestBody;
  } else {
    res.status(400).json({ error: 'Missing JSON request body.' });
    return;
  }

  const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    res.status(400).json({
      error: 'Invalid or unsupported image mimeType. Expected image/jpeg, image/webp, or image/png.',
    });
    return;
  }

  const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const cleanedBase64 = rawBase64.replace(/^data:image\/[a-z]+;base64,/i, '');
  if (!cleanedBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanedBase64)) {
    res.status(400).json({ error: 'Missing or invalid base64 image payload.' });
    return;
  }

  const estimatedBytes = Math.floor((cleanedBase64.length * 3) / 4);
  if (estimatedBytes > MAX_IMAGE_BYTES) {
    res.status(413).json({
      error: 'Image payload is too large. Please capture a smaller or compressed frame (max 4 MB).',
    });
    return;
  }

  const mode =
    body.mode === 'question'
      ? 'question'
      : body.mode === 'alert'
      ? 'alert'
      : 'describe';
  const question = typeof body.question === 'string' ? body.question.trim() : '';

  if (mode === 'question' && !question) {
    res.status(400).json({
      error: 'A question is required when mode is set to "question".',
    });
    return;
  }

  if (question.length > 1000) {
    res.status(400).json({
      error: 'Question exceeds maximum length of 1000 characters.',
    });
    return;
  }

  const input: VisionAnalysisInput = {
    imageBase64: cleanedBase64,
    mimeType: mimeType as 'image/jpeg' | 'image/webp' | 'image/png',
    mode,
    question,
    detectedObjects: sanitizeObjects(body.detectedObjects),
    detectedFaces: sanitizeFaces(body.detectedFaces),
    conversationHistory: sanitizeHistory(body.conversationHistory),
  };

  const provider: VisionLanguageProvider = new GeminiVisionProvider();

  if (!provider.isConfigured()) {
    res.status(200).json({
      answer: buildFallbackAnswer(input),
      source: 'local-fallback',
      warning:
        'GEMINI_API_KEY is not configured on the server. Using local detection fallback.',
    });
    return;
  }

  try {
    const result = await provider.analyzeScene(input);
    res.status(200).json({
      answer: result.answer,
      source: 'gemini',
      model: result.model,
    });
  } catch (err) {
    const status = extractHttpStatus(err);
    const rawMsg = err instanceof Error ? err.message : 'Unknown provider error';
    const sanitizedDetail = rawMsg
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
      .slice(0, 220);

    const safeErrorMessage =
      status === 429
        ? 'Gemini API rate limit or quota exceeded. Please wait briefly and try again.'
        : status === 502
        ? 'Gemini API authentication failed. Please check GEMINI_API_KEY in Vercel environment variables.'
        : status === 504
        ? 'Gemini took too long to respond. Using local detection fallback.'
        : 'Unable to complete Gemini scene analysis at this time.';

    // Never log image content or API keys.
    console.error(`[api/describe] Provider error (HTTP ${status}):`, sanitizedDetail);

    res.status(status).json({
      error: safeErrorMessage,
      detail: sanitizedDetail,
    });
  }
}
