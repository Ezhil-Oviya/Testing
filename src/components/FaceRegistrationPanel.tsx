import React, { useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  FaceQualityReport,
  FaceRecognitionMatch,
  FaceRegistrationState,
  RegisteredPersonSummary,
} from '../types/faceRecognition';

interface FaceRegistrationPanelProps {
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
  registeredPeople: RegisteredPersonSummary[];
  recognitionEnabled: boolean;
  onToggleRecognition: (enabled: boolean) => void;
  recognitionThreshold: number;
  onChangeThreshold: (value: number) => void;
  lastRecognitionMatch: FaceRecognitionMatch | null;
  recognitionError: string | null;
  onStartRegistration: (reRegister?: RegisteredPersonSummary) => void;
  onCancelRegistration: () => void;
  onSubmitName: (name: string) => void;
  onRenamePerson: (id: string, newName: string) => void;
  onDeletePerson: (id: string, name: string) => void;
  onDeleteAll: () => void;
}

export const FaceRegistrationPanel: React.FC<FaceRegistrationPanelProps> = ({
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
  registeredPeople,
  recognitionEnabled,
  onToggleRecognition,
  recognitionThreshold,
  onChangeThreshold,
  lastRecognitionMatch,
  recognitionError,
  onStartRegistration,
  onCancelRegistration,
  onSubmitName,
  onRenamePerson,
  onDeletePerson,
  onDeleteAll,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const isBusy =
    regState === 'CAPTURING' ||
    regState === 'PROCESSING' ||
    regState === 'SAVING';

  const handleSaveNameForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingName.trim()) return;
    onSubmitName(pendingName.trim());
  };

  return (
    <section
      aria-labelledby="face-registration-heading"
      className="rounded-2xl border-2 border-slate-600 bg-slate-900 p-4 shadow-lg sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="face-registration-heading"
          className="inline-flex items-center gap-2 text-xl font-bold text-white"
        >
          <UserPlus className="h-5 w-5 text-yellow-400" aria-hidden="true" />
          <span>Familiar Person Recognition</span>
        </h2>

        <span
          className="rounded-full border border-slate-500 bg-slate-800 px-3 py-1 font-mono text-xs font-bold uppercase text-yellow-300"
          role="status"
          aria-live="polite"
        >
          State: {regState}
        </span>
      </div>

      {/* Recognition Toggle & Confidence Diagnostics */}
      <div className="mb-4 rounded-xl border border-slate-700 bg-slate-950 p-3.5 space-y-3">
        <label
          htmlFor="enable-face-recognition"
          className="flex min-h-12 cursor-pointer items-center gap-3 text-base font-bold text-white"
        >
          <input
            id="enable-face-recognition"
            type="checkbox"
            checked={recognitionEnabled}
            onChange={(e) => onToggleRecognition(e.target.checked)}
            className="h-6 w-6 accent-yellow-400"
          />
          <span>
            Enable local familiar-person matching ({registeredPeople.length}{' '}
            registered)
          </span>
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-1 flex items-center justify-between text-sm">
              <label
                htmlFor="recognition-threshold"
                className="font-bold text-slate-200"
              >
                Cosine Match Threshold
              </label>
              <span className="font-mono font-bold text-sky-300">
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
              onChange={(e) => onChangeThreshold(parseFloat(e.target.value))}
              className="h-8 w-full accent-yellow-400"
            />
          </div>

          <div className="rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-sm">
            <p className="font-bold text-slate-300">Live Recognition Status:</p>
            <p className="mt-0.5 font-mono text-sky-200">
              {lastRecognitionMatch
                ? lastRecognitionMatch.status === 'recognized'
                  ? `Match: ${lastRecognitionMatch.name} (${lastRecognitionMatch.similarity.toFixed(2)})`
                  : lastRecognitionMatch.status === 'uncertain'
                  ? `Uncertain (${lastRecognitionMatch.similarity.toFixed(2)})`
                  : `Unregistered (${lastRecognitionMatch.similarity.toFixed(2)})`
                : 'No face matched yet'}
            </p>
          </div>
        </div>

        {recognitionError && (
          <p
            role="alert"
            className="rounded-lg border border-rose-400 bg-rose-950/80 p-2.5 text-sm text-rose-100"
          >
            {recognitionError}
          </p>
        )}
      </div>

      {/* Registration Consent & Controls */}
      <div className="mb-4 rounded-xl border-2 border-slate-700 bg-slate-950 p-4 space-y-3">
        <h3 className="text-lg font-bold text-white">Register Familiar Person</h3>

        <label
          htmlFor="face-consent-checkbox"
          className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-slate-700 bg-slate-900 p-3 text-sm font-medium text-slate-100"
        >
          <input
            id="face-consent-checkbox"
            type="checkbox"
            checked={consentConfirmed}
            onChange={(e) => onConsentChange(e.target.checked)}
            className="mt-0.5 h-6 w-6 shrink-0 accent-yellow-400"
          />
          <span>
            I confirm that this person has given explicit informed consent to store
            their facial embeddings locally on this device.
          </span>
        </label>

        {regState === 'IDLE' || regState === 'COMPLETE' || regState === 'ERROR' ? (
          <button
            type="button"
            onClick={() => onStartRegistration()}
            className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl bg-yellow-400 px-5 py-3.5 text-lg font-extrabold text-slate-950 hover:bg-yellow-300"
          >
            <UserPlus className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>Register Familiar Person</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onCancelRegistration}
            className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl border-2 border-rose-400 bg-rose-900 px-5 py-3.5 text-lg font-extrabold text-white hover:bg-rose-800"
          >
            <XCircle className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>Cancel Registration</span>
          </button>
        )}

        {(isBusy || regState === 'NAMING' || regState === 'COMPLETE') && (
          <div className="rounded-lg border border-sky-500/60 bg-slate-900 p-3 space-y-2">
            <div className="flex items-center justify-between text-sm font-bold text-sky-200">
              <span>
                Samples: {samplesCollected} / {requiredSamples}
              </span>
              {regState === 'COMPLETE' && (
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Saved
                </span>
              )}
            </div>
            <p className="text-base text-white">{qualityFeedback}</p>
            {lastQuality && regState === 'CAPTURING' && (
              <p className="text-xs text-slate-300">
                Quality check — Frontal: {lastQuality.frontalOk ? 'OK' : 'Adjust'} |
                Lighting: {lastQuality.lightingOk ? 'OK' : 'Adjust'} (luma{' '}
                {lastQuality.meanLuma}) | Sharpness:{' '}
                {lastQuality.sharpnessOk ? 'OK' : 'Hold steady'} (
                {lastQuality.sharpness})
              </p>
            )}
          </div>
        )}

        {regState === 'NAMING' && (
          <form onSubmit={handleSaveNameForm} className="space-y-3 pt-1">
            <div>
              <label
                htmlFor="register-person-name"
                className="mb-1 block text-base font-bold text-white"
              >
                Person&apos;s Name (say &ldquo;The person&apos;s name is …&rdquo; or
                type below)
              </label>
              <input
                id="register-person-name"
                type="text"
                value={pendingName}
                onChange={(e) => onPendingNameChange(e.target.value)}
                placeholder="Example: Rahul"
                className="w-full rounded-xl border-2 border-slate-500 bg-slate-900 px-4 py-3 text-lg text-white focus:border-yellow-400"
              />
            </div>
            <button
              type="submit"
              disabled={!pendingName.trim()}
              className="inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-5 py-3 text-lg font-extrabold text-slate-950 hover:bg-emerald-300 disabled:bg-slate-700 disabled:text-slate-400"
            >
              <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Save Encrypted Registration</span>
            </button>
          </form>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg border-2 border-rose-400 bg-rose-950/90 p-3 text-base font-medium text-rose-100"
          >
            {error}
          </p>
        )}
      </div>

      {/* Registered People Management List */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-2 text-lg font-bold text-white">
            <Users className="h-5 w-5 text-sky-300" aria-hidden="true" />
            <span>Registered People ({registeredPeople.length})</span>
          </h3>

          {registeredPeople.length > 0 && !confirmClearAll && (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-rose-400/70 bg-rose-950 px-3 py-2 text-sm font-bold text-rose-100 hover:bg-rose-900"
            >
              <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Delete All Face Data</span>
            </button>
          )}

          {confirmClearAll && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmClearAll(false);
                  onDeleteAll();
                }}
                className="min-h-11 rounded-xl bg-rose-600 px-3 py-2 text-sm font-extrabold text-white hover:bg-rose-500"
              >
                Confirm Delete All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="min-h-11 rounded-xl border border-slate-500 bg-slate-800 px-3 py-2 text-sm font-bold text-slate-200"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {registeredPeople.length === 0 ? (
          <p className="rounded-xl border border-slate-700 bg-slate-950 p-3.5 text-sm text-slate-300">
            No familiar people registered yet. Say &ldquo;Register a new
            person&rdquo; or use the button above.
          </p>
        ) : (
          <ul className="space-y-2.5" aria-label="Registered familiar people">
            {registeredPeople.map((person) => {
              const isEditing = editingId === person.id;
              return (
                <li
                  key={person.id}
                  className="rounded-xl border border-slate-700 bg-slate-950 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-lg font-extrabold text-white">
                        {person.name}
                      </p>
                      <p className="text-xs text-slate-400">
                        {person.sampleCount} samples •{' '}
                        {new Date(person.updatedAt).toLocaleDateString()} •{' '}
                        {person.modelVersion}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(person.id);
                          setEditingName(person.name);
                        }}
                        aria-label={`Rename ${person.name}`}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-500 bg-slate-800 px-3 py-1.5 text-sm font-bold text-white hover:border-yellow-400"
                      >
                        <Edit3 className="h-4 w-4" aria-hidden="true" />
                        <span>Rename</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onStartRegistration(person)}
                        aria-label={`Re-register ${person.name}`}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-sky-400/70 bg-sky-950 px-3 py-1.5 text-sm font-bold text-sky-100 hover:bg-sky-900"
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                        <span>Re-register</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeletePerson(person.id, person.name)}
                        aria-label={`Delete ${person.name}`}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-400/70 bg-rose-950 px-3 py-1.5 text-sm font-bold text-rose-100 hover:bg-rose-900"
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
                        if (!editingName.trim()) return;
                        onRenamePerson(person.id, editingName.trim());
                        setEditingId(null);
                      }}
                      className="mt-3 flex flex-wrap gap-2"
                    >
                      <label
                        htmlFor={`rename-input-${person.id}`}
                        className="visually-hidden"
                      >
                        New name for {person.name}
                      </label>
                      <input
                        id={`rename-input-${person.id}`}
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        className="flex-1 rounded-lg border-2 border-slate-500 bg-slate-900 px-3 py-2 text-base text-white"
                      />
                      <button
                        type="submit"
                        className="min-h-11 rounded-lg bg-yellow-400 px-4 py-2 text-sm font-extrabold text-slate-950"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-11 rounded-lg border border-slate-500 bg-slate-800 px-3 py-2 text-sm font-bold text-slate-200"
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-950/80 p-3 text-xs text-slate-300">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
        <p>
          <strong>On-Device Privacy &amp; Encryption:</strong> Facial embeddings
          stay exclusively in your browser&apos;s IndexedDB encrypted with AES-GCM
          (256-bit non-extractable Web Crypto key). Raw images are never saved or
          uploaded for face recognition.
        </p>
      </div>
    </section>
  );
};
