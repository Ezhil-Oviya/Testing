import type { PendingCallStage } from '../types/calling';
import type { FaceRegistrationState } from '../types/faceRecognition';

export type VoiceCommandIntent =
  | { type: 'ACTIVATE_WALK_MODE' }
  | { type: 'DEACTIVATE_WALK_MODE' }
  | { type: 'START_FACE_REGISTRATION' }
  | { type: 'CANCEL_FACE_REGISTRATION' }
  | { type: 'PROVIDE_PERSON_NAME'; name: string }
  | { type: 'SYNC_GOOGLE_CONTACTS' }
  | { type: 'CONNECT_GOOGLE_CONTACTS' }
  | { type: 'LIST_REGISTERED_PEOPLE' }
  | { type: 'COUNT_REGISTERED_PEOPLE' }
  | { type: 'CHECK_RECOGNISES_PERSON'; query: string }
  | { type: 'REMOVE_FACE_PROFILE'; query: string }
  | { type: 'UPDATE_CONTACT_DETAILS'; query: string }
  | { type: 'CALL_CONTACT'; query: string }
  | { type: 'CALL_LAST_RECOGNIZED' }
  | { type: 'LIST_CALLABLE_CONTACTS' }
  | { type: 'CONFIRM_CALL' }
  | { type: 'CANCEL_CALL' }
  | { type: 'SELECT_CALL_CANDIDATE'; selection: string; indexHint?: number }
  | { type: 'START_CAMERA' }
  | { type: 'STOP_CAMERA' }
  | { type: 'DESCRIBE_SURROUNDINGS' }
  | { type: 'SIGN_OUT' };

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
  'register someone',
  'register a person',
  'add a new contact',
  'add new contact',
  'enrol a new person',
  'enroll a new person',
];

const CANCEL_REGISTER_PHRASES = [
  'cancel registration',
  'stop registration',
  'exit registration',
  'cancel face registration',
];

const SYNC_GOOGLE_PHRASES = [
  'sync contacts',
  'sync my contacts',
  'sync google contacts',
  'sync my google contacts',
  'synchronise contacts',
  'synchronise my contacts',
  'synchronise google contacts',
  'synchronise my google contacts',
  'synchronize contacts',
  'synchronize my contacts',
  'synchronize google contacts',
  'synchronize my google contacts',
  'refresh contacts',
  'refresh google contacts',
  'refresh my google contacts',
];

const CONNECT_GOOGLE_PHRASES = [
  'connect google contacts',
  'authorise google contacts',
  'authorize google contacts',
  'grant google contacts access',
];

const LIST_REGISTERED_PHRASES = [
  'show me my registered contacts',
  'show my registered contacts',
  'list registered contacts',
  'show registered faces',
  'who have i registered',
  'who is registered',
];

