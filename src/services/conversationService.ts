import type { ChatMessage } from '../types/conversation';

const MAX_CONTEXT_MESSAGES = 8;

export interface ConversationTurnPayload {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Extracts a bounded conversation history associated strictly with the
 * currently analysed image frame so follow-up questions never reference stale frames.
 */
export function buildScopedConversationHistory(
  messages: ChatMessage[],
  activeFrameId: string | null
): ConversationTurnPayload[] {
  if (!activeFrameId) return [];

  return messages
    .filter(
      (msg) =>
        msg.frameId === activeFrameId &&
        (msg.role === 'user' || msg.role === 'assistant')
    )
    .slice(-MAX_CONTEXT_MESSAGES)
    .map((msg) => ({
      role: msg.role as 'user' | 'assistant',
      text: msg.text,
    }));
}
