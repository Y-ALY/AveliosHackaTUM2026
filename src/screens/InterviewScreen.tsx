import { useRef, useState } from 'react';
import FullscreenButton from '../components/FullscreenButton';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { livePersonas, personas as mockPersonas, type Expression } from '../personas';
import NotesPanel from '../components/NotesPanel';
import DialoguePanel from '../components/DialoguePanel';
import PatientPortrait from '../components/PatientPortrait';
import InterviewControls from '../components/InterviewControls';
import InterviewTimer from '../components/InterviewTimer';
import LatencyBadge from '../components/LatencyBadge';
import PatientModel from '../components/PatientModel';
import type { Session } from '../encounter/api';
export interface InterviewScreenProps { voice: PatientVoice; session?: Session | null; mock: boolean; notes: string; onNotesChange: (notes: string) => void; onStart: (personaId: string) => void; startedAt: number | null; endedAt: number | null; expression?: Expression }
export default function InterviewScreen({ voice, session, mock, notes, onNotesChange, onStart, startedAt, endedAt, expression = 'neutral' }: InterviewScreenProps) {
  const personas = mock ? mockPersonas : livePersonas;
  const [personaId, setPersonaId] = useState(personas[0].id);
  const patientPanel = useRef<HTMLElement>(null);
  const [connectError, setConnectError] = useState('');
  const persona = personas.find(p => p.id === personaId)!;
  const connect = async () => { setConnectError(''); onStart(personaId); try { await voice.connect(personaId); } catch (error) { setConnectError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); } };
  const quote = (line: TranscriptLine) => onNotesChange(`${notes}${notes ? '\n\n' : ''}${line.speaker === 'patient' ? 'Patient' : 'Student'}: “${line.text}”`);
  return <div className="interview-screen">
    <div className="station-heading"><div><span className="eyebrow">CONSULTATION ROOM / 01</span><h1>Meet your patient.</h1><p>Listen with curiosity. Build a picture of the person behind the symptoms.</p></div><InterviewTimer startedAt={startedAt} endedAt={endedAt} /></div>
    {(voice.error || connectError || voice.status === 'error') && <div className="error-banner" role="alert"><span>{voice.error || connectError || 'The connection was interrupted.'}</span><button onClick={() => void connect()} disabled={voice.status === 'connecting'}>Retry</button></div>}
    <div className="interview-grid">
      <NotesPanel notes={notes} onNotesChange={onNotesChange} />
      <section ref={patientPanel} className="patient-panel" aria-label="Virtual patient">
        <div className="patient-heading"><span className="eyebrow">YOUR PATIENT</span><h2>{persona.name}</h2><p>{persona.age} years · {persona.detail}</p></div>
        {session && voice.status === 'live' ? <PatientModel asset={session.case.asset} /> : <PatientPortrait personaId={personaId} name={persona.name} showIllustration={mock} connected={voice.status === 'live'} speaking={voice.patientSpeaking} expression={expression} />}
        {voice.status !== 'live' && <div className="start-card"><label htmlFor="persona">Choose a patient</label><select id="persona" value={personaId} disabled={voice.status === 'connecting'} onChange={e => setPersonaId(e.target.value)}>{personas.map(p => <option key={p.id} value={p.id}>{p.name} · {p.age} years</option>)}</select><button className="primary" disabled={voice.status === 'connecting'} onClick={() => void connect()}>{voice.status === 'connecting' ? 'Connecting…' : 'Start interview →'}</button></div>}
        <LatencyBadge latencies={voice.latencies} />
        <div className="panel-footer section-footer patient-footer"><FullscreenButton target={patientPanel} label="patient" /></div>
      </section>
      <DialoguePanel lines={voice.transcript} onQuote={quote} />
    </div>
    <InterviewControls voice={voice} />
  </div>;
}
