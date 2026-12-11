import type { FaceRegistrationState } from '../types/faceRecognition';

export type VoiceCommandIntent =
  | { type: 'ACTIVATE_WALK_MODE' }
  | { type: 'DEACTIVATE_WALK_MODE' }
  | { type: 'START_FACE_REGISTRATION' }
  | { type: 'CANCEL_FACE_REGISTRATION' }
  | { type: 'PROVIDE_PERSON_NAME'; name: string };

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
];

const CANCEL_REGISTER_PHRASES = [
  'cancel registration',
  'stop registration',
  'exit registration',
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

  // Reject long unrelated sentences to avoid accidental mode switches.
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
    .slice(0, 3)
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

  // If user just spoke a short 1-3 word name directly during NAMING state.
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

export function parseVoiceCommand(
  rawTranscript: string,
  registrationState: FaceRegistrationState
): VoiceCommandIntent | null {
  const normalized = normalizeTranscript(rawTranscript);
  if (!normalized) return null;

  if (
    registrationState !== 'IDLE' &&
    matchesExactCommand(normalized, CANCEL_REGISTER_PHRASES)
  ) {
    return { type: 'CANCEL_FACE_REGISTRATION' };
  }

  if (matchesExactCommand(normalized, ACTIVATE_WALK_PHRASES)) {
    return { type: 'ACTIVATE_WALK_MODE' };
  }

  if (matchesExactCommand(normalized, DEACTIVATE_WALK_PHRASES)) {
    return { type: 'DEACTIVATE_WALK_MODE' };
  }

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
