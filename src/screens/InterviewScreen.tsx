import { useRef, useState } from 'react';
import FullscreenButton from '../components/FullscreenButton';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { personas, type Persona } from '../personas';
import type { PatientAsset } from '../patientAssets';
import NotesPanel from '../components/NotesPanel';
import DialoguePanel from '../components/DialoguePanel';
import PatientPortrait from '../components/PatientPortrait';
import InterviewControls from '../components/InterviewControls';
import InterviewTimer from '../components/InterviewTimer';
import LatencyBadge from '../components/LatencyBadge';
interface InterviewScreenProps {
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  active: boolean;
  onPersonaChange: (persona: Persona) => void;
  onStart: () => void;
  onShowBody: () => void;
  notes: string;
  onNotesChange: (notes: string) => void;
  startedAt: number | null;
  endedAt: number | null;
}

export default function InterviewScreen({
  voice, persona, asset, active, onPersonaChange, onStart, onShowBody, notes, onNotesChange, startedAt, endedAt,
}: InterviewScreenProps) {
  const patientPanel = useRef<HTMLElement>(null);
  const [connectError, setConnectError] = useState('');
  const connect = async () => { setConnectError(''); onStart(); try { await voice.connect(persona.id); } catch (error) { setConnectError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); } };
  const quote = (line: TranscriptLine) => onNotesChange(`${notes}${notes ? '\n\n' : ''}${line.speaker === 'patient' ? 'Patient' : 'Student'}: “${line.text}”`);
  return <div className="interview-screen">
    <div className="station-heading"><div><span className="eyebrow">CONSULTATION ROOM / 01</span><h1>Meet your patient.</h1><p>Listen with curiosity. Build a picture of the person behind the symptoms.</p></div><InterviewTimer startedAt={startedAt} endedAt={endedAt} /></div>
    {(voice.status !== 'live' && (voice.error || connectError || voice.status === 'error')) && <div className="error-banner" role="alert"><span>{voice.error || connectError || 'The connection was interrupted.'}</span><button onClick={() => void connect()} disabled={voice.status === 'connecting'}>Retry</button>{voice.retryMicrophone && <a href="?engine=local">Use Case text</a>}</div>}
    <div className="interview-grid">
      <NotesPanel notes={notes} onNotesChange={onNotesChange} />
      <section ref={patientPanel} className="patient-panel" aria-label="Virtual patient">
        <div className="patient-heading"><span className="eyebrow">YOUR PATIENT</span><h2>{persona.name}</h2><p>{persona.age} years · {persona.detail}</p></div>
        {active && (
          <PatientPortrait asset={asset} name={persona.name} connected={voice.status === 'live'} speaking={voice.patientSpeaking} listening={voice.mode === 'voice' && Boolean(voice.microphoneReady)} />
        )}
        <button className="secondary show-body" type="button" onClick={onShowBody}>View full body</button>
        {voice.status !== 'live' && (
          <div className="start-card">
            <label htmlFor="persona">Choose a patient</label>
            <select id="persona" value={persona.id} disabled={voice.status === 'connecting'} onChange={event => {
              const selected = personas.find(item => item.id === event.target.value);
              if (selected) onPersonaChange(selected);
            }}>
              {personas.map(item => <option key={item.id} value={item.id}>{item.name} · {item.age} years</option>)}
            </select>
            <button className="primary" disabled={voice.status === 'connecting'} onClick={() => void connect()}>
              {voice.status === 'connecting' ? 'Connecting…' : 'Start interview →'}
            </button>
          </div>
        )}
        {!voice.isPreview && voice.latencies.length > 0 && <LatencyBadge latencies={voice.latencies} live={Boolean(voice.retryMicrophone)} />}
        <div className="panel-footer section-footer patient-footer"><FullscreenButton target={patientPanel} label="patient" /></div>
      </section>
      <DialoguePanel lines={voice.transcript} onQuote={quote} />
    </div>
    <InterviewControls voice={voice} visible={active} />
  </div>;
}
