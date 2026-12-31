import React from 'react';
import { Phone, PhoneCall, PhoneOff, X } from 'lucide-react';
import type { CallCandidate, PendingCallState } from '../types/calling';

interface CallBannerProps {
  pendingCall: PendingCallState;
  onConfirmCall: () => void;
  onCancelCall: () => void;
  onSelectCandidate: (candidate: CallCandidate) => void;
  onDismiss: () => void;
}

export const CallBanner: React.FC<CallBannerProps> = ({
  pendingCall,
  onConfirmCall,
  onCancelCall,
  onSelectCandidate,
  onDismiss,
}) => {
  if (pendingCall.stage === 'IDLE' && !pendingCall.statusMessage) {
    return null;
  }

  return (
    <section
      aria-labelledby="voice-call-heading"
      role="region"
      className="rounded-2xl border-2 border-[#4B2E24] bg-white p-5 shadow-md"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="voice-call-heading"
          className="inline-flex items-center gap-2 text-lg font-bold text-[#252322]"
        >
          <Phone className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
          <span>Voice Calling Assistant</span>
        </h2>

        {pendingCall.stage === 'IDLE' && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss call notice"
            className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-3 py-1.5 text-sm font-semibold text-[#252322]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Dismiss</span>
          </button>
        )}
      </div>

      {pendingCall.statusMessage && (
        <p className="mb-3 text-base font-medium text-[#252322]">
          {pendingCall.statusMessage}
        </p>
      )}

      {pendingCall.stage === 'DISAMBIGUATING' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {pendingCall.candidates.map((cand, idx) => (
              <button
                key={cand.contactId}
                type="button"
                onClick={() => onSelectCandidate(cand)}
                className="inline-flex min-h-12 items-center justify-between rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2.5 text-left text-base font-semibold text-[#252322] hover:border-[#4B2E24] hover:bg-[#E9E0D2]"
              >
                <span>
                  {idx + 1}. {cand.fullName}
                  {cand.relationship ? ` (${cand.relationship})` : ''}
                </span>
                <Phone className="h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onCancelCall}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#252322] bg-[#362019] px-4 py-2 text-sm font-semibold text-white"
          >
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
            <span>Cancel Call</span>
          </button>
        </div>
      )}

      {pendingCall.stage === 'CONFIRMING' && pendingCall.selectedCandidate && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onConfirmCall}
            className="inline-flex min-h-13 flex-1 items-center justify-center gap-2 rounded-xl bg-[#4B2E24] px-5 py-3 text-base font-semibold text-white hover:bg-[#5E3B2E]"
          >
            <PhoneCall className="h-5 w-5" aria-hidden="true" />
            <span>
              Confirm &amp; Call {pendingCall.selectedCandidate.fullName}
            </span>
          </button>

          <button
            type="button"
            onClick={onCancelCall}
            className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl border border-[#252322] bg-[#362019] px-5 py-3 text-base font-semibold text-white hover:bg-[#4B2E24]"
          >
            <PhoneOff className="h-5 w-5" aria-hidden="true" />
            <span>Cancel Call</span>
          </button>
        </div>
      )}

      {pendingCall.stage === 'DIALING' && pendingCall.lastDialedUri && (
        <div className="flex flex-wrap gap-3">
          <a
            href={pendingCall.lastDialedUri}
            className="inline-flex min-h-13 flex-1 items-center justify-center gap-2 rounded-xl bg-[#4B2E24] px-5 py-3 text-base font-semibold text-white hover:bg-[#5E3B2E]"
          >
            <PhoneCall className="h-5 w-5" aria-hidden="true" />
            <span>
              Open Phone Dialler ({pendingCall.selectedCandidate?.fullName})
            </span>
          </a>
          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-3 text-sm font-semibold text-[#252322]"
          >
            <span>Done</span>
          </button>
        </div>
      )}
    </section>
  );
};
