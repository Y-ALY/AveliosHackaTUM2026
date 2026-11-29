import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRealtimePatient as useMockPatient } from './voice/mockPatient';
import { useRealtimePatient as useLivePatient } from './voice/useRealtimePatient';
import type { InputMode, LogEvent, Mood, Phase, TranscriptLine } from './voice/types';
import EntryScreen from './screens/EntryScreen';
import HeroScreen from './screens/HeroScreen';
import EntranceScreen, { type Role, type SignIn } from './entrance/EntranceScreen';
import { followUpMood, followUpNote, lastVisit, rememberVisit } from './encounter/visitMemory';
import { acceptAppointment, loadRound, newRound, waitingAppointments, type AppointmentRound } from './encounter/appointmentQueue';
import InterviewScreen from './screens/InterviewScreen';
import ExamScreen from './screens/ExamScreen';
import PlanScreen from './screens/PlanScreen';
import DebriefScreen from './screens/DebriefScreen';
import NotesPanel, { NOTES_KEY, readSavedNotes } from './components/NotesPanel';
import { StatsScreen } from './stats/StatsScreen';
import { recordConsultation } from './stats/store';
import PatientPortrait from './components/PatientPortrait';
import { patientExpression } from './encounter/patientExpression';
import DialoguePanel from './components/DialoguePanel';
import FullscreenButton from './components/FullscreenButton';
import InterviewTimer from './components/InterviewTimer';
import { SceneDrawer, SceneShell, SceneTool, type ActivePhase } from './v9/SceneShell';
import ThemeToggle from './components/ThemeToggle';
import { useCasePatient } from './encounter/useCasePatient';
import { caseRequest, sessionPath, type CaseSummary, type DialogueHealth, type Session, type EncounterContext } from './encounter/api';
import { emptyPlan, type Plan } from './screens/PlanScreen';
import { chartToText, planActions, planToText } from './plan/planExtras.js';
import InterviewControls from './components/InterviewControls';
import { getPatientAsset } from './patientAssets';
import { personas, type Persona } from './personas';
import TeacherDashboard from './teaching/TeacherDashboard';
import StudentReview from './teaching/StudentReview';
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
const isCueHome = () => location.hash === '#choose' || location.hash === '#hero';

