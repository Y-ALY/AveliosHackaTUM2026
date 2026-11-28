// owned by Person 3/4 — evidence-based session recap; no invented clinical grade.
import type { Session } from '../encounter/api';
import type { PatientVoice } from '../voice/types';
import type { Plan } from './PlanScreen';
export default function DebriefScreen({ session, voice, notes, plan, onExport }: { session: Session | null; voice: PatientVoice; notes: string; plan: Plan; onExport: () => void }) {
  const questions = session ? session.history.filter(turn => turn.kind === 'dialogue').length : voice.transcript.filter(line => line.speaker === 'student' && line.final).length;
  const exams = session?.history.filter(turn => turn.kind === 'exam') ?? [];
  return <section className="workflow-screen"><div className="station-heading"><div><span className="eyebrow">04 / DEBRIEF</span><h1>Reflect on your consultation.</h1><p>{session?.case.patient_name ?? 'Practice session'} · Session recap, not an automated clinical assessment.</p></div><button className="primary" onClick={onExport}>Export complete session</button></div>
    <div className="debrief-stats"><div className="panel"><strong>{questions}</strong><span>Interview turns</span></div><div className="panel"><strong>{exams.length}</strong><span>Examination actions</span></div><div className="panel"><strong>{Object.values(plan).filter(value => value.trim()).length}/4</strong><span>Plan sections completed</span></div></div>
    <div className="plan-grid"><article className="panel recap"><h2>Your clinical notes</h2><p>{notes || 'No notes recorded.'}</p></article><article className="panel recap"><h2>Your plan</h2>{Object.entries(plan).map(([key, value]) => <div key={key}><h3>{key}</h3><p>{value || 'Not recorded.'}</p></div>)}</article><article className="panel recap"><h2>Reflection prompts</h2><p>What supported your working diagnosis? Which findings challenged it? What would you ask or examine next?</p></article><article className="panel recap"><h2>Encounter timeline</h2>{session?.history.map(turn => <p key={turn.sequence}><strong>{turn.sequence}. {turn.kind === 'exam' ? `${turn.side} ${turn.region}` : turn.student_text}</strong><br />{turn.reply.text}</p>) ?? <p>See the exported transcript for the mock conversation.</p>}</article></div>
  </section>;
}
