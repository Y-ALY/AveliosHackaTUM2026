import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
// Switch to './voice/useRealtimePatient' when the real voice engine is ready.
import { useRealtimePatient } from './voice/mockPatient';
import type { LogEvent, Phase } from './voice/types';
import InterviewScreen from './screens/InterviewScreen';
import ExamScreen from './screens/ExamScreen';
import PlanScreen from './screens/PlanScreen';
import DebriefScreen from './screens/DebriefScreen';
import { readSavedNotes } from './components/NotesPanel';
import { stableAngina } from './cases/stableAngina';
import type { ExamPlanEvent } from './cases/types';
import type { NewExamPlanEvent } from './screens/stationHooks';

// Exam and plan content. TODO (Yousef/Ou): pick the case from the chosen persona.
const caseFile = stableAngina;
const describeEvent = (e: NewExamPlanEvent): string =>
  e.type === 'exam_action' ? `Exam: ${e.actionId} → ${e.finding}`
  : e.type === 'plan_submitted' ? `Plan submitted: ${e.plan.diagnosis} · ${e.plan.selected.join(', ')}`
  : e.type === 'plan_scored' ? `Plan scored: ${e.percent}% (${e.score}/${e.maxScore})`
  : e.type === 'patient_reaction' ? `Patient (scripted): ${e.text}`
  : 'Notes changed';

export default function App() {
  const [phase, setPhase] = useState<Phase>('interview');
  const voice = useRealtimePatient();
  const [notes, setNotes] = useState(readSavedNotes);
  const [noteEvents, setNoteEvents] = useState<LogEvent[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [stationEvents, setStationEvents] = useState<LogEvent[]>([]);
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
  // Exam and plan stations: structured events for the log, live patient reactions via the voice session.
  const logStation = useCallback((event: NewExamPlanEvent) => {
    const t = Date.now();
    setStationEvents(events => [...events, { turn: voice.latencies.at(-1)?.turn ?? 0, speaker: 'system', text: describeEvent(event), data: { ...event, t } as ExamPlanEvent, t }]);
  }, [voice.latencies]);
  const latestPatientLine = useMemo(() => {
    const line = [...voice.transcript].reverse().find(l => l.speaker === 'patient' && l.text);
    return line ? { text: line.text, t: line.t } : null;
  }, [voice.transcript]);
  const stationProps = { caseFile, notes, onNotesChange, latestPatientLine, log: logStation, doctorAction: voice.status === 'live' ? voice.sendSystemEvent : undefined };
  const exportSession = () => {
    const log = [...voice.log, ...noteEvents, ...stationEvents].sort((a, b) => a.t - b.t);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ phase, notes, startedAt, endedAt, transcript: voice.transcript, latencies: voice.latencies, log }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'avelios-session.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="#" onClick={e => { e.preventDefault(); setPhase('interview'); }}><span className="brand-symbol">a</span><span>avelios<span className="brand-sub">VIRTUAL PATIENT</span></span></a>
      <nav aria-label="Consultation phases">{(['interview', 'exam', 'plan', 'debrief'] as const).map((item, i) => <button key={item} className={phase === item ? 'selected' : ''} aria-current={phase === item ? 'step' : undefined} onClick={() => setPhase(item)}><span className="step-number">0{i + 1}</span>{item[0].toUpperCase() + item.slice(1)}</button>)}</nav>
      <button className="secondary export-button" onClick={exportSession}>Export session ↗</button>
    </header>
    <div className="demo-banner">TRAINING SIMULATION <span>{'isMock' in useRealtimePatient ? 'Scripted mock · no microphone or audio · use Text to try additional turns' : 'Virtual patient · practise your clinical interview'}</span></div>
    <main>
      <div hidden={phase !== 'interview'}><InterviewScreen voice={voice} notes={notes} onNotesChange={onNotesChange} startedAt={startedAt} endedAt={endedAt} /></div>
      {phase === 'exam' && <ExamScreen {...stationProps} onDone={() => setPhase('plan')} />}{phase === 'plan' && <PlanScreen {...stationProps} onDone={() => setPhase('debrief')} />}{phase === 'debrief' && <DebriefScreen />}
    </main>
    <div className="app-footer"><span>hackaTUM 2026 · Avelios challenge</span><span>A space to practise patient-centred care.</span></div>
  </div>;
}
