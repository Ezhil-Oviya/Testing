import type { PendingCallStage } from '../types/calling';
import type { FaceRegistrationState } from '../types/faceRecognition';

export type VoiceCommandIntent =
  | { type: 'ACTIVATE_WALK_MODE' }
  | { type: 'DEACTIVATE_WALK_MODE' }
  | { type: 'START_FACE_REGISTRATION' }
  | { type: 'CANCEL_FACE_REGISTRATION' }
  | { type: 'PROVIDE_PERSON_NAME'; name: string }
  | { type: 'CALL_CONTACT'; query: string }
  | { type: 'LIST_CALLABLE_CONTACTS' }
  | { type: 'CONFIRM_CALL' }
  | { type: 'CANCEL_CALL' }
  | { type: 'SELECT_CALL_CANDIDATE'; selection: string; indexHint?: number };

const NEGATION_OR_QUESTION_PREFIXES = [
  "don't",
  'do not',
  'never',
  'not ',
  'should i',
  'can you explain',
  'what is ',
  'how do ',
  'why ',
];

const ACTIVATE_WALK_PHRASES = [
  'start walk mode',
  'enable walking assistance',
  'i am going for a walk',
  "i'm going for a walk",
];

const DEACTIVATE_WALK_PHRASES = [
  'stop walk mode',
  'exit walking assistance',
  'switch to normal mode',
];

const REGISTER_PERSON_PHRASES = [
  'register a new person',
  'register familiar person',
  'register a familiar person',
  'register new person',
  'add a new contact',
  'add new contact',
];

const CANCEL_REGISTER_PHRASES = [
  'cancel registration',
  'stop registration',
  'exit registration',
];

const LIST_CONTACTS_PHRASES = [
  'who can i call',
  'who are my contacts',
  'list contacts',
  'list my contacts',
  'show contacts',
  'show my contacts',
];

const CANCEL_CALL_PHRASES = [
  'cancel the call',
  'cancel call',
  'stop call',
  'abort call',
  'never mind',
  'do not call',
  "don't call",
];

const CONFIRM_CALL_PHRASES = [
  'yes',
  'yeah',
  'yep',
  'yes please',
  'yes call',
  'yes call him',
  'yes call her',
  'yes call them',
  'confirm',
  'confirm call',
  'go ahead',
  'call him',
  'call her',
  'call them',
  'dial now',
];

const REJECT_CALL_PHRASES = [
  'no',
  'nope',
  'no thanks',
  'cancel',
  'stop',
  ...CANCEL_CALL_PHRASES,
];

