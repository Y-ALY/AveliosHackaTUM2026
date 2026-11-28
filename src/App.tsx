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
import { caseRequest, sessionPath, type Session } from './encounter/api';
import { emptyPlan, type Plan } from './screens/PlanScreen';
import { planToText } from './plan/planExtras.js';
import InterviewControls from './components/InterviewControls';
import { getPatientAsset } from './patientAssets';
import { personas, type Persona } from './personas';
import './workflow.css';

const selectedEngine = new URLSearchParams(location.search).get('engine') ?? import.meta.env.VITE_PATIENT_VOICE ?? 'local';
const useMock = selectedEngine === 'mock';
const useRealtimePatient = useMock ? useMockPatient : selectedEngine === 'live' ? useLivePatient : useCasePatient;

export default function App() {
  const [phase, setPhase] = useState<Phase>('interview');
  const voice = useRealtimePatient();
  const [persona, setPersona] = useState<Persona>(personas[0]);
  const asset = getPatientAsset(persona.id);
  const [consultationPersonaId, setConsultationPersonaId] = useState<string>(persona.id);
  const [session, setSession] = useState<Session | null>(null);
  const [sessionError, setSessionError] = useState('');
  const [plan, setPlan] = useState<Plan>(emptyPlan);
  const [patientSessionId, setPatientSessionId] = useState<string>();
  useEffect(() => {
    if (voice.patientSessionId) setPatientSessionId(voice.patientSessionId);
  }, [voice.patientSessionId]);
  const encounterId = voice.patientSessionId ?? patientSessionId;
  const currentSessionId = useRef(encounterId);
  currentSessionId.current = encounterId;
  const refreshSession = useCallback(() => {
    const id = encounterId;
    if (!id) return;
    void caseRequest<Session>(sessionPath(id)).then(result => {
      if (currentSessionId.current === id) { setSession(previous => previous?.session_id === id && previous.history.length > result.history.length ? previous : result); setSessionError(''); }
    }).catch(e => { if (currentSessionId.current === id) setSessionError(e.message); });
  }, [encounterId]);
  useEffect(() => { refreshSession(); }, [phase, voice.log.length, refreshSession]);
  const [notes, setNotes] = useState(readSavedNotes);
  const [chartEvents, setChartEvents] = useState<LogEvent[]>([]);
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
    setChartEvents(events => [...events, { turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system', text: `Clinical notes updated:\n${value}`, t: Date.now() }]);
  }, [voice.latencies]);
  const onStart = () => {
    if (startedAt !== null) setNotes('');
    setConsultationPersonaId(persona.id);
    setPatientSessionId(undefined);
    setSession(null);
    setSessionError('');
    setPlan(emptyPlan);
    setChartEvents([]);
    setStartedAt(null);
    setEndedAt(null);
  };
  const exportSession = () => {
    const log = [...voice.log, ...chartEvents].sort((a, b) => a.t - b.t);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ engine: selectedEngine, session, personaId: consultationPersonaId, patientSessionId, plan, phase, notes, startedAt, endedAt, transcript: voice.transcript, latencies: voice.latencies, log }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'avelios-session.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const inTalk = phase === 'interview' && Boolean(asset);
  const navigation = <nav aria-label="Consultation phases">
    {([['interview', 'Talk'], ['exam', 'Examine'], ['plan', 'Plan'], ['debrief', 'Debrief']] as const).map(([item, label], i) =>
      <button key={item} aria-label={`0${i + 1} ${label}${item === 'interview' ? ' (Interview)' : ''}`}
        className={phase === item ? 'selected' : ''} aria-current={phase === item ? 'step' : undefined} onClick={() => setPhase(item)}>
        <span className="step-number">0{i + 1}</span>{label}
      </button>)}
  </nav>;
  const sessionActions = <div className="topbar-actions"><ThemeToggle /><button className="secondary export-button" onClick={exportSession}>Export session ↗</button></div>;
  const engineChoices = <>
    <div className="demo-banner">Training simulation <span>{useMock ? 'Scripted mock · no audio' : selectedEngine === 'live' ? 'Live voice' : 'Case text · no microphone required'}</span></div>
    <div className="engine-picker">{[['local', 'Case text'], ['live', 'Live voice'], ['mock', 'Mock fallback']].map(([value, label]) => <a key={value} aria-current={selectedEngine === value ? 'page' : undefined} href={`?engine=${value}`}>{label}</a>)}<small>Changing mode starts a new session. Export first to keep your plan.</small></div>
  </>;
  return <div className={`app-shell${inTalk ? ' talk-layout' : ''}`}>
    {!inTalk && <>
      <header className="topbar"><a className="brand" href="#" onClick={e => { e.preventDefault(); setPhase('interview'); }}><span className="brand-symbol">a</span><span>avelios<span className="brand-sub">VIRTUAL PATIENT</span></span></a>
        {navigation}{sessionActions}
      </header>
      {engineChoices}
    </>}
    <main>
      {sessionError && <div className="error-banner" role="alert">{sessionError}<button onClick={refreshSession}>Refresh session</button></div>}
      {asset ? (
        <>
          <div hidden={phase !== 'interview'}>
            <InterviewScreen voice={voice} persona={persona} asset={asset} active={phase === 'interview'}
              navigation={inTalk && navigation} sessionOptions={inTalk && <>{engineChoices}{sessionActions}</>}
              onPersonaChange={setPersona} onStart={onStart} onShowBody={() => setPhase('exam')} notes={notes}
              onNotesChange={onNotesChange} startedAt={startedAt} endedAt={endedAt} />
          </div>
          <div hidden={phase !== 'exam'}>
            <ExamScreen key={`${persona.id}:${voice.patientSessionId ?? ''}`}
              session={session?.session_id === voice.patientSessionId && persona.id === consultationPersonaId ? session : null} voice={voice} persona={persona}
              asset={asset} active={phase === 'exam'} mock={useMock} notes={notes} onNotesChange={onNotesChange}
              onRefresh={refreshSession} onBack={() => setPhase('interview')} />
            {phase === 'exam' && voice.status === 'live' && <InterviewControls voice={voice} />}
          </div>
        </>
      ) : (phase === 'interview' || phase === 'exam') && (
        <p role="alert">There is no 3D model assigned to this patient.</p>
      )}
      <div hidden={phase !== 'plan'}><PlanScreen key={encounterId ?? startedAt ?? 'preview'} plan={plan} onChange={setPlan} onDebrief={() => setPhase('debrief')}
        caseId={session?.case.id ?? consultationPersonaId} patientName={session?.case.patient_name ?? personas.find(p => p.id === consultationPersonaId)?.name}
        revealedFacts={voice.log.filter(e => e.speaker === 'patient' && (e.delivery === 'played' || e.delivery === 'text')).flatMap(e => e.factsRevealed ?? [])}
        onSpeakPlan={voice.status === 'live' && voice.patientSessionId
          ? voice.sendPlanReaction?.bind(voice, voice.patientSessionId) : undefined}
        onPlanExplained={(line, delivery) => setChartEvents(events => [...events, {
          t: Date.now(), turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system',
          text: `Plan explained (${delivery}): ${line}`,
        }])}
        voice={voice} live={selectedEngine === 'live'} /></div>
      {phase === 'debrief' && <DebriefScreen log={voice.log} notes={notes} plan={planToText(plan)} personaId={consultationPersonaId}
        patientSessionId={patientSessionId} diagnosis={plan.differential} engine={selectedEngine} onExport={exportSession} completedPlanSections={Object.values(plan).filter(value => value.trim()).length} mock={useMock} />}
    </main>
    {!inTalk && <div className="app-footer"><span>hackaTUM 2026 · Avelios challenge</span><span>A space to practise patient-centred care.</span></div>}
  </div>;
}
