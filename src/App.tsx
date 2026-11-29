import { useCallback, useEffect, useRef, useState } from 'react';
import { useRealtimePatient as useMockPatient } from './voice/mockPatient';
import { useRealtimePatient as useLivePatient } from './voice/useRealtimePatient';
import type { InputMode, LogEvent, Mood, Phase, TranscriptLine } from './voice/types';
import EntryScreen from './screens/EntryScreen';
import EntranceScreen, { type SignIn } from './entrance/EntranceScreen';
import { followUpMood, followUpNote, lastVisit, rememberVisit } from './encounter/visitMemory';
import InterviewScreen from './screens/InterviewScreen';
import ExamScreen from './screens/ExamScreen';
import PlanScreen from './screens/PlanScreen';
import DebriefScreen from './screens/DebriefScreen';
import NotesPanel, { NOTES_KEY, readSavedNotes } from './components/NotesPanel';
import { StatsScreen } from './stats/StatsScreen';
import { recordConsultation, recordTeacherActivity } from './stats/store';
import PatientPortrait from './components/PatientPortrait';
import { patientExpression } from './encounter/patientExpression';
import DialoguePanel from './components/DialoguePanel';
import FullscreenButton from './components/FullscreenButton';
import InterviewTimer from './components/InterviewTimer';
import { SceneDrawer, SceneShell } from './v9/SceneShell';
import ThemeToggle from './components/ThemeToggle';
import { useCasePatient } from './encounter/useCasePatient';
import { caseRequest, sessionPath, type CaseSummary, type DialogueHealth, type Session, type EncounterContext } from './encounter/api';
import { emptyPlan, type Plan } from './screens/PlanScreen';
import { planActions, planToText } from './plan/planExtras.js';
import InterviewControls from './components/InterviewControls';
import { getPatientAsset } from './patientAssets';
import { personas, type Persona } from './personas';
import TeacherDashboard from './teaching/TeacherDashboard';
import StudentReview from './teaching/StudentReview';
import TeachingSubmission from './teaching/TeachingSubmission';
import ResultsBrief from './results/ResultsBrief';
import { useAvatarSession } from './avatar/useAvatarSession';
import { latestTrustTurn } from './encounter/patientExpression';
import { INITIAL_TRUST } from '../shared/trust.js';
import './workflow.css';

const query = new URLSearchParams(location.search);
const engines = { local: useCasePatient, live: useLivePatient, mock: useMockPatient };
type Engine = keyof typeof engines;
const requested = query.get('engine') ?? import.meta.env.VITE_PATIENT_VOICE;
const explicit = requested === 'live' || requested === 'local' || requested === 'mock' ? requested : undefined;
const requestedPatient = query.get('patient');
const teacherPreview = Boolean(requestedPatient && query.get('teacherPreview') === '1');
/** A teacher's review sent to the student: ?review=<consultation id>. */
const studentReviewId = query.get('review');

const roleKey = 'avelios.sign-in.role';
const nameKey = 'avelios.sign-in.name';

export default function App() {
  const [signIn, setSignIn] = useState<SignIn | null>(() => {
    const role = query.get('role') ?? sessionStorage.getItem(roleKey);
    if (role !== 'student' && role !== 'teacher') return null;
    const defaultName = role === 'teacher' ? 'Teacher' : 'Student';
    return { role, name: query.has('role') ? defaultName : sessionStorage.getItem(nameKey) ?? defaultName };
  });
  const sampleReview = query.get('debrief') === 'fixture';
  useEffect(() => {
    if (!signIn) return;
    sessionStorage.setItem(roleKey, signIn.role);
    sessionStorage.setItem(nameKey, signIn.name);
  }, [signIn]);
  const onSignOut = () => {
    sessionStorage.removeItem(roleKey);
    sessionStorage.removeItem(nameKey);
    query.delete('role');
    if (query.get('debrief') === 'fixture') query.delete('debrief');
    if (teacherPreview) { location.href = '?engine=local'; return; }
    const url = new URL(location.href);
    url.search = query.toString();
    history.replaceState(history.state, '', url);
    setSignIn(null);
  };

  if (studentReviewId) return <StudentReview id={studentReviewId} onBack={() => { location.href = '?engine=local&role=student'; }} />;
  if (sampleReview) return <PatientApp sampleReview onSignOut={onSignOut} />;
  if (!signIn && !teacherPreview) return <EntranceScreen onSignIn={setSignIn} />;
  if (signIn?.role === 'teacher' && !teacherPreview) return <TeacherDashboard onExit={onSignOut} />;
  return <PatientApp studentName={signIn?.name} onSignOut={onSignOut} />;
}

