import { useState, type ReactNode } from 'react';
import { StreakBadge } from '../streak/StreakBadge';
import type { Persona } from '../personas';
import { SceneDrawer, SceneShell } from '../v9/SceneShell';
import './entry.css';

interface EntryScreenProps {
  persona: Persona;
  personas: readonly Persona[];
  onPersona(persona: Persona): void;
  engine: 'local' | 'live' | 'mock';
  busy: boolean;
  error?: string;
  onBegin(): void;
  onStats(): void;
  signOutButton: ReactNode;
  draftPatient?: Persona;
  onContinue(): void;
  settings: ReactNode;
  /** Link for another engine that keeps the current URL settings and selected patient. */
  engineHref(engine: 'local' | 'live'): string;
}

export default function EntryScreen({ persona, personas, onPersona, engine, busy, error, onBegin, onStats, settings, engineHref, signOutButton, draftPatient, onContinue }: EntryScreenProps) {
  const [drawer, setDrawer] = useState<'Patients' | 'Settings' | null>(null);
  const active = drawer ?? 'Settings';
  const patients = <fieldset role="radiogroup" aria-labelledby="patient-list-title" className="entry-patients" disabled={busy}>
    <legend id="patient-list-title">Patients</legend>
    {personas.map(item => <label key={item.id}>
      <input type="radio" name="patient" value={item.id} checked={item.id === persona.id} onChange={() => onPersona(item)} />
      {item.name} · {item.age}
    </label>)}
  </fieldset>;

  return <SceneShell phase="interview" showPhases={false} backdrop="blurred"
    tools={<>
      <button type="button" disabled={busy} onClick={onStats}>View my stats</button>
      <button type="button" aria-haspopup="dialog" onClick={() => setDrawer('Settings')}>
        <svg aria-hidden="true" className="scene-tool-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" /></svg>Open settings
      </button>
      {signOutButton}
    </>}
    drawer={<SceneDrawer open={drawer !== null} active={active} title={active} tabs={[{
      id: active, label: active, panel: active === 'Patients' ? patients : settings,
    }]} onActive={() => setDrawer(active)} onClose={() => setDrawer(null)} />}>
    <div className="entry-layout">
      <section className="entry-card" aria-labelledby="entry-name">
        <h1 id="entry-name">{persona.name}, {persona.age}</h1>
        <h2>{persona.detail[0].toUpperCase() + persona.detail.slice(1)}</h2>
        <p>Take a focused history, examine the wrist and prescribe. Your stats update when you finish.</p>
        <span className="t-label">About 10 minutes</span>
        <div data-slot="streak"><StreakBadge role="student" /></div>
        {error && <p className="entry-error" role="alert">{error}</p>}
        {draftPatient && <div className="entry-draft">
          <p>Unfinished consultation</p>
          <button type="button" className="entry-begin" onClick={onContinue} disabled={busy}>
            Continue consultation with {draftPatient.name}
          </button>
        </div>}
        <div className="entry-actions">
          <nav className="entry-modes" aria-label="Consultation mode">
            <a href={engineHref('live')} aria-current={engine === 'live' ? 'page' : undefined}>
              <svg aria-hidden="true" className="scene-tool-icon" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" /></svg>Voice
            </a>
            <a href={engineHref('local')} aria-current={engine === 'local' ? 'page' : undefined}>
              <svg aria-hidden="true" className="scene-tool-icon" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M6 9h1m3 0h1m3 0h1m3 0h1M7 14h10" /></svg>Text
            </a>
          </nav>
          <button className={draftPatient ? 'entry-choose' : 'entry-begin'} type="button" onClick={onBegin} disabled={busy}>
            {busy ? 'Connecting…' : error ? 'Retry connection' : draftPatient ? 'Start new consultation' : 'Begin consultation'}
          </button>
        </div>
        {engine === 'live' && <p>Voice: your browser will ask for microphone access when you begin. You can switch to text any time.</p>}
      </section>
      <button type="button" className="entry-choose" aria-haspopup="dialog" disabled={busy} onClick={() => setDrawer('Patients')}>
        Choose another patient <span aria-hidden="true">→</span>
      </button>
    </div>
  </SceneShell>;
}