function normalizeTranscript(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[.,!?;:'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasNegationOrUnrelatedPrefix(normalized: string): boolean {
  return NEGATION_OR_QUESTION_PREFIXES.some(
    (prefix) =>
      normalized.startsWith(prefix) || normalized.includes(` ${prefix}`)
  );
}

function matchesExactCommand(
  normalized: string,
  candidates: string[]
): boolean {
  if (!normalized || hasNegationOrUnrelatedPrefix(normalized)) {
    return false;
  }

  const wordCount = normalized.split(' ').length;
  if (wordCount > 8) {
    return false;
  }

  return candidates.some((phrase) => {
    const cleanPhrase = normalizeTranscript(phrase);
    return (
      normalized === cleanPhrase ||
      normalized === `please ${cleanPhrase}` ||
      normalized === `sightmate ${cleanPhrase}`
    );
  });
}

function sanitizeSpokenName(rawName: string): string {
  const cleaned = rawName
    .replace(/[.,!?;:"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .slice(0, 4)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function extractNameFromSpeech(rawTranscript: string): string {
  const trimmed = rawTranscript.trim();
  if (!trimmed) return '';

  const patterns = [
    /(?:the person['’]?s name is|person['’]?s name is|their name is|his name is|her name is|my name is|name is)\s+([a-zA-Z][a-zA-Z\s'-]{0,40})/i,
    /^(?:call (?:him|her|them)|save as|register as)\s+([a-zA-Z][a-zA-Z\s'-]{0,40})/i,
  ];

  for (const regex of patterns) {
    const match = trimmed.match(regex);
    if (match?.[1]) {
      return sanitizeSpokenName(match[1]);
    }
  }

  const words = trimmed
    .replace(/[.,!?;:"()]+/g, ' ')
    .trim()
    .split(/\s+/);
  if (words.length >= 1 && words.length <= 3) {
    const candidate = sanitizeSpokenName(words.join(' '));
    if (candidate && /^[A-Za-z][A-Za-z\s'-]{0,40}$/.test(candidate)) {
      return candidate;
    }
  }

  return '';
}

function extractCallTarget(normalized: string): string | null {
  if (hasNegationOrUnrelatedPrefix(normalized)) {
    return null;
  }

  // Strip optional polite wrapper before matching "call <target>"
  const stripped = normalized
    .replace(/^(?:please|can you|could you|hey|hi)\s+/i, '')
    .trim();

  const callMatch = /^(?:call|phone|dial|ring)\s+(?:to\s+)?(.+)$/i.exec(stripped);
  if (!callMatch?.[1]) return null;

  const target = callMatch[1]
    .replace(/^(?:up|on the phone)\s+/i, '')
    .trim();
  if (!target || target === 'him' || target === 'her' || target === 'them') {
    return null;
  }
  return target;
}

function extractDisambiguationIndex(normalized: string): number | undefined {
  if (/\b(?:first|1st|one|1)\b/.test(normalized)) return 0;
  if (/\b(?:second|2nd|two|2)\b/.test(normalized)) return 1;
  if (/\b(?:third|3rd|three|3)\b/.test(normalized)) return 2;
  if (/\b(?:fourth|4th|four|4)\b/.test(normalized)) return 3;
  return undefined;
}

export function parseVoiceCommand(
  rawTranscript: string,
  registrationState: FaceRegistrationState,
  pendingCallStage: PendingCallStage = 'IDLE'
): VoiceCommandIntent | null {
  const normalized = normalizeTranscript(rawTranscript);
  if (!normalized) return null;

  // 1. Handle active call confirmation / disambiguation responses first.
  if (pendingCallStage === 'CONFIRMING') {
    if (matchesExactCommand(normalized, CONFIRM_CALL_PHRASES)) {
      return { type: 'CONFIRM_CALL' };
    }
    if (
      REJECT_CALL_PHRASES.some(
        (p) => normalized === p || normalized === `please ${p}`
      )
    ) {
      return { type: 'CANCEL_CALL' };
    }
  }

  if (pendingCallStage === 'DISAMBIGUATING') {
    if (
      REJECT_CALL_PHRASES.some(
        (p) => normalized === p || normalized === `please ${p}`
      )
    ) {
      return { type: 'CANCEL_CALL' };
    }
    const indexHint = extractDisambiguationIndex(normalized);
    return {
      type: 'SELECT_CALL_CANDIDATE',
      selection: normalized,
      indexHint,
    };
  }

  // 2. Always allow explicit "cancel the call" even outside confirmation.
  if (matchesExactCommand(normalized, CANCEL_CALL_PHRASES)) {
    return { type: 'CANCEL_CALL' };
  }

  // 3. Registration cancellation.
  if (
    registrationState !== 'IDLE' &&
    matchesExactCommand(normalized, CANCEL_REGISTER_PHRASES)
  ) {
    return { type: 'CANCEL_FACE_REGISTRATION' };
  }

  // 4. Walk mode switching.
  if (matchesExactCommand(normalized, ACTIVATE_WALK_PHRASES)) {
    return { type: 'ACTIVATE_WALK_MODE' };
  }

  if (matchesExactCommand(normalized, DEACTIVATE_WALK_PHRASES)) {
    return { type: 'DEACTIVATE_WALK_MODE' };
  }

  // 5. Contact listing & voice calling.
  if (matchesExactCommand(normalized, LIST_CONTACTS_PHRASES)) {
    return { type: 'LIST_CALLABLE_CONTACTS' };
  }

  const callTarget = extractCallTarget(normalized);
  if (callTarget) {
    return { type: 'CALL_CONTACT', query: callTarget };
  }

  // 6. Face registration.
  if (matchesExactCommand(normalized, REGISTER_PERSON_PHRASES)) {
    return { type: 'START_FACE_REGISTRATION' };
  }

  if (registrationState === 'NAMING') {
    const name = extractNameFromSpeech(rawTranscript);
    if (name) {
      return { type: 'PROVIDE_PERSON_NAME', name };
    }
  }

  return null;
}