const COUNT_REGISTERED_PHRASES = [
  'how many people have i registered',
  'how many faces have i registered',
  'how many contacts are registered',
  'count registered people',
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

const START_CAMERA_PHRASES = ['start camera', 'open camera', 'turn on camera'];
const STOP_CAMERA_PHRASES = ['stop camera', 'close camera', 'turn off camera'];
const DESCRIBE_PHRASES = [
  'describe surroundings',
  'describe my surroundings',
  'what is around me',
  'what is in front of me',
  'describe the scene',
];
const SIGN_OUT_PHRASES = ['sign out', 'log out', 'logout'];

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
  if (wordCount > 10) {
    return false;
  }

  return candidates.some((phrase) => {
    const cleanPhrase = normalizeTranscript(phrase);
    return (
      normalized === cleanPhrase ||
      normalized === `please ${cleanPhrase}` ||
      normalized === `can you ${cleanPhrase}` ||
      normalized === `could you ${cleanPhrase}` ||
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
    /^(?:call (?:him|her|them)|save as|register as|this is|it is|i am registering|registering)\s+([a-zA-Z][a-zA-Z\s'-]{0,40})/i,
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

  const stripped = normalized
    .replace(/^(?:please|can you|could you|hey|hi)\s+/i, '')
    .trim();

  const callMatch = /^(?:call|phone|dial|ring)\s+(?:to\s+)?(.+)$/i.exec(stripped);
  if (!callMatch?.[1]) return null;

  const target = callMatch[1]
    .replace(/^(?:up|on the phone)\s+/i, '')
    .trim();
  if (!target) return null;
  return target;
}

function extractDisambiguationIndex(normalized: string): number | undefined {
  if (/\b(?:first|1st)\b/.test(normalized)) return 0;
  if (/\b(?:second|2nd)\b/.test(normalized)) return 1;
  if (/\b(?:third|3rd)\b/.test(normalized)) return 2;
  if (/\b(?:fourth|4th)\b/.test(normalized)) return 3;
  if (/\b(?:one|1)\b/.test(normalized)) return 0;
  if (/\b(?:two|2)\b/.test(normalized)) return 1;
  if (/\b(?:three|3)\b/.test(normalized)) return 2;
  if (/\b(?:four|4)\b/.test(normalized)) return 3;
  return undefined;
}

function cleanTargetQuery(raw: string): string {
  return raw
    .replace(/^(?:for|the|my)\s+/i, '')
    .replace(/\b(?:face profile|facial profile|profile|contact details|details|contact)\b/gi, '')
    .replace(/'s\b/gi, '')
    .replace(/\s+s\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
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

  // 5. Google Contacts sync & management commands.
  if (matchesExactCommand(normalized, CONNECT_GOOGLE_PHRASES)) {
    return { type: 'CONNECT_GOOGLE_CONTACTS' };
  }

  if (matchesExactCommand(normalized, SYNC_GOOGLE_PHRASES)) {
    return { type: 'SYNC_GOOGLE_CONTACTS' };
  }

  if (matchesExactCommand(normalized, COUNT_REGISTERED_PHRASES)) {
    return { type: 'COUNT_REGISTERED_PEOPLE' };
  }

  if (matchesExactCommand(normalized, LIST_REGISTERED_PHRASES)) {
    return { type: 'LIST_REGISTERED_PEOPLE' };
  }

  const recogniseMatch =
    /^(?:do you recognise|do you recognize|is)\s+(.+?)(?:\s+registered|\s+in my contacts|\s+enrolled)?$/.exec(
      normalized
    );
  if (recogniseMatch?.[1] && !normalized.startsWith('is there')) {
    const target = cleanTargetQuery(recogniseMatch[1]);
    if (target) {
      return { type: 'CHECK_RECOGNISES_PERSON', query: target };
    }
  }

  const removeFaceMatch =
    /^(?:remove|delete|forget|clear)\s+(.+?)\s+(?:face profile|facial profile|face|profile)$/.exec(
      normalized
    );
  if (removeFaceMatch?.[1]) {
    const target = cleanTargetQuery(removeFaceMatch[1]);
    if (target) {
      return { type: 'REMOVE_FACE_PROFILE', query: target };
    }
  }

  const updateMatch =
    /^(?:update|edit|change)\s+(.+?)(?:\s+contact details|\s+details|\s+phone number|\s+contact)?$/.exec(
      normalized
    );
  if (
    updateMatch?.[1] &&
    (normalized.includes('contact') || normalized.includes('detail') || normalized.includes('phone'))
  ) {
    const target = cleanTargetQuery(updateMatch[1]);
    if (target) {
      return { type: 'UPDATE_CONTACT_DETAILS', query: target };
    }
  }

  // 6. Contact listing & voice calling.
  if (matchesExactCommand(normalized, LIST_CONTACTS_PHRASES)) {
    return { type: 'LIST_CALLABLE_CONTACTS' };
  }

  const callTarget = extractCallTarget(normalized);
  if (callTarget) {
    if (
      callTarget === 'him' ||
      callTarget === 'her' ||
      callTarget === 'them' ||
      callTarget === 'that person'
    ) {
      return { type: 'CALL_LAST_RECOGNIZED' };
    }
    return { type: 'CALL_CONTACT', query: callTarget };
  }

  // 7. Face registration & device shortcuts.
  if (matchesExactCommand(normalized, REGISTER_PERSON_PHRASES)) {
    return { type: 'START_FACE_REGISTRATION' };
  }

  if (matchesExactCommand(normalized, START_CAMERA_PHRASES)) {
    return { type: 'START_CAMERA' };
  }

  if (matchesExactCommand(normalized, STOP_CAMERA_PHRASES)) {
    return { type: 'STOP_CAMERA' };
  }

  if (matchesExactCommand(normalized, DESCRIBE_PHRASES)) {
    return { type: 'DESCRIBE_SURROUNDINGS' };
  }

  if (matchesExactCommand(normalized, SIGN_OUT_PHRASES)) {
    return { type: 'SIGN_OUT' };
  }

  if (registrationState === 'NAMING') {
    const name = extractNameFromSpeech(rawTranscript);
    if (name) {
      return { type: 'PROVIDE_PERSON_NAME', name };
    }
  }

  return null;
}
