import type { ContactRecord } from '../types/contact';
import {
  formatPhoneForSpeech,
  sanitizeAndValidatePhoneNumber,
  searchContactsForCall,
} from './callingService';
import { extractNameFromSpeech } from './voiceCommandService';

export type AssistantDialogContext =
  | { type: 'IDLE'; updatedAt: number }
  | { type: 'REG_AWAITING_NAME'; updatedAt: number }
  | {
      type: 'REG_CONFIRM_EXISTING_CONTACT';
      contact: ContactRecord;
      spokenName: string;
      updatedAt: number;
    }
  | {
      type: 'REG_DISAMBIGUATE_CONTACT';
      candidates: ContactRecord[];
      spokenName: string;
      updatedAt: number;
    }
  | {
      type: 'REG_CONFIRM_CREATE_CONTACT';
      pendingName: string;
      updatedAt: number;
    }
  | {
      type: 'REG_ASK_PHONE_WANTED';
      pendingName: string;
      updatedAt: number;
    }
  | {
      type: 'REG_AWAITING_PHONE';
      pendingName: string;
      updatedAt: number;
    }
  | {
      type: 'REG_CONFIRM_PHONE';
      pendingName: string;
      pendingPhone: string;
      updatedAt: number;
    }
  | {
      type: 'DELETE_PROFILE_CONFIRMING';
      contact: ContactRecord;
      updatedAt: number;
    }
  | {
      type: 'UPDATE_CONTACT_DETAIL';
      contact: ContactRecord;
      updatedAt: number;
    };

export const IDLE_CONVERSATION_CONTEXT: AssistantDialogContext = {
  type: 'IDLE',
  updatedAt: 0,
};

export const CONVERSATION_TIMEOUT_MS = 60_000;

const NUMBER_WORD_MAP: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

const YES_PHRASES = [
  'yes',
  'yeah',
  'yep',
  'yes please',
  'correct',
  'that is right',
  "that's right",
  'sure',
  'okay',
  'ok',
  'confirm',
  'go ahead',
  'yes call',
  'yes save',
  'yes create',
];

const NO_PHRASES = [
  'no',
  'nope',
  'no thanks',
  'incorrect',
  'wrong',
  'not that one',
  'neither',
  'create new',
  "don't",
  'do not',
];

const CANCEL_WORDS = ['cancel', 'stop', 'abort', 'never mind', 'exit', 'quit'];

