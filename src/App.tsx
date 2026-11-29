import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRealtimePatient as useMockPatient } from './voice/mockPatient';
import { useRealtimePatient as useLivePatient } from './voice/useRealtimePatient';
import type { InputMode, LogEvent, Mood, PatientEvidence, Phase, TranscriptLine } from './voice/types';
import { acceptAppointment, loadRound, newRound, waitingAppointments, type AppointmentRound } from './encounter/appointmentQueue';
import EntryScreen from './screens/EntryScreen';
import HeroScreen from './screens/HeroScreen';
import { modeHref, navigateTo, useLocationHref } from './roleNavigation';
import { followUpMood, followUpNote, lastVisit, rememberVisit } from './encounter/visitMemory';
import InterviewScreen from './screens/InterviewScreen';
import ExamScreen from './screens/ExamScreen';
import PlanScreen from './screens/PlanScreen';
import DebriefScreen from './screens/DebriefScreen';
import NotesPanel from './components/NotesPanel';
import ConnectionSettings from './ai/ConnectionSettings';
import DiscussionDraft from './ai/DiscussionDraft';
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
import { CaseRequestError, caseRequest, sessionPath, type CaseSummary, type DialogueHealth, type Session, type EncounterContext } from './encounter/api';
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

const engines = { local: useCasePatient, live: useLivePatient, mock: useMockPatient };
type Engine = keyof typeof engines;
type Chart = PatientEvidence & {
  persona: Persona; notes: string; plan: Plan; referralLines: string[]; chartEvents: LogEvent[];
  startedAt: number | null; endedAt: number | null; finished: boolean; checkupOnly: boolean; phase: Phase; chartTab?: string; reference?: EncounterContext; automaticExamReference?: boolean;
};
const chartKey = (id: string) => `avelios.encounter.v1.${id}`;
function readChart(id?: string): Chart | undefined {
  if (!id) return;
  try {
    const chart: Chart | null = JSON.parse(sessionStorage.getItem(chartKey(id)) ?? 'null');
    if (chart?.persona?.id && chart.plan && Array.isArray(chart.transcript) && Array.isArray(chart.log)) return chart;
  } catch { /* The server can still supply the encounter when tab storage is unavailable. */ }
}

function destination(path: string, params = new URLSearchParams(location.search)) {
  for (const key of ['role', 'review', 'debrief', 'choose', 'panel']) params.delete(key);
  if (path !== location.pathname) params.delete('company');
  if (!path.endsWith('/prescribe')) { params.delete('chart'); params.delete('view'); }
  if (path !== '/student') params.delete('ticket');
  if (path !== '/student/statistics') { params.delete('period'); params.delete('activity'); }
  return params.size ? `${path}?${params}` : path;
}
const encounterPath = (id: string, step: Phase | 'handoff') =>
  `/student/encounters/${encodeURIComponent(id)}/${step === 'plan' ? 'prescribe' : step}`;

