// owned by Person 3/4 — shared-session integration ready for further exam UI work.
import { useRef, useState } from 'react';
import type { PatientVoice } from '../voice/types';
import { caseRequest, sessionPath, type EncounterTurn, type Session } from '../encounter/api';
import PatientModel from '../components/PatientModel';
import NotesPanel from '../components/NotesPanel';
import FullscreenButton from '../components/FullscreenButton';

export default function ExamScreen({ session, voice, notes, onNotesChange, onRefresh }: { session: Session | null; voice: PatientVoice; notes: string; onNotesChange: (value: string) => void; onRefresh: () => void }) {
  const [action, setAction] = useState('palpation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const panel = useRef<HTMLElement>(null);
  if (!session) return <section className="phase-placeholder"><h1>Physical examination</h1><p>Start an interview in Case text or Live voice mode first.</p></section>;
  const examine = async (point: number[], node: string) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const result = await caseRequest<EncounterTurn>(`${sessionPath(session.session_id)}/exams`, {
        asset: session.case.asset, action: action === 'palpation' ? 'palpation' : 'movement', point, node,
        ...(action === 'palpation' ? {} : { maneuver: action }),
      });
      voice.sendExamReaction(session.session_id, result.reply);
      onRefresh();
    } catch (e) { setError(`${e instanceof Error ? e.message : e} Refresh the findings before retrying if the request timed out.`); }
    finally { pending.current = false; setBusy(false); }
  };
  return <div className="workflow-screen">
    <div className="station-heading"><div><span className="eyebrow">02 / EXAM</span><h1>Examine {session.case.patient_name}.</h1><p>Select an action, then click the patient. Drag to rotate; scroll to zoom.</p></div></div>
    <div className="exam-grid"><NotesPanel notes={notes} onNotesChange={onNotesChange} />
      <section ref={panel} className="panel exam-model-panel">
        <div className="panel-heading"><label>Examination action <select value={action} disabled={busy} onChange={e => setAction(e.target.value)}><option value="palpation">Palpation</option><option value="wrist_extension">Wrist extension</option><option value="ankle_inversion">Ankle inversion</option><option value="overhead_raise">Overhead raise</option></select></label></div>
        <PatientModel asset={session.case.asset} onHit={(point, node) => void examine(point, node)} disabled={busy || voice.patientSpeaking || voice.studentSpeaking} />
        <div className="panel-footer section-footer"><span role="status">{busy ? 'Examining…' : voice.patientSpeaking ? 'Patient speaking…' : 'Click a surface to examine'}</span><FullscreenButton target={panel} label="examination" /></div>
      </section>
      <section className="panel"><div className="panel-heading"><h2>Findings</h2><button className="secondary" disabled={busy} onClick={onRefresh}>Refresh</button></div>
        {error && <p className="error-banner" role="alert">{error}</p>}
        <div className="findings-list">{session.history.filter(turn => turn.kind === 'exam').length === 0 && <p>No examination actions yet.</p>}{session.history.filter(turn => turn.kind === 'exam').map(turn => <article key={turn.sequence}><span className="eyebrow">{turn.side} {turn.region} · {(turn.maneuver || turn.action)?.replaceAll('_', ' ')}</span><p>{turn.reply.text}</p><button className="text-button" onClick={() => onNotesChange(`${notes}${notes ? '\n' : ''}${turn.side} ${turn.region}: ${turn.reply.text}`)}>Add to notes</button></article>)}</div>
      </section></div>
  </div>;
}
