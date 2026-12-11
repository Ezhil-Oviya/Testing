/**
 * Short non-verbal audio cue played before activating microphone capture.
 * Uses the Web Audio API oscillator so it works offline without external media files
 * and resolves strictly after the tone finishes so speech recognition does not capture it.
 */

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioCtx) {
    return null;
  }

  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }

  return sharedAudioContext;
}

export interface MicBeepOptions {
  frequencyHz?: number;
  durationMs?: number;
  echoGuardMs?: number;
  volume?: number;
  signal?: AbortSignal;
}

/**
 * Plays a short crisp beep and resolves only after the tone + echo guard tail finish.
 * Falls back cleanly if Web Audio is unavailable or blocked.
 */
export async function playMicBeep(options: MicBeepOptions = {}): Promise<void> {
  const {
    frequencyHz = 880,
    durationMs = 140,
    echoGuardMs = 50,
    volume = 0.22,
    signal,
  } = options;

  if (signal?.aborted) {
    return;
  }

  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  } catch {
    return;
  }

  if (signal?.aborted) {
    return;
  }

  return new Promise<void>((resolve) => {
    let settled = false;
    let timerId: number | null = null;

    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      signal?.removeEventListener('abort', onAbort);
      try {
        oscillator.stop();
      } catch {
        // Ignore if already stopped
      }
      try {
        oscillator.disconnect();
        gainNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      resolve();
    };

    const onAbort = () => {
      finish();
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const now = ctx.currentTime;
    const durationSec = durationMs / 1000;

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequencyHz, now);

    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.exponentialRampToValueAtTime(
      Math.max(0.01, Math.min(0.5, volume)),
      now + 0.015
    );
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.start(now);
    oscillator.stop(now + durationSec + 0.01);

    timerId = window.setTimeout(finish, durationMs + echoGuardMs);
  });
}
