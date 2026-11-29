import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EncounterTurn } from '../encounter/api';
import { caseRequest } from '../encounter/api';
import CounselingScore from '../debrief/CounselingScore';
import type { EvaluationPayload } from '../encounter/evaluation';
import CueOutcomes from '../debrief/CueOutcomes';
import { ASK_HINTS } from '../debrief/askHints.js';
import { GRADE_BANDS, bandRanges, overallGrade, type Criterion, type Rating } from '../../shared/grading.js';
import GrowingTextarea from './GrowingTextarea';
import Whiteboard from './Whiteboard';
import PatientModel from '../components/PatientModel';
import { getPatientAsset } from '../patientAssets';
import { CRITERIA, communicationPenalties, cueTag, cueVerdict, downloadReviewPdf, incidentReason, reviewCues, topicLabel, withdrawalOf, type Feedback, type Grade, type Review, type ReviewSubmission, type TurnFeedback } from './reviewDocument';
import TranscriptLine, { annotationLabels, marksOn, selectedPassage, type AnnotationTool, type Passage, type Speaker, type TranscriptAnnotation } from './TranscriptLine';
import type { PatientCue } from '../debrief/cues';
import './review.css';

export type { ReviewSubmission };
export type { Criterion, Rating };
/** What the server returns after a save or send, and lists per submission. */
export interface ReviewSummary { updated_at: string; rating: Rating | null; score: number | null; max_score: number | null; sent_at: string | null; rubric_scores?: Grade['scores']; ai_draft?: boolean }

const draftCriteria = { history: 'history_taking', communication: 'communication_and_empathy',
  examination: 'examination', reasoning: 'clinical_reasoning' } as const;
const feedbackChips = [
  ['Avoided medical jargon', 'You explained medical terms in familiar language.'],
  ['Missed red-flag safety netting', 'Name the warning signs that should prompt urgent reassessment and tell the patient where to seek help.'],
  ["Addressed companion's concern", 'You acknowledged the companion’s concern and brought the conversation back to the patient.'],
  ['Too many closed questions', 'Invite the patient to describe the problem in their own words before narrowing to yes-or-no questions.'],
  ['Strong empathy & active listening', 'You reflected the patient’s concern and gave them room to respond.'],
  ['Clarify differential reasoning', 'Explain which finding supports your working diagnosis and how it changes your view of an alternative.'],
] as const;

const SCORE_LABELS = ['Poor', 'Weak', 'Adequate', 'Good', 'Excellent'];
export const RATINGS = GRADE_BANDS.map(band => ({ key: band.rating, label: band.label }));
export const ratingLabel = (rating: Rating | null | undefined) => RATINGS.find(item => item.key === rating)?.label ?? '';
type Turn = EncounterTurn & { option_id?: string };
type InlineEditor = { annotation: TranscriptAnnotation; closing: boolean };
type Suggestion = { id: string; text: string; source: 'ai' | 'bank' };
function closeInlineEditor(current: InlineEditor | null) {
  return current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? { ...current, closing: true }
    : null;
}

const EMPTY_BOARD: NonNullable<Feedback['board']> = { background: 'body', strokes: [] };
const EMPTY: Feedback = { went_well: '', to_improve: '', notes: '', turns: {}, annotations: [], grade: { scores: {} }, dismissed_penalties: [] };
const timeLabel = (date: string) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const DEFAULT_HINT = 'Can you tell me more about what you noticed?';

const submissionUrl = (sessionId: string) => `/api/v1/teaching/submissions/${encodeURIComponent(sessionId)}`;
export const studentReviewLink = (sessionId: string) => `${location.origin}${location.pathname}?engine=local&review=${encodeURIComponent(sessionId)}`;
const feedbackUrl = (sessionId: string) => `/case-api/api/v1/teaching/submissions/${encodeURIComponent(sessionId)}/feedback`;

async function saveFeedback(sessionId: string, feedback: Feedback) {
  const response = await fetch(feedbackUrl(sessionId), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(feedback), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail ?? `Saving failed (${response.status}).`);
  return await response.json() as ReviewSummary;
}

function includeLegacyComments(saved: Partial<Feedback>, history: EncounterTurn[]): Feedback {
  const annotations = [...(saved.annotations ?? [])];
  const turns = { ...saved.turns };
  for (const [key, turnFeedback] of Object.entries(turns)) {
    if (!turnFeedback.note) continue;
    const turn = history.find(item => item.sequence === Number(key) && item.kind === 'dialogue');
    if (!turn) continue;
    const quote = turnFeedback.quote;
    const student = turn.student_text ?? '';
    const speaker = !student || (quote && !student.includes(quote) && turn.reply.text.includes(quote)) ? 'patient' : 'student';
    const text = speaker === 'patient' ? turn.reply.text : student;
    const start = quote ? text.indexOf(quote) : -1;
    if (!text) continue;
    annotations.push({ id: crypto.randomUUID(), sequence: turn.sequence, speaker,
      start: Math.max(0, start), end: start >= 0 && quote ? start + quote.length : text.length,
      kind: 'comment', note: turnFeedback.note });
    turns[key] = { ...turnFeedback, note: '', quote: '' };
  }
  return { ...EMPTY, ...saved, turns, annotations };
}

