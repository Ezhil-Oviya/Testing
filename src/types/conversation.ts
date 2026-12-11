export type MessageRole = 'user' | 'assistant' | 'system';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
  timestamp: number;
  source?: 'gemini' | 'local-fallback';
  frameId?: string;
}

export interface SceneAnalysisResponse {
  answer: string;
  source: 'gemini' | 'local-fallback';
  model?: string;
  warning?: string;
}

export interface AudioSettings {
  rate: number;
  pitch: number;
  volume: number;
  voiceURI: string | null;
  autoSpeak: boolean;
}
