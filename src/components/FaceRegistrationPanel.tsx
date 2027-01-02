import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Edit3,
  Lock,
  Mic,
  Phone,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  ContactInput,
  ContactRecord,
  GoogleSyncMetadata,
} from '../types/contact';
import type {
  FaceQualityReport,
  FaceRecognitionMatch,
  FaceRegistrationState,
} from '../types/faceRecognition';

interface FaceRegistrationPanelProps {
  userId: string | null;
  contacts: ContactRecord[];
  contactsError: string | null;
  syncMetadata?: GoogleSyncMetadata | null;
  syncingGoogle?: boolean;
  googleContactsAuthorized?: boolean;
  isSupabaseBackend?: boolean;
  regState: FaceRegistrationState;
  requiredSamples: number;
  samplesCollected: number;
  consentConfirmed: boolean;
  onConsentChange: (checked: boolean) => void;
  qualityFeedback: string;
  lastQuality: FaceQualityReport | null;
  error: string | null;
  pendingName: string;
  onPendingNameChange: (name: string) => void;
  pendingPhone: string;
  onPendingPhoneChange: (phone: string) => void;
  pendingRelationship: string;
  onPendingRelationshipChange: (rel: string) => void;
  pendingNotes: string;
  onPendingNotesChange: (notes: string) => void;
  recognitionEnabled: boolean;
  onToggleRecognition: (enabled: boolean) => void;
  recognitionThreshold: number;
  onChangeThreshold: (value: number) => void;
  lastRecognitionMatch: FaceRecognitionMatch | null;
  recognitionError: string | null;
  onSaveContactOnly: (input: ContactInput) => Promise<void>;
  onStartEnrollment: (opts?: {
    contact?: ContactRecord;
    draft?: ContactInput;
    viaVoice?: boolean;
  }) => void;
  onCancelEnrollment: () => void;
  onSyncGoogleContacts?: () => Promise<unknown>;
  onConnectGoogleContacts?: () => Promise<unknown>;
  onSubmitPostCaptureDetails: (details: {
    fullName: string;
    phoneNumber: string;
    relationship?: string;
    notes?: string;
  }) => void;
  onUpdateContact: (
    contactId: string,
    patch: Partial<ContactInput>
  ) => Promise<void>;
  onDeleteContact: (contact: ContactRecord) => Promise<void>;
  onDeleteFacialProfile: (contact: ContactRecord) => Promise<void>;
  onDeleteAllFaces: () => Promise<void>;
  onCallContact: (contact: ContactRecord) => void;
}

