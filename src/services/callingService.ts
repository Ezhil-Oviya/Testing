import type { CallCandidate } from '../types/calling';
import type { ContactRecord } from '../types/contact';

const RELATIONSHIP_ALIASES: Record<string, string[]> = {
  mother: ['mother', 'mom', 'mum', 'mama', 'mummy', 'amma'],
  mom: ['mother', 'mom', 'mum', 'mama', 'mummy', 'amma'],
  mum: ['mother', 'mom', 'mum', 'mama', 'mummy', 'amma'],
  amma: ['mother', 'mom', 'mum', 'amma'],
  father: ['father', 'dad', 'daddy', 'papa', 'appa'],
  dad: ['father', 'dad', 'daddy', 'papa', 'appa'],
  appa: ['father', 'dad', 'appa'],
  sister: ['sister', 'sis', 'akka', 'thangai'],
  brother: ['brother', 'bro', 'anna', 'thambi'],
  friend: ['friend', 'buddy', 'pal'],
  wife: ['wife', 'spouse', 'partner'],
  husband: ['husband', 'spouse', 'partner'],
  doctor: ['doctor', 'dr', 'physician'],
  caregiver: ['caregiver', 'assistant', 'helper'],
};

function normalizeQueryText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(?:please\s+|can you\s+|could you\s+)/i, '')
    .replace(/^(?:my|the)\s+/i, '')
    .replace(/[.,!?;:'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function getPrimaryPhoneForContact(contact: ContactRecord): string {
  if (contact.phoneNumber?.trim()) {
    return contact.phoneNumber.trim();
  }
  const firstListed = contact.phoneNumbers?.find((p) => p.value?.trim());
  return firstListed?.value?.trim() ?? '';
}

export function formatPhoneForSpeech(rawPhone: string): string {
  const cleaned = rawPhone.trim();
  if (!cleaned) return '';
  return cleaned
    .split('')
    .map((ch) => (ch === '+' ? 'plus' : /\d/.test(ch) ? ch : ''))
    .filter(Boolean)
    .join(' ');
}

export function sanitizeAndValidatePhoneNumber(rawPhone: string): {
  valid: boolean;
  dialDigits: string;
  telUri: string;
  error?: string;
} {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return {
      valid: false,
      dialDigits: '',
      telUri: '',
      error: 'No phone number is stored for this contact.',
    };
  }

  // Reject alphabetic characters (vanity letters are unreliable in tel: links).
  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      dialDigits: '',
      telUri: '',
      error: 'Phone number contains invalid letters.',
    };
  }

  const hasPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    return {
      valid: false,
      dialDigits: '',
      telUri: '',
      error:
        'Phone number must contain between 7 and 15 digits to initiate a call.',
    };
  }

  const normalized = hasPlus ? `+${digitsOnly}` : digitsOnly;
  return {
    valid: true,
    dialDigits: normalized,
    telUri: `tel:${normalized}`,
  };
}

export type ContactSearchOutcome =
  | { status: 'single'; candidate: CallCandidate }
  | { status: 'ambiguous'; candidates: CallCandidate[] }
  | { status: 'not-found' };

function contactToCandidate(
  contact: ContactRecord,
  score: number,
  matchReason: CallCandidate['matchReason']
): CallCandidate {
  const allPhones = (contact.phoneNumbers ?? [])
    .map((p) => p.value.trim())
    .filter(Boolean);
  const primary = getPrimaryPhoneForContact(contact);
  if (primary && !allPhones.includes(primary)) {
    allPhones.unshift(primary);
  }
  return {
    contactId: contact.id,
    fullName: contact.fullName,
    phoneNumber: primary,
    phoneNumbers: allPhones,
    relationship: contact.relationship,
    score,
    matchReason,
  };
}

function tryTemporalRegistrationMatch(
  cleanQuery: string,
  contacts: ContactRecord[],
  nowMs: number
): ContactSearchOutcome | null {
  const wantsRegistered =
    /(?:person|someone|contact|one)\s+(?:i|we)\s+registered/.test(cleanQuery) ||
    /(?:last|latest|recent|yesterday|today)\s+(?:registered|enrolled)/.test(
      cleanQuery
    );
  if (!wantsRegistered) return null;

  const enrolled = contacts.filter((c) => c.hasFacialProfile || c.faceEnrolledAt);
  if (enrolled.length === 0) {
    return { status: 'not-found' };
  }

  const sorted = [...enrolled].sort(
    (a, b) =>
      (b.faceEnrolledAt ?? b.updatedAt ?? b.createdAt) -
      (a.faceEnrolledAt ?? a.updatedAt ?? a.createdAt)
  );

  if (cleanQuery.includes('yesterday')) {
    const startOfToday = new Date(nowMs);
    startOfToday.setHours(0, 0, 0, 0);
    const yesterdayStart = startOfToday.getTime() - 24 * 60 * 60 * 1000;
    const yesterdayMatches = sorted.filter((c) => {
      const ts = c.faceEnrolledAt ?? c.createdAt;
      return ts >= yesterdayStart && ts < startOfToday.getTime();
    });
    if (yesterdayMatches.length === 1) {
      return {
        status: 'single',
        candidate: contactToCandidate(yesterdayMatches[0], 0.96, 'recent-enrollment'),
      };
    }
    if (yesterdayMatches.length > 1) {
      return {
        status: 'ambiguous',
        candidates: yesterdayMatches
          .slice(0, 4)
          .map((c) => contactToCandidate(c, 0.92, 'recent-enrollment')),
      };
    }
    return { status: 'not-found' };
  }

  if (cleanQuery.includes('today')) {
    const startOfToday = new Date(nowMs);
    startOfToday.setHours(0, 0, 0, 0);
    const todayMatches = sorted.filter(
      (c) => (c.faceEnrolledAt ?? c.createdAt) >= startOfToday.getTime()
    );
    if (todayMatches.length === 1) {
      return {
        status: 'single',
        candidate: contactToCandidate(todayMatches[0], 0.96, 'recent-enrollment'),
      };
    }
    if (todayMatches.length > 1) {
      return {
        status: 'ambiguous',
        candidates: todayMatches
          .slice(0, 4)
          .map((c) => contactToCandidate(c, 0.92, 'recent-enrollment')),
      };
    }
    return { status: 'not-found' };
  }

  return {
    status: 'single',
    candidate: contactToCandidate(sorted[0], 0.95, 'recent-enrollment'),
  };
}

