import type { ReactNode } from 'react';
import { StreakBadge } from '../streak/StreakBadge';
import type { Persona } from '../personas';
import type { InputMode, Mood } from '../voice/types';
import patientLines from '../../shared/patient-lines.json';
import { SceneDrawer, SceneShell, SceneTool } from '../v9/SceneShell';
import { MyReviews } from '../teaching/StudentReview';
import ThemeToggle from '../components/ThemeToggle';
import './entry.css';

interface EntryScreenProps {
  persona: Persona;
  appointments: readonly number[];
  onRestartQueue?: () => void;
  engine: 'local' | 'live' | 'mock';
  inputMode: InputMode;
  busy: boolean;
  modelStatus?: string;
  error?: string;
  onBegin(): void;
  preview?: boolean;
  onStats(): void;
  reviewsOpen: boolean;
  onReviews(): void;
  onReviewsBack(): void;
  settingsOpen: boolean;
  onSettings(open: boolean): void;
  signOutButton: ReactNode;
  draftPatient?: Persona;
  onContinue(): void;
  onHome(): void;
  settings: ReactNode;
  engineHref(engine: 'local' | 'live', input?: InputMode): string;
  mood: Mood;
  onMood(mood: Mood): void;
  followUp?: { mood: Extract<Mood, 'returning' | 'wary'>; note: string } | null;
  companionName?: string | null;
  companion?: boolean;
  onCompanion?(companion: boolean): void;
}

const LINES = patientLines as unknown as Record<string, Record<string, string[]> | undefined>;
export const moodBrief = (personaId: string) => LINES[`${personaId}:irritated`]?.brief?.[0];

// Other server errors can mention the selected case.
const waitingRoomErrors = new Set([
  'Case service unavailable',
  'The case service is not running. Restart npm run dev.',
  'The voice server is not running. Restart npm run dev.',
]);