function normalizeSpeech(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[.,!?;:'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isConversationExpired(
  ctx: AssistantDialogContext,
  now = Date.now()
): boolean {
  if (ctx.type === 'IDLE') return false;
  return ctx.updatedAt > 0 && now - ctx.updatedAt > CONVERSATION_TIMEOUT_MS;
}

export function interpretYesNo(raw: string): 'yes' | 'no' | 'cancel' | 'unknown' {
  const norm = normalizeSpeech(raw);
  if (!norm) return 'unknown';
  if (CANCEL_WORDS.some((w) => norm === w || norm === `${w} it` || norm === `${w} that`)) {
    return 'cancel';
  }
  if (YES_PHRASES.some((p) => norm === p || norm.startsWith(`${p} `))) {
    return 'yes';
  }
  if (NO_PHRASES.some((p) => norm === p || norm.startsWith(`${p} `))) {
    return 'no';
  }
  return 'unknown';
}

/**
 * Converts a spoken phone number (digits or English number words, including "plus",
 * "double", "triple", "oh") into a normalized callable string and digit-spaced speech output.
 */
export function parseSpokenPhoneNumber(rawTranscript: string): {
  valid: boolean;
  normalized: string;
  spokenDigits: string;
  error?: string;
} {
  const trimmed = rawTranscript.trim();
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      spokenDigits: '',
      error: 'I did not hear any digits. Please say the phone number clearly.',
    };
  }

  const tokens = trimmed
    .toLowerCase()
    .replace(/[.,!?;:'"()]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let result = '';
  let repeatMultiplier = 1;

  for (const token of tokens) {
    if (token === 'plus' || token === '+') {
      if (!result.startsWith('+')) result = `+${result}`;
      repeatMultiplier = 1;
      continue;
    }
    if (token === 'double') {
      repeatMultiplier = 2;
      continue;
    }
    if (token === 'triple') {
      repeatMultiplier = 3;
      continue;
    }

    // Handle raw digit chunks inside token (e.g. "+9198765" or "43210")
    if (/^[+\d-]+$/.test(token)) {
      if (token.startsWith('+') && !result.startsWith('+')) {
        result = `+${result}`;
      }
      const digits = token.replace(/\D/g, '');
      if (digits) {
        result +=
          digits.length === 1 && repeatMultiplier > 1
            ? digits.repeat(repeatMultiplier)
            : digits;
        repeatMultiplier = 1;
      }
      continue;
    }

    const mapped = NUMBER_WORD_MAP[token];
    if (mapped) {
      result += mapped.repeat(repeatMultiplier);
      repeatMultiplier = 1;
    }
  }

  const validation = sanitizeAndValidatePhoneNumber(result);
  if (!validation.valid) {
    return {
      valid: false,
      normalized: result,
      spokenDigits: formatPhoneForSpeech(result),
      error:
        validation.error ??
        'Please say a valid 7 to 15 digit phone number.',
    };
  }

  return {
    valid: true,
    normalized: validation.dialDigits,
    spokenDigits: formatPhoneForSpeech(validation.dialDigits),
  };
}

export type RegistrationContactLookup =
  | { status: 'single'; contact: ContactRecord }
  | { status: 'multiple'; contacts: ContactRecord[] }
  | { status: 'not-found' };

export function searchContactsForRegistration(
  rawName: string,
  contacts: ContactRecord[]
): RegistrationContactLookup {
  const outcome = searchContactsForCall(rawName, contacts);
  if (outcome.status === 'single') {
    const found = contacts.find((c) => c.id === outcome.candidate.contactId);
    return found ? { status: 'single', contact: found } : { status: 'not-found' };
  }
  if (outcome.status === 'ambiguous') {
    const found = outcome.candidates
      .map((cand) => contacts.find((c) => c.id === cand.contactId))
      .filter((c): c is ContactRecord => Boolean(c));
    return found.length > 1
      ? { status: 'multiple', contacts: found }
      : found.length === 1
      ? { status: 'single', contact: found[0] }
      : { status: 'not-found' };
  }
  return { status: 'not-found' };
}

export function resolveCandidateFromSpeech(
  rawTranscript: string,
  candidates: ContactRecord[]
): ContactRecord | 'create-new' | null {
  const norm = normalizeSpeech(rawTranscript);
  if (!norm) return null;

  if (
    norm.includes('new contact') ||
    norm.includes('create new') ||
    norm.includes('neither') ||
    norm.includes('someone else')
  ) {
    return 'create-new';
  }

  const ordinalChecks: Array<[RegExp, number]> = [
    [/\b(?:first|1st)\b/, 0],
    [/\b(?:second|2nd)\b/, 1],
    [/\b(?:third|3rd)\b/, 2],
    [/\b(?:fourth|4th)\b/, 3],
    [/\b(?:one|1)\b/, 0],
    [/\b(?:two|2)\b/, 1],
    [/\b(?:three|3)\b/, 2],
    [/\b(?:four|4)\b/, 3],
  ];
  for (const [regex, idx] of ordinalChecks) {
    if (regex.test(norm) && candidates[idx]) {
      return candidates[idx];
    }
  }

  const byFullMatch = candidates.find(
    (c) => c.fullName.trim().toLowerCase() === norm
  );
  if (byFullMatch) return byFullMatch;

  const byPartialMatch = candidates.find((c) =>
    c.fullName.trim().toLowerCase().includes(norm)
  );
  if (byPartialMatch) return byPartialMatch;

  const extracted = extractNameFromSpeech(rawTranscript).toLowerCase();
  if (extracted) {
    return (
      candidates.find((c) =>
        c.fullName.trim().toLowerCase().includes(extracted)
      ) ?? null
    );
  }
  return null;
}

export function parseContactDetailUpdate(rawTranscript: string): {
  phoneNumber?: string;
  relationship?: string;
  fullName?: string;
} | null {
  const phoneAttempt = parseSpokenPhoneNumber(rawTranscript);
  if (phoneAttempt.valid) {
    return { phoneNumber: phoneAttempt.normalized };
  }

  const relMatch =
    /(?:relationship is|make .* my|my|as)\s+(mother|mom|father|dad|sister|brother|friend|wife|husband|doctor|caregiver|colleague|aunt|uncle|cousin)/i.exec(
      rawTranscript
    ) ||
    /^(mother|mom|father|dad|sister|brother|friend|wife|husband|doctor|caregiver|colleague)$/i.exec(
      normalizeSpeech(rawTranscript)
    );
  if (relMatch?.[1]) {
    return { relationship: relMatch[1].toLowerCase() };
  }

  const nameMatch = /(?:rename to|name is|change name to)\s+([a-zA-Z\s'-]{2,40})/i.exec(
    rawTranscript
  );
  if (nameMatch?.[1]) {
    return { fullName: nameMatch[1].trim() };
  }

  return null;
}
