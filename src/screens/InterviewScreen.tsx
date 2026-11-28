import { useEffect, useRef, useState, type ReactNode } from 'react';
import FullscreenButton from '../components/FullscreenButton';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { personas, type Persona } from '../personas';
import type { PatientAsset } from '../patientAssets';
import NotesPanel from '../components/NotesPanel';
import DialoguePanel from '../components/DialoguePanel';
import PatientPortrait from '../components/PatientPortrait';
import { patientExpression } from '../encounter/patientExpression';
import InterviewControls from '../components/InterviewControls';
import InterviewTimer from '../components/InterviewTimer';
import LatencyBadge from '../components/LatencyBadge';
import './talk.css';

interface InterviewScreenProps {
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  active: boolean;
  navigation: ReactNode;
  sessionOptions: ReactNode;
  onPersonaChange: (persona: Persona) => void;
  onStart: () => void;
  onShowBody: () => void;
  notes: string;
  onNotesChange: (notes: string) => void;
  startedAt: number | null;
  endedAt: number | null;
}

export default function InterviewScreen({
  voice, persona, asset, active, navigation, sessionOptions, onPersonaChange, onStart, onShowBody,
  notes, onNotesChange, startedAt, endedAt,
}: InterviewScreenProps) {
  const scene = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [drawer, setDrawer] = useState<'Notes' | 'Log' | 'Session' | null>(null);
  const [connectError, setConnectError] = useState('');
  const [quoted, setQuoted] = useState('');
  const live = voice.status === 'live';
  const line = voice.transcript.filter(item => item.speaker === 'patient').at(-1);

  useEffect(() => {
    if (active && drawer) dialog.current?.show();
    else dialog.current?.close();
  }, [active, drawer]);

  const connect = async () => {
    setConnectError('');
    setQuoted('');
    onStart();
    try { await voice.connect(persona.id); }
    catch (error) { setConnectError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); }
  };
  const quote = (item: TranscriptLine) => {
    onNotesChange(`${notes}${notes ? '\n\n' : ''}${item.speaker === 'patient' ? 'Patient' : 'Student'}: “${item.text}”`);
    setQuoted(item.id);
  };

  return <section className="talk-scene" ref={scene} aria-label="Interview with your patient">
    {active && <PatientPortrait asset={asset} name={persona.name} connected={live} speaking={voice.patientSpeaking}
      expression={live ? patientExpression(voice.log) : 'neutral'} />}
    <header className="scene-bar">
      {navigation}
      <div className="scene-tools">
        {(['Notes', 'Log'] as const).map(name =>
          <button type="button" key={name} aria-haspopup="dialog" onClick={() => { setQuoted(''); setDrawer(name); }}>
            <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true">{name === 'Notes'
              ? <><path d="M5 3h10l4 4v14H5zM15 3v5h4M8 12h8m-8 4h6" /></>
              : <path d="M3 4h18v13H9l-5 4v-4H3zM7 8h10M7 12h7" />}</svg>{name}
          </button>)}
        <InterviewTimer startedAt={startedAt} endedAt={endedAt} />
        <button type="button" aria-label="Session settings" title="Session settings" aria-haspopup="dialog" onClick={() => setDrawer('Session')}>•••</button>
      </div>
    </header>

    <div className="scene-dialogue">
      <div className="scene-corner"><LatencyBadge latencies={voice.latencies} /></div>
      <div className="scene-card">
        <div className="scene-nametag"><h1>{persona.name}</h1><span>{persona.age} · {persona.detail}</span></div>
        {(voice.error || connectError || voice.status === 'error') && <div className="error-banner" role="alert">
          <span>{voice.error || connectError || 'The connection was interrupted.'}</span>
          <button type="button" onClick={() => void connect()} disabled={voice.status === 'connecting'}>Retry</button>
        </div>}
        <div className="scene-turn">
          {live ? <div className="scene-line" aria-live="polite" aria-busy={Boolean(line && !line.final)}>
            {line?.text ? <button type="button" className="transcript-line patient current-utterance" title="Add this quote to clinical notes"
              onClick={() => quote(line)}>{line.text}</button> : <p>Waiting for {persona.name.split(' ')[0]}…</p>}
          </div> : <div className="scene-start">
            <label htmlFor="persona">Choose a patient</label>
            <select id="persona" value={persona.id} disabled={voice.status === 'connecting'} onChange={event => {
              const selected = personas.find(item => item.id === event.target.value);
              if (selected) onPersonaChange(selected);
            }}>{personas.map(item => <option key={item.id} value={item.id}>{item.name} · {item.age}</option>)}</select>
            <button type="button" className="primary" disabled={voice.status === 'connecting'} onClick={() => void connect()}>
              {voice.status === 'connecting' ? 'Connecting…' : 'Start interview'}
            </button>
          </div>}
          <InterviewControls voice={voice} visible={active && drawer !== 'Session'} />
        </div>
        {quoted && quoted === line?.id && <small className="scene-quote-status" role="status">Added to notes</small>}
      </div>
    </div>

    <dialog ref={dialog} closedby={drawer === 'Session' ? 'any' : 'closerequest'} className="scene-drawer"
      aria-label={drawer ?? undefined} onClose={() => setDrawer(null)}>
      <div className="drawer-head">{drawer === 'Session' ? <h2>Session</h2> :
        <div className="drawer-tabs" role="tablist" aria-label="Interview records">
          {(['Notes', 'Log'] as const).map(name => <button key={name} id={`talk-tab-${name}`} role="tab" type="button"
            aria-controls={`talk-panel-${name}`} aria-selected={drawer === name} tabIndex={drawer === name ? 0 : -1}
            onClick={() => setDrawer(name)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'Notes' : event.key === 'End' ? 'Log' : name === 'Log' ? 'Notes' : 'Log';
              setDrawer(next);
              document.getElementById(`talk-tab-${next}`)?.focus();
            }}>{name}</button>)}
        </div>}<button type="button" className="secondary"
        onClick={() => dialog.current?.close()} aria-label={`Close ${drawer ?? 'panel'}`}>Close</button></div>
      <div role="tabpanel" id="talk-panel-Notes" aria-labelledby="talk-tab-Notes" hidden={drawer !== 'Notes'}>
        {drawer === 'Notes' && <NotesPanel notes={notes} onNotesChange={onNotesChange} />}
      </div>
      <div role="tabpanel" id="talk-panel-Log" aria-labelledby="talk-tab-Log" hidden={drawer !== 'Log'}>
        {drawer === 'Log' && <><DialoguePanel lines={voice.transcript} onQuote={quote} />
          {quoted && <small role="status">Quote added to notes</small>}</>}
      </div>
      <div className="scene-settings" hidden={drawer !== 'Session'}>
        {sessionOptions}
        <button type="button" className="secondary" onClick={() => { dialog.current?.close(); onShowBody(); }}>View full body</button>
        <FullscreenButton target={scene} label="patient" />
      </div>
    </dialog>
  </section>;
}
