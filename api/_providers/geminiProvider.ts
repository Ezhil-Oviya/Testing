import { GoogleGenAI } from '@google/genai';
import type {
  VisionAnalysisInput,
  VisionAnalysisResult,
  VisionLanguageProvider,
} from './visionProvider.js';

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

  const lines = input.conversationHistory.slice(-8).map((turn) => {
    const speaker = turn.role === 'user' ? 'User' : 'Assistant';
    return `${speaker}: ${turn.text}`;
  });

  return `Recent conversation about this same image:\n${lines.join('\n')}`;
}

export class GeminiVisionProvider implements VisionLanguageProvider {
  readonly name = 'gemini';
  private readonly apiKey: string | undefined;
  private readonly model: string;

  constructor(
    apiKey: string | undefined = process.env.GEMINI_API_KEY,
    model: string = process.env.GEMINI_MODEL || 'gemini-3.8-flash'
  ) {
    this.apiKey = apiKey?.trim() || undefined;
    this.model = model.trim() || 'gemini-3.8-flash';
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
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

    try {
      const interaction = await client.interactions.create({
        model: this.model,
        system_instruction: SYSTEM_INSTRUCTION,
        input: [
          { type: 'text', text: promptText },
          {
            type: 'image',
            data: input.imageBase64,
            mime_type: input.mimeType,
          },
        ],
        generation_config: {
          max_output_tokens: 350,
        },
        store: false,
      });

      const answer = interaction.output_text?.trim();
      if (answer) {
        return {
          answer,
          model: this.model,
        };
      }
    } catch (interactionErr) {
      const msg =
        interactionErr instanceof Error
          ? interactionErr.message.toLowerCase()
          : '';
      // Re-throw auth and quota errors immediately; otherwise fall back to generateContent.
      if (
        msg.includes('429') ||
        msg.includes('quota') ||
        msg.includes('rate limit') ||
        msg.includes('401') ||
        msg.includes('403') ||
        msg.includes('api key')
      ) {
        throw interactionErr;
      }
    }

    const fallbackResponse = await client.models.generateContent({
      model: this.model,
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
        maxOutputTokens: 350,
      },
    });

    const answer = fallbackResponse.text?.trim();
    if (!answer) {
      throw new Error('Gemini returned an empty response.');
    }

    return {
      answer,
      model: this.model,
    };
  }
}
