import { useEffect, useRef, useState } from 'react';
import type { PatientAsset } from '../patientAssets';
import type { Persona } from '../personas';
import type { PatientVoice } from '../voice/types';
import { caseRequest, sessionPath, type EncounterContext, type EncounterTurn, type Selection, type Session } from '../encounter/api';
import PatientModel, { type PatientModelHit } from '../components/PatientModel';
import NotesPanel from '../components/NotesPanel';
import FullscreenButton from '../components/FullscreenButton';

interface ExamScreenProps {
  session: Session | null;
  voice: PatientVoice;
  persona: Persona;
  asset: PatientAsset;
  active: boolean;
  mock: boolean;
  notes: string;
  onNotesChange: (value: string) => void;
  onRefresh: () => void;
  onBack: () => void;
  reference: EncounterContext;
  onReference: (context: EncounterContext) => void;
}

export default function ExamScreen({ session, voice, persona, asset, active, mock, notes, onNotesChange, onRefresh, onBack, reference, onReference }: ExamScreenProps) {
  const [action, setAction] = useState('select');
  const [region, setRegion] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const pending = useRef(false);
  const lastContact = useRef<{ point: number[]; node: string; action: string; time: number } | null>(null);
  const encounter = useRef(session);
  encounter.current = session;
  useEffect(() => () => { encounter.current = null; }, []);
  const panel = useRef<HTMLElement>(null);
  const blocked = busy || voice.studentSpeaking || voice.waitingForReply || (action !== 'select' && voice.patientSpeaking);

  const apply = ({ point, node }: PatientModelHit) => {
    if (!session || pending.current || blocked) return;
    const now = performance.now();
    const previous = lastContact.current;
    if (previous?.node === node && previous.action === action && now - previous.time < 350
        && Math.hypot(...point.map((value, index) => value - previous.point[index])) < .006) return;
    lastContact.current = { action, node, point, time: now };
    const path = sessionPath(session.session_id);
    const contact = { asset: session.case.asset, protocol: asset.protocol, revision: session.revision, point, node,
      request_id: crypto.randomUUID() };
    const stillCurrent = () => encounter.current?.session_id === session.session_id && encounter.current.revision === session.revision;
    const submit = async () => {
      if (pending.current || !stillCurrent()) return;
      pending.current = true;
      setBusy(true);
      setError('');
      setRetry(null);
      let complete: (value?: EncounterContext) => void = () => {};
      voice.waitForContact?.(new Promise(resolve => { complete = resolve; }));
      try {
        if (action === 'select') {
          const spot = await caseRequest<Selection>(`${path}/selections`, contact);
          if (!stillCurrent()) return;
          setSelection(spot);
          const context = { selection_id: spot.selection_id };
          onReference(context);
          complete(context);
        } else {
          const result = await caseRequest<EncounterTurn>(`${path}/exams`, {
            ...contact, action: action === 'palpation' ? 'palpation' : 'movement',
            ...(action === 'palpation' ? {} : { maneuver: action }),
          });
          if (!stillCurrent()) return;
          const context = { exam_event_id: result.event_id };
          onReference(context);
          complete(context);
          voice.sendExamReaction(session.session_id, result.reply, result.sequence);
        }
        onRefresh();
      } catch (e) {
        if (stillCurrent()) {
          setError(e instanceof Error ? e.message : 'The case service did not accept the contact.');
          if (e instanceof TypeError || (e instanceof Error && e.name === 'TimeoutError')) setRetry(() => () => void submit());
        }
      } finally {
        complete();
        pending.current = false;
        if (stillCurrent()) setBusy(false);
      }
    };
    void submit();
  };

  const exams = session?.history.filter(turn => turn.kind === 'exam') ?? [];
  const spot = selection ?? session?.selection;
  const activeEvent = exams.find(turn => turn.event_id === reference.exam_event_id);
  const status = !session
    ? (mock ? 'Scripted preview has no examination session.' : 'Start the interview to examine this patient.')
    : busy ? 'Saving contact…'
      : activeEvent ? `Question refers to ${activeEvent.side} ${activeEvent.region} · ${(activeEvent.maneuver || activeEvent.action)?.replaceAll('_', ' ')}`
        : reference.selection_id && spot ? `Selected spot: ${spot.side === 'midline' ? '' : spot.side + ' '}${spot.region}`
          : action === 'select' ? 'Select a spot, then ask a question.' : 'Choose where to perform the selected action.';
  const keyboardTarget = asset.regions.find(item => item.id === region);

  return <div className="workflow-screen">
    <div className="station-heading">
      <div><h1>Examine {session?.case.patient_name ?? persona.name}.</h1>
        <p>Drag to rotate and scroll or pinch to zoom. Choose an action before selecting a body surface.</p></div>
      <button className="secondary" type="button" onClick={onBack}>Back to interview</button>
    </div>
    <div className="exam-grid"><NotesPanel notes={notes} onNotesChange={onNotesChange} />
      <section ref={panel} className="panel exam-model-panel">
        <div className="panel-heading exam-actions">
          <label>Action <select value={action} disabled={busy || !session} onChange={e => setAction(e.target.value)}>
            <option value="select">Ask about this spot</option><option value="palpation">Palpate</option>
            <option value="wrist_extension">Wrist extension</option><option value="ankle_inversion">Ankle inversion</option>
            <option value="overhead_raise">Overhead raise</option></select></label>
          <label>Body region <select value={region} disabled={blocked || !session} onChange={e => setRegion(e.target.value)}>
            <option value="">Choose a region</option>
            {asset.regions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></label>
          <button type="button" className="secondary" disabled={!keyboardTarget || blocked || !session}
            onClick={() => keyboardTarget && apply(keyboardTarget)}>{action === 'select' ? 'Select region' : 'Perform action'}</button>
        </div>
        {active && <PatientModel asset={asset} view="body" name={persona.name} onHit={session ? apply : undefined}
          marker={reference.selection_id === spot?.selection_id ? spot?.point : undefined} />}
        <div className="panel-footer section-footer"><span role="status">{status}</span><FullscreenButton target={panel} label="examination" /></div>
        {(reference.selection_id || reference.exam_event_id) && <div className="reference-actions">
          {!reference.selection_id && spot && <button className="text-button" disabled={busy} onClick={() => onReference({ selection_id: spot.selection_id })}>Refer to selected spot</button>}
          <button className="text-button" disabled={busy} onClick={() => onReference({})}>Clear question reference</button>
        </div>}
      </section>
      <section className="panel"><div className="panel-heading"><h2>Findings</h2><button className="secondary" disabled={busy || !session} onClick={onRefresh}>Refresh</button></div>
        {error && <div className="error-banner" role="alert">{error}{retry && <button onClick={retry}>Retry contact</button>}</div>}
        <div className="findings-list">{exams.length === 0 && <p>No examination actions yet.</p>}{exams.map(turn => <article key={turn.sequence}>
          <span className="eyebrow">{turn.side} {turn.region} · {(turn.maneuver || turn.action)?.replaceAll('_', ' ')}</span>
          <p>{turn.reply.text}</p>
          <button className="text-button" disabled={busy} aria-pressed={reference.exam_event_id === turn.event_id}
            onClick={() => onReference({ exam_event_id: turn.event_id })}>Ask about this exam</button>
          <button className="text-button" onClick={() => onNotesChange(`${notes}${notes ? '\n' : ''}${turn.side} ${turn.region}: ${turn.reply.text}`)}>Add to notes</button>
        </article>)}</div>
      </section></div>
  </div>;
}