export default function App() {
  const href = useLocationHref();
  const url = new URL(href);
  const params = url.searchParams;
  const legacyRole = params.get('role');
  const preview = Boolean(params.get('patient') && params.get('teacherPreview') === '1');
  if (params.get('review')) {
    url.pathname = `/student/reviews/${encodeURIComponent(params.get('review')!)}`;
    params.delete('review');
  } else if (params.get('debrief') === 'fixture') {
    url.pathname = '/student/sample-report';
    params.delete('debrief');
  } else if (url.pathname === '/' && !url.hash && (preview || legacyRole === 'teacher' || legacyRole === 'student')) {
    url.pathname = preview ? '/teacher' : `/${legacyRole}`;
  }
  params.delete('role');
  // Old patient bookmarks still open the same case as a blind assignment.
  const bookmarked = url.pathname.match(/^\/student\/patients\/([^/]+)\/?$/);
  if (bookmarked || (url.pathname === '/student' && params.has('choose'))) {
    if (!params.has('patient')) {
      const id = bookmarked ? bookmarked[1] : params.get('choose');
      if (id) params.set('patient', id);
    }
    url.pathname = '/student';
    params.delete('choose');
  }
  const [, role, section, encodedId, step, ...extra] = url.pathname.replace(/\/+$/, '').split('/');
  const nextEngine = params.get('nextEngine');
  if (nextEngine !== null && !Object.hasOwn(engines, nextEngine)) params.delete('nextEngine');
  else if (nextEngine && (role === 'student' || preview) && (!section || section === 'patients') && params.get('panel') !== 'settings') {
    // Apply the preference at the next waiting room. Existing encounter links keep their original engine.
    params.set('engine', nextEngine);
    if (nextEngine !== 'live') params.delete('input');
    params.delete('nextEngine');
  }
  if (params.get('panel') === 'notes' && (section === 'sample-report' || (section === 'encounters' && step === 'debrief'))) {
    params.delete('panel');
  }
  if (url.pathname === '/' && !url.hash) url.hash = '#hero';
  const canonical = url.href;
  useLayoutEffect(() => { if (href !== canonical) navigateTo(canonical, true); }, [href, canonical]);

  if ((role !== 'teacher' && role !== 'student') || url.hash === '#choose' || url.hash === '#hero') return <HeroScreen hero={url.hash === '#hero'} />;
  if (role === 'teacher' && !preview) return <TeacherDashboard onExit={() => navigateTo(modeHref() + '#choose')} />;
  let item: string | undefined;
  try { if (encodedId) item = decodeURIComponent(encodedId); } catch { /* Malformed link. */ }
  const validSections: Record<string, boolean> = {
    encounters: Boolean(item) && ['handoff', 'interview', 'exam', 'prescribe', 'debrief'].includes(step),
    reviews: (!encodedId || Boolean(item)) && !step,
    statistics: !encodedId, 'sample-report': !encodedId,
  };
  if ((section && !validSections[section]) || extra.length) return <main className="app-checking"><h1>Consultation page unavailable</h1>
    <a href={modeHref('/student')}>Back to waiting room</a></main>;
  if (section === 'reviews' && item) return <StudentReview key={item} id={item}
    onBack={() => navigateTo(destination('/student/reviews'))} />;
  const sampleReview = section === 'sample-report';
  const requested = params.get('engine') ?? import.meta.env.VITE_PATIENT_VOICE;
  const explicit = requested === 'live' || requested === 'local' || requested === 'mock' ? requested : undefined;
  const studentName = !preview && sessionStorage.getItem('avelios.sign-in.role') === 'student'
    ? sessionStorage.getItem('avelios.sign-in.name') ?? undefined : undefined;
  return <PatientApp key={`${sampleReview}/${preview}/${params.get('input')}`} explicit={explicit}
    url={url} section={section} routeId={section === 'encounters' ? item : undefined}
    step={step} sampleReview={sampleReview} studentName={studentName} />;
}

type PatientAppProps = {
  url: URL; section?: string; routeId?: string; step?: string; sampleReview?: boolean; studentName?: string;
};

function PatientApp({ explicit, ...props }: PatientAppProps & { explicit?: Engine }) {
  const [detectedEngine, setEngine] = useState<Engine>();
  const publicPage = props.section === 'statistics' || props.section === 'reviews';
  const engine = explicit ?? (props.sampleReview ? 'mock' : detectedEngine ?? (publicPage ? 'local' : undefined));
  const resident = useRef(props.routeId);
  const [workspace, setWorkspace] = useState(() => ({ seed: props.routeId, generation: 0 }));
  // A newly opened encounter keeps its running engine. Back to a different ID restores its own chart.
  if (props.routeId !== resident.current && (props.routeId || !publicPage)) {
    resident.current = props.routeId;
    setWorkspace({ seed: props.routeId, generation: workspace.generation + 1 });
  }
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (explicit || props.sampleReview || publicPage) return;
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
  }, [props.sampleReview, explicit, publicPage]);
  if (!engine) return <main className="app-checking"><p role="status">Checking patient services…</p></main>;
  return <Consultation key={`${engine}/${workspace.generation}`} seed={workspace.seed} onStarted={id => { resident.current = id; }} selectedEngine={engine} useVoice={engines[engine]} notice={notice} {...props} />;
}