export default function App() {
  const [atCueHome, setAtCueHome] = useState(isCueHome);
  const [preferredRole, setPreferredRole] = useState<Role>();
  const [signIn, setSignIn] = useState<SignIn | null>(() => {
    const role = query.get('role') ?? sessionStorage.getItem(roleKey);
    if (role !== 'student' && role !== 'teacher') return null;
    const defaultName = role === 'teacher' ? 'Teacher' : 'Student';
    return { role, name: sessionStorage.getItem(roleKey) === role ? sessionStorage.getItem(nameKey) ?? defaultName : defaultName };
  });
  const sampleReview = query.get('debrief') === 'fixture';
  useEffect(() => {
    const followHome = () => setAtCueHome(isCueHome());
    window.addEventListener('hashchange', followHome);
    return () => window.removeEventListener('hashchange', followHome);
  }, []);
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
    setPreferredRole(undefined);
  };

  const chooseMode = (role: Role) => {
    onSignOut();
    setPreferredRole(role);
    setAtCueHome(false);
  };

  if (atCueHome) return <HeroScreen onStudent={() => chooseMode('student')} onTeacher={() => chooseMode('teacher')} />;
  if (studentReviewId) return <StudentReview id={studentReviewId} onBack={() => { location.href = '?engine=local&role=student'; }} />;
  if (sampleReview) return <PatientApp sampleReview onSignOut={onSignOut} />;
  if (!signIn && !teacherPreview) return <EntranceScreen onSignIn={setSignIn} preferredRole={preferredRole} />;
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
  const [checkupOnly, setCheckupOnly] = useState(false);
  const [peekPatient, setPeekPatient] = useState(false);
  // The bundled sample opens straight into Debrief, so it works without the case service.
  const [phase, setPhase] = useState<Phase>(() => sampleReview ? 'debrief' : 'interview');
  const scene = useRef<HTMLDivElement>(null);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [quoted, setQuoted] = useState('');
  const voice = useVoice();
  const trust = latestTrustTurn(voice.log)?.trustAfter ?? INITIAL_TRUST;
  const [persona, setPersona] = useState<Persona>(personas[0]);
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
  const [companionChoice, setCompanionChoice] = useState<boolean>();
  const [catalog, setCatalog] = useState<readonly Persona[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const queueOwner = requestedPatient || sampleReview ? undefined : studentName ?? 'Student';
  const [round, setRound] = useState<AppointmentRound>([]);
  const pendingAppointment = useRef<string | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const open = (list: readonly Persona[]) => {
      setCatalog(list);
      if (queueOwner) setRound(loadRound(queueOwner, list.map(item => item.id)));
    };
    if (useMock || sampleReview) { open(personas); return; }
    void caseRequest<CaseSummary[]>('/api/v1/cases').then(cases => {
      if (controller.signal.aborted) return;
      open(cases.map(item => {
        const demo = personas.find(person => person.id === item.id);
        return { ...demo, id: item.id, name: item.patient_name, asset: item.asset, companion: item.companion, detail: demo?.detail ?? item.title };
      }));
    }, error => {
      if (controller.signal.aborted) return;
      setCatalogError(error.message);
      open(personas);
    });
    return () => controller.abort();
  }, [useMock, sampleReview, queueOwner]);
  const caseIds = catalog?.map(item => item.id) ?? [];
  // Without the full catalog, keep custom tickets in place until the case service is available.
  const waiting = waitingAppointments(round, useMock || catalogError ? undefined : caseIds);
  const nextPersona = catalog?.find(item => item.id === (requestedPatient ?? waiting[0]?.caseId));
  const companionFor = (patient?: Persona) => useMock || !patient ? undefined
    : patient.companion?.name ?? personas.find(item => item.id === patient.id)?.companionName;
  const companionName = companionFor(nextPersona);
  const companion = companionChoice ?? Boolean(nextPersona?.companion);
  const previousVisit = !nextPersona || useMock || teacherPreview ? null : lastVisit(nextPersona.id);
  const followUp = previousVisit && nextPersona ? {
    mood: followUpMood(previousVisit), note: followUpNote(nextPersona.name.split(' ')[0], previousVisit),
  } : null;
  const [newConsultation, setNewConsultation] = useState(false);
  const [connectError, setConnectError] = useState('');
  const consultationPersonaId = persona.id;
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
  const automaticExamReference = useRef(false);
  const onReference = (next: EncounterContext, automatic = false) => {
    automaticExamReference.current = automatic;
    setReference(next);
  };
  useLayoutEffect(() => {
    voice.setTurnContext?.(phase === 'plan' ? { phase: 'plan' } : reference);
  }, [phase, reference, voice.setTurnContext]);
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
    if (voice.status === 'live' && previousStatus.current !== 'live') {
      setStartedAt(Date.now());
      setEndedAt(null);
      if (queueOwner && pendingAppointment.current) {
        setRound(acceptAppointment(queueOwner, round, pendingAppointment.current));
        pendingAppointment.current = undefined;
      }
    }
    if (voice.status !== 'live' && previousStatus.current === 'live') setEndedAt(ended => ended ?? Date.now());
    previousStatus.current = voice.status;
  }, [voice.status, queueOwner, round]);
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
    if (!requestedPatient && draftPatient && !showEntry && !showStats) params.set('patient', persona.id);
    if (input) params.set('input', input);
    else if (engine !== 'live') params.delete('input');
    return `?${params}`;
  };
  const showEntry = !sampleReview && (newConsultation || (voice.status !== 'live' && startedAt === null));
  const draftPatient = startedAt !== null && !finished ? persona : undefined;
  const pinnedEngineCase = requestedPatient ?? draftPatient?.id;
  const canUseMock = !pinnedEngineCase || personas.some(item => item.id === pinnedEngineCase);
  const returnHome = () => {
    if (voice.status === 'connecting') return;
    if (sampleReview || teacherPreview || (requestedPatient && finished)) {
      const url = new URL(location.href);
      for (const key of ['debrief', 'patient', 'teacherPreview', 'mood']) url.searchParams.delete(key);
      location.assign(url);
      return;
    }
    setDrawer(null);
    setShowStats(false);
    setNewConsultation(true);
    if (!draftPatient) setPhase('interview');
  };
  const signOutButton = <SceneTool className="sign-out session-tool" label="Sign out" icon="M9 4H4v16h5m7-12 4 4-4 4m-8-4h12" onClick={() => {
    voice.disconnect();
    onSignOut();
  }} />;
  const onStart = async () => {
    // Still inside the click: let the video patient's voice play once its stream arrives.
    avatar.unlock();
    const patient = showEntry ? nextPersona : persona;
    if (!patient || voice.status === 'connecting' || (showEntry && draftPatient)) return;
    pendingAppointment.current = showEntry && queueOwner ? patient.id : undefined;
    setPersona(patient);
    setConnectError('');
    setNewConsultation(false);
    setFinished(false);
    setCheckupOnly(false);
    setDrawer(null);
    setPhase('interview');
    setQuoted('');
    if (startedAt !== null) setNotes('');
    onReference({});
    setPatientSessionId(undefined);
    setSession(null);
    setSessionError('');
    setPlan(emptyPlan);
    setReferralLines([]);
    setChartEvents([]);
    if (showEntry) setStartedAt(null);
    setEndedAt(null);
    try {
      await voice.connect(patient.id, mood, Boolean(companionFor(patient)) && (companionChoice ?? Boolean(patient.companion)));
      window.scrollTo(0, 0);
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
  const changePhase = (next: ActivePhase) => {
    setDrawer(null);
    setPeekPatient(false);
    if (selectedEngine === 'live' && voice.patientSessionId && next !== phase) {
      const path = sessionPath(voice.patientSessionId);
      if (next === 'exam') {
        void caseRequest(`${path}/prepare-exam`, {}).catch(() => {});
      } else if (phase === 'exam' && (next === 'interview' || next === 'plan')
          && (automaticExamReference.current || (!reference.exam_event_id && !reference.selection_id))) {
        if (automaticExamReference.current) onReference({});
        void caseRequest(`${path}/prepare-history`, {}).catch(() => {});
      }
    }
    setPhase(next);
  };
  const finishConsultation = (examOnly = false) => {
    const finishedAt = Date.now();
    if (finished) return;
    if (!teacherPreview) recordConsultation({
      patientName: session?.case.patient_name ?? persona.name,
      caseTitle: session?.case.title ?? persona.detail ?? persona.name,
      finishedAt: new Date(finishedAt).toISOString(),
      durationSec: Math.max(0, Math.round((finishedAt - (startedAt ?? finishedAt)) / 1000)),
      mode: voice.mode,
    });
    voice.disconnect();
    setEndedAt(finishedAt);
    setFinished(true);
    setCheckupOnly(examOnly);
    setDrawer(null);
    setPhase('debrief');
  };
  const examSession = session?.session_id === voice.patientSessionId && session?.case.id === persona.id ? session : null;
  useEffect(() => {
    if (!finished || sampleReview || teacherPreview || !session || session.session_id !== encounterId || !startedAt) return;
    rememberVisit(consultationPersonaId, {
      trust, ended: Boolean(session.withdrawal), at: new Date().toISOString(),
      deductions: session.history.filter(turn => turn.communication_incident).length,
    });
  }, [finished, sampleReview, session, encounterId, startedAt, consultationPersonaId, trust]);
  const transcriptLabel = 'Transcript';
  const examCount = examSession?.history.filter(turn => turn.kind === 'exam').length ?? 0;
  const tools = <>
    {!sampleReview && draftPatient && <SceneTool label="View case handoff" icon="M9 5H5v16h14V5h-4M9 3h6v4H9zM8 12h8m-8 4h5" onClick={() => {
      setDrawer(null);
      setNewConsultation(true);
    }}>Handoff</SceneTool>}
    {phase === 'plan' && <SceneTool className="prescribe-peek" label={peekPatient ? 'Show patient chart' : 'Show patient'}
      icon={peekPatient ? 'M5 4h14v16H5zM8 9h8m-8 5h5' : 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a8 8 0 0 1 16 0v2'}
      aria-pressed={peekPatient} onClick={() => setPeekPatient(value => !value)}>{peekPatient ? 'Chart' : 'Patient'}</SceneTool>}
    {phase === 'exam' && asset && <SceneTool label={`View exam findings ${examCount}`} icon="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12ZM10 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0"
      aria-haspopup="dialog" onClick={() => setDrawer('Exam findings')}>Findings <span className="exam-count">{examCount}</span>
    </SceneTool>}
    {(phase === 'interview' || phase === 'exam' || phase === 'plan') && asset && ['Notes', transcriptLabel].map(name =>
      <SceneTool key={name} className="record-tool" label={`Open ${name.toLowerCase()}`} aria-haspopup="dialog"
        icon={name === 'Notes' ? 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 5l3 3m-9 9-4 1 1-4L17 4a2.1 2.1 0 0 1 3 3z' : 'M3 4h18v13H9l-5 4v-4H3zM7 8h10M7 12h7'}
        onClick={() => { setQuoted(''); setDrawer(name); }}>{name}</SceneTool>)}
    {finished && !teacherPreview && <button type="button" onClick={() => { setDrawer(null); setShowStats(true); }}>View my stats</button>}
    {phase === 'debrief' && <>
      <button type="button" onClick={() => window.print()}>
        <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6M6 18H3v-8h18v8h-3M6 14h12v7H6z" /></svg>Print or save as PDF
      </button>
      <button type="button" onClick={exportSession}>
        <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-7 5-5 5 5M5 15v6h14v-6" /></svg>Export my session (JSON)
      </button>
    </>}
    <SceneTool className="session-tool" label="Open settings" icon="M9.5 3h5l.6 2.5 2 .9 2.2-.7 2.2 3.8-1.7 1.8v2l1.7 1.8-2.2 3.8-2.3-.7-1.9 1-.6 2.4h-5l-.6-2.4-1.9-1-2.3.7-2.2-3.8 1.7-1.8v-2L2.5 9.5l2.2-3.8 2.2.7 2-.9z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0"
      aria-haspopup="dialog" onClick={() => setDrawer('Settings')}>{phase === 'debrief' ? 'Open settings' : 'Settings'}</SceneTool>
    {signOutButton}
  </>;
  const settings = <div className="scene-settings">
    <nav className="settings-engines" aria-label="Session engine">
      {([['local', 'Case text'], ['live', 'Live voice'], ...(canUseMock ? [['mock', 'Scripted preview']] : [])]).map(([value, label]) =>
        <a key={value} aria-current={selectedEngine === value ? 'page' : undefined} href={engineHref(value)}>{label}</a>)}
    </nav>
    <p>{notice ? `${notice} ` : ''}Changing mode starts a new session. Export first to keep your chart.</p>
    <ThemeToggle />
    {(startedAt !== null || sampleReview) && <button className="secondary" onClick={exportSession}>Export session ↗</button>}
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

  if (!catalog) return <main className="app-checking"><p role="status">Loading appointments…</p></main>;
  if (showEntry && !draftPatient && !nextPersona && (requestedPatient || waiting.length > 0)) {
    return <main className="app-checking"><p role="status">{catalogError ? 'The appointment catalog is unavailable.' : 'This appointment is unavailable in this mode.'}</p>
      {catalogError && <button onClick={() => location.reload()}>Retry connection</button>}
      {useMock && <a href={engineHref('local')}>Open in Case text</a>}
      {requestedPatient && <a href="?engine=local">Back to waiting room</a>}</main>;
  }
  return <>
    {showStats && <SceneShell phase="stats" showPhases={false} backdrop="blurred" onHome={returnHome} drawer={panel}
      tools={<><button type="button" aria-haspopup="dialog" onClick={() => setDrawer('Settings')}>Open settings</button>{signOutButton}</>}>
      <StatsScreen studentName={studentName} onStartNext={returnHome} />
    </SceneShell>}

    {showEntry && !showStats && <EntryScreen persona={nextPersona ?? persona}
      appointments={requestedPatient ? [1] : waiting.map(ticket => ticket.number)}
      onRestartQueue={queueOwner ? () => {
        if (!draftPatient && !waiting.length) setRound(newRound(queueOwner, caseIds));
      } : undefined}
      mood={mood} onMood={setMood} followUp={followUp}
      companionName={companionName} companion={companion} onCompanion={setCompanionChoice} onHome={returnHome} inputMode={voice.mode} modelStatus={modelStatus} preview={teacherPreview}
      engine={useMock ? 'mock' : selectedEngine === 'live' ? 'live' : 'local'} engineHref={engineHref} settings={settings}
      signOutButton={signOutButton} draftPatient={draftPatient} onContinue={() => setNewConsultation(false)}
      busy={voice.status === 'connecting'} error={connectError || (voice.status === 'error' ? voice.error || 'Unable to connect.' : undefined)}
      onBegin={onStart} onStats={() => { setDrawer(null); setShowStats(true); }} />}

    {((!showEntry && !showStats) || draftPatient) && <div ref={scene} hidden={showEntry || showStats}>
      <SceneShell phase={phase} {...((sampleReview || finished) ? { showPhases: false } : { onPhase: changePhase })}
        timer={phase !== 'debrief' && <InterviewTimer startedAt={startedAt} endedAt={endedAt} />}
        tools={tools} onHome={returnHome} drawer={showStats ? null : panel} backdrop={phase === 'debrief' ? 'blurred' : 'clear'}>
        {voice.microphoneError && <div className="error-banner" role="alert">{voice.microphoneError}
          {voice.retryMicrophone && <button onClick={voice.retryMicrophone}>Retry microphone</button>}</div>}
        {voice.audioError && <div className="error-banner" role="alert">{voice.audioError}
          {voice.retryAudio && <button onClick={voice.retryAudio}>Retry audio</button>}</div>}
        {(phase === 'exam' || phase === 'plan') && voice.error && <div className="error-banner" role="alert">{voice.error}</div>}
        {sessionError && <div className="error-banner" role="alert">{sessionError}<button onClick={refreshSession}>Refresh session</button></div>}
        {asset ? (
          <>
            <div className="scene-talk-wrap" hidden={phase !== 'interview'}>
              {session?.visit === 'results' && session.results && session.session_id === voice.patientSessionId
                && <ResultsBrief report={session.results} patientName={session.case.patient_name} />}
              <InterviewScreen voice={voice} persona={persona} asset={asset} active={!showEntry && phase === 'interview'}
                avatar={avatar} settingsOpen={drawer === 'Settings'} quoted={quoted} notesSaved={notesSaved} onQuote={quote} onNew={() => { setConnectError(''); setNewConsultation(true); }} onRetry={onStart} />
            </div>
            <div hidden={phase !== 'exam'}>
              <ExamScreen key={`${persona.id}:${voice.patientSessionId ?? ''}:${examSession?.revision ?? ''}`}
                session={examSession} voice={voice} persona={persona}
                asset={asset} live={selectedEngine === 'live'} active={!showEntry && phase === 'exam'} mock={useMock} notes={notes}
                onFinish={() => finishConsultation(true)} onDiscussFindings={() => changePhase('plan')}
                onQuote={quote}
                onNotesChange={value => { onNotesChange(value); setDrawer('Notes'); }} onRefresh={refreshSession} reference={reference} onReference={onReference}
                findingsOpen={drawer === 'Exam findings'} onFindingsOpenChange={open => setDrawer(open ? 'Exam findings' : null)}>
                {phase === 'exam' && voice.status === 'live' && <InterviewControls messageLabel="What you say to the patient" voice={voice} visible={drawer !== 'Settings'} />}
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
            connected={voice.status === 'live'} speaking={voice.patientSpeaking}
            expression={voice.activeReply?.affect ?? (session?.history.at(-1)?.counseling?.relevance === 'unrelated' ? 'annoyed' : patientExpression(voice.log))} />}
          onQuote={quote}
          caseId={session?.case.id ?? consultationPersonaId} patientName={session?.case.patient_name ?? persona.name}
          revealedFacts={voice.log.filter(e => e.speaker === 'patient' && (e.delivery === 'played' || e.delivery === 'text')).flatMap(e => e.factsRevealed ?? [])}
          onSpeakPlan={voice.status === 'live' && voice.patientSessionId
            ? voice.sendPlanReaction?.bind(voice, voice.patientSessionId) : undefined}
          onPlanExplained={(line, delivery) => setChartEvents(events => [...events, {
            t: Date.now(), turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system',
            text: `Plan explained (${delivery}): ${line}`,
          }])}
          voice={voice} live={selectedEngine === 'live'} onResults={startResults} resultsBusy={resultsBusy} /></div>}
        {phase === 'debrief' && <DebriefScreen checkupOnly={checkupOnly} log={voice.log} transcript={voice.transcript} notes={notes} plan={planToText(plan)} personaId={consultationPersonaId}
          key={encounterId ?? 'sample'} patientSessionId={patientSessionId} submissionId={teacherPreview ? undefined : encounterId}
          diagnosis={plan.differential} clinicalReasoning={plan.clinical_reasoning} chartPlan={chartToText(plan)}
          engine={selectedEngine} preview={sampleReview} completedPlanSections={Object.entries(plan).filter(([key, value]) => key !== 'clinical_reasoning' && value.trim()).length} mock={useMock} />}
      </SceneShell>
    </div>}
  </>;
}
