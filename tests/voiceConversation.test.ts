import { describe, expect, it } from 'vitest';
import {
  interpretYesNo,
  parseContactDetailUpdate,
  parseSpokenPhoneNumber,
  resolveCandidateFromSpeech,
  searchContactsForRegistration,
} from '../src/services/assistantConversationEngine';
import { searchContactsForCall } from '../src/services/callingService';
import { computeRepresentativeEmbeddings } from '../src/services/contactDatabaseService';
import { parseVoiceCommand } from '../src/services/voiceCommandService';
import type { ContactRecord } from '../src/types/contact';

const NOW = new Date('2026-12-31T18:00:00Z').getTime();
const YESTERDAY = NOW - 24 * 60 * 60 * 1000;

const TEST_CONTACTS: ContactRecord[] = [
  {
    id: 'c1',
    userId: 'u1',
    fullName: 'Rahul Kumar',
    phoneNumber: '+919876543210',
    phoneNumbers: [{ value: '+919876543210', label: 'mobile', primary: true }],
    emailAddresses: [],
    relationship: 'friend',
    contactSource: 'google',
    consentGivenAt: YESTERDAY,
    faceEnrolledAt: YESTERDAY,
    hasFacialProfile: true,
    faceSampleCount: 5,
    createdAt: YESTERDAY,
    updatedAt: YESTERDAY,
  },
  {
    id: 'c2',
    userId: 'u1',
    fullName: 'Rahul Sharma',
    phoneNumber: '9811112222',
    phoneNumbers: [{ value: '9811112222', label: 'mobile', primary: true }],
    emailAddresses: [],
    contactSource: 'google',
    consentGivenAt: null,
    hasFacialProfile: false,
    faceSampleCount: 0,
    createdAt: YESTERDAY,
    updatedAt: YESTERDAY,
  },
  {
    id: 'c3',
    userId: 'u1',
    fullName: 'Priya Nair',
    phoneNumber: '+919444455555',
    phoneNumbers: [{ value: '+919444455555', label: 'mobile', primary: true }],
    emailAddresses: [],
    relationship: 'sister',
    contactSource: 'sightmate',
    consentGivenAt: null,
    hasFacialProfile: false,
    faceSampleCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
  },
];

describe('Parts 3-5: Voice-First Assistant, Spoken Phone Entry & Conversation Engine', () => {
  it('parses spoken phone numbers with words, plus prefix, and repeat modifiers', () => {
    const spoken = parseSpokenPhoneNumber(
      'plus nine one nine eight seven six five four three two one zero'
    );
    expect(spoken.valid).toBe(true);
    expect(spoken.normalized).toBe('+919876543210');
    expect(spoken.spokenDigits).toContain('plus 9 1');

    const withRepeat = parseSpokenPhoneNumber('double nine double eight seven six five');
    expect(withRepeat.valid).toBe(true);
    expect(withRepeat.normalized).toBe('9988765');

    const invalid = parseSpokenPhoneNumber('one two three');
    expect(invalid.valid).toBe(false);
  });

  it('resolves contacts during voice face registration including ambiguity and missing entries', () => {
    const multiple = searchContactsForRegistration('Rahul', TEST_CONTACTS);
    expect(multiple.status).toBe('multiple');
    if (multiple.status === 'multiple') {
      const picked = resolveCandidateFromSpeech('the second one', multiple.contacts);
      expect(picked).not.toBe('create-new');
      if (picked && picked !== 'create-new') {
        expect(picked.fullName).toBe('Rahul Sharma');
      }
      expect(
        resolveCandidateFromSpeech('create a new contact instead', multiple.contacts)
      ).toBe('create-new');
    }

    const single = searchContactsForRegistration('Priya', TEST_CONTACTS);
    expect(single.status).toBe('single');

    const missing = searchContactsForRegistration('Vikram', TEST_CONTACTS);
    expect(missing.status).toBe('not-found');

    expect(interpretYesNo('Yes please')).toBe('yes');
    expect(interpretYesNo('No thanks')).toBe('no');
    expect(interpretYesNo('Cancel')).toBe('cancel');
  });

  it('parses voice management commands, temporal calling, and detail updates cleanly', () => {
    expect(parseVoiceCommand('sync my Google contacts', 'IDLE', 'IDLE')).toEqual({
      type: 'SYNC_GOOGLE_CONTACTS',
    });
    expect(parseVoiceCommand('show me my registered contacts', 'IDLE', 'IDLE')).toEqual({
      type: 'LIST_REGISTERED_PEOPLE',
    });
    expect(parseVoiceCommand('do you recognise Rahul?', 'IDLE', 'IDLE')).toEqual({
      type: 'CHECK_RECOGNISES_PERSON',
      query: 'rahul',
    });
    expect(parseVoiceCommand("remove Rahul's face profile", 'IDLE', 'IDLE')).toEqual({
      type: 'REMOVE_FACE_PROFILE',
      query: 'rahul',
    });
    expect(parseVoiceCommand("update Priya's contact details", 'IDLE', 'IDLE')).toEqual({
      type: 'UPDATE_CONTACT_DETAILS',
      query: 'priya',
    });
    expect(parseVoiceCommand('call him', 'IDLE', 'IDLE')).toEqual({
      type: 'CALL_LAST_RECOGNIZED',
    });

    const yesterdayCall = searchContactsForCall(
      'the person I registered yesterday',
      TEST_CONTACTS,
      { nowMs: NOW }
    );
    expect(yesterdayCall.status).toBe('single');
    if (yesterdayCall.status === 'single') {
      expect(yesterdayCall.candidate.fullName).toBe('Rahul Kumar');
    }

    expect(parseContactDetailUpdate('relationship is friend')).toEqual({
      relationship: 'friend',
    });
  });

  it('computes quality-weighted representative embeddings and filters outlier samples', () => {
    const clean = [0.9, 0.2, 0.1, 0.05];
    const outlier = [-0.95, 0.1, -0.2, 0.1];
    const bundle = computeRepresentativeEmbeddings(
      [clean, [0.89, 0.21, 0.11, 0.04], clean, outlier],
      [0.95, 0.9, 0.85, 0.2]
    );
    expect(bundle.samples.length).toBe(3);
    expect(bundle.centroid[0]).toBeGreaterThan(0.9);
  });
});