export const FaceRegistrationPanel: React.FC<FaceRegistrationPanelProps> = ({
  userId,
  contacts,
  contactsError,
  syncMetadata,
  syncingGoogle = false,
  googleContactsAuthorized = false,
  isSupabaseBackend = false,
  regState,
  requiredSamples,
  samplesCollected,
  consentConfirmed,
  onConsentChange,
  qualityFeedback,
  lastQuality,
  error,
  pendingName,
  onPendingNameChange,
  pendingPhone,
  onPendingPhoneChange,
  pendingRelationship,
  onPendingRelationshipChange,
  pendingNotes,
  onPendingNotesChange,
  recognitionEnabled,
  onToggleRecognition,
  recognitionThreshold,
  onChangeThreshold,
  lastRecognitionMatch,
  recognitionError,
  onSaveContactOnly,
  onStartEnrollment,
  onCancelEnrollment,
  onSyncGoogleContacts,
  onConnectGoogleContacts,
  onSubmitPostCaptureDetails,
  onUpdateContact,
  onDeleteContact,
  onDeleteFacialProfile,
  onDeleteAllFaces,
  onCallContact,
}) => {
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRelationship, setNewRelationship] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRel, setEditRel] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [confirmClearFaces, setConfirmClearFaces] = useState(false);

  const isBusy =
    regState === 'CAPTURING' ||
    regState === 'PROCESSING' ||
    regState === 'SAVING';

  const enrolledCount = contacts.filter((c) => c.hasFacialProfile).length;

  const handleCreateContact = async (withFace: boolean) => {
    setFormError(null);
    if (!newFullName.trim()) {
      setFormError('Please enter the contact full name.');
      return;
    }
    if (!newPhone.trim()) {
      setFormError('Please enter the contact phone number.');
      return;
    }

    const draft: ContactInput = {
      fullName: newFullName.trim(),
      phoneNumber: newPhone.trim(),
      relationship: newRelationship.trim() || undefined,
      notes: newNotes.trim() || undefined,
      consentGiven: consentConfirmed,
    };

    if (withFace) {
      if (!consentConfirmed) {
        setFormError(
          'Please confirm informed consent before capturing a facial profile.'
        );
        return;
      }
      onStartEnrollment({ draft });
      setNewFullName('');
      setNewPhone('');
      setNewRelationship('');
      setNewNotes('');
      return;
    }

    try {
      await onSaveContactOnly(draft);
      setNewFullName('');
      setNewPhone('');
      setNewRelationship('');
      setNewNotes('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not save contact.'
      );
    }
  };

  const handlePostCaptureForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingName.trim() || !pendingPhone.trim()) return;
    onSubmitPostCaptureDetails({
      fullName: pendingName.trim(),
      phoneNumber: pendingPhone.trim(),
      relationship: pendingRelationship.trim() || undefined,
      notes: pendingNotes.trim() || undefined,
    });
  };

  return (
    <section
      aria-labelledby="face-registration-heading"
      className="rounded-2xl border border-[#E3DBD0] bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="face-registration-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-[#252322]"
        >
          <UserPlus className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
          <span>Contacts &amp; Familiar Face Recognition</span>
        </h2>

        <span
          className="rounded-full border border-[#E3DBD0] bg-[#FAF7F2] px-3 py-1 text-xs font-semibold capitalize text-[#4B2E24]"
          role="status"
          aria-live="polite"
        >
          Enrollment: {regState.toLowerCase()}
        </span>
      </div>

      {!userId ? (
        <div className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4 text-base text-[#5C5753]">
          Sign in or create an account above to add private contacts, enroll
          familiar face profiles, and enable voice-controlled calling.
        </div>
      ) : (
        <>
          {/* Recognition Toggle & Confidence Diagnostics */}
          <div className="mb-5 space-y-3 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4">
            <label
              htmlFor="enable-face-recognition"
              className="flex min-h-12 cursor-pointer items-center gap-3 text-base font-medium text-[#252322]"
            >
              <input
                id="enable-face-recognition"
                type="checkbox"
                checked={recognitionEnabled}
                onChange={(e) => onToggleRecognition(e.target.checked)}
                className="h-5 w-5 accent-[#4B2E24]"
              />
              <span>
                Enable local familiar-face recognition ({enrolledCount} of{' '}
                {contacts.length} contacts enrolled)
              </span>
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between text-sm">
                  <label
                    htmlFor="recognition-threshold"
                    className="font-semibold text-[#252322]"
                  >
                    Cosine similarity threshold
                  </label>
                  <span className="tabular-nums font-semibold text-[#4B2E24]">
                    {recognitionThreshold.toFixed(2)}
                  </span>
                </div>
                <input
                  id="recognition-threshold"
                  type="range"
                  min="0.30"
                  max="0.65"
                  step="0.02"
                  value={recognitionThreshold}
                  onChange={(e) =>
                    onChangeThreshold(parseFloat(e.target.value))
                  }
                  className="h-8 w-full accent-[#4B2E24]"
                />
              </div>

              <div className="rounded-lg border border-[#E3DBD0] bg-white p-3 text-sm">
                <p className="font-medium text-[#5C5753]">
                  Live recognition status
                </p>
                <p className="mt-0.5 tabular-nums font-semibold text-[#252322]">
                  {lastRecognitionMatch
                    ? lastRecognitionMatch.status === 'recognized'
                      ? `Match: ${lastRecognitionMatch.relationship ? `${lastRecognitionMatch.relationship} ` : ''}${lastRecognitionMatch.name} (${lastRecognitionMatch.similarity.toFixed(2)})`
                      : lastRecognitionMatch.status === 'uncertain'
                      ? `Uncertain (${lastRecognitionMatch.similarity.toFixed(2)})`
                      : `Unknown (${lastRecognitionMatch.similarity.toFixed(2)})`
                    : 'No face matched yet'}
                </p>
              </div>
            </div>

            {recognitionError && (
              <p
                role="alert"
                className="rounded-lg border border-[#252322] bg-[#362019] p-2.5 text-sm text-white"
              >
                {recognitionError}
              </p>
            )}
          </div>

          {/* Voice-First Actions: Hands-Free Face Enrollment & Google Contacts Sync */}
          <div className="mb-5 space-y-3 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold text-[#252322]">
                  Voice-First Contact &amp; Face Enrollment
                </h3>
                <p className="text-sm text-[#5C5753]">
                  Say <strong>“Kural, register a new person”</strong> or{' '}
                  <strong>“Kural, sync Google Contacts”</strong>, or use the
                  accessible shortcuts below.
                </p>
              </div>
              {syncMetadata?.lastSyncedAt && (
                <span className="rounded-lg border border-[#E3DBD0] bg-white px-2.5 py-1 text-xs font-medium text-[#5C5753]">
                  Last synced:{' '}
                  {new Date(syncMetadata.lastSyncedAt).toLocaleString()}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {regState === 'IDLE' ||
              regState === 'COMPLETE' ||
              regState === 'ERROR' ? (
                <button
                  type="button"
                  onClick={() => onStartEnrollment({ viaVoice: true })}
                  className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl bg-[#4B2E24] px-4 py-3 text-base font-semibold text-white shadow-sm hover:bg-[#5E3B2E]"
                >
                  <Mic className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Start Voice-Guided Face Registration</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCancelEnrollment}
                  className="inline-flex min-h-13 items-center justify-center gap-2.5 rounded-xl border border-[#252322] bg-[#362019] px-5 py-3 text-base font-semibold text-white hover:bg-[#4B2E24]"
                >
                  <XCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Cancel Face Enrollment</span>
                </button>
              )}

              {isSupabaseBackend &&
                (googleContactsAuthorized && onSyncGoogleContacts ? (
                  <button
                    type="button"
                    disabled={syncingGoogle}
                    onClick={() => void onSyncGoogleContacts()}
                    className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl border border-[#4B2E24] bg-white px-4 py-3 text-base font-semibold text-[#4B2E24] hover:bg-[#E9E0D2] disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-5 w-5 shrink-0 ${
                        syncingGoogle ? 'animate-spin' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {syncingGoogle
                        ? 'Syncing Google Contacts…'
                        : 'Sync Google Contacts'}
                    </span>
                  </button>
                ) : (
                  onConnectGoogleContacts && (
                    <button
                      type="button"
                      onClick={() => void onConnectGoogleContacts()}
                      className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl border border-[#4B2E24] bg-white px-4 py-3 text-base font-semibold text-[#4B2E24] hover:bg-[#E9E0D2]"
                    >
                      <RefreshCw
                        className="h-5 w-5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Authorise Google Contacts</span>
                    </button>
                  )
                ))}
            </div>

            {(isBusy || regState === 'NAMING' || regState === 'COMPLETE') && (
              <div className="space-y-2 rounded-lg border border-[#4B2E24] bg-[#4B2E24] p-3.5 text-white">
                <div className="flex items-center justify-between text-sm font-semibold">
                  <span>
                    Samples captured: {samplesCollected} / {requiredSamples}
                  </span>
                  {regState === 'COMPLETE' && (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Saved
                    </span>
                  )}
                </div>
                <p className="text-base">{qualityFeedback}</p>
                {lastQuality && regState === 'CAPTURING' && (
                  <p className="text-xs text-[#E9E0D2]">
                    Quality — Frontal: {lastQuality.frontalOk ? 'OK' : 'Adjust'} |
                    Exposure: {lastQuality.lightingOk ? 'OK' : 'Adjust'} |
                    Sharpness: {lastQuality.sharpnessOk ? 'OK' : 'Hold steady'} (
                    {lastQuality.sharpness})
                  </p>
                )}
              </div>
            )}

            {regState === 'NAMING' && (
              <form
                onSubmit={handlePostCaptureForm}
                className="space-y-3 rounded-xl border border-[#E3DBD0] bg-white p-3.5"
              >
                <p className="text-sm font-semibold text-[#252322]">
                  Speak the name to Assistant or optionally enter details below:
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    required
                    value={pendingName}
                    onChange={(e) => onPendingNameChange(e.target.value)}
                    placeholder="Full name *"
                    aria-label="Contact full name"
                    className="rounded-xl border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                  />
                  <input
                    type="tel"
                    required
                    value={pendingPhone}
                    onChange={(e) => onPendingPhoneChange(e.target.value)}
                    placeholder="Phone number *"
                    aria-label="Contact phone number"
                    className="rounded-xl border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                  />
                  <input
                    type="text"
                    value={pendingRelationship}
                    onChange={(e) => onPendingRelationshipChange(e.target.value)}
                    placeholder="Relationship (optional)"
                    aria-label="Relationship"
                    className="rounded-xl border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                  />
                </div>
                <input
                  type="text"
                  value={pendingNotes}
                  onChange={(e) => onPendingNotesChange(e.target.value)}
                  placeholder="Optional identifying notes"
                  aria-label="Identifying notes"
                  className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                />
                <button
                  type="submit"
                  disabled={!pendingName.trim() || !pendingPhone.trim()}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#252322] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#3A3735] disabled:bg-[#F2ECE3] disabled:text-[#78716C]"
                >
                  <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Save Contact &amp; Encrypted Profile</span>
                </button>
              </form>
            )}

            {/* Optional manual contact form kept collapsed so the interface stays voice-first */}
            <details className="rounded-xl border border-[#E3DBD0] bg-white p-3.5">
              <summary className="flex cursor-pointer items-center justify-between text-sm font-semibold text-[#4B2E24]">
                <span>Optional: Add or edit a contact manually</span>
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </summary>

              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="contact-full-name"
                      className="mb-1 block text-sm font-semibold text-[#252322]"
                    >
                      Full name *
                    </label>
                    <input
                      id="contact-full-name"
                      type="text"
                      value={newFullName}
                      onChange={(e) => setNewFullName(e.target.value)}
                      placeholder="Example: Rahul Kumar"
                      className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="contact-phone-number"
                      className="mb-1 block text-sm font-semibold text-[#252322]"
                    >
                      Phone number *
                    </label>
                    <input
                      id="contact-phone-number"
                      type="tel"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="Example: +91 9876543210"
                      className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="contact-relationship"
                      className="mb-1 block text-sm font-semibold text-[#252322]"
                    >
                      Relationship (optional)
                    </label>
                    <input
                      id="contact-relationship"
                      type="text"
                      value={newRelationship}
                      onChange={(e) => setNewRelationship(e.target.value)}
                      placeholder="Example: friend, mother, sister"
                      className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="contact-notes"
                      className="mb-1 block text-sm font-semibold text-[#252322]"
                    >
                      Identifying notes (optional)
                    </label>
                    <input
                      id="contact-notes"
                      type="text"
                      value={newNotes}
                      onChange={(e) => setNewNotes(e.target.value)}
                      placeholder="Example: College roommate"
                      className="w-full rounded-xl border border-[#D8CFC4] bg-white px-3.5 py-2.5 text-base text-[#252322] focus:border-[#4B2E24]"
                    />
                  </div>
                </div>

                <label
                  htmlFor="face-consent-checkbox"
                  className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-[#E3DBD0] bg-[#FAF7F2] p-3 text-sm font-normal leading-relaxed text-[#252322]"
                >
                  <input
                    id="face-consent-checkbox"
                    type="checkbox"
                    checked={consentConfirmed}
                    onChange={(e) => onConsentChange(e.target.checked)}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[#4B2E24]"
                  />
                  <span>
                    I confirm that this person has given explicit informed
                    consent to encrypt and store their facial embeddings for
                    recognition.
                  </span>
                </label>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => void handleCreateContact(true)}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#4B2E24] px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:bg-[#5E3B2E]"
                  >
                    <UserPlus className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span>Save &amp; Enroll Face ({requiredSamples} samples)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateContact(false)}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-4 py-2.5 text-base font-semibold text-[#252322] hover:border-[#4B2E24]"
                  >
                    <span>Save Contact Only</span>
                  </button>
                </div>
              </div>
            </details>

            {(formError || error || contactsError) && (
              <p
                role="alert"
                className="rounded-lg border border-[#252322] bg-[#362019] p-3 text-sm font-medium text-white"
              >
                {formError || error || contactsError}
              </p>
            )}
          </div>

          {/* Unified Personal Contact Directory */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-2 text-lg font-semibold text-[#252322]">
                <Users className="h-5 w-5 text-[#4B2E24]" aria-hidden="true" />
                <span>Your Contacts ({contacts.length})</span>
              </h3>

              {enrolledCount > 0 && !confirmClearFaces && (
                <button
                  type="button"
                  onClick={() => setConfirmClearFaces(true)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#252322] bg-[#362019] px-3 py-2 text-sm font-semibold text-white hover:bg-[#4B2E24]"
                >
                  <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Delete All Facial Profiles</span>
                </button>
              )}

              {confirmClearFaces && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearFaces(false);
                      void onDeleteAllFaces();
                    }}
                    className="min-h-11 rounded-xl bg-[#4B2E24] px-3 py-2 text-sm font-semibold text-white hover:bg-[#5E3B2E]"
                  >
                    Confirm Delete Profiles
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearFaces(false)}
                    className="min-h-11 rounded-xl border border-[#D8CFC4] bg-[#FAF7F2] px-3 py-2 text-sm font-semibold text-[#252322]"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {contacts.length === 0 ? (
              <p className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3.5 text-sm leading-relaxed text-[#5C5753]">
                No contacts saved yet. Add a contact above or say &ldquo;Register
                a new person&rdquo;.
              </p>
            ) : (
              <ul className="space-y-2.5" aria-label="Registered contacts">
                {contacts.map((contact) => {
                  const isEditing = editingId === contact.id;
                  return (
                    <li
                      key={contact.id}
                      className="rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-base font-bold text-[#252322]">
                              {contact.fullName}
                            </p>
                            {contact.relationship && (
                              <span className="rounded-full border border-[#E3DBD0] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#4B2E24]">
                                {contact.relationship}
                              </span>
                            )}
                            <span className="rounded-full border border-[#E3DBD0] bg-white px-2.5 py-0.5 text-xs font-medium text-[#5C5753]">
                              {contact.contactSource === 'google'
                                ? 'Google Contacts'
                                : 'SightMate'}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                contact.hasFacialProfile
                                  ? 'bg-[#4B2E24] text-white'
                                  : 'border border-[#E3DBD0] bg-white text-[#5C5753]'
                              }`}
                            >
                              {contact.hasFacialProfile
                                ? `Face enrolled (${contact.faceSampleCount})`
                                : 'No face profile'}
                            </span>
                          </div>
                          <p className="mt-1 tabular-nums text-sm font-medium text-[#252322]">
                            {contact.phoneNumbers && contact.phoneNumbers.length > 0
                              ? contact.phoneNumbers
                                  .map((p) =>
                                    p.label ? `${p.value} (${p.label})` : p.value
                                  )
                                  .join(' • ')
                              : contact.phoneNumber || 'No phone number'}
                          </p>
                          {contact.emailAddresses &&
                            contact.emailAddresses.length > 0 && (
                              <p className="mt-0.5 text-xs text-[#5C5753]">
                                {contact.emailAddresses
                                  .map((e) => e.value)
                                  .join(' • ')}
                              </p>
                            )}
                          {contact.notes && (
                            <p className="mt-0.5 text-xs text-[#5C5753]">
                              {contact.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => onCallContact(contact)}
                            aria-label={`Call ${contact.fullName}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#4B2E24] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#5E3B2E]"
                          >
                            <Phone className="h-4 w-4" aria-hidden="true" />
                            <span>Call</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(contact.id);
                              setEditName(contact.fullName);
                              setEditPhone(contact.phoneNumber);
                              setEditRel(contact.relationship ?? '');
                              setEditNotes(contact.notes ?? '');
                            }}
                            aria-label={`Edit ${contact.fullName}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#D8CFC4] bg-white px-3 py-1.5 text-sm font-semibold text-[#252322] hover:border-[#4B2E24]"
                          >
                            <Edit3 className="h-4 w-4 text-[#4B2E24]" aria-hidden="true" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onStartEnrollment({ contact })}
                            aria-label={`${contact.hasFacialProfile ? 'Re-enroll' : 'Enroll'} face for ${contact.fullName}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#252322] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#3A3735]"
                          >
                            <RefreshCw className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {contact.hasFacialProfile ? 'Re-enroll' : 'Enroll Face'}
                            </span>
                          </button>

                          {contact.hasFacialProfile && (
                            <button
                              type="button"
                              onClick={() => void onDeleteFacialProfile(contact)}
                              aria-label={`Delete facial profile for ${contact.fullName}`}
                              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#D8CFC4] bg-white px-3 py-1.5 text-sm font-semibold text-[#4B2E24] hover:border-[#4B2E24]"
                            >
                              <span>Remove Face</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void onDeleteContact(contact)}
                            aria-label={`Delete contact ${contact.fullName}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#362019] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#4B2E24]"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!editName.trim()) return;
                            void onUpdateContact(contact.id, {
                              fullName: editName.trim(),
                              phoneNumber: editPhone.trim(),
                              relationship: editRel.trim() || undefined,
                              notes: editNotes.trim() || undefined,
                            }).then(() => setEditingId(null));
                          }}
                          className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2"
                        >
                          <input
                            type="text"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            aria-label={`Edit name for ${contact.fullName}`}
                            className="rounded-lg border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                          />
                          <input
                            type="tel"
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            placeholder="Phone number (optional)"
                            aria-label={`Edit phone for ${contact.fullName}`}
                            className="rounded-lg border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                          />
                          <input
                            type="text"
                            value={editRel}
                            onChange={(e) => setEditRel(e.target.value)}
                            placeholder="Relationship"
                            aria-label={`Edit relationship for ${contact.fullName}`}
                            className="rounded-lg border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                          />
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Notes"
                            aria-label={`Edit notes for ${contact.fullName}`}
                            className="rounded-lg border border-[#D8CFC4] bg-white px-3 py-2 text-base text-[#252322]"
                          />
                          <div className="flex gap-2 sm:col-span-2">
                            <button
                              type="submit"
                              className="min-h-11 rounded-lg bg-[#4B2E24] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5E3B2E]"
                            >
                              Save Changes
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="min-h-11 rounded-lg border border-[#D8CFC4] bg-white px-3 py-2 text-sm font-semibold text-[#252322]"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#E3DBD0] bg-[#FAF7F2] p-3 text-xs leading-relaxed text-[#5C5753]">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#4B2E24]" aria-hidden="true" />
        <p>
          <strong className="font-semibold text-[#252322]">Privacy &amp; encryption:</strong> Each user&apos;s
          contacts and biometric embeddings are isolated per authenticated
          account. Facial vectors are encrypted using AES-GCM (256-bit
          non-extractable Web Crypto key) and never queried or exposed in
          plaintext.
        </p>
      </div>
    </section>
  );
};