export default function EntryScreen({
  persona, appointments, onRestartQueue, engine, inputMode, busy, modelStatus, mood, onMood,
  preview, error, onBegin, onStats, settings, engineHref, signOutButton, draftPatient, onContinue,
  onHome, followUp, companionName, companion = false, onCompanion, settingsOpen, onSettings, reviewsOpen, onReviews, onReviewsBack,
}: EntryScreenProps) {
  const brief = moodBrief(persona.id);
  const assigned = new URLSearchParams(location.search).has('patient');
  const practiceControls = <>
    {(brief || followUp) && <fieldset className="entry-options" role="radiogroup" disabled={busy}>
      <legend>How the patient arrives</legend>
      <label><input type="radio" name="arrival" checked={mood === 'calm'} onChange={() => onMood('calm')} />Calm</label>
      {brief && <label><input type="radio" name="arrival" checked={mood === 'irritated'} onChange={() => onMood('irritated')} />Kept waiting</label>}
      {followUp && <label><input type="radio" name="arrival" checked={mood === followUp.mood} onChange={() => onMood(followUp.mood)} />Follow-up visit</label>}
    </fieldset>}
    {preview && brief && mood === 'irritated' && <p className="entry-brief">{brief}</p>}
    {preview && followUp && mood === followUp.mood && <p className="entry-brief">{followUp.note}</p>}
    {companionName && onCompanion && <fieldset className="entry-options" role="radiogroup" disabled={busy}>
      <legend>Who comes in</legend>
      <label><input type="radio" name="company" checked={!companion} onChange={() => onCompanion(false)} />Alone</label>
      <label><input type="radio" name="company" checked={companion} onChange={() => onCompanion(true)} />{preview ? `With ${companionName}` : 'With companion'}</label>
    </fieldset>}
  </>;
  const canBegin = preview || appointments.length > 0 || Boolean(error);

  return <SceneShell phase="interview" showPhases={false} backdrop="blurred" onHome={onHome}
    tools={<>
      {!preview && <SceneTool label="View my stats" icon="M4 20h16M6 16v-4m6 4V5m6 11V9" disabled={busy} onClick={onStats}>Stats</SceneTool>}
      {!preview && <SceneTool label="My reviews" icon="M7 3h10l3 3v15H5V3zM9 10h7m-7 4h7" disabled={busy}
        onClick={onReviews}>Reviews</SceneTool>}
      {(!draftPatient || modelStatus) && <SceneTool className="session-tool" label="Open settings" aria-haspopup="dialog"
        icon="M9.5 3h5l.6 2.5 2 .9 2.2-.7 2.2 3.8-1.7 1.8v2l1.7 1.8-2.2 3.8-2.3-.7-1.9 1-.6 2.4h-5l-.6-2.4-1.9-1-2.3.7-2.2-3.8 1.7-1.8v-2L2.5 9.5l2.2-3.8 2.2.7 2-.9z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0"
        onClick={() => onSettings(true)}>Settings</SceneTool>}
      <ThemeToggle />
      {signOutButton}
    </>}
    drawer={<SceneDrawer open={settingsOpen} active="Settings" title="Settings" tabs={[{
      id: 'Settings', label: 'Settings', panel: <div className="entry-settings">
        {!draftPatient && settings}
        {assigned && !preview && !draftPatient && appointments.length > 0 && practiceControls}
        {modelStatus && <span className="t-label" role="status">{modelStatus}</span>}
      </div>,
    }]} onActive={() => onSettings(true)} onClose={() => onSettings(false)} />}>
    <div className="entry-layout">
      <section className="entry-card entry-station" aria-labelledby="entry-name">
        {reviewsOpen ? <>
          <h1 id="entry-name">My reviews</h1>
          <MyReviews />
          <button className="secondary" type="button" onClick={onReviewsBack}>
            {draftPatient ? 'Back to handoff' : 'Back to waiting room'}
          </button>
        </> : <>
          {draftPatient ? <>
            <div><p className="t-label">Unfinished consultation</p><h1 id="entry-name">{draftPatient.name}</h1></div>
            <button className="entry-begin" type="button" onClick={onContinue} disabled={busy}>
              Continue consultation with {draftPatient.name}
            </button>
          </> : <>
            {preview ? <>
              <div><p className="t-label">Teacher preview</p>
                <h1 id="entry-name">{persona.name}{persona.age ? `, ${persona.age}` : ''}</h1>
                {persona.detail && <h2>{persona.detail}</h2>}
              </div>
              <p>Take a focused history, examine the patient and prescribe. Review your report card when you finish.</p>
              <span className="t-label">About 10 minutes</span>
              {practiceControls}
            </> : <>
              <h1 id="entry-name">Waiting room</h1>
              {appointments.length > 0 ? <ol className="entry-appointments" role="list" aria-label="Appointments">
                {appointments.map((ticket, index) => <li key={ticket}>
                  <strong>Appointment {String(ticket).padStart(2, '0')}</strong>
                  <span>{index === 0 ? 'Up next' : 'Waiting'}</span>
                </li>)}
              </ol> : !error && <p role="status">No appointments remaining.</p>}
            </>}
            {error && <p className="entry-error" role="alert">
              {preview || waitingRoomErrors.has(error) ? error : 'Unable to connect to the consultation.'}
            </p>}
            {canBegin ? <>
              <div className="entry-actions">
                <nav className="entry-modes" aria-label="Consultation mode">
                  <a href={engineHref('live', 'voice')} aria-current={engine === 'live' && inputMode === 'voice' ? 'page' : undefined}>
                    <svg aria-hidden="true" className="scene-tool-icon" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" /></svg>Voice
                  </a>
                  <a href={engine === 'live' ? engineHref('live', 'text') : engineHref('local')}
                    aria-current={engine === 'local' || (engine === 'live' && inputMode === 'text') ? 'page' : undefined}>
                    <svg aria-hidden="true" className="scene-tool-icon" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M6 9h1m3 0h1m3 0h1m3 0h1M7 14h10" /></svg>Text
                  </a>
                </nav>
                <button className="entry-begin" type="button" onClick={onBegin} disabled={busy}>
                  {busy ? 'Connecting…' : error ? 'Retry connection' : preview ? 'Begin consultation' : 'Accept next patient'}
                </button>
              </div>
              {engine === 'live' && <span className="t-label">{inputMode === 'text' ? 'Type your questions. The patient replies aloud.'
                : 'Voice: your browser will ask for microphone access when you begin. You can switch to text any time.'}</span>}
            </> : onRestartQueue && <button className="entry-begin" type="button" onClick={onRestartQueue} disabled={busy}>Start new queue</button>}
          </>}
          {!preview && <div className="entry-streak" data-slot="streak"><StreakBadge /></div>}
        </>}
      </section>
    </div>
  </SceneShell>;
}