type PatientAppProps = { sampleReview?: boolean; studentName?: string; onSignOut(): void };

function PatientApp(props: PatientAppProps) {
  const [engine, setEngine] = useState<Engine | undefined>(explicit ?? (props.sampleReview ? 'mock' : undefined));
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (explicit || props.sampleReview) return;
    const controller = new AbortController();
    fetch('/api/health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2500)]) })
      .then(async response => {
        if (!response.ok) throw new Error('Voice bridge unavailable');
        const health = await response.json();
        if (controller.signal.aborted) return;
        setEngine(health.liveVoiceConfigured ? 'live' : 'local');
        if (!health.liveVoiceConfigured) setNotice('Run npm run setup:voice to set up local voice.');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setEngine('local');
        setNotice('The voice service is unreachable.');
      });
    return () => controller.abort();
  }, [props.sampleReview]);
  if (!engine) return <main className="app-checking"><p role="status">Checking patient services…</p></main>;
  return <Consultation selectedEngine={engine} useVoice={engines[engine]} notice={notice} {...props} />;
}

function Consultation({ selectedEngine, useVoice, notice, sampleReview = false, studentName, onSignOut }: PatientAppProps & {
  selectedEngine: Engine;
  useVoice: typeof useCasePatient;
  notice: string;
}) {
  const useMock = selectedEngine === 'mock';
  const [showStats, setShowStats] = useState(false);
  const [finished, setFinished] = useState(false);
  const [peekPatient, setPeekPatient] = useState(false);
  // The bundled sample opens straight into Debrief, so it works without the case service.
  const [phase, setPhase] = useState<Phase>(() => sampleReview ? 'debrief' : 'interview');
  const scene = useRef<HTMLDivElement>(null);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [quoted, setQuoted] = useState('');
  const voice = useVoice();
  const trust = latestTrustTurn(voice.log)?.trustAfter ?? INITIAL_TRUST;
  const [persona, setPersona] = useState<Persona>(() => personas.find(item => item.id === query.get('patient')) ?? personas[0]);
  const [nextPersona, setNextPersona] = useState(persona);
  const checkDialogue = !useMock && !sampleReview;
  const [dialogueHealth, setDialogueHealth] = useState<DialogueHealth>();
  const [healthError, setHealthError] = useState(false);
  useEffect(() => {
    if (!checkDialogue) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const result = await fetch('/case-api/api/v1/dialogue-health', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
        });
        if (!result.ok) throw new Error('Case service unavailable');
        const health: DialogueHealth = await result.json();
        if (!controller.signal.aborted) { setDialogueHealth(health); setHealthError(false); }
      } catch {
        if (!controller.signal.aborted) setHealthError(true);
      }
    };
    void check();
    const timer = setInterval(check, 10000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [checkDialogue]);
  const [mood, setMoodState] = useState<Mood>(() => query.get('mood') === 'irritated' ? 'irritated' : 'calm');
  // The URL keeps the mood, so engine links and a reload start the same consultation.
  const setMood = (next: Mood) => {
    setMoodState(next);
    const params = new URLSearchParams(location.search);
    if (next === 'irritated') params.set('mood', next); else params.delete('mood');
    history.replaceState(null, '', `?${params}`);
  };
  const [companion, setCompanion] = useState(false);
  const companionName = useMock ? undefined : personas.find(item => item.id === nextPersona.id)?.companionName;
  const previousVisit = useMock || teacherPreview ? null : lastVisit(nextPersona.id);
  const followUp = previousVisit ? {
    mood: followUpMood(previousVisit), note: followUpNote(nextPersona.name.split(' ')[0], previousVisit),
  } : null;
  const [catalog, setCatalog] = useState<readonly Persona[]>(personas);
  const needsCatalog = Boolean(requestedPatient && !personas.some(item => item.id === requestedPatient));
  const [caseLinkStatus, setCaseLinkStatus] = useState(!useMock && needsCatalog ? 'Loading patient…' : '');
  const openedCaseLink = useRef(false);
  useEffect(() => {
    if (useMock) return;
    const controller = new AbortController();
    void caseRequest<CaseSummary[]>('/api/v1/cases').then(cases => {
      if (controller.signal.aborted) return;
      const listed = cases.map(item => ({
        ...personas.find(person => person.id === item.id),
        id: item.id, name: item.patient_name, asset: item.asset, detail: personas.find(person => person.id === item.id)?.detail ?? item.title,
      }));
      setCatalog(listed);
      if (requestedPatient && !openedCaseLink.current) {
        const linked = listed.find(item => item.id === requestedPatient);
        if (!linked) { setCaseLinkStatus('This patient case is unavailable.'); return; }
        setPersona(linked);
        setNextPersona(linked);
        setCaseLinkStatus('');
        openedCaseLink.current = true;
      }
    }, error => {
      if (!controller.signal.aborted && needsCatalog && !openedCaseLink.current) setCaseLinkStatus(error.message);
    });
    return () => controller.abort();
  }, [useMock, needsCatalog]);
  const [newConsultation, setNewConsultation] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [consultationPersonaId, setConsultationPersonaId] = useState<string>(persona.id);
  // A background tab is not looking at the patient, so its video session can close like a hidden Talk view.
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const update = () => setPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  // The video patient (AVATAR_PROVIDER): Live voice on a built-in patient only. Otherwise the 3D patient as always.
  const avatar = useAvatarSession({
    caseId: consultationPersonaId,
    available: selectedEngine === 'live' && !consultationPersonaId.startsWith('custom-'),
    // Connect alongside the consultation, so the video is ready for the patient's opening line.
    live: voice.status === 'live' || voice.status === 'connecting',
    visible: phase === 'interview' && pageVisible,
    activity: `${voice.transcript.length}:${voice.studentSpeaking}:${voice.patientSpeaking}`,
  });
  const [session, setSession] = useState<Session | null>(null);
  const source = session ? session.dialogue : dialogueHealth;
  const readiness = !healthError && dialogueHealth?.provider === source?.provider && dialogueHealth?.model === source?.model
    ? dialogueHealth?.status : undefined;
  const modelStatus = !checkDialogue ? undefined : source?.mode === 'authored' ? 'Authored dialogue enabled'
    : source?.mode === 'generated' ? `Dialogue model ${readiness === 'ready' ? 'ready' : readiness === 'unavailable' ? 'unavailable' : 'status unavailable'} · ${source.model} (${source.provider})`
      : healthError || session || dialogueHealth ? 'Dialogue model status unavailable' : 'Checking dialogue model…';
  // The exam needs the session's calibrated mesh. Talk always shows the current patient portrait.
  // Teacher-made patients are not in the built-in asset list, so they fall back to their own model.
  const examAsset = phase === 'exam' && session?.case.id === persona.id ? session.case.asset : undefined;
  const asset = getPatientAsset(persona.id, examAsset ?? persona.asset);
  const [reference, setReference] = useState<EncounterContext>({});
  const onReference = (next: EncounterContext) => {
    voice.setTurnContext?.(next);
    setReference(next);
  };
  const refreshOrdinal = useRef(0);
  const [sessionError, setSessionError] = useState('');
  const [plan, setPlan] = useState<Plan>(emptyPlan);
  const [referralLines, setReferralLines] = useState<string[]>([]);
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
    // Only the latest request may update the session, so a slow earlier response cannot roll it back.
    const ordinal = ++refreshOrdinal.current;
    const current = () => currentSessionId.current === id && ordinal === refreshOrdinal.current;
    void caseRequest<Session>(sessionPath(id, selectedEngine === 'live')).then(result => {
      if (current()) { setSession(result); setSessionError(''); }
    }).catch(e => { if (current()) setSessionError(e.message); });
  }, [encounterId, selectedEngine]);
  useEffect(() => { refreshSession(); }, [phase, voice.log.length, refreshSession]);
  const [notes, setNotes] = useState(() => teacherPreview ? '' : readSavedNotes());
  // Persist every notes change (including quick quotes added while the drawer is closed).
  const [notesSaved, setNotesSaved] = useState(true);
  useEffect(() => {
    if (teacherPreview) return;
    try { localStorage.setItem(NOTES_KEY, notes); setNotesSaved(true); } catch { setNotesSaved(false); }
  }, [notes]);
  const [chartEvents, setChartEvents] = useState<LogEvent[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const previousStatus = useRef(voice.status);
  useEffect(() => {
    if (voice.status === 'live' && previousStatus.current !== 'live') { setStartedAt(Date.now()); setEndedAt(null); }
    if (voice.status !== 'live' && previousStatus.current === 'live') setEndedAt(ended => ended ?? Date.now());
    previousStatus.current = voice.status;
  }, [voice.status]);
  // Keep local notes out of sendSystemEvent: note taking should not prompt a patient response.
  const onNotesChange = useCallback((value: string) => {
    setNotes(value);
    setChartEvents(events => [...events, { turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system', text: `Clinical notes updated:\n${value}`, t: Date.now() }]);
  }, [voice.latencies]);
  const quote = (item: TranscriptLine) => {
    onNotesChange(`${notes}${notes ? '\n\n' : ''}${item.speaker === 'patient' ? 'Patient' : item.speaker === 'companion' ? item.name ?? 'Companion' : 'Student'}: “${item.text}”`);
    setQuoted(item.id);
  };
  const engineHref = (engine: string, input?: InputMode) => {
    const params = new URLSearchParams(location.search);
    params.set('engine', engine);
    params.set('patient', (showEntry ? nextPersona : persona).id);
    if (input) params.set('input', input);
    else if (engine !== 'live') params.delete('input');
    return `?${params}`;
  };
  const showEntry = !sampleReview && (newConsultation || (voice.status !== 'live' && startedAt === null));
  const draftPatient = startedAt !== null && !finished ? catalog.find(item => item.id === consultationPersonaId) : undefined;
  const signOutButton = <button type="button" className="sign-out" onClick={() => {
    voice.disconnect();
    onSignOut();
  }}>Sign out</button>;
  const onStart = async () => {
    // Still inside the click: let the video patient's voice play once its stream arrives.
    avatar.unlock();
    const patient = showEntry ? nextPersona : persona;
    setPersona(patient);
    setConnectError('');
    setNewConsultation(false);
    setFinished(false);
    setDrawer(null);
    setPhase('interview');
    setQuoted('');
    if (startedAt !== null) setNotes('');
    onReference({});
    setConsultationPersonaId(patient.id);
    setPatientSessionId(undefined);
    setSession(null);
    setSessionError('');
    setPlan(emptyPlan);
    setReferralLines([]);
    setChartEvents([]);
    setStartedAt(null);
    setEndedAt(null);
    try {
      await voice.connect(patient.id, mood, companion && !useMock && personas.some(item => item.id === patient.id));
    }
    catch (error) { setConnectError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); }
  };
  const exportSession = () => {
    const log = [...voice.log, ...chartEvents].sort((a, b) => a.t - b.t);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ engine: selectedEngine, session, personaId: consultationPersonaId, patientSessionId, plan, planActions: planActions(plan.management, referralLines, consultationPersonaId), phase, notes, startedAt, endedAt, transcript: voice.transcript, latencies: voice.latencies, log }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'avelios-session.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  // The imaging result is back: the student goes back in to tell the patient (the results visit).
  const [resultsBusy, setResultsBusy] = useState(false);
  const startResults = async () => {
    const id = voice.patientSessionId;
    if (!id || resultsBusy) return;
    setResultsBusy(true);
    try {
      setSession(await caseRequest<Session>(`${sessionPath(id, selectedEngine === 'live')}/results`, {}));
      setSessionError('');
      changePhase('interview');
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'The result could not be loaded.');
    } finally {
      setResultsBusy(false);
    }
  };
  const changePhase = (next: Phase) => {
    setDrawer(null);
    setPeekPatient(false);
    setPhase(next);
  };
  const finishConsultation = () => {
    const finishedAt = Date.now();
    if (finished) return;
    if (teacherPreview) recordTeacherActivity();
    else recordConsultation({
      patientName: session?.case.patient_name ?? persona.name,
      caseTitle: session?.case.title ?? persona.detail ?? persona.name,
      finishedAt: new Date(finishedAt).toISOString(),
      durationSec: Math.max(0, Math.round((finishedAt - (startedAt ?? finishedAt)) / 1000)),
      mode: voice.mode,
    });
    voice.disconnect();
    setEndedAt(finishedAt);
    setFinished(true);
    setDrawer(null);
    setPhase('debrief');
  };
  const examSession = session?.session_id === voice.patientSessionId && persona.id === consultationPersonaId ? session : null;
  useEffect(() => {
    if (!finished || sampleReview || teacherPreview || !session || session.session_id !== encounterId || !startedAt) return;
    rememberVisit(consultationPersonaId, {
      trust, ended: Boolean(session.withdrawal), at: new Date().toISOString(),
      deductions: session.history.filter(turn => turn.communication_incident).length,
    });
  }, [finished, sampleReview, session, encounterId, startedAt, consultationPersonaId, trust]);
  const transcriptLabel = 'Transcript';
  const tools = <>
    {!sampleReview && draftPatient && <button type="button" onClick={() => {
      setDrawer(null);
      setNewConsultation(true);
    }}>View case handoff</button>}
    {phase === 'plan' && <button type="button" className="prescribe-peek" aria-pressed={peekPatient}
      onClick={() => setPeekPatient(value => !value)}>{peekPatient ? 'Show patient chart' : 'Show patient'}</button>}
    {phase === 'exam' && asset && <button type="button" aria-haspopup="dialog" onClick={() => setDrawer('Exam findings')}>
      <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12Z" /><circle cx="12" cy="9" r="2" /></svg>
      View exam findings <span className="exam-count">{examSession?.history.filter(turn => turn.kind === 'exam').length ?? 0}</span>
    </button>}
    {(phase === 'interview' || phase === 'exam' || phase === 'plan') && asset && ['Notes', transcriptLabel].map(name =>
      <button type="button" key={name} aria-haspopup="dialog" onClick={() => { setQuoted(''); setDrawer(name); }}>
        <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true">{name === 'Notes'
          ? <path d="M5 3h10l4 4v14H5zM15 3v5h4M8 12h8m-8 4h6" />
          : <path d="M3 4h18v13H9l-5 4v-4H3zM7 8h10M7 12h7" />}</svg>Open {name.toLowerCase()}
      </button>)}
    {finished && !teacherPreview && <button type="button" onClick={() => { setDrawer(null); setShowStats(true); }}>View my stats</button>}
    {phase === 'debrief' ? <>
      <button type="button" onClick={() => window.print()}>
        <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6M6 18H3v-8h18v8h-3M6 14h12v7H6z" /></svg>Print or save as PDF
      </button>
      <button type="button" onClick={exportSession}>
        <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-7 5-5 5 5M5 15v6h14v-6" /></svg>Export my session (JSON)
      </button>
    </> : <InterviewTimer startedAt={startedAt} endedAt={endedAt} />}
    <button type="button" aria-haspopup="dialog" onClick={() => setDrawer('Settings')}>Open settings</button>
    {signOutButton}
  </>;
  const settings = <div className="scene-settings">
    <nav className="settings-engines" aria-label="Session engine">
      {([['local', 'Case text'], ['live', 'Live voice'], ...(personas.some(item => item.id === persona.id) ? [['mock', 'Scripted preview']] : [])]).map(([value, label]) =>
        <a key={value} aria-current={selectedEngine === value ? 'page' : undefined} href={engineHref(value)}>{label}</a>)}
    </nav>
    <p>{notice ? `${notice} ` : ''}Changing mode starts a new session. Export first to keep your chart.</p>
    <ThemeToggle />
    <button className="secondary" onClick={exportSession}>Export session ↗</button>
    {phase === 'exam' && asset && <FullscreenButton target={scene} label="examination" />}
    {!showEntry && !showStats && phase === 'interview' && asset && <>
      <button type="button" className="secondary" onClick={() => changePhase('exam')}>View full body</button>
      <FullscreenButton target={scene} label="patient" />
    </>}
  </div>;
  const records = drawer === 'Notes' || drawer === transcriptLabel;
  const panel = drawer !== 'Exam findings' && <SceneDrawer open={drawer !== null} title={records ? 'Interview records' : 'Settings'} active={drawer ?? 'Settings'}
    tabs={records ? [
      { id: 'Notes', label: 'Notes', panel: <NotesPanel notes={notes} onNotesChange={onNotesChange} /> },
      { id: transcriptLabel, label: transcriptLabel, panel: <><DialoguePanel lines={voice.transcript} onQuote={quote} />
        {quoted && <small role="status">Quote added to notes</small>}</> },
    ] : [{ id: 'Settings', label: 'Settings', panel: settings }]}
    onActive={setDrawer} onClose={() => setDrawer(null)} />;

  if (caseLinkStatus) return <main className="app-checking"><p role="status">{caseLinkStatus}</p>{caseLinkStatus !== 'Loading patient…' && <a href="?engine=local">Back to patient picker</a>}</main>;
  return <>
    {showStats && <SceneShell phase="stats" showPhases={false} backdrop="blurred" onHome={onSignOut} drawer={panel}
      tools={<><button type="button" aria-haspopup="dialog" onClick={() => setDrawer('Settings')}>Open settings</button>{signOutButton}</>}>
      <StatsScreen studentName={studentName} onStartNext={() => {
        setDrawer(null);
        setNewConsultation(true);
        if (!draftPatient) setPhase('interview');
        setShowStats(false);
      }} />
    </SceneShell>}

    {showEntry && !showStats && <EntryScreen persona={nextPersona} personas={teacherPreview ? [nextPersona] : catalog} onPersona={next => {
      openedCaseLink.current = true;
      setNextPersona(next);
      setMood('calm');
      setCompanion(false);
    }} mood={mood} onMood={setMood} followUp={followUp}
      companionName={companionName} companion={companion} onCompanion={setCompanion} onHome={onSignOut} inputMode={voice.mode} modelStatus={nextPersona.id === persona.id ? modelStatus : undefined} preview={teacherPreview}
      engine={useMock ? 'mock' : selectedEngine === 'live' ? 'live' : 'local'} engineHref={engineHref} settings={settings}
      signOutButton={signOutButton} draftPatient={draftPatient} onContinue={() => {
        setNextPersona(persona);
        setNewConsultation(false);
      }} busy={voice.status === 'connecting'} error={connectError || (voice.status === 'error' ? voice.error || 'Unable to connect.' : undefined)}
      onBegin={onStart} onStats={() => { setDrawer(null); setShowStats(true); }} />}

    {((!showEntry && !showStats) || draftPatient) && <div ref={scene} hidden={showEntry || showStats}>
      <SceneShell phase={phase} {...((sampleReview || finished) ? { showPhases: false } : { onPhase: changePhase })}
        tools={tools} onHome={onSignOut} drawer={showStats ? null : panel} backdrop={phase === 'debrief' ? 'blurred' : 'clear'}>
        {voice.microphoneError && <div className="error-banner" role="alert">{voice.microphoneError}
          {voice.retryMicrophone && <button onClick={voice.retryMicrophone}>Retry microphone</button>}</div>}
        {voice.audioError && <div className="error-banner" role="alert">{voice.audioError}
          {voice.retryAudio && <button onClick={voice.retryAudio}>Retry audio</button>}</div>}
        {phase === 'exam' && voice.error && <div className="error-banner" role="alert">{voice.error}</div>}
        {sessionError && <div className="error-banner" role="alert">{sessionError}<button onClick={refreshSession}>Refresh session</button></div>}
        {asset ? (
          <>
            <div className="scene-talk-wrap" hidden={phase !== 'interview'}>
              {session?.visit === 'results' && session.results && session.session_id === voice.patientSessionId
                && <ResultsBrief report={session.results} patientName={session.case.patient_name} />}
              <InterviewScreen voice={voice} persona={persona} asset={asset} active={!showEntry && phase === 'interview'}
                modelStatus={modelStatus} avatar={avatar} settingsOpen={drawer === 'Settings'} quoted={quoted} notesSaved={notesSaved} onQuote={quote} onNew={() => { setConnectError(''); setNewConsultation(true); }} onRetry={onStart} />
            </div>
            <div hidden={phase !== 'exam'}>
              <ExamScreen key={`${persona.id}:${voice.patientSessionId ?? ''}:${examSession?.revision ?? ''}`}
                session={examSession} voice={voice} persona={persona}
                asset={asset} live={selectedEngine === 'live'} active={!showEntry && phase === 'exam'} mock={useMock} notes={notes}
                onNotesChange={value => { onNotesChange(value); setDrawer('Notes'); }} onRefresh={refreshSession} reference={reference} onReference={onReference}
                findingsOpen={drawer === 'Exam findings'} onFindingsOpenChange={open => setDrawer(open ? 'Exam findings' : null)}>
                {phase === 'exam' && voice.status === 'live' && <InterviewControls voice={voice} visible={drawer !== 'Settings'} />}
              </ExamScreen>
            </div>
          </>
        ) : (phase === 'interview' || phase === 'exam') && (
          <p role="alert">There is no 3D model assigned to this patient.</p>
        )}
        {!sampleReview && <div className="prescribe-layout" hidden={phase !== 'plan'}><PlanScreen
          key={encounterId ?? startedAt ?? 'preview'} session={session} plan={plan} referralLines={referralLines}
          onReferralLinesChange={setReferralLines} onChange={setPlan} onFinish={finishConsultation} peekPatient={peekPatient} voiceControlsVisible={!showEntry && phase === 'plan' && drawer === null}
          patient={!showEntry && phase === 'plan' && asset && <PatientPortrait asset={asset} name={persona.name}
            connected={voice.status === 'live'} speaking={voice.patientSpeaking} expression={patientExpression(voice.log)} />}
          caseId={session?.case.id ?? consultationPersonaId} patientName={session?.case.patient_name ?? catalog.find(p => p.id === consultationPersonaId)?.name}
          revealedFacts={voice.log.filter(e => e.speaker === 'patient' && (e.delivery === 'played' || e.delivery === 'text')).flatMap(e => e.factsRevealed ?? [])}
          onSpeakPlan={voice.status === 'live' && voice.patientSessionId
            ? voice.sendPlanReaction?.bind(voice, voice.patientSessionId) : undefined}
          onPlanExplained={(line, delivery) => setChartEvents(events => [...events, {
            t: Date.now(), turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system',
            text: `Plan explained (${delivery}): ${line}`,
          }])}
          voice={voice} live={selectedEngine === 'live'} onResults={startResults} resultsBusy={resultsBusy} /></div>}
        {phase === 'debrief' && <DebriefScreen log={voice.log} notes={notes} plan={planToText(plan)} personaId={consultationPersonaId}
          patientSessionId={patientSessionId} diagnosis={plan.differential} engine={selectedEngine} preview={sampleReview} startedAt={startedAt} endedAt={endedAt} completedPlanSections={Object.values(plan).filter(value => value.trim()).length} mock={useMock} />}
        {phase === 'debrief' && encounterId && !teacherPreview && !sampleReview && !useMock && <TeachingSubmission
          key={encounterId} sessionId={encounterId} notes={notes} plan={planToText(plan)} diagnosis={plan.differential} />}
      </SceneShell>
    </div>}
  </>;
}
