import { useCallback, useEffect, useRef, useState } from 'react';
import { useRealtimePatient as useMockPatient } from './voice/mockPatient';
import { useRealtimePatient as useLivePatient } from './voice/useRealtimePatient';
import type { LogEvent, Phase } from './voice/types';
import InterviewScreen from './screens/InterviewScreen';
import ExamScreen from './screens/ExamScreen';
import PlanScreen from './screens/PlanScreen';
import DebriefScreen from './screens/DebriefScreen';
import { readSavedNotes } from './components/NotesPanel';
import ThemeToggle from './components/ThemeToggle';
import { useCasePatient } from './encounter/useCasePatient';
import { caseRequest, sessionPath, type Session, type EncounterContext } from './encounter/api';
import { emptyPlan, type Plan } from './screens/PlanScreen';
import DialoguePanel from './components/DialoguePanel';
import InterviewControls from './components/InterviewControls';
import { getPatientAsset } from './patientAssets';
import { personas, type Persona } from './personas';
import './workflow.css';

const engines = { local: useCasePatient, live: useLivePatient, mock: useMockPatient };
type Engine = keyof typeof engines;
const requested = new URLSearchParams(location.search).get('engine') ?? import.meta.env.VITE_PATIENT_VOICE;
const explicit = requested === 'live' || requested === 'local' || requested === 'mock' ? requested : undefined;

export default function App() {
  const [engine, setEngine] = useState<Engine | undefined>(explicit);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (explicit) return;
    const controller = new AbortController();
    fetch('/api/health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2500)]) })
      .then(async response => {
        if (!response.ok) throw new Error('Voice bridge unavailable');
        const health = await response.json();
        if (controller.signal.aborted) return;
        setEngine(health.liveVoiceConfigured ? 'live' : 'local');
        if (!health.liveVoiceConfigured) setNotice('Live voice needs a Gemini or OpenAI API key on the server.');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setEngine('local');
        setNotice('The voice service is unreachable.');
      });
    return () => controller.abort();
  }, []);
  if (!engine) return <main><p role="status">Checking patient services…</p></main>;
  return <Consultation selectedEngine={engine} useVoice={engines[engine]} notice={notice} />;
}

