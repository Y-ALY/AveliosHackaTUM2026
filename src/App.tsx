import { useCallback, useEffect, useRef, useState } from 'react';
import { useRealtimePatient as useMockPatient } from './voice/mockPatient';
import { useRealtimePatient as useLivePatient } from './voice/useRealtimePatient';
import type { LogEvent, Phase } from './voice/types';
import InterviewScreen from './screens/InterviewScreen';
import ExamScreen from './screens/ExamScreen';
import PlanScreen from './screens/PlanScreen';
import DebriefScreen from './screens/DebriefScreen';
import { readSavedNotes } from './components/NotesPanel';
import { getPatientAsset } from './patientAssets';
import { personas, type Persona } from './personas';

const useMock = import.meta.env.VITE_PATIENT_VOICE === 'mock';
const useRealtimePatient = useMock ? useMockPatient : useLivePatient;

export default function App() {
  const [phase, setPhase] = useState<Phase>('interview');
  const voice = useRealtimePatient();
  const [persona, setPersona] = useState<Persona>(personas[0]);
  const asset = getPatientAsset(persona.id);
  const [consultationPersonaId, setConsultationPersonaId] = useState<string>(persona.id);
  const [patientSessionId, setPatientSessionId] = useState<string>();
  const [plan, setPlan] = useState('');
  useEffect(() => {
    if (voice.patientSessionId) setPatientSessionId(voice.patientSessionId);
  }, [voice.patientSessionId]);
  const [notes, setNotes] = useState(readSavedNotes);
  const [noteEvents, setNoteEvents] = useState<LogEvent[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const previousStatus = useRef(voice.status);
  useEffect(() => {
    if (voice.status === 'live' && previousStatus.current !== 'live') { setStartedAt(Date.now()); setEndedAt(null); }
    if (voice.status !== 'live' && previousStatus.current === 'live') setEndedAt(Date.now());
    previousStatus.current = voice.status;
  }, [voice.status]);
  // Keep local notes out of sendSystemEvent: note taking should not prompt a patient response.
  const onNotesChange = useCallback((value: string) => {
    setNotes(value);
    setNoteEvents(events => [...events, { turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system', text: `Clinical notes updated:\n${value}`, t: Date.now() }]);
  }, [voice.latencies]);
  const onStart = () => {
    if (startedAt !== null) setNotes('');
    setConsultationPersonaId(persona.id);
    setPatientSessionId(undefined);
    setPlan('');
    setNoteEvents([]);
    setStartedAt(null);
    setEndedAt(null);
  };
  const exportSession = () => {
    const log = [...voice.log, ...noteEvents].sort((a, b) => a.t - b.t);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ phase, personaId: consultationPersonaId, patientSessionId, notes, plan, startedAt, endedAt, transcript: voice.transcript, latencies: voice.latencies, log }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'avelios-session.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="#" onClick={e => { e.preventDefault(); setPhase('interview'); }}><span className="brand-symbol">a</span><span>avelios<span className="brand-sub">VIRTUAL PATIENT</span></span></a>
      <nav aria-label="Consultation phases">{(['interview', 'exam', 'plan', 'debrief'] as const).map((item, i) => <button key={item} className={phase === item ? 'selected' : ''} aria-current={phase === item ? 'step' : undefined} onClick={() => setPhase(item)}><span className="step-number">0{i + 1}</span>{item[0].toUpperCase() + item.slice(1)}</button>)}</nav>
      <button className="secondary export-button" onClick={exportSession}>Export session ↗</button>
    </header>
    <div className="demo-banner">TRAINING SIMULATION <span>{'isMock' in useRealtimePatient ? 'Scripted mock · no microphone or audio · use Text to try additional turns' : 'Virtual patient · practise your clinical interview'}</span></div>
    <main>
      {asset ? (
        <>
          <div hidden={phase !== 'interview'}>
            <InterviewScreen voice={voice} persona={persona} asset={asset} active={phase === 'interview'}
              onPersonaChange={setPersona} onStart={onStart} onShowBody={() => setPhase('exam')} notes={notes}
              onNotesChange={onNotesChange} startedAt={startedAt} endedAt={endedAt} />
          </div>
          <div hidden={phase !== 'exam'}>
            <ExamScreen key={`${persona.id}:${voice.patientSessionId ?? ''}`} voice={voice} persona={persona}
              asset={asset} active={phase === 'exam'} mock={useMock} onBack={() => setPhase('interview')} />
          </div>
        </>
      ) : (phase === 'interview' || phase === 'exam') && (
        <p role="alert">There is no 3D model assigned to this patient.</p>
      )}
      {phase === 'plan' && <PlanScreen plan={plan} onChange={setPlan} onDebrief={() => setPhase('debrief')} />}
      {phase === 'debrief' && <DebriefScreen log={voice.log} notes={notes} plan={plan}
        personaId={consultationPersonaId} patientSessionId={patientSessionId} mock={useMock} />}
    </main>
    <div className="app-footer"><span>hackaTUM 2026 · Avelios challenge</span><span>A space to practise patient-centred care.</span></div>
  </div>;
}
