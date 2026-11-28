import { useEffect, useRef, useState } from 'react';
import type { PatientAsset } from '../patientAssets';
import type { Persona } from '../personas';
import type { PatientVoice } from '../voice/types';
import { caseRequest, sessionPath, type EncounterTurn, type Session } from '../encounter/api';
import PatientModel, { type PatientModelHit } from '../components/PatientModel';
import { patientExpression } from '../encounter/patientExpression';
import NotesPanel from '../components/NotesPanel';
import FullscreenButton from '../components/FullscreenButton';

interface ExamScreenProps {
  session: Session | null;
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  /** Only mount the WebGL view while the exam tab is visible. */
  active: boolean;
  mock: boolean;
  notes: string;
  onNotesChange: (value: string) => void;
  onRefresh: () => void;
  onBack: () => void;
}

export default function ExamScreen({ session, voice, persona, asset, active, mock, notes, onNotesChange, onRefresh, onBack }: ExamScreenProps) {
  const [action, setAction] = useState('palpation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reaction, setReaction] = useState<EncounterTurn | null>(null);
  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(null), 2000);
    return () => window.clearTimeout(timer);
  }, [reaction]);
  const pending = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const blocked = busy || voice.patientSpeaking || voice.studentSpeaking;

  const examine = async ({ point, node }: PatientModelHit) => {
    if (!session || pending.current || blocked) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const result = await caseRequest<EncounterTurn>(`${sessionPath(session.session_id)}/exams`, {
        asset: session.case.asset, action: action === 'palpation' ? 'palpation' : 'movement', point, node,
        ...(action === 'palpation' ? {} : { maneuver: action }),
      });
      setReaction(result);
      voice.sendExamReaction(session.session_id, result.reply);
      onRefresh();
    } catch (e) { setError(`${e instanceof Error ? e.message : e} Refresh the findings before retrying if the request timed out.`); }
    finally { pending.current = false; setBusy(false); }
  };

  const exams = session?.history.filter(turn => turn.kind === 'exam') ?? [];
  const status = !session
    ? (mock ? 'Preview only: the scripted mock has no exam backend.' : 'Start the interview to record exam findings.')
    : busy ? 'Examining…' : voice.patientSpeaking ? 'Patient speaking…' : 'Click a surface to examine';

  return <div className="workflow-screen">
    <div className="station-heading">
      <div><span className="eyebrow">02 / EXAM</span><h1>Examine {session?.case.patient_name ?? persona.name}.</h1>
        <p>{persona.detail}. Select an action, then click the patient. Drag to rotate; scroll or pinch to zoom.</p></div>
      <button className="secondary" type="button" onClick={onBack}>Back to interview</button>
    </div>
    <div className="exam-grid"><NotesPanel notes={notes} onNotesChange={onNotesChange} />
      <section ref={panel} className="panel exam-model-panel">
        <div className="panel-heading"><label>Examination action <select value={action} disabled={busy || !session} onChange={e => setAction(e.target.value)}><option value="palpation">Palpation</option><option value="wrist_extension">Wrist extension</option><option value="ankle_inversion">Ankle inversion</option><option value="overhead_raise">Overhead raise</option></select></label></div>
        {active && <PatientModel asset={asset} view="body" name={persona.name}
          expression={patientExpression(voice.status === 'live' ? voice.log : [], reaction?.reply.expression)}
          speaking={voice.patientSpeaking} onHit={session && !blocked ? hit => void examine(hit) : undefined} />}
        <div className="panel-footer section-footer"><span role="status" aria-live="polite">{status}</span><FullscreenButton target={panel} label="examination" /></div>
      </section>
      <section className="panel"><div className="panel-heading"><h2>Findings</h2><button className="secondary" disabled={busy || !session} onClick={onRefresh}>Refresh</button></div>
        {error && <p className="error-banner" role="alert">{error}</p>}
        <div className="findings-list">{exams.length === 0 && <p>No examination actions yet.</p>}{exams.map(turn => <article key={turn.sequence}><span className="eyebrow">{turn.side} {turn.region} · {(turn.maneuver || turn.action)?.replaceAll('_', ' ')}</span><p>{turn.reply.text}</p><button className="text-button" onClick={() => onNotesChange(`${notes}${notes ? '\n' : ''}${turn.side} ${turn.region}: ${turn.reply.text}`)}>Add to notes</button></article>)}</div>
      </section></div>
  </div>;
}
