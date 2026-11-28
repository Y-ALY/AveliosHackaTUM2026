import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EncounterTurn, Session } from '../encounter/api';
import { caseRequest } from '../encounter/api';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import { ASK_HINTS } from '../debrief/askHints.js';
import { analyzeCommunication, classifyQuestion, studentLines } from '../debrief/communication.js';
import type { HistoryTurn } from '../debrief/analyze.js';
import Whiteboard, { type Board } from './Whiteboard';
import './review.css';

export interface ReviewSubmission {
  student: string;
  submitted_at: string;
  session: Session;
  diagnosis: string;
  expected_diagnosis: string;
  notes: string;
  plan: string;
}

interface TurnFeedback { mark: 'good' | 'improve' | null; note: string }
interface Feedback { went_well: string; to_improve: string; notes: string; turns: Record<string, TurnFeedback>; board: Board }
interface Review {
  facts: Record<string, string>;
  expected_facts: string[];
  diagnosis: string;
  prepared_exams: { id: string; label: string; finding: string }[];
  feedback: (Feedback & { updated_at: string }) | null;
}
type Turn = EncounterTurn & { option_id?: string };

const EMPTY: Feedback = { went_well: '', to_improve: '', notes: '', turns: {}, board: { background: 'body', strokes: [] } };
const topicLabel = (key: string) => key.replaceAll('_', ' ').replace(/^\w/, letter => letter.toUpperCase());
const timeLabel = (date: string) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const sentenceQuestions = (text: string) => text.split(/(?<=[.?!])\s+/).map(part => classifyQuestion(part)).filter(Boolean);

const feedbackUrl = (sessionId: string) => `/case-api/api/v1/teaching/submissions/${encodeURIComponent(sessionId)}/feedback`;

async function saveFeedback(sessionId: string, feedback: Feedback) {
  const response = await fetch(feedbackUrl(sessionId), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(feedback), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail ?? `Saving failed (${response.status}).`);
  return (await response.json() as { updated_at: string }).updated_at;
}

/**
 * Suggestions for one student turn: what they could have said instead. Kept short so the teacher can agree,
 * disagree or replace it with their own comment.
 */
function turnHint(turn: Turn, missed: string[], mostlyClosed: boolean) {
  const text = turn.student_text ?? '';
  const kinds = sentenceQuestions(text);
  const facts = turn.facts_revealed ?? [];
  if (!facts.length) {
    const topic = missed.shift();
    const better = topic && ASK_HINTS[topic];
    return better
      ? `No new information came out of this. A question that would have uncovered something: “${better}”`
      : 'No new information came out of this. Try an open question about the patient’s story.';
  }
  if (kinds.length > 1) return 'Several questions at once. Asking one at a time usually gets fuller answers.';
  // Closed questions are fine in a balanced interview; only point them out when they dominate.
  if (kinds[0] === 'closed' && mostlyClosed) {
    const open = facts.map(fact => ASK_HINTS[fact]).find(hint => hint && classifyQuestion(hint) === 'open');
    return `Closed question. An open version invites more detail: “${open ?? 'Can you tell me more about that?'}”`;
  }
  return null;
}

