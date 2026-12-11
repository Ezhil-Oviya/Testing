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
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="conversation-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-white"
        >
          <MessageSquare className="h-5 w-5 text-sky-400" aria-hidden="true" />
          <span>Scene Conversation</span>
        </h2>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={onClearConversation}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-500 bg-slate-800 px-3 py-2 text-sm font-bold text-slate-200 hover:border-rose-400 hover:text-white"
          >
            <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Clear Chat</span>
          </button>
        )}
      </div>

      <p className="mb-3 text-sm text-slate-300">
        {activeFrameId
          ? 'Follow-up questions refer to the currently captured scene frame. Capture a new frame to start a new scene conversation.'
          : 'Capture and analyse an image to begin a conversation about your surroundings.'}
      </p>

      {messages.length === 0 ? (
        <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4 text-base text-slate-300">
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
                className={`rounded-xl border-2 p-3.5 ${
                  isUser
                    ? 'border-yellow-400/60 bg-slate-800 text-white'
                    : 'border-sky-400/60 bg-slate-950 text-slate-100'
                }`}
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide">
                  <span className={isUser ? 'text-yellow-300' : 'text-sky-300'}>
                    {isUser
                      ? 'You'
                      : msg.source === 'local-fallback'
                      ? 'SightMate (Local Fallback)'
                      : 'SightMate'}
                  </span>
                  <span className="text-slate-400">{timeLabel}</span>
                </div>

                <p className="text-base leading-relaxed text-white">{msg.text}</p>

                {!isUser && (
                  <button
                    type="button"
                    onClick={() => onSpeakMessage(msg.text)}
                    className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-sky-400/70 bg-sky-950 px-3 py-1.5 text-sm font-bold text-sky-100 hover:bg-sky-900"
                  >
                    <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Speak Answer</span>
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
