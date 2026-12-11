import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  VisionAnalysisInput,
  VisionAnalysisResult,
  VisionLanguageProvider,
} from './visionProvider.js';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const SYSTEM_INSTRUCTION = [
  'You are a visual assistant for a person who is blind or visually impaired.',
  'Describe the visible surroundings in a concise, objective, and practical manner.',
  'Focus on physical objects, people, furniture, doorways, stairs, counters, pathways, and their approximate positions (left, centre, right, foreground, or background).',
  'NEVER mention colors (such as red, blue, green, yellow, white, black, or colorful).',
  'NEVER mention lighting or brightness conditions (such as dark, dim, bright, sunny, shadowy, or well-lit).',
  'Refrain from purely visual adjectives or concepts that cannot be understood without sight; use concrete spatial, physical, and functional descriptions instead.',
  'Do not invent information that cannot be verified from the image.',
  'Clearly express uncertainty when something is unclear or partially obscured.',
  'Do not make unsupported claims about exact object distances, safety, or whether a path or road is safe to cross.',
  'Never identify people by name or guess personal identity.',
  'Use simple, natural conversational English.',
  'Keep the response concise enough to be comfortably spoken aloud (usually 2 to 4 short sentences, or 1 to 2 sentences for alerts).',
].join(' ');

function buildDetectionContextBlock(input: VisionAnalysisInput): string {
  const objectLines =
    input.detectedObjects.length > 0
      ? input.detectedObjects
          .map(
            (obj) =>
              `- ${obj.label}: ${Math.round(obj.confidence * 100)}% (${obj.position}${
                obj.lowConfidence ? ', low confidence' : ''
              })`
          )
          .join('\n')
      : '- None detected locally';

  const faceLines =
    input.detectedFaces.length > 0
      ? input.detectedFaces
          .map((face, idx) => {
            const pct =
              face.confidence !== null
                ? `${Math.round(face.confidence * 100)}%`
                : 'confidence unavailable';
            return `- Face ${idx + 1}: ${face.position} (${pct})`;
          })
          .join('\n')
      : '- None detected locally';

  return [
    'Supplementary on-device detection context (for reference only — verify against the image and speak naturally without repeating raw percentages unless helpful):',
    'Objects:',
    objectLines,
    'Faces:',
    faceLines,
  ].join('\n');
}

function buildConversationBlock(input: VisionAnalysisInput): string {
  if (!input.conversationHistory || input.conversationHistory.length === 0) {
    return '';
  }

  const lines = input.conversationHistory.slice(-6).map((turn) => {
    const speaker = turn.role === 'user' ? 'User' : 'Assistant';
    return `${speaker}: ${turn.text}`;
  });

  return `Recent conversation about this same image:\n${lines.join('\n')}`;
}

function getFastThinkingLevel(model: string): ThinkingLevel {
  const lower = model.toLowerCase();
  if (lower.includes('3.8') || lower.includes('gemini-4')) {
    return ThinkingLevel.LOW;
  }
  return ThinkingLevel.MINIMAL;
}

function isRecoverableModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (msg.includes('401') || msg.includes('403') || msg.includes('api key')) {
    return false;
  }
  return true;
}

export class GeminiVisionProvider implements VisionLanguageProvider {
  readonly name = 'gemini';
  private readonly apiKey: string | undefined;
  private readonly model: string;

  constructor(
    apiKey: string | undefined = process.env.GEMINI_API_KEY,
    model: string = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL
  ) {
    this.apiKey = apiKey?.trim() || undefined;
    this.model = model.trim() || DEFAULT_GEMINI_MODEL;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private async generateWithModel(
    client: GoogleGenAI,
    model: string,
    promptText: string,
    input: VisionAnalysisInput,
    timeoutMs: number
  ): Promise<string> {
    const response = await client.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            { text: promptText },
            {
              inlineData: {
                mimeType: input.mimeType,
                data: input.imageBase64,
              },
            },
          ],
        },
      ],
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        maxOutputTokens: 280,
        thinkingConfig: {
          thinkingLevel: getFastThinkingLevel(model),
        },
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });

    const answer = response.text?.trim();
    if (!answer) {
      throw new Error('Gemini returned an empty response.');
    }
    return answer;
  }

  async analyzeScene(input: VisionAnalysisInput): Promise<VisionAnalysisResult> {
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is not configured.');
    }

    const client = new GoogleGenAI({ apiKey: this.apiKey });

    const taskPrompt =
      input.mode === 'question' && input.question?.trim()
        ? `User question about the image: "${input.question.trim()}"`
        : input.mode === 'alert'
        ? 'Task: Give a brief 1 to 2 sentence spoken alert focusing only on immediate physical objects, people, doorways, steps, or obstacles in front of the user and their positions (left, centre, right). Do not mention colors or lighting.'
        : 'Task: Describe the visible surroundings clearly and concisely for the user without mentioning colors, lighting, or purely visual details.';

    const conversationBlock = buildConversationBlock(input);
    const detectionContext = buildDetectionContextBlock(input);

    const promptText = [taskPrompt, conversationBlock, detectionContext]
      .filter(Boolean)
      .join('\n\n');

    const isDefaultFastModel = this.model === DEFAULT_GEMINI_MODEL;
    const primaryTimeout = isDefaultFastModel ? 24000 : 4500;

    try {
      const answer = await this.generateWithModel(
        client,
        this.model,
        promptText,
        input,
        primaryTimeout
      );
      return {
        answer,
        model: this.model,
      };
    } catch (primaryErr) {
      // If an overridden model (e.g. gemini-3.8-flash) hits quota or latency limits,
      // fall back automatically to fast gemini-3.5-flash-lite.
      if (!isDefaultFastModel && isRecoverableModelError(primaryErr)) {
        const answer = await this.generateWithModel(
          client,
          DEFAULT_GEMINI_MODEL,
          promptText,
          input,
          16000
        );
        return {
          answer,
          model: DEFAULT_GEMINI_MODEL,
        };
      }
      throw primaryErr;
    }
  }
}