/**
 * Searches an authenticated user's contact directory by full name, partial name,
 * relationship alias (e.g. "my mother"), temporal enrollment ("registered yesterday"),
 * or close fuzzy match.
 */
export function searchContactsForCall(
  rawQuery: string,
  contacts: ContactRecord[],
  options?: { nowMs?: number }
): ContactSearchOutcome {
  const cleanQuery = normalizeQueryText(rawQuery);
  if (!cleanQuery || contacts.length === 0) {
    return { status: 'not-found' };
  }

  const temporalOutcome = tryTemporalRegistrationMatch(
    cleanQuery,
    contacts,
    options?.nowMs ?? Date.now()
  );
  if (temporalOutcome) {
    return temporalOutcome;
  }

  const aliasTerms = RELATIONSHIP_ALIASES[cleanQuery] ?? [cleanQuery];
  const scored: CallCandidate[] = [];

  for (const contact of contacts) {
    const cleanName = contact.fullName.trim().toLowerCase();
    const cleanRel = (contact.relationship ?? '').trim().toLowerCase();
    const nameTokens = cleanName.split(/\s+/).filter(Boolean);

    let bestScore = 0;
    let matchReason: CallCandidate['matchReason'] = 'partial-name';

    if (cleanName === cleanQuery) {
      bestScore = 1.0;
      matchReason = 'exact-name';
    } else if (
      cleanRel &&
      aliasTerms.some((term) => cleanRel === term || cleanRel.includes(term))
    ) {
      bestScore = 0.94;
      matchReason = 'relationship';
    } else if (
      nameTokens.some((tok) => tok === cleanQuery) ||
      cleanName.startsWith(`${cleanQuery} `)
    ) {
      bestScore = 0.9;
      matchReason = 'partial-name';
    } else if (cleanName.includes(cleanQuery)) {
      bestScore = 0.82;
      matchReason = 'partial-name';
    } else if (cleanQuery.length >= 4) {
      const minTokenDist = Math.min(
        levenshteinDistance(cleanQuery, cleanName),
        ...nameTokens.map((tok) => levenshteinDistance(cleanQuery, tok))
      );
      if (minTokenDist <= 2) {
        bestScore = minTokenDist === 1 ? 0.78 : 0.7;
        matchReason = 'fuzzy-name';
      }
    }

    if (bestScore > 0) {
      scored.push(contactToCandidate(contact, bestScore, matchReason));
    }
  }

  if (scored.length === 0) {
    return { status: 'not-found' };
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const closeCompetitors = scored.filter((c) => top.score - c.score <= 0.1);

  if (closeCompetitors.length === 1 || (top.score === 1.0 && scored[1]?.score < 0.95)) {
    return { status: 'single', candidate: top };
  }

  return {
    status: 'ambiguous',
    candidates: closeCompetitors.slice(0, 4),
  };
}

export function formatCallableContactsSummary(contacts: ContactRecord[]): string {
  const callable = contacts.filter((c) => Boolean(getPrimaryPhoneForContact(c)));
  if (callable.length === 0) {
    return 'You have no contacts with phone numbers saved yet. Connect Google Contacts or register someone first.';
  }

  const maxToRead = 6;
  const items = callable.slice(0, maxToRead).map((c) =>
    c.relationship ? `${c.fullName} (${c.relationship})` : c.fullName
  );
  const extra =
    callable.length > maxToRead
      ? `, and ${callable.length - maxToRead} more`
      : '';

  return `You have ${callable.length} callable contacts, including ${items.join(', ')}${extra}. Say call followed by a name.`;
}

/**
 * Initiates a phone call within browser PWA capabilities by opening the device's
 * native telephone dialler via the `tel:` URI scheme.
 * Never claims silent background dialling is possible in standard web browsers.
 */
export function openDevicePhoneDialer(telUri: string): {
  triggered: boolean;
  telUri: string;
} {
  if (typeof window === 'undefined' || !telUri.startsWith('tel:')) {
    return { triggered: false, telUri };
  }

  try {
    const anchor = document.createElement('a');
    anchor.href = telUri;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return { triggered: true, telUri };
  } catch {
    return { triggered: false, telUri };
  }
}