export default function AttemptReview({ item, onBack, onSaved }: { item: ReviewSubmission; onBack(): void; onSaved(updatedAt: string): void }) {
  const sessionId = item.session.session_id;
  const [review, setReview] = useState<Review>();
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState<Feedback>(EMPTY);
  const [status, setStatus] = useState('');
  const [tab, setTab] = useState<'notes' | 'board'>('notes');
  const [view, setView] = useState<'face' | 'body'>('face');
  const [commenting, setCommenting] = useState<Set<number>>(new Set());
  const dirty = useRef(false);
  /** Feedback changed but not yet sent: flushed if the teacher leaves the review or closes the page. */
  const pending = useRef<Feedback | null>(null);
  const ids = { well: useId(), improve: useId(), notes: useId() };

  useEffect(() => {
    let current = true;
    caseRequest<Review>(`/api/v1/teaching/submissions/${encodeURIComponent(sessionId)}/review`).then(result => {
      if (!current) return;
      setReview(result);
      if (result.feedback) {
        const { updated_at, ...saved } = result.feedback;
        setFeedback({ ...EMPTY, ...saved });
        setStatus(`Saved ${timeLabel(updated_at)}`);
      }
    }, error => current && setLoadError(error.message));
    return () => { current = false; };
  }, [sessionId]);

  // Autosave a moment after the teacher stops typing or drawing.
  useEffect(() => {
    if (!dirty.current) return;
    setStatus('Saving…');
    pending.current = feedback;
    const timer = setTimeout(() => {
      pending.current = null;
      saveFeedback(sessionId, feedback).then(updated => { setStatus(`Saved ${timeLabel(updated)}`); onSaved(updated); },
        error => setStatus(`Not saved: ${error.message}`));
    }, 900);
    return () => clearTimeout(timer);
  }, [feedback]); // eslint-disable-line react-hooks/exhaustive-deps

  // Send unsaved changes right away when leaving the review or the page. keepalive lets the request finish
  // after the page is gone.
  useEffect(() => {
    const flush = () => {
      const unsaved = pending.current;
      pending.current = null;
      if (unsaved) void fetch(feedbackUrl(sessionId), { method: 'PUT', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(unsaved) }).catch(() => {});
    };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [sessionId]);
  const update = (change: Partial<Feedback>) => { dirty.current = true; setFeedback(value => ({ ...value, ...change })); };
  const updateTurn = (sequence: number, change: Partial<TurnFeedback>) => update({
    turns: { ...feedback.turns, [sequence]: { ...(feedback.turns[sequence] ?? { mark: null, note: '' }), ...change } },
  });

  const history = item.session.history as Turn[];
  const analysis = useMemo(() => {
    const dialogue = history.filter(turn => turn.kind === 'dialogue');
    const exams = history.filter(turn => turn.kind === 'exam');
    const revealed = new Set(dialogue.flatMap(turn => turn.facts_revealed ?? []));
    const expected = review?.expected_facts ?? [];
    const missed = expected.filter(fact => !revealed.has(fact));
    const extra = Object.keys(review?.facts ?? {}).filter(fact => !revealed.has(fact) && !expected.includes(fact)
      && !['identity', 'nationality'].includes(fact));
    const examined = new Set(exams.map(turn => turn.option_id));
    const skippedExams = (review?.prepared_exams ?? []).filter(exam => !examined.has(exam.id));
    const queue = [...missed, ...extra];
    const communication = analyzeCommunication(studentLines({ history: history as unknown as HistoryTurn[] }));
    const mostlyClosed = (communication?.questions.openRatio ?? 1) < 0.5;
    const hints = new Map(dialogue.map(turn => [turn.sequence, turnHint(turn, queue, mostlyClosed)]));
    return { dialogue, exams, revealed, expected, missed, extra, skippedExams, hints, communication };
  }, [history, review]);

  const asset = getPatientAsset(item.session.case.id, item.session.case.asset);
  const questions = analysis.communication?.questions;
  const marks = Object.values(feedback.turns);

  return <section className="review" aria-labelledby="review-title">
    <header className="review-head">
      <button type="button" className="secondary" onClick={onBack}>Return to submissions</button>
      <div>
        <h2 id="review-title">{item.student} · {item.session.case.title}</h2>
        <p className="t-label">Submitted {new Date(item.submitted_at).toLocaleString()} · Patient {item.session.case.patient_name}</p>
      </div>
      <span className="review-status" role="status">{status}</span>
    </header>

    {loadError && <p role="alert">{loadError}</p>}

    <ul className="review-stats" aria-label="Summary">
      <li><strong>{analysis.expected.length - analysis.missed.length}/{analysis.expected.length}</strong> key facts uncovered</li>
      <li><strong>{questions?.open ?? 0}</strong> open · <strong>{questions?.closed ?? 0}</strong> closed questions</li>
      <li><strong>{analysis.exams.length}</strong> exams{review?.prepared_exams.length ? <> · {analysis.skippedExams.length} with findings skipped</> : null}</li>
      <li><strong>{marks.filter(mark => mark.mark === 'good').length}</strong> marked good · <strong>{marks.filter(mark => mark.mark === 'improve').length}</strong> to improve</li>
    </ul>

    <div className="review-grid">
      <aside className="teacher-panel review-patient" aria-label="Patient and case key">
        <div className="teacher-row">
          <h3>{item.session.case.patient_name}</h3>
          <div className="teacher-view-controls" role="group" aria-label="Model view">
            <button className="secondary" type="button" aria-pressed={view === 'face'} onClick={() => setView('face')}>Face</button>
            <button className="secondary" type="button" aria-pressed={view === 'body'} onClick={() => setView('body')}>Full body</button>
          </div>
        </div>
        <div className="review-model">{asset && <PatientModel asset={asset} view={view} name={item.session.case.patient_name} />}</div>
        <dl className="review-diagnosis">
          <dt>Student diagnosis</dt><dd>{item.diagnosis || <em>No diagnosis entered</em>}</dd>
          <dt>Case diagnosis</dt><dd>{review?.diagnosis ?? item.expected_diagnosis}</dd>
        </dl>
        <h4>Key facts</h4>
        <ul className="review-facts">
          {analysis.expected.map(fact => <li key={fact} className={analysis.revealed.has(fact) ? 'found' : 'missed'}>
            <span aria-hidden="true">{analysis.revealed.has(fact) ? '✓' : '✗'}</span>
            {topicLabel(fact)}<span className="visually-hidden">{analysis.revealed.has(fact) ? ', uncovered' : ', missed'}</span>
          </li>)}
        </ul>
      </aside>

      <section className="teacher-panel review-dialogue" aria-labelledby="review-dialogue-title">
        <h3 id="review-dialogue-title">Consultation</h3>
        <p className="review-help">Mark lines as good or to improve and add a comment. Suggestions in italics are automatic.</p>
        <div className="review-turn review-turn--patient"><span className="speaker">Patient</span>{item.session.opening.text}</div>
        {history.map(turn => {
          if (turn.kind === 'exam') return <div key={turn.sequence} className="review-exam">
            <strong>Exam · {turn.region} · {turn.action?.replaceAll('_', ' ')}</strong>
            <span>{turn.finding || turn.reply.text}</span>
          </div>;
          const own = feedback.turns[turn.sequence];
          const hint = analysis.hints.get(turn.sequence);
          const showComment = commenting.has(turn.sequence) || !!own?.note;
          return <article key={turn.sequence} className={`review-exchange${own?.mark ? ` review-exchange--${own.mark}` : ''}`}>
            <div className="review-turn review-turn--student">
              <span className="speaker">Student</span>{turn.student_text}
              {!!turn.facts_revealed?.length && <span className="review-chips">{turn.facts_revealed.map(fact =>
                <span key={fact} className="review-chip">{topicLabel(fact)}</span>)}</span>}
            </div>
            <div className="review-turn review-turn--patient"><span className="speaker">Patient</span>{turn.reply.text}</div>
            {hint && <p className="review-hint">{hint}</p>}
            <div className="review-marks" role="group" aria-label={`Feedback on: ${turn.student_text}`}>
              <button type="button" aria-pressed={own?.mark === 'good'}
                onClick={() => updateTurn(turn.sequence, { mark: own?.mark === 'good' ? null : 'good' })}>✓ Mark as good</button>
              <button type="button" aria-pressed={own?.mark === 'improve'}
                onClick={() => updateTurn(turn.sequence, { mark: own?.mark === 'improve' ? null : 'improve' })}>✎ Mark for improvement</button>
              {!showComment && <button type="button" onClick={() => setCommenting(set => new Set(set).add(turn.sequence))}>Add comment</button>}
            </div>
            {showComment && <textarea className="review-turn-note" aria-label={`Comment on: ${turn.student_text}`} rows={2} maxLength={4000}
              placeholder="Your comment for the student…" value={own?.note ?? ''} autoFocus={!own?.note}
              onChange={event => updateTurn(turn.sequence, { note: event.target.value })} />}
          </article>;
        })}
        {!history.length && <p>No interview turns or exams recorded.</p>}

        <h3 className="review-section">What they could have asked</h3>
        {review && !analysis.missed.length && !analysis.extra.length && <p>Every fact in the case was uncovered.</p>}
        <ul className="review-missed">
          {[...analysis.missed.map(fact => ({ fact, key: true })), ...analysis.extra.map(fact => ({ fact, key: false }))].map(({ fact, key }) =>
            <li key={fact}>
              <strong>{topicLabel(fact)}</strong>{key && <span className="review-chip review-chip--key">Key fact</span>}
              {ASK_HINTS[fact] && <span>Ask: “{ASK_HINTS[fact]}”</span>}
              {review?.facts[fact] && <span className="review-would">Patient would have said: “{review.facts[fact]}”</span>}
            </li>)}
        </ul>
        {!!analysis.skippedExams.length && <>
          <h3 className="review-section">Exams with findings they skipped</h3>
          <ul className="review-missed">{analysis.skippedExams.map(exam => <li key={exam.id}>
            <strong>{exam.label}</strong><span className="review-would">{exam.finding}</span>
          </li>)}</ul>
        </>}
        {!!analysis.communication?.tips.length && <>
          <h3 className="review-section">Communication</h3>
          <ul className="review-tips">{analysis.communication.tips.map(tip => <li key={tip}>{tip}</li>)}</ul>
        </>}
        <h3 className="review-section">Student’s notes and plan</h3>
        <p className="teacher-verbatim">{item.notes || 'No notes entered.'}</p>
        <p className="teacher-verbatim">{item.plan || 'No plan entered.'}</p>
      </section>

      <aside className="panel notes-panel review-feedback" aria-label="Teacher feedback">
        <div className="panel-heading">
          <h2>Teacher feedback</h2>
          <div className="drawer-tabs" role="tablist" aria-label="Feedback view">
            <button type="button" role="tab" aria-selected={tab === 'notes'} onClick={() => setTab('notes')}>Notes</button>
            <button type="button" role="tab" aria-selected={tab === 'board'} onClick={() => setTab('board')}>Whiteboard</button>
          </div>
        </div>
        {tab === 'notes' ? <div className="review-notes" role="tabpanel">
          <label htmlFor={ids.well}>What went well</label>
          <textarea id={ids.well} value={feedback.went_well} maxLength={4000} disabled={!review} placeholder="Type here…"
            onChange={event => update({ went_well: event.target.value })} />
          <label htmlFor={ids.improve}>What to improve</label>
          <textarea id={ids.improve} value={feedback.to_improve} maxLength={4000} disabled={!review} placeholder="Type here…"
            onChange={event => update({ to_improve: event.target.value })} />
          <label htmlFor={ids.notes}>Further comments</label>
          <textarea id={ids.notes} value={feedback.notes} maxLength={4000} disabled={!review} placeholder="Type here…"
            onChange={event => update({ notes: event.target.value })} />
        </div> : <div className="review-board" role="tabpanel">
          <Whiteboard value={feedback.board} disabled={!review} onChange={board => update({ board })} />
        </div>}
        <div className="panel-footer">{status || 'Changes save automatically.'}</div>
      </aside>
    </div>
  </section>;
}
