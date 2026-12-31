import React from 'react';
import { MessageSquare, Trash2, Volume2 } from 'lucide-react';
import type { ChatMessage } from '../types/conversation';

interface ChatInterfaceProps {
  messages: ChatMessage[];
  activeFrameId: string | null;
  onSpeakMessage: (text: string) => void;
  onClearConversation: () => void;
}

export const ChatInterface: React.FC<ChatInterfaceProps> = ({
  messages,
  activeFrameId,
  onSpeakMessage,
  onClearConversation,
}) => {
  return (
    <section
      aria-labelledby="conversation-heading"
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="conversation-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-[#252322]"
        >
          <MessageSquare className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
          <span>Scene Conversation</span>
        </h2>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={onClearConversation}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-3 py-2 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
          >
            <Trash2 className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
            <span>Clear chat</span>
          </button>
        )}
      </div>

      <p className="mb-4 text-sm leading-relaxed text-[#5C5753]">
        {activeFrameId
          ? 'Follow-up questions refer to the currently captured scene frame. Capture a new frame to start a new conversation.'
          : 'Capture and analyse an image to begin a conversation about your surroundings.'}
      </p>

      {messages.length === 0 ? (
        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4 text-base text-[#5C5753]">
          No messages for the current scene yet.
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Conversation history">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const timeLabel = new Date(msg.timestamp).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <li
                key={msg.id}
                className={`rounded-xl border p-4 ${
                  isUser
                    ? 'border-[#4B2E24] bg-[#4B2E24] text-white'
                    : 'border-[#E3DBD0] bg-[#FAF7F2] text-[#252322]'
                }`}
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                  <span className={isUser ? 'text-[#E9E0D2]' : 'text-[#4B2E24]'}>
                    {isUser
                      ? 'You'
                      : msg.source === 'local-fallback'
                      ? 'SightMate (Local fallback)'
                      : 'SightMate'}
                  </span>
                  <span className={isUser ? 'text-white/80' : 'text-[#5C5753]'}>
                    {timeLabel}
                  </span>
                </div>

                <p className={`text-base leading-relaxed ${isUser ? 'text-white' : 'text-[#252322]'}`}>
                  {msg.text}
                </p>

                {!isUser && (
                  <button
                    type="button"
                    onClick={() => onSpeakMessage(msg.text)}
                    className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#252322] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#3A3735]"
                  >
                    <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Speak answer</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
