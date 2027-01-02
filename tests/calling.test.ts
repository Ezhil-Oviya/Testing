import { describe, expect, it } from 'vitest';
import {
  formatCallableContactsSummary,
  sanitizeAndValidatePhoneNumber,
  searchContactsForCall,
} from '../src/services/callingService';
import { parseVoiceCommand } from '../src/services/voiceCommandService';
import type { ContactRecord } from '../src/types/contact';

const SAMPLE_CONTACTS: ContactRecord[] = [
  {
    id: '1',
    userId: 'u1',
    fullName: 'Rahul Kumar',
    phoneNumber: '+91 98765-43210',
    phoneNumbers: [{ value: '+91 98765-43210', primary: true }],
    emailAddresses: [],
    relationship: 'friend',
    contactSource: 'sightmate',
    consentGivenAt: null,
    hasFacialProfile: true,
    faceSampleCount: 6,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: '2',
    userId: 'u1',
    fullName: 'Rahul Sharma',
    phoneNumber: '9811112222',
    phoneNumbers: [{ value: '9811112222', primary: true }],
    emailAddresses: [],
    relationship: 'colleague',
    contactSource: 'google',
    consentGivenAt: null,
    hasFacialProfile: false,
    faceSampleCount: 0,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: '3',
    userId: 'u1',
    fullName: 'Lakshmi Devi',
    phoneNumber: '+91 94444 55555',
    phoneNumbers: [{ value: '+91 94444 55555', primary: true }],
    emailAddresses: [],
    relationship: 'mother',
    contactSource: 'google',
    consentGivenAt: null,
    hasFacialProfile: true,
    faceSampleCount: 6,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: '4',
    userId: 'u1',
    fullName: 'Priya Nair',
    phoneNumber: 'invalid-123',
    phoneNumbers: [{ value: 'invalid-123', primary: true }],
    emailAddresses: [],
    relationship: 'sister',
    contactSource: 'sightmate',
    consentGivenAt: null,
    hasFacialProfile: false,
    faceSampleCount: 0,
    createdAt: 1,
    updatedAt: 1,
  },
];

describe('Module 2: Voice-Controlled Contact Calling', () => {
  it('extracts calling, listing, confirmation, and cancellation intents accurately', () => {
    expect(parseVoiceCommand('Call Rahul Kumar', 'IDLE', 'IDLE')).toEqual({
      type: 'CALL_CONTACT',
      query: 'rahul kumar',
    });

    expect(parseVoiceCommand('Call my mother', 'IDLE', 'IDLE')).toEqual({
      type: 'CALL_CONTACT',
      query: 'my mother',
    });

    expect(parseVoiceCommand('Who can I call?', 'IDLE', 'IDLE')).toEqual({
      type: 'LIST_CALLABLE_CONTACTS',
    });

    expect(parseVoiceCommand('Cancel the call', 'IDLE', 'IDLE')).toEqual({
      type: 'CANCEL_CALL',
    });

    expect(parseVoiceCommand('Yes', 'IDLE', 'CONFIRMING')).toEqual({
      type: 'CONFIRM_CALL',
    });

    expect(parseVoiceCommand('No', 'IDLE', 'CONFIRMING')).toEqual({
      type: 'CANCEL_CALL',
    });

    expect(parseVoiceCommand('second', 'IDLE', 'DISAMBIGUATING')).toEqual({
      type: 'SELECT_CALL_CANDIDATE',
      selection: 'second',
      indexHint: 1,
    });
  });

  it('resolves exact names, relationships ("my mother"), and ambiguous multi-matches cleanly', () => {
    const motherOutcome = searchContactsForCall('my mother', SAMPLE_CONTACTS);
    expect(motherOutcome.status).toBe('single');
    if (motherOutcome.status === 'single') {
      expect(motherOutcome.candidate.fullName).toBe('Lakshmi Devi');
    }

    const ambiguousOutcome = searchContactsForCall('Rahul', SAMPLE_CONTACTS);
    expect(ambiguousOutcome.status).toBe('ambiguous');
    if (ambiguousOutcome.status === 'ambiguous') {
      expect(ambiguousOutcome.candidates.map((c) => c.fullName)).toEqual([
        'Rahul Kumar',
        'Rahul Sharma',
      ]);
    }

    const exactOutcome = searchContactsForCall('Rahul Kumar', SAMPLE_CONTACTS);
    expect(exactOutcome.status).toBe('single');

    expect(searchContactsForCall('Nonexistent Person', SAMPLE_CONTACTS).status).toBe(
      'not-found'
    );

    const summary = formatCallableContactsSummary(SAMPLE_CONTACTS);
    expect(summary).toContain('Rahul Kumar (friend)');
    expect(summary).toContain('Lakshmi Devi (mother)');
  });

  it('validates and formats phone numbers into tel: URIs and rejects invalid numbers', () => {
    const ok = sanitizeAndValidatePhoneNumber('+91 98765-43210');
    expect(ok.valid).toBe(true);
    expect(ok.telUri).toBe('tel:+919876543210');

    expect(sanitizeAndValidatePhoneNumber('123').valid).toBe(false);
    expect(sanitizeAndValidatePhoneNumber('invalid-123').valid).toBe(false);
    expect(sanitizeAndValidatePhoneNumber('').valid).toBe(false);
  });
});