function Consultation({ selectedEngine, useVoice, notice }: {
  selectedEngine: Engine;
  useVoice: typeof useCasePatient;
  notice: string;
}) {
  const useMock = selectedEngine === 'mock';
  const [phase, setPhase] = useState<Phase>('interview');
  const voice = useVoice();
  const [persona, setPersona] = useState<Persona>(personas[0]);
  const [consultationPersonaId, setConsultationPersonaId] = useState<string>(persona.id);
  const [session, setSession] = useState<Session | null>(null);
  const asset = getPatientAsset(persona.id, session?.case.id === persona.id ? session.case.asset : undefined);
  const [reference, setReference] = useState<EncounterContext>({});
  const onReference = (next: EncounterContext) => {
    voice.setTurnContext?.(next);
    setReference(next);
  };
  const refreshOrdinal = useRef(0);
  const [sessionError, setSessionError] = useState('');
  const [plan, setPlan] = useState<Plan>(emptyPlan);
  const currentSessionId = useRef(voice.patientSessionId);
  currentSessionId.current = voice.patientSessionId;
  const refreshSession = useCallback(() => {
    const id = voice.patientSessionId;
    if (!id) return;
    const ordinal = ++refreshOrdinal.current;
    const current = () => currentSessionId.current === id && ordinal === refreshOrdinal.current;
    void caseRequest<Session>(sessionPath(id)).then(result => {
      if (current()) { setSession(result); setSessionError(''); }
    }).catch(e => { if (current()) setSessionError(e.message); });
  }, [voice.patientSessionId]);
  useEffect(() => { setSession(null); setSessionError(''); }, [voice.patientSessionId]);
  useEffect(() => { refreshSession(); }, [phase, voice.log.length, refreshSession]);
  const [patientSessionId, setPatientSessionId] = useState<string>();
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
    onReference({});
    setConsultationPersonaId(persona.id);
    setPatientSessionId(undefined);
    setPlan(emptyPlan);
    setNoteEvents([]);
    setStartedAt(null);
    setEndedAt(null);
  };
  const exportSession = () => {
    const log = [...voice.log, ...noteEvents].sort((a, b) => a.t - b.t);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ engine: selectedEngine, session, personaId: consultationPersonaId, patientSessionId, plan, phase, notes, startedAt, endedAt, transcript: voice.transcript, latencies: voice.latencies, log }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'avelios-session.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const planText = Object.entries(plan).filter(([, value]) => value.trim()).map(([key, value]) => `${key}: ${value}`).join('\n\n');
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="#" onClick={e => { e.preventDefault(); setPhase('interview'); }}><span className="brand-symbol">a</span><span>avelios<span className="brand-sub">VIRTUAL PATIENT</span></span></a>
      <nav aria-label="Consultation phases">{(['interview', 'exam', 'plan', 'debrief'] as const).map((item, i) => <button key={item} className={phase === item ? 'selected' : ''} aria-current={phase === item ? 'step' : undefined} onClick={() => setPhase(item)}><span className="step-number">0{i + 1}</span>{item[0].toUpperCase() + item.slice(1)}</button>)}</nav>
      <div className="topbar-actions"><ThemeToggle /><button className="secondary export-button" onClick={exportSession}>Export session ↗</button></div>
    </header>
    <div className="demo-banner">TRAINING SIMULATION <span>{useMock ? 'Scripted preview · no microphone or audio' : selectedEngine === 'live' ? 'Live voice · shared case session' : 'Case text · real encounter backend · no audio'}</span></div>
    <div className="engine-picker"><span>Mode</span>{[['local', 'Case text'], ['live', 'Live voice'], ['mock', 'Scripted preview']].map(([value, label]) => <a key={value} aria-current={selectedEngine === value ? 'page' : undefined} href={`?engine=${value}`}>{label}</a>)}<small>{notice || "Changing mode starts a new session."}</small></div>
    <main>
      {voice.microphoneError && <div className="error-banner" role="alert">{voice.microphoneError}
        <button onClick={voice.retryMicrophone}>Retry microphone</button></div>}
      {voice.audioError && <div className="error-banner" role="alert">{voice.audioError}
        {voice.retryAudio && <button onClick={voice.retryAudio}>Retry audio</button>}</div>}
      {voice.error && voice.status === 'live' && <p className="error-banner" role="alert">{voice.error}</p>}
      {sessionError && <div className="error-banner" role="alert">{sessionError}<button onClick={refreshSession}>Refresh session</button></div>}
      {asset ? (
        <>
          <div hidden={phase !== 'interview'}>
            <InterviewScreen voice={voice} persona={persona} asset={asset} active={phase === 'interview'}
              onPersonaChange={next => { onReference({}); setPersona(next); }} onStart={onStart} onShowBody={() => setPhase('exam')} notes={notes}
              onNotesChange={onNotesChange} startedAt={startedAt} endedAt={endedAt} />
          </div>
          <div hidden={phase !== 'exam'}>
            <ExamScreen key={`${persona.id}:${voice.patientSessionId ?? ''}:${session?.revision ?? ''}`} session={session?.case.id === persona.id ? session : null} voice={voice} persona={persona}
              asset={asset} active={phase === 'exam'} mock={useMock} notes={notes} onNotesChange={onNotesChange}
              reference={reference} onReference={onReference} onRefresh={refreshSession} onBack={() => setPhase('interview')} />
            {phase === 'exam' && voice.status === 'live' && <>
              <InterviewControls voice={voice} />
              <div className="exam-conversation"><DialoguePanel lines={voice.transcript} onQuote={line =>
                onNotesChange(`${notes}${notes ? '\n' : ''}${line.speaker}: “${line.text}”`)} /></div>
            </>}
          </div>
        </>
      ) : (phase === 'interview' || phase === 'exam') && (
        <p role="alert">There is no 3D model assigned to this patient.</p>
      )}
      {phase === 'plan' && <PlanScreen plan={plan} onChange={setPlan} onDebrief={() => setPhase('debrief')}
        caseId={session?.case.id ?? consultationPersonaId} patientName={session?.case.patient_name ?? persona.name}
        voice={voice} live={selectedEngine === 'live' && voice.status === 'live'} />}
      {phase === 'debrief' && <DebriefScreen log={voice.log} notes={notes} plan={planText} personaId={consultationPersonaId}
        patientSessionId={patientSessionId} diagnosis={plan.differential} engine={selectedEngine} onExport={exportSession} completedPlanSections={Object.values(plan).filter(value => value.trim()).length} mock={useMock} />}
    </main>
    <div className="app-footer"><span>hackaTUM 2026 · Avelios challenge</span></div>
  </div>;
}