export default function AttemptReview({ item, onBack, onSaved }: { item: ReviewSubmission; onBack(): void; onSaved(summary: ReviewSummary): void }) {
  const sessionId = item.session.session_id;
  const [review, setReview] = useState<Review>();
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<'face' | 'body'>('face');
  const [boardOpen, setBoardOpen] = useState(false);
  const asset = getPatientAsset(item.session.case.id, item.session.case.asset);
  const [feedback, setFeedback] = useState<Feedback>(EMPTY);
  const latestFeedback = useRef(feedback);
  latestFeedback.current = feedback;
  const [generating, setGenerating] = useState(false);
  const draftRequest = useRef<Promise<EvaluationPayload> | null>(null);
  const [draftError, setDraftError] = useState('');
  const [previewDraft, setPreviewDraft] = useState<EvaluationPayload>();
  const [status, setStatus] = useState('');
  const [editor, setEditor] = useState<InlineEditor | null>(null);
  const [tool, setTool] = useState<AnnotationTool>('comment');
  const [suggesting, setSuggesting] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [sharing, setSharing] = useState<'sending' | 'pdf' | null>(null);
  const [shareMessage, setShareMessage] = useState('');
  const transcript = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [sessionId]);
  const dirty = useRef(false);
  /** Feedback changed but not yet sent: flushed if the teacher leaves the review or closes the page. */
  const pending = useRef<Feedback | null>(null);
  const ids = { well: useId(), improve: useId(), notes: useId() };

  useEffect(() => {
    const close = () => setEditor(closeInlineEditor);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.review-inline-note, [data-review-comment]')) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.querySelector('.review-inline-note:not([inert])')) {
        window.getSelection()?.removeAllRanges();
        close();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  function loadDraft() {
    if (!draftRequest.current) {
      draftRequest.current = caseRequest<EvaluationPayload>(`${submissionUrl(sessionId)}/evaluation`, {}).then(draft => {
        setReview(current => current && { ...current, evaluation: draft });
        // Missing-cue details load independently of the scores and feedback.
        void caseRequest<Review>(`${submissionUrl(sessionId)}/review`).then(
          details => setReview(current => current && { ...current, unheard_cues: details.unheard_cues }), () => {});
        return draft;
      }, error => {
        draftRequest.current = null;
        throw error;
      });
    }
    return draftRequest.current;
  }

  useEffect(() => {
    let current = true;
    caseRequest<Review>(`/api/v1/teaching/submissions/${encodeURIComponent(sessionId)}/review`).then(result => {
      if (!current) return;
      setReview(result);
      if (!result.evaluation && !result.feedback) void loadDraft().catch(() => {});
      if (result.feedback) {
        // sent_at belongs to the server; the editable feedback never sends it back.
        const { updated_at, sent_at, ...saved } = result.feedback;
        setSentAt(sent_at ?? null);
        setFeedback(includeLegacyComments({ ...saved, grade: { scores: saved.grade?.scores ?? {} } }, item.session.history));
        setStatus(`Saved ${timeLabel(updated_at)}`);
      }
    }, error => current && setLoadError(error instanceof TypeError
      ? 'The case service is not reachable. Start it with npm run dev, then open the review again.' : error.message));
    return () => { current = false; };
  }, [sessionId]);

  // Autosave a moment after the teacher stops typing or drawing.
  useEffect(() => {
    if (!dirty.current) return;
    setStatus('Saving…');
    pending.current = feedback;
    const timer = setTimeout(() => {
      pending.current = null;
      saveFeedback(sessionId, feedback).then(summary => { setStatus(`Saved ${timeLabel(summary.updated_at)}`); onSaved(summary); },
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
  async function sendToStudent() {
    setSharing('sending');
    setShareMessage('');
    try {
      const unsaved = pending.current;
      if (unsaved) {
        pending.current = null;
        onSaved(await saveFeedback(sessionId, unsaved));
      }
      const summary = await caseRequest<ReviewSummary>(`${submissionUrl(sessionId)}/send`, {});
      setSentAt(summary.sent_at);
      onSaved(summary);
      setStatus(`Saved ${timeLabel(summary.updated_at)}`);
      const link = studentReviewLink(sessionId);
      const copied = await navigator.clipboard?.writeText(link).then(() => true, () => false);
      setShareMessage(copied ? `Sent to ${item.student}. Link copied.` : `Sent to ${item.student}.`);
    } catch (error) {
      setShareMessage(error instanceof Error ? error.message : 'Unable to send the review.');
    } finally {
      setSharing(null);
    }
  }

  async function downloadPdf() {
    setSharing('pdf');
    setShareMessage('');
    try {
      await downloadReviewPdf(item, review, feedback);
    } catch {
      setShareMessage('Unable to create the PDF.');
    } finally {
      setSharing(null);
    }
  }

  const update = (change: Partial<Feedback>) => { dirty.current = true; setFeedback(value => ({ ...value, ...change })); };
  const updateTurn = (sequence: number, change: Partial<TurnFeedback>) => {
    dirty.current = true;
    setFeedback(value => {
      const current = value.turns[sequence] ?? { mark: null, note: '' };
      return { ...value, turns: { ...value.turns, [sequence]: { ...current, ...change } } };
    });
  };
  const updateGrade = (change: Partial<Grade>) => {
    dirty.current = true;
    setFeedback(value => ({ ...value, grade: { ...value.grade, ...change } }));
  };
  function applyDraft(draft: EvaluationPayload) {
    const scores = Object.fromEntries(CRITERIA.map(({ key }) => [key, draft.rubric_draft[draftCriteria[key]].score]));
    update({ ai_draft: !sentAt, grade: { scores }, went_well: draft.teacher_feedback_draft.what_went_well.join('\n'),
      to_improve: draft.teacher_feedback_draft.what_to_improve.join('\n') });
    setPreviewDraft(undefined);
  }

  async function generateDraft() {
    setGenerating(true);
    setDraftError('');
    try {
      const draft = review?.evaluation ?? await loadDraft();
      const current = latestFeedback.current;
      if (sentAt || current.went_well || current.to_improve || Object.keys(current.grade.scores).length) setPreviewDraft(draft);
      else applyDraft(draft);
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : 'The evaluation could not be generated. Try again.');
    } finally {
      setGenerating(false);
    }
  }
  const updateAnnotations = (change: (items: TranscriptAnnotation[]) => TranscriptAnnotation[]) => {
    dirty.current = true;
    setFeedback(value => ({ ...value, annotations: change(value.annotations) }));
  };

  const history = item.session.history as Turn[];
  const analysis = useMemo(() => {
    const dialogue = history.filter(turn => turn.kind === 'dialogue');
    const exams = history.filter(turn => turn.kind === 'exam');
    const revealed = new Set(dialogue.flatMap(turn => turn.facts_revealed ?? []));
    const expected = review?.expected_facts ?? [];
    const missed = expected.filter(fact => !revealed.has(fact));
    const examined = new Set(exams.map(turn => turn.option_id));
    const skippedExams = (review?.prepared_exams ?? []).filter(exam => !examined.has(exam.id));
    return { dialogue, exams, revealed, expected, missed, skippedExams, cues: review ? reviewCues(item, review).patient : [] };
  }, [history, review, item]);

  function textAt(passage: Passage) {
    if (passage.sequence === 0) return item.session.opening.text;
    const turn = history.find(value => value.sequence === passage.sequence);
    return (passage.speaker === 'student' ? turn?.student_text : turn?.reply.text) ?? '';
  }

  function saveAnnotation(annotation: TranscriptAnnotation) {
    updateAnnotations(items => items.some(value => value.id === annotation.id)
      ? items.map(value => value.id === annotation.id ? annotation : value)
      : [...items, annotation]);
  }

  function openEditor(annotation: TranscriptAnnotation) {
    setSuggestion(current => current?.id === annotation.id ? current : null);
    setEditor({ annotation, closing: false });
  }

  function applyTool(kind: AnnotationTool, passage: Passage) {
    if (!review) return;
    const saved = feedback.annotations.find(mark => mark.kind === kind && mark.sequence === passage.sequence
      && mark.speaker === passage.speaker && mark.start === passage.start && mark.end === passage.end);
    const annotation = saved ?? { ...passage, id: crypto.randomUUID(), kind, note: '' };
    if (kind === 'comment') openEditor(annotation);
    else {
      if (!saved) saveAnnotation(annotation);
      window.getSelection()?.removeAllRanges();
      setEditor(closeInlineEditor);
    }
  }

  function applySelection(kind: AnnotationTool) {
    const passage = selectedPassage();
    if (passage && transcript.current?.contains(window.getSelection()?.anchorNode ?? null)) applyTool(kind, passage);
  }

  /** Ask the AI for what the student could have said. Without it, the built-in question bank answers. */
  async function suggestWording(annotation: TranscriptAnnotation, quote: string) {
    const turn = history.find(value => value.sequence === annotation.sequence);
    const avoid = suggestion?.id === annotation.id ? suggestion.text : annotation.note.trim();
    const hints = [...new Set([...(turn?.facts_revealed ?? []), ...analysis.missed].map(key => ASK_HINTS[key]).filter(Boolean))];
    const bank = hints.length ? hints : [DEFAULT_HINT];
    const focus = bank[(bank.indexOf(avoid) + 1) % bank.length];
    setSuggesting(annotation.id);
    let generated = '';
    try {
      const result = await caseRequest<{ text: string | null }>('/api/teaching/suggestion', {
        quote: quote.slice(0, 4000), focus, speaker: annotation.speaker,
        student_line: (turn?.student_text ?? '').slice(0, 4000),
        patient_reply: (annotation.sequence === 0 ? item.session.opening.text : turn?.reply.text ?? '').slice(0, 4000),
        avoid: avoid.slice(0, 4000),
      });
      generated = result.text?.trim() ?? '';
    } catch { /* The built-in question bank works with the case service alone. */ }
    setSuggestion({ id: annotation.id, text: generated || focus, source: generated ? 'ai' : 'bank' });
    setSuggesting(null);
  }

  function renderEditor() {
    if (!editor) return null;
    const draft = editor.annotation;
    const annotation = feedback.annotations.find(mark => mark.id === draft.id) ?? draft;
    const saved = feedback.annotations.some(mark => mark.id === draft.id);
    const quote = textAt(annotation).slice(annotation.start, annotation.end);
    const offer = suggestion?.id === annotation.id ? suggestion : null;
    return <div className="review-inline-note" data-kind={annotation.kind} data-closing={editor.closing} inert={editor.closing}
      role="group" aria-label={`${annotationLabels[annotation.kind]} on: ${quote}`}
      onAnimationEnd={event => {
        if (event.target !== event.currentTarget || !editor.closing) return;
        setEditor(current => current?.annotation.id === annotation.id && current.closing ? null : current);
      }}>
      <div className="review-note-kind" role="group" aria-label="Annotation type">
        {(Object.keys(annotationLabels) as AnnotationTool[]).map(kind => <button key={kind} type="button"
          aria-pressed={annotation.kind === kind} data-kind={kind}
          onClick={() => saveAnnotation({ ...annotation, kind })}>{annotationLabels[kind]}</button>)}
      </div>
      <blockquote data-kind={annotation.kind}>{quote}</blockquote>
      <label className="review-note-field">
        <span>{annotation.speaker === 'student' ? 'What they could have said instead' : 'What they could have said next'}</span>
        <GrowingTextarea className="review-ruled-input review-turn-note" maxLength={4000} value={annotation.note}
          onChange={event => saveAnnotation({ ...annotation, note: event.target.value })} />
      </label>
      {offer && <div className="review-suggestion" role="status">
        <span className="review-suggestion-source">{offer.source === 'ai' ? 'AI suggestion' : 'Suggestion from the question bank'}</span>
        <p>“{offer.text}”</p>
        <div className="review-note-actions">
          <button type="button" className="teacher-primary" onClick={() => {
            saveAnnotation({ ...annotation, note: offer.text });
            setSuggestion(null);
          }}>Use suggestion</button>
          <button type="button" className="secondary" onClick={() => setSuggestion(null)}>Dismiss</button>
        </div>
      </div>}
      <button className="secondary review-suggest" type="button" disabled={suggesting !== null}
        onClick={() => void suggestWording(annotation, quote)}>
        <span aria-hidden="true">✦ </span>
        {suggesting === annotation.id ? 'Finding wording…' : offer || annotation.note.trim() ? 'Suggest another wording with AI' : 'Suggest wording with AI'}
      </button>
      <label className="review-note-field">
        <span>Comment</span>
        <GrowingTextarea className="review-ruled-input review-turn-note" maxLength={4000} value={annotation.follow_up ?? ''}
          onChange={event => saveAnnotation({ ...annotation, follow_up: event.target.value })} />
      </label>
      <div className="review-note-actions">
        <button className="secondary" type="button" onClick={() => setEditor(closeInlineEditor)}>Done</button>
        {saved && <button className="secondary review-remove" type="button" onClick={() => {
          updateAnnotations(items => items.filter(mark => mark.id !== annotation.id));
          setEditor(closeInlineEditor);
        }}>Remove {annotationLabels[annotation.kind].toLowerCase()}</button>}
      </div>
    </div>;
  }

  /** The margin beside one line: a card per annotation, or the open editor in place of its card. */
  function renderMargin(sequence: number, speaker: Speaker, text: string) {
    const editing = editor && editor.annotation.sequence === sequence && editor.annotation.speaker === speaker ? editor.annotation.id : null;
    const marks = marksOn(feedback.annotations, sequence, speaker, text).sort((a, b) => a.start - b.start);
    const editingNew = editing && !marks.some(mark => mark.id === editing);
    return <div className="review-margin">
      {marks.map(mark => {
        if (mark.id === editing) return <div key={mark.id}>{renderEditor()}</div>;
        if (!mark.note.trim() && !mark.follow_up?.trim()) return null;
        const excerpt = text.slice(mark.start, mark.end);
        return <button type="button" key={mark.id} className="review-margin-card" data-kind={mark.kind} data-review-comment
          aria-label={`${annotationLabels[mark.kind]} on: ${excerpt}`} onClick={() => openEditor(mark)}>
          {mark.note.trim() && <span className="review-margin-said"><b>Could have said:</b> {mark.note}</span>}
          {mark.follow_up?.trim() && <span className="review-margin-comment">{mark.follow_up}</span>}
        </button>;
      })}
      {editingNew && renderEditor()}
    </div>;
  }

  /** Cue highlight tags under the line that dropped the cue. Keyword-matched, so the teacher has the final say. */
  function cueNotes(sequence: number, from: 'Patient' | 'companion') {
    return analysis.cues.filter((cue: PatientCue) => cue.sequence === sequence && (cue.speaker === 'Patient') === (from === 'Patient'))
      .map(cue => <p key={cue.id} className="review-cue" data-explored={cue.explored}>
        <span className="review-cue-tag">{cueTag(cue)}</span> “{cue.quote}” <b>{cueVerdict(cue).replace(/"(.*)"/, '“$1”')}</b>
      </p>);
  }

  let lineNumber = 0;
  function renderLine(sequence: number, speaker: Speaker, text: string, extra?: ReactNode) {
    lineNumber += 1;
    return <div className={`review-line review-turn review-turn--${speaker}`} data-sequence={sequence}>
      <p className="review-line-text">
        <span className="speaker">{speaker === 'student' ? 'Student' : 'Patient'} <span className="review-line-number">[{lineNumber}]</span>:</span>{' '}
        <TranscriptLine sequence={sequence} speaker={speaker} text={text} annotations={feedback.annotations}
          activeId={editor?.closing ? undefined : editor?.annotation.id} onSelect={() => applySelection(tool)}
          onOpen={openEditor} />
        {extra}
      </p>
      {renderMargin(sequence, speaker, text)}
    </div>;
  }

  const scored = CRITERIA.flatMap(criterion => feedback.grade.scores[criterion.key] ?? []);
  const scoreTotal = scored.reduce((total, value) => total + value, 0);
  const penalties = communicationPenalties(item, feedback);
  const withdrawal = withdrawalOf(item);
  const grade = overallGrade(feedback.grade.scores, penalties.points);
  const toggleDeduction = (sequence: number) => update({ dismissed_penalties: penalties.incidents.find(entry => entry.sequence === sequence)?.dismissed
    ? (feedback.dismissed_penalties ?? []).filter(value => value !== sequence)
    : [...(feedback.dismissed_penalties ?? []), sequence] });
  const submitted = new Date(item.submitted_at).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });
  const found = analysis.expected.filter(fact => analysis.revealed.has(fact));
  const list = (items: string[]) => items.length ? items.join(', ') : 'none';

  return <section className="review" aria-label={`Review of ${item.student} · ${item.session.case.title}`}>
    <div className="review-toolbar">
      <button type="button" className="secondary" onClick={onBack}>← All submissions</button>
      <div className="review-transcript-tools" role="group" aria-label="Transcript tools" data-review-comment>
        {(Object.keys(annotationLabels) as AnnotationTool[]).map(kind => <button className="secondary" type="button"
          key={kind} data-kind={kind} aria-pressed={tool === kind} disabled={!review}
          onMouseDown={event => event.preventDefault()} onClick={() => {
            setTool(kind);
            applySelection(kind);
          }}><span className="review-tool-swatch" aria-hidden="true" />{annotationLabels[kind]}</button>)}
      </div>
      <button type="button" className="secondary review-jump"
        onClick={() => document.getElementById('review-grade-title')?.scrollIntoView({ block: 'start',
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>
        {grade ? `Grade: ${grade.label}` : 'Grade and feedback'} ↓</button>
      <div className="review-share" data-review-comment>
        <button type="button" className="secondary" disabled={!review || sharing !== null} onClick={() => void downloadPdf()}>
          {sharing === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}</button>
        <button type="button" className="teacher-primary" disabled={!review || sharing !== null || generating || !!previewDraft} onClick={() => void sendToStudent()}
          title={sentAt ? 'The student sees your latest changes. Sending again copies their link.' : undefined}>
          {sharing === 'sending' ? 'Sending…' : sentAt ? 'Sent ✓ Copy student link' : 'Send to student'}</button>
      </div>
      <span className="review-status" role="status">{shareMessage || status || 'Changes save automatically.'}</span>
    </div>

    {loadError && <p role="alert" className="progress-error">{loadError}</p>}

    <div className="review-doc-layout">
      <aside className="teacher-panel review-patient" aria-label="Patient and case key">
        <h3>{item.session.case.patient_name}</h3>
        {asset && <>
          <div className="teacher-view-controls" role="group" aria-label="Model view">
            <button className="secondary" type="button" aria-pressed={view === 'face'} onClick={() => setView('face')}>Face</button>
            <button className="secondary" type="button" aria-pressed={view === 'body'} onClick={() => setView('body')}>Full body</button>
          </div>
          <div className="review-model"><PatientModel asset={asset} view={view} name={item.session.case.patient_name} /></div>
        </>}
        <dl className="review-diagnosis">
          <dt>Student diagnosis</dt><dd>{item.diagnosis || 'No diagnosis entered'}</dd>
          <dt>Case diagnosis</dt><dd>{review?.diagnosis ?? item.expected_diagnosis}</dd>
        </dl>
        {!!analysis.expected.length && <>
          <h4>Key facts</h4>
          <ul className="review-facts">{analysis.expected.map(fact => <li key={fact}
            className={analysis.revealed.has(fact) ? 'found' : 'missed'}>
            <span aria-hidden="true">{analysis.revealed.has(fact) ? '✓' : '✗'}</span>
            {topicLabel(fact)}<span className="visually-hidden">{analysis.revealed.has(fact) ? ', uncovered' : ', missed'}</span>
          </li>)}</ul>
        </>}
      </aside>
    <article className="review-doc">
      <header className="review-doc-head">
        <h2 id="review-title" ref={title} tabIndex={-1}>Consultation review</h2>
        <p className="review-case">{item.session.case.title}</p>
        <dl className="review-meta">
          <div><dt>Student:</dt><dd>{item.student}</dd></div>
          <div><dt>Patient:</dt><dd>{item.session.case.patient_name}</dd></div>
          <div><dt>Submitted:</dt><dd>{submitted}</dd></div>
        </dl>
      </header>

      <section className="review-abstract" aria-labelledby="review-summary-title">
        <h3 id="review-summary-title">Summary</h3>
        <p><b>Student diagnosis:</b> {item.diagnosis || 'none entered'}</p>
        <p><b>Case diagnosis:</b> {review?.diagnosis ?? item.expected_diagnosis}</p>
        <p><b>Case checklist ({found.length} of {analysis.expected.length} captured):</b> {list(found.map(topicLabel))}.
          {!!analysis.missed.length && <> <b>Missed:</b> {list(analysis.missed.map(topicLabel))}.</>}</p>
        {!!analysis.cues.length && <p><b>Cue highlights ({analysis.cues.filter(cue => cue.explored).length} of {analysis.cues.length} picked up):</b>
          {' '}{analysis.cues.filter(cue => !cue.explored).length
            ? <>glossed over {analysis.cues.filter(cue => !cue.explored).map(cue => `“${cue.quote}”`).join(', ')}, tagged in the transcript below.</>
            : 'every cue was followed up.'}</p>}
        {!!analysis.skippedExams.length && <p><b>Examinations not performed:</b> {list(analysis.skippedExams.map(exam => exam.label))}.</p>}
        {!!penalties.incidents.length && <p><b>Communication deductions:</b> {penalties.points} point{penalties.points === 1 ? '' : 's'} off the grade
          {penalties.incidents.some(entry => entry.dismissed) ? ` (${penalties.incidents.filter(entry => entry.dismissed).length} dismissed)` : ''}.</p>}
        {withdrawal && <p><b>The patient ended the consultation:</b> “{withdrawal.closing_line}”</p>}
      </section>

      {review && <section className="review-doc-section" aria-label="Cue summary">
        <h3>Cue summary</h3>
        {review.evaluation ? <CueOutcomes cues={review.evaluation.cues_analysis} /> :
          <p>Generate an AI draft to see which cues the student followed up.</p>}
        {!!review.unheard_cues?.length && <details><summary>Authored cues without a recorded line ({review.unheard_cues.length})</summary>
          <ul>{review.unheard_cues.map(cue => <li key={cue.id}>{cue.trigger}</li>)}</ul>
        </details>}
      </section>}
      <section className="review-doc-section review-dialogue" aria-labelledby="review-dialogue-title" ref={transcript}>
        <h3 id="review-dialogue-title">1. Transcript</h3>
        <ul className="review-legend" aria-label="What can be annotated">
          <li data-kind="dialogue"><b>Student and patient</b> Select words to highlight, strike through or comment.</li>
          <li data-kind="exam"><b>Context</b> Exams and companion statements support the review.</li>
          <li data-kind="cue"><b>Cue highlights</b> Worries, hesitations and asides, and whether the student picked them up.</li>
        </ul>
        <div className="review-script">
          {renderLine(0, 'patient', item.session.opening.text)}
          {item.session.companion && <p className="review-companion">
            <strong>{item.session.companion.name}</strong>
            <span className="review-companion-relation">{item.session.companion.relation}</span>
            {' '}{item.session.companion.intro}
          </p>}
          {history.map(turn => {
            if (turn.kind === 'exam') return <div key={turn.sequence} className="review-exam" title="Examinations are shown for context and can't be annotated.">
              <span className="review-exam-tag">Examination</span>
              <p>{turn.region}, {turn.action?.replaceAll('_', ' ')}. {turn.finding || turn.reply.text}</p>
            </div>;
            const own = feedback.turns[turn.sequence];
            const speaker = turn.student_text ? 'student' : 'patient';
            const line = turn.student_text || turn.reply.text;
            return <div key={turn.sequence} className={`review-exchange${own?.mark ? ` review-exchange--${own.mark}` : ''}`}>
              {turn.student_text !== undefined && renderLine(turn.sequence, 'student', turn.student_text ?? '')}
              {penalties.incidents.filter(entry => entry.sequence === turn.sequence).map(entry =>
                <p key="incident" className="review-incident" data-dismissed={entry.dismissed}>
                  <b>Communication deduction:</b> the student {incidentReason(entry.incident)} (“{entry.incident.quote}”).
                  {' '}{entry.dismissed ? 'Dismissed, no points deducted.' : '1 point off the grade.'}
                  <button type="button" className="secondary" disabled={!review} onClick={() => toggleDeduction(entry.sequence)}>
                    {entry.dismissed ? 'Restore deduction' : 'Dismiss deduction'}</button>
                </p>)}
              {/* Line controls trail the patient's reply, so they never cover transcript text. */}
              {renderLine(turn.sequence, 'patient', turn.reply.text, <span className="review-marks" role="group" aria-label={`Feedback on: ${turn.student_text}`}>
                <button type="button" aria-pressed={own?.mark === 'good'}
                  onClick={() => updateTurn(turn.sequence, { mark: own?.mark === 'good' ? null : 'good' })}>✓ Good</button>
                <button type="button" aria-pressed={own?.mark === 'improve'}
                  onClick={() => updateTurn(turn.sequence, { mark: own?.mark === 'improve' ? null : 'improve' })}>✎ To improve</button>
                <button type="button" data-review-comment disabled={!review || !line.length}
                  onClick={() => applyTool('comment', { sequence: turn.sequence, speaker, start: 0, end: line.length })}>Comment on line</button>
              </span>)}
              {cueNotes(turn.sequence, 'Patient')}
              {turn.companion_line && <p className="review-companion" title="Companion statement shown for context">
                <strong>{turn.companion_line.name}</strong> {turn.companion_line.text}
              </p>}
              {cueNotes(turn.sequence, 'companion')}
              {withdrawal?.sequence === turn.sequence && <p className="review-withdrawal">The patient ended the consultation here.</p>}
            </div>;
          })}
          {!history.length && <p>No interview turns or examinations recorded.</p>}
        </div>
      </section>

      <section className="review-doc-section" aria-labelledby="review-work-title">
        <h3 id="review-work-title">2. Student’s written work</h3>
        {!item.notes.trim() && !item.plan.trim() ? <p>No notes or plan submitted.</p> : <>
          <h4>Notes</h4><p className="teacher-verbatim">{item.notes.trim() || 'None.'}</p>
          <h4>Plan</h4><p className="teacher-verbatim">{item.plan.trim() || 'None.'}</p>
        </>}
      </section>

      <section className="review-doc-section review-grade" aria-labelledby="review-grade-title">
        <h3 id="review-grade-title">3. Grade</h3>
        <CounselingScore history={item.session.history} />
        <div className="review-draft-actions">
          <button type="button" className="secondary" disabled={!review || generating || !!previewDraft || sharing === 'sending'}
            onClick={() => void generateDraft()}>{generating ? 'Generating AI draft…' : 'Generate AI Draft'}</button>
          {review?.evaluation && !feedback.ai_draft && !previewDraft && <span role="status">Draft ready.</span>}
          {((feedback.ai_draft && !sentAt) || previewDraft) && <span className="review-draft-badge">AI Draft — review before sending</span>}
        </div>
        {draftError && <p role="alert">{draftError}</p>}
        {previewDraft && <div className="review-draft-preview" aria-label="Proposed draft">
          <p>{sentAt ? 'Applying this draft will update the review already shared with the student.' : 'Applying this draft will replace your scores and the two feedback fields.'}</p>
          <ul>{CRITERIA.map(({key, label}) => <li key={key}>{label} · {previewDraft.rubric_draft[draftCriteria[key]].score}/5</li>)}</ul>
          <p><b>What went well</b> {previewDraft.teacher_feedback_draft.what_went_well.join(' ')}</p>
          <p><b>What to improve</b> {previewDraft.teacher_feedback_draft.what_to_improve.join(' ')}</p>
          <button type="button" className="secondary" onClick={() => setPreviewDraft(undefined)}>Keep my feedback</button>{' '}
          <button type="button" className="teacher-primary" onClick={() => applyDraft(previewDraft)}>{sentAt ? 'Apply to shared review' : 'Replace with AI draft'}</button>
        </div>}
        <table className="review-rubric">
          <thead><tr><th scope="col">Criterion</th><th scope="col">Score (1 poor – 5 excellent)</th></tr></thead>
          <tbody>{CRITERIA.map(criterion => <tr key={criterion.key}>
            <th scope="row">{criterion.label}<span>{criterion.description}</span></th>
            <td><fieldset className="review-scale" disabled={!review} aria-label={criterion.label}>
              {SCORE_LABELS.map((label, index) => <label key={label} title={label}>
                <input type="radio" name={`${sessionId}-${criterion.key}`} value={index + 1}
                  checked={feedback.grade.scores[criterion.key] === index + 1}
                  onChange={() => updateGrade({ scores: { ...feedback.grade.scores, [criterion.key]: index + 1 } })} />
                <span>{index + 1}</span><span className="visually-hidden"> {label}</span>
              </label>)}
            </fieldset>
              {criterion.key === 'reasoning' && item.diagnosis.trim() && <details>
                <summary>View submitted diagnosis</summary>
                <p className="teacher-verbatim">{item.diagnosis}</p>
                {item.clinical_reasoning && <p className="teacher-verbatim">{item.clinical_reasoning}</p>}
              </details>}
              {review?.evaluation && <small className="review-draft-rationale">Draft rationale · {review.evaluation.rubric_draft[draftCriteria[criterion.key]].rationale}</small>}
            </td>
          </tr>)}</tbody>
          <tfoot>
            {!!penalties.incidents.length && <tr><th scope="row">Communication deductions</th><td>−{penalties.points}</td></tr>}
            <tr><th scope="row">Total</th><td>{scored.length
              ? `${Math.max(0, scoreTotal - penalties.points)}/${scored.length * 5}${scored.length < CRITERIA.length ? ` (${CRITERIA.length - scored.length} not scored)` : ''}`
              : 'Not scored'}</td></tr>
          </tfoot>
        </table>
        <p className="review-overall" aria-live="polite" data-rating={grade?.rating}>
          <b>Overall grade:</b> {grade ? <><strong>{grade.label}</strong>, {grade.points}/{grade.max} points</> : 'scored once all four criteria have a score.'}
        </p>
        <ol className="review-bands" aria-label="Grade bands">
          {bandRanges().map(band => <li key={band.rating} data-rating={band.rating} aria-current={grade?.rating === band.rating || undefined}>
            {band.label} <span>{band.min === band.max ? band.min : band.min === 0 ? `below ${band.max + 1}` : `${band.min}–${band.max}`}</span>
          </li>)}
        </ol>
        {scored.length > 0 && <div className="review-note-actions">
          <button type="button" className="secondary" disabled={!review} onClick={() => updateGrade({ scores: {} })}>Clear scores</button>
        </div>}
      </section>

      <section className="review-doc-section review-feedback" aria-labelledby="review-feedback-title">
        <h3 id="review-feedback-title">4. Teacher feedback</h3>
        <div className="review-notes">
          <label htmlFor={ids.well}>What went well</label>
          <GrowingTextarea className="review-ruled-input" id={ids.well} value={feedback.went_well} maxLength={4000} disabled={!review}
            onChange={event => update({ went_well: event.target.value })} />
          <label htmlFor={ids.improve}>What to improve</label>
          <div className="review-chips" role="group" aria-label="Quick feedback">
            {feedbackChips.map(([label, sentence]) => <button type="button" className="secondary" key={label}
              disabled={!review || feedback.to_improve.includes(sentence) || feedback.to_improve.trimEnd().length + 1 + sentence.length > 4000}
              onClick={() => update({ to_improve: [feedback.to_improve.trimEnd(), sentence].filter(Boolean).join('\n') })}>+ {label}</button>)}
          </div>
          <GrowingTextarea className="review-ruled-input" id={ids.improve} value={feedback.to_improve} maxLength={4000} disabled={!review}
            onChange={event => update({ to_improve: event.target.value })} />
          <label htmlFor={ids.notes}>Further thoughts</label>
          <GrowingTextarea className="review-ruled-input" id={ids.notes} value={feedback.notes} maxLength={4000} disabled={!review}
            onChange={event => update({ notes: event.target.value })} />
        </div>
        <details className="review-whiteboard" onToggle={event => setBoardOpen(event.currentTarget.open)}>
          <summary>Whiteboard</summary>
          {boardOpen && <Whiteboard value={feedback.board ?? EMPTY_BOARD} disabled={!review}
            onChange={board => update({ board })} />}
        </details>
      </section>
    </article>
    </div>
  </section>;
}
