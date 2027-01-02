import React from 'react';
import { ArrowRight, Ear, Mic, ShieldCheck, Users, Volume2, VolumeX } from 'lucide-react';

interface HomePageProps {
  isSpeakingGuide: boolean;
  speechSupported: boolean;
  onGetStarted: () => void;
  onToggleVoiceGuide: () => void;
  onVoiceActivate?: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  isSpeakingGuide,
  speechSupported,
  onGetStarted,
  onToggleVoiceGuide,
  onVoiceActivate,
}) => {
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#252322]">
      <a href="#home-main" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <header className="border-b border-[#E3DBD0] bg-white px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#4B2E24] text-white shadow-sm">
              <svg
                role="img"
                aria-label="SightMate logo"
                viewBox="0 0 32 32"
                className="h-7 w-7 fill-none stroke-current"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 16s5-8 13-8 13 8 13 8-5 8-13 8-13-8-13-8Z" />
                <circle cx="16" cy="16" r="3.5" />
                <path d="M25.5 6.5a11 11 0 0 1 0 19" />
              </svg>
            </div>
            <div>
              <span className="block text-xl font-bold tracking-tight text-[#4B2E24]">
                SightMate
              </span>
              <span className="block text-xs font-medium text-[#5C5753]">
                Voice-First Visual Assistant
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleVoiceGuide}
            aria-pressed={isSpeakingGuide}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2.5 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
          >
            {isSpeakingGuide ? (
              <>
                <VolumeX className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
                <span>Stop Voice Guide</span>
              </>
            ) : (
              <>
                <Volume2 className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
                <span>Hear Voice Guide</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main
        id="home-main"
        tabIndex={-1}
        className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6 sm:py-14"
      >
        <section
          aria-labelledby="home-hero-heading"
          className="rounded-3xl border border-[#E3DBD0] bg-white p-6 shadow-sm sm:p-10"
        >
          <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#E3DBD0] bg-[#FAF7F2] px-3.5 py-1 text-xs font-semibold uppercase tracking-wide text-[#4B2E24]">
            Built for hands-free accessibility
          </p>

          <h1
            id="home-hero-heading"
            className="text-3xl font-bold leading-tight text-[#252322] sm:text-4xl"
          >
            Understand your surroundings, recognise familiar faces, and call
            contacts by voice.
          </h1>

          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-[#5C5753]">
            SightMate combines continuous scene perception, familiar-person
            recognition, and Google Contacts calling—controlled naturally with
            the wake word <strong>“Kural”</strong> and clear spoken feedback.
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={onGetStarted}
              className="inline-flex min-h-14 items-center justify-center gap-3 rounded-2xl bg-[#4B2E24] px-7 py-4 text-lg font-bold text-white shadow-sm transition hover:bg-[#5E3B2E]"
            >
              <span>Get Started</span>
              <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </button>

            {speechSupported && onVoiceActivate && (
              <button
                type="button"
                onClick={onVoiceActivate}
                className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-2xl border-2 border-[#4B2E24] bg-[#FAF7F2] px-6 py-4 text-base font-semibold text-[#4B2E24] transition hover:bg-[#E9E0D2]"
              >
                <Mic className="h-5 w-5" aria-hidden="true" />
                <span>Say “Get started”</span>
              </button>
            )}
          </div>
        </section>

        <section aria-labelledby="home-steps-heading">
          <h2
            id="home-steps-heading"
            className="mb-4 text-xl font-bold text-[#252322]"
          >
            How SightMate works
          </h2>

          <ol className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <li className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#E9E0D2] text-[#4B2E24]">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-[#252322]">
                1. Sign in with Google
              </h3>
              <p className="mt-1.5 text-sm text-[#5C5753]">
                Create your private SightMate account and authorise read-only
                Google Contacts sync without manual typing.
              </p>
            </li>

            <li className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#E9E0D2] text-[#4B2E24]">
                <Users className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-[#252322]">
                2. Enrol faces by voice
              </h3>
              <p className="mt-1.5 text-sm text-[#5C5753]">
                Say “Kural, register a new person.” SightMate guides camera
                positioning by audio and encrypts face profiles on-device.
              </p>
            </li>

            <li className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#E9E0D2] text-[#4B2E24]">
                <Ear className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-[#252322]">
                3. Hands-free calling &amp; guidance
              </h3>
              <p className="mt-1.5 text-sm text-[#5C5753]">
                Say “Kural, call Rahul”, “Start walk mode”, or ask what is in
                front of you—answers are spoken clearly through your headset.
              </p>
            </li>
          </ol>
        </section>
      </main>

      <footer className="border-t border-[#E3DBD0] bg-white px-4 py-6 text-center text-sm text-[#5C5753]">
        <p className="mx-auto max-w-3xl">
          Experimental visual assistance prototype. Always continue using
          established mobility aids such as a white cane or guide dog.
        </p>
      </footer>
    </div>
  );
};
