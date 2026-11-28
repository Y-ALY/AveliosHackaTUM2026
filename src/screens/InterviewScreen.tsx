import { useState } from 'react';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { personas, type Persona } from '../personas';
import type { PatientAsset } from '../patientAssets';
import PatientPortrait from '../components/PatientPortrait';
import { patientExpression } from '../encounter/patientExpression';
import InterviewControls from '../components/InterviewControls';
import LatencyBadge from '../components/LatencyBadge';
import './talk.css';

interface InterviewScreenProps {
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  active: boolean;
  settingsOpen: boolean;
  quoted: string;
  onQuote(line: TranscriptLine): void;
  onPersonaChange: (persona: Persona) => void;
  onStart: () => void;
}

export default function InterviewScreen({
  voice, persona, asset, active, settingsOpen, quoted, onQuote, onPersonaChange, onStart,
}: InterviewScreenProps) {
  const [connectError, setConnectError] = useState('');
  const live = voice.status === 'live';
  const line = voice.transcript.filter(item => item.speaker === 'patient').at(-1);

  const connect = async () => {
    setConnectError('');
    onStart();
    try { await voice.connect(persona.id); }
    catch (error) { setConnectError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); }
  };
  return <section className="talk-scene" aria-label="Interview with your patient">
    {active && <PatientPortrait asset={asset} name={persona.name} connected={live} speaking={voice.patientSpeaking}
      expression={live ? patientExpression(voice.log) : 'neutral'} />}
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
              onClick={() => onQuote(line)}>{line.text}</button> : <p>Waiting for {persona.name.split(' ')[0]}…</p>}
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
          <InterviewControls voice={voice} visible={active && !settingsOpen} />
        </div>
        {quoted && quoted === line?.id && <small className="scene-quote-status" role="status">Added to notes</small>}
      </div>
    </div>
  </section>;
}
