export interface DetectedObjectContext {
  label: string;
  confidence: number;
  position: string;
  lowConfidence?: boolean;
}

export interface DetectedFaceContext {
  confidence: number | null;
  position: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface VisionAnalysisInput {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  mode: 'describe' | 'question' | 'alert';
  question?: string;
  detectedObjects: DetectedObjectContext[];
  detectedFaces: DetectedFaceContext[];
  conversationHistory: ConversationTurn[];
}

export interface VisionAnalysisResult {
  answer: string;
  model: string;
}

/**
 * Provider abstraction so Gemini can be swapped for another vision-language
 * model in future research iterations without changing the API route contract.
 */
export interface VisionLanguageProvider {
  readonly name: string;
  isConfigured(): boolean;
  analyzeScene(input: VisionAnalysisInput): Promise<VisionAnalysisResult>;
}