function Consultation({ selectedEngine, useVoice, notice, sampleReview = false, studentName, url, section, routeId, step, seed, onStarted }: PatientAppProps & {
  seed?: string; onStarted(id: string): void;
  selectedEngine: Engine;
  useVoice: typeof useCasePatient;
  notice: string;
}) {
  const useMock = selectedEngine === 'mock';
  const query = url.searchParams;
  const requestedPatient = query.get('patient');
  const teacherPreview = Boolean(requestedPatient && query.get('teacherPreview') === '1');
  const [saved] = useState(() => readChart(seed));
  const [finished, setFinished] = useState(saved?.finished ?? false);
  const [checkupOnly, setCheckupOnly] = useState(saved?.checkupOnly ?? false);
  const chartTab = useRef(saved?.chartTab);
  if (step === 'prescribe') chartTab.current = query.get('chart') ?? undefined;
  const peekPatient = step === 'prescribe' && query.get('view') === 'patient';
  const starting = useRef(false);
  const [lastPhase, setLastPhase] = useState<Phase>(saved?.phase ?? 'interview');
  const showStats = section === 'statistics';
  const reviewsOpen = section === 'reviews';
  const showEntry = !sampleReview && !showStats && (!routeId || step === 'handoff');
  const phase: Phase = sampleReview || step === 'debrief' ? 'debrief' : step === 'exam' ? 'exam'
    : step === 'prescribe' ? 'plan' : step === 'interview' ? 'interview' : lastPhase;
  const scene = useRef<HTMLDivElement>(null);
  const drawerNames: Record<string, string> = { settings: 'Settings', notes: 'Notes', transcript: 'Transcript', findings: 'Exam findings' };
  const drawer = drawerNames[query.get('panel') ?? ''] ?? null;
  const setDrawer = (name: string | null) => {
    const target = new URL(location.href);
    const panel = Object.keys(drawerNames).find(key => drawerNames[key] === name);
    if (panel) target.searchParams.set('panel', panel); else target.searchParams.delete('panel');
    navigateTo(target.href);
  };
  const [quoted, setQuoted] = useState('');
  const [patientSessionId, setPatientSessionId] = useState(seed);
  const engineVoice = useVoice();
  // A finished chart has no active engine. Keep the recorded delivery evidence available to its report.
  const voice = saved && seed === patientSessionId && engineVoice.status === 'idle' && !engineVoice.transcript.length
    ? { ...engineVoice, log: saved.log, transcript: saved.transcript, latencies: saved.latencies } : engineVoice;
  const trust = latestTrustTurn(voice.log)?.trustAfter ?? INITIAL_TRUST;
  const [persona, setPersona] = useState<Persona>(saved?.persona ?? personas[0]);
  const checkDialogue = !showStats && !reviewsOpen && !useMock && phase !== 'debrief';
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
  const requestedMood = query.get('mood');
  const mood: Mood = requestedMood === 'irritated' || requestedMood === 'returning' || requestedMood === 'wary' ? requestedMood : 'calm';
  const setVisitOption = (key: 'mood' | 'company', value: string | null) => {
    const target = new URL(url);
    if (value === null) target.searchParams.delete(key); else target.searchParams.set(key, value);
    navigateTo(target.href, true);
  };
  const [catalog, setCatalog] = useState<readonly Persona[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const queueOwner = requestedPatient || sampleReview ? undefined : studentName ?? 'Student';
  const [round, setRound] = useState<AppointmentRound>([]);
  useEffect(() => {
    if (showStats || reviewsOpen) return;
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
        return { ...demo, id: item.id, name: item.patient_name, asset: item.asset, companion: item.companion,
          clinicalCaseId: item.clinical_case_id ?? demo?.clinicalCaseId, detail: demo?.detail ?? item.title };
      }));
    }, error => {
      if (controller.signal.aborted) return;
      setCatalogError(error.message);
      open(personas);
    });
    return () => controller.abort();
  }, [useMock, sampleReview, queueOwner, showStats, reviewsOpen]);
  const caseIds = catalog?.map(item => item.id) ?? [];
  // Without the full catalog, keep custom tickets in place until the case service is available.
  const waiting = waitingAppointments(round, useMock || catalogError ? undefined : caseIds);
  const selectedTicket = waiting.find(ticket => String(ticket.number) === query.get('ticket'));
  const nextPersona = catalog?.find(item => item.id === (requestedPatient ?? selectedTicket?.caseId ?? waiting[0]?.caseId));
  const companionFor = (patient?: Persona) => useMock || !patient ? undefined
    : patient.companion?.name ?? personas.find(item => item.id === patient.id)?.companionName;
  const companionName = companionFor(nextPersona);
  const company = query.get('company');
  const companion = company === 'with' || (company !== 'alone' && Boolean(nextPersona?.companion));
  const previousVisit = !nextPersona || useMock || teacherPreview ? null : lastVisit(nextPersona.id);
  const followUp = previousVisit && nextPersona ? {
    mood: followUpMood(previousVisit), note: followUpNote(nextPersona.name.split(' ')[0], previousVisit),
  } : null;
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
    available: selectedEngine === 'live' && !consultationPersonaId.startsWith('custom-') && consultationPersonaId !== 'wrist-fall-maya',
    // Connect alongside the consultation, so the video is ready for the patient's opening line.
    live: voice.status === 'live' || voice.status === 'connecting',
    visible: (!showEntry || starting.current) && !showStats && phase === 'interview' && pageVisible,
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
  const [reference, setReference] = useState<EncounterContext>(saved?.reference ?? {});
  const automaticExamReference = useRef(saved?.automaticExamReference ?? false);
  const onReference = (next: EncounterContext, automatic = false) => {
    automaticExamReference.current = automatic;
    setReference(next);
  };
  useLayoutEffect(() => {
    voice.setTurnContext?.(phase === 'plan' ? { phase: 'plan' } : reference);
  }, [phase, reference, voice.setTurnContext]);
  const refreshOrdinal = useRef(0);
  const [sessionError, setSessionError] = useState('');
  const [plan, setPlan] = useState<Plan>(saved?.plan ?? emptyPlan);
  const [referralLines, setReferralLines] = useState<string[]>(saved?.referralLines ?? []);
  const encounterId = patientSessionId;
  const currentSessionId = useRef(encounterId);
  currentSessionId.current = encounterId;
  const resumePreview = useRef(engineVoice.resumePreview);
  resumePreview.current = engineVoice.resumePreview;
  const [restoring, setRestoring] = useState(Boolean(seed));
  const [expired, setExpired] = useState(false);
  const restorePending = useRef(Boolean(seed));
  const reportWithoutChart = Boolean(seed && seed === routeId && step === 'debrief' && !finished && !saved);
  const resume = useRef(engineVoice.resume);
  resume.current = engineVoice.resume;
  const refreshSession = useCallback(() => {
    const id = encounterId;
    if (!id || (!routeId && restorePending.current)) return;
    const ordinal = ++refreshOrdinal.current;
    const current = () => currentSessionId.current === id && ordinal === refreshOrdinal.current;
    if (useMock) {
      queueMicrotask(() => {
        if (!current() || !restorePending.current) return;
        if (saved && (saved.finished || resumePreview.current)) {
          if (!saved.finished) resumePreview.current?.(id, saved.persona.id, saved);
          restorePending.current = false;
        } else setSessionError('This tab has no saved scripted consultation for this link.');
        setRestoring(false);
      });
      return;
    }
    void caseRequest<Session>(sessionPath(id, selectedEngine === 'live')).then(result => {
      if (!current()) return;
      if (restorePending.current && reportWithoutChart) {
        setRestoring(false);
        setSessionError('');
        setExpired(false);
        return;
      }
      if (restorePending.current) {
        if (!saved?.finished) {
          if (!resume.current) throw new Error('This consultation cannot be resumed in this mode.');
          resume.current(result, saved ?? { transcript: [], log: [], latencies: [] });
        }
        const item = result.case;
        setPersona({ ...personas.find(patient => patient.id === item.id), id: item.id, name: item.patient_name,
          asset: item.asset, detail: item.title, companion: item.companion });
        restorePending.current = false;
        setRestoring(false);
      }
      setSession(result);
      setSessionError('');
      setExpired(false);
    }).catch(error => {
      if (!current()) return;
      setExpired(error instanceof CaseRequestError && (error.status === 404 || error.status === 410));
      setSessionError(error instanceof Error ? error.message : 'The consultation service is unavailable.');
      setRestoring(false);
    });
  }, [encounterId, selectedEngine, useMock, saved, reportWithoutChart, routeId]);
  useEffect(() => {
    refreshSession();
    return () => { refreshOrdinal.current++; };
  }, [phase, engineVoice.log.length, refreshSession]);
  const [notes, setNotes] = useState(saved?.notes ?? '');
  const [notesSaved, setNotesSaved] = useState(true);
  const [chartEvents, setChartEvents] = useState<LogEvent[]>(saved?.chartEvents ?? []);
  const [startedAt, setStartedAt] = useState<number | null>(saved?.startedAt ?? null);
  const [endedAt, setEndedAt] = useState<number | null>(saved?.endedAt ?? null);
  useLayoutEffect(() => {
    if (!starting.current || voice.status !== 'live') return;
    const id = voice.patientSessionId;
    if (!id) return;
    starting.current = false;
    if (queueOwner) setRound(acceptAppointment(queueOwner, round, persona.id));
    setPatientSessionId(id);
    setStartedAt(Date.now());
    onStarted(id);
    const params = new URLSearchParams(location.search);
    params.set('engine', selectedEngine);
    navigateTo(destination(encounterPath(id, 'interview'), params));
  }, [voice.status, voice.patientSessionId, selectedEngine, onStarted, queueOwner, round, persona.id]);
  useLayoutEffect(() => {
    if (!encounterId || restorePending.current || !startedAt && !session) return;
    const chart: Chart = { persona, notes, plan, referralLines, chartEvents, startedAt, endedAt, chartTab: chartTab.current, reference, automaticExamReference: automaticExamReference.current,
      finished, checkupOnly, phase: routeId && step !== 'handoff' ? phase : lastPhase,
      transcript: voice.transcript, log: voice.log, latencies: voice.latencies };
    try {
      sessionStorage.setItem(chartKey(encounterId), JSON.stringify(chart));
      setNotesSaved(true);
    } catch { setNotesSaved(false); }
  }, [encounterId, startedAt, endedAt, persona, notes, plan, referralLines, chartEvents, finished, checkupOnly, phase,
    routeId, step, url.search, lastPhase, reference, session, voice.transcript, voice.log, voice.latencies]);
  useEffect(() => {
    if (routeId && step !== 'handoff' && phase !== 'debrief' && !finished) setLastPhase(phase);
  }, [routeId, step, phase, finished]);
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
    const path = teacherPreview ? '/teacher' : '/student';
    return destination(path, params);
  };
  const draftPatient = encounterId && !finished && !expired && !restorePending.current ? persona : undefined;
  const pinnedEngineCase = requestedPatient ?? draftPatient?.id ?? selectedTicket?.caseId;
  const canUseMock = !pinnedEngineCase || personas.some(item => item.id === pinnedEngineCase);
  const goToStep = (next: Phase | 'handoff', continueChart = false) => {
    const params = new URLSearchParams(location.search);
    if (continueChart && next === 'plan' && chartTab.current) params.set('chart', chartTab.current);
    if (encounterId) navigateTo(destination(encounterPath(encounterId, next), params));
  };
  const waitingRoom = () => {
    const params = new URLSearchParams(location.search);
    for (const key of ['patient', 'teacherPreview', 'mood', 'company', 'ticket']) params.delete(key);
    navigateTo(destination(teacherPreview ? '/teacher' : '/student', params));
  };
  const returnHome = () => {
    if (voice.status === 'connecting') return;
    if (draftPatient && !teacherPreview && (routeId || reviewsOpen || showStats)) goToStep('handoff');
    else waitingRoom();
  };
  const onStart = async () => {
    // Still inside the click: let the video patient's voice play once its stream arrives.
    avatar.unlock();
    const patient = showEntry ? nextPersona : persona;
    if (!patient || voice.status === 'connecting') return;
    starting.current = true;
    chartTab.current = undefined;
    restorePending.current = false;
    setPersona(patient);
    setConnectError('');
    setFinished(false);
    setCheckupOnly(false);
    setLastPhase('interview');
    setQuoted('');
    setNotes('');
    onReference({});
    setPatientSessionId(undefined);
    setSession(null);
    setSessionError('');
    setPlan(emptyPlan);
    setReferralLines([]);
    setChartEvents([]);
    setStartedAt(null);
    setEndedAt(null);
    try {
      await voice.connect(patient.id, mood, Boolean(companionFor(patient)) && companion);
      window.scrollTo(0, 0);
    }
    catch (error) { setConnectError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); }
  };
  const exportSession = () => {
    const log = [...voice.log, ...chartEvents].sort((a, b) => a.t - b.t);
    const clinicalCaseId = session?.case.clinical_case_id ?? persona.clinicalCaseId ?? consultationPersonaId;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ engine: selectedEngine, session, personaId: consultationPersonaId, patientSessionId, plan, planActions: planActions(plan.management, referralLines, clinicalCaseId), phase, notes, startedAt, endedAt, transcript: voice.transcript, latencies: voice.latencies, log }, null, 2)], { type: 'application/json' }));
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
  const priorPhase = useRef<Phase>('interview');
  useEffect(() => {
    if (!voice.patientSessionId || showEntry || showStats) return;
    const previous = priorPhase.current;
    priorPhase.current = phase;
    if (selectedEngine !== 'live' || previous === phase) return;
    const path = sessionPath(voice.patientSessionId);
    if (phase === 'exam') {
      void caseRequest(`${path}/prepare-exam`, {}).catch(() => {});
    } else if (previous === 'exam' && (phase === 'interview' || phase === 'plan')
        && (automaticExamReference.current || (!reference.exam_event_id && !reference.selection_id))) {
      if (automaticExamReference.current) onReference({});
      void caseRequest(`${path}/prepare-history`, {}).catch(() => {});
    }
  }, [phase, selectedEngine, showEntry, showStats, voice.patientSessionId, reference]);
  const changePhase = (next: ActivePhase) => goToStep(next);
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
    goToStep('debrief');
  };
  const examSession = session?.session_id === voice.patientSessionId && session?.case.id === persona.id ? session : null;
  useEffect(() => {
    if (!finished || sampleReview || teacherPreview || !session || session.session_id !== encounterId || !startedAt) return;
    rememberVisit(consultationPersonaId, {
      trust, ended: Boolean(session.withdrawal), at: new Date(endedAt ?? startedAt).toISOString(),
      deductions: session.history.filter(turn => turn.communication_incident).length,
    });
  }, [finished, sampleReview, session, encounterId, startedAt, endedAt, consultationPersonaId, trust, teacherPreview]);
  const transcriptLabel = 'Transcript';
  const examCount = examSession?.history.filter(turn => turn.kind === 'exam').length ?? 0;
  const settingsButton = <SceneTool className="session-tool" label="Open settings" icon="M9.5 3h5l.6 2.5 2 .9 2.2-.7 2.2 3.8-1.7 1.8v2l1.7 1.8-2.2 3.8-2.3-.7-1.9 1-.6 2.4h-5l-.6-2.4-1.9-1-2.3.7-2.2-3.8 1.7-1.8v-2L2.5 9.5l2.2-3.8 2.2.7 2-.9z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0"
    aria-haspopup="dialog" onClick={() => setDrawer('Settings')}>Settings</SceneTool>;
  const tools = <>
    {!sampleReview && draftPatient && <SceneTool label="View case handoff" icon="M9 5H5v16h14V5h-4M9 3h6v4H9zM8 12h8m-8 4h5" onClick={() => {
      goToStep('handoff');
    }}>Handoff</SceneTool>}
    {phase === 'plan' && <SceneTool className="prescribe-peek" label={peekPatient ? 'Show patient chart' : 'Show patient'}
      icon={peekPatient ? 'M5 4h14v16H5zM8 9h8m-8 5h5' : 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a8 8 0 0 1 16 0v2'}
      aria-pressed={peekPatient} onClick={() => {
        const target = new URL(location.href);
        if (peekPatient) target.searchParams.delete('view'); else target.searchParams.set('view', 'patient');
        navigateTo(target.href);
      }}>{peekPatient ? 'Chart' : 'Patient'}</SceneTool>}
    {phase === 'exam' && asset && <SceneTool label={`View exam findings ${examCount}`} icon="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12ZM10 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0"
      aria-haspopup="dialog" onClick={() => setDrawer('Exam findings')}>Findings <span className="exam-count">{examCount}</span>
    </SceneTool>}
    {(phase === 'interview' || phase === 'exam' || phase === 'plan') && asset && ['Notes', transcriptLabel].map(name =>
      <SceneTool key={name} className="record-tool" label={`Open ${name.toLowerCase()}`} aria-haspopup="dialog"
        icon={name === 'Notes' ? 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 5l3 3m-9 9-4 1 1-4L17 4a2.1 2.1 0 0 1 3 3z' : 'M3 4h18v13H9l-5 4v-4H3zM7 8h10M7 12h7'}
        onClick={() => { setQuoted(''); setDrawer(name); }}>{name}</SceneTool>)}
    {finished && !teacherPreview && <SceneTool label="View my stats" icon="M4 20h16M6 16v-4m6 4V5m6 11V9"
      onClick={() => navigateTo(destination('/student/statistics'))}>Stats</SceneTool>}
    {phase === 'debrief' && <>
      <SceneTool label="Print or save as PDF" icon="M6 9V3h12v6M6 18H3v-8h18v8h-3M6 14h12v7H6z"
        onClick={() => window.print()}>PDF</SceneTool>
      <SceneTool label="Export my session (JSON)" icon="M12 3v12m-5-7 5 5 5-5M5 15v6h14v-6"
        onClick={exportSession}>Export</SceneTool>
    </>}
    {settingsButton}
    {!showEntry && !showStats && <ThemeToggle />}
  </>;
  const settings = <div className="scene-settings">
    <div className="settings-engines" role="group" aria-label="Session engine">
      {([['local', 'Case text'], ['live', 'Live voice'], ...(canUseMock ? [['mock', 'Scripted preview']] : [])]).map(([value, label]) =>
        <button key={value} type="button" aria-pressed={(query.get('nextEngine') ?? selectedEngine) === value} onClick={() => {
          const target = new URL(url);
          if (value === selectedEngine) target.searchParams.delete('nextEngine');
          else target.searchParams.set('nextEngine', value);
          navigateTo(target.href);
        }}>{label}</button>)}
    </div>
    <p>{notice ? `${notice} ` : ''}This mode applies to your next consultation.</p>
    {!teacherPreview && import.meta.env.VITE_PRESENTATION_MODE !== 'openai' && <ConnectionSettings />}
    {(startedAt !== null || sampleReview) && <button className="secondary" onClick={exportSession}>Export session ↗</button>}
    {phase === 'exam' && asset && <FullscreenButton target={scene} label="examination" />}
    {!showEntry && !showStats && phase === 'interview' && asset && <>
      <button type="button" className="secondary" onClick={() => changePhase('exam')}>View full body</button>
      <FullscreenButton target={scene} label="patient" />
    </>}
  </div>;
  const records = drawer === 'Notes' || drawer === transcriptLabel;
  const canEditNotes = phase !== 'debrief';
  const panel = drawer !== 'Exam findings' && <SceneDrawer open={drawer !== null} title={records ? 'Interview records' : 'Settings'} active={drawer ?? 'Settings'}
    tabs={records ? [
      ...(canEditNotes ? [{ id: 'Notes', label: 'Notes', panel: <NotesPanel saved={notesSaved} notes={notes} onNotesChange={onNotesChange}>
        {!teacherPreview && <DiscussionDraft key={encounterId} transcript={voice.transcript} liveVoice={selectedEngine === 'live'} onConnections={() => setDrawer('Settings')}
          onAppend={text => onNotesChange(notes ? `${notes}\n\n${text}` : text)} />}
      </NotesPanel> }] : []),
      { id: transcriptLabel, label: transcriptLabel, panel: <><DialoguePanel lines={voice.transcript} onQuote={canEditNotes ? quote : undefined} />
        {canEditNotes && quoted && <small role="status">Quote added to notes</small>}</> },
    ] : [{ id: 'Settings', label: 'Settings', panel: settings }]}
    onActive={setDrawer} onClose={() => setDrawer(null)} />;

  if (routeId && restoring) return <main className="app-checking"><p role="status">Opening consultation…</p></main>;
  if (routeId && (expired || (restorePending.current && sessionError))) return <main className="app-checking">
    <h1>Consultation unavailable</h1>
    <p role="alert">{expired ? 'This encounter has expired or could not be found.' : sessionError}</p>
    {!expired && !useMock && <button onClick={refreshSession}>Retry connection</button>}
    {saved && <button onClick={exportSession}>Export saved chart</button>}
    <button onClick={waitingRoom}>{teacherPreview ? 'Back to teacher dashboard' : 'Back to waiting room'}</button>
  </main>;
  if (routeId && (finished && step !== 'debrief' || !finished && step === 'debrief')) return <main className="app-checking">
    <h1>{finished ? 'Consultation finished' : 'Report unavailable'}</h1>
    <p>{finished ? 'Your completed chart is available in the report.' : reportWithoutChart
      ? 'Open the report in the tab where you finished this encounter. Your notes and delivery records are saved there.'
      : 'Finish the consultation to see your report.'}</p>
    {reportWithoutChart ? <button onClick={() => navigateTo(destination('/student/reviews'))}>My reviews</button>
      : <button onClick={() => goToStep(finished ? 'debrief' : 'interview')}>{finished ? 'View report card' : 'Return to interview'}</button>}
    <button onClick={waitingRoom}>Back to waiting room</button>
  </main>;
  if (!catalog && showEntry && !routeId && !reviewsOpen) return <main className="app-checking"><p role="status">Loading appointments…</p></main>;
  if (showEntry && !reviewsOpen && !routeId && !nextPersona && (requestedPatient || waiting.length > 0)) {
    return <main className="app-checking"><p role="status">{catalogError ? 'The appointment catalog is unavailable.' : 'This appointment is unavailable in this mode.'}</p>
      {catalogError && <button onClick={() => location.reload()}>Retry connection</button>}
      {useMock && <a href={engineHref('local')}>Open in Case text</a>}
      {teacherPreview
        ? <a href="/teacher?engine=local">Back to teacher dashboard</a>
        : <a href="/student?engine=local">Back to waiting room</a>}</main>;
  }
  return <>
    {showStats && <SceneShell phase="stats" showPhases={false} backdrop="blurred" onHome={returnHome} drawer={panel}
      tools={<>{settingsButton}<ThemeToggle /></>}>
      <StatsScreen studentName={studentName} onStartNext={returnHome} />
    </SceneShell>}

    {showEntry && !showStats && <EntryScreen persona={nextPersona ?? persona}
      settingsOpen={drawer === 'Settings'} onSettings={open => setDrawer(open ? 'Settings' : null)}
      reviewsOpen={reviewsOpen} onReviews={() => navigateTo(destination('/student/reviews'))} onReviewsBack={returnHome}
      assignedAppointment={Boolean(requestedPatient)}
      patients={requestedPatient ? [] : waiting.flatMap(ticket => {
        const patient = catalog?.find(item => item.id === ticket.caseId);
        return patient ? [{ persona: patient, accompanied: Boolean(companionFor(patient)) }] : [];
      })}
      selectedId={requestedPatient ? undefined : selectedTicket?.caseId}
      onSelect={id => {
        const target = new URL(url);
        const ticket = waiting.find(item => item.caseId === id);
        if (ticket) target.searchParams.set('ticket', String(ticket.number)); else target.searchParams.delete('ticket');
        target.searchParams.delete('company');
        setConnectError('');
        navigateTo(target.href);
      }}
      onRestartQueue={queueOwner && !draftPatient && !waiting.length ? () => setRound(newRound(queueOwner, caseIds)) : undefined}
      mood={mood} onMood={value => setVisitOption('mood', value === 'calm' ? null : value)} followUp={followUp}
      companionName={companionName} companion={companion} onCompanion={withCompanion => setVisitOption('company', withCompanion ? 'with' : 'alone')}
      onHome={returnHome} inputMode={voice.mode} modelStatus={modelStatus} preview={teacherPreview}
      engine={useMock ? 'mock' : selectedEngine === 'live' ? 'live' : 'local'} engineHref={engineHref} settings={settings}
      draftPatient={step === 'handoff' || reviewsOpen ? draftPatient : undefined} onContinue={() => goToStep(lastPhase, true)}
      busy={voice.status === 'connecting'} error={connectError || (voice.status === 'error' ? voice.error || 'Unable to connect.' : undefined)}
      onBegin={onStart} onStats={() => navigateTo(destination('/student/statistics'))} />}

    {((!showEntry && !showStats) || (draftPatient && (routeId || reviewsOpen || showStats))) && <div ref={scene} hidden={showEntry || showStats}>
      <SceneShell phase={phase} onPhase={changePhase}
        timer={!sampleReview && startedAt !== null && <InterviewTimer startedAt={startedAt} endedAt={endedAt} />}
        tools={tools} onHome={returnHome} drawer={showStats || showEntry ? null : panel} backdrop={phase === 'debrief' ? 'blurred' : 'clear'}>
        {voice.microphoneError && <div className="error-banner" role="alert">{voice.microphoneError}
          {voice.retryMicrophone && <button onClick={voice.retryMicrophone}>Retry microphone</button>}</div>}
        {voice.audioError && <div className="error-banner" role="alert">{voice.audioError}
          {voice.retryAudio && <button onClick={voice.retryAudio}>Retry audio</button>}</div>}
        {(phase === 'exam' || phase === 'plan') && voice.error && <div className="error-banner" role="alert">{voice.error}</div>}
        {sessionError && <div className="error-banner" role="alert">{sessionError}<button onClick={refreshSession}>Refresh session</button></div>}
        {asset && phase !== 'debrief' ? (
          <>
            <div className="scene-talk-wrap" hidden={phase !== 'interview'}>
              {session?.visit === 'results' && session.results && session.session_id === voice.patientSessionId
                && <ResultsBrief report={session.results} patientName={session.case.patient_name} />}
              <InterviewScreen voice={voice} persona={persona} asset={asset} active={!showEntry && phase === 'interview'}
                avatar={avatar} settingsOpen={drawer === 'Settings'} quoted={quoted} notesSaved={notesSaved} onQuote={quote} onNew={returnHome} onRetry={refreshSession} />
            </div>
            <div hidden={phase !== 'exam'}>
              {/* New encounters start at revision 1. Loading their first snapshot must preserve the active input. */}
              <ExamScreen key={`${persona.id}:${voice.patientSessionId ?? ''}:${examSession?.revision ?? 1}`}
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
        {phase !== 'debrief' && <div className="prescribe-layout" hidden={phase !== 'plan'}><PlanScreen
          key={encounterId ?? startedAt ?? 'preview'} encounterId={encounterId} session={session} plan={plan} referralLines={referralLines}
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
          key={encounterId ?? 'sample'} initialSession={session ?? undefined} patientSessionId={useMock ? undefined : encounterId} submissionId={teacherPreview || useMock ? undefined : encounterId}
          diagnosis={plan.differential} clinicalReasoning={plan.clinical_reasoning} chartPlan={chartToText(plan)}
          engine={selectedEngine} preview={sampleReview} completedPlanSections={Object.entries(plan).filter(([key, value]) => key !== 'clinical_reasoning' && value.trim()).length} mock={useMock} />}
      </SceneShell>
    </div>}
  </>;
}
