import { useEffect, useState, type FormEvent } from 'react';
import { caseRequest, CaseRequestError } from '../encounter/api';
import { overallGrade, bandRanges } from '../../shared/grading.js';
import TranscriptLine, { marksOn, type Speaker } from './TranscriptLine';
import { CRITERIA, communicationPenalties, downloadReviewPdf, incidentReason, submittedLabel, summarise, topicLabel, withdrawalOf, type Feedback, type Review, type ReviewSubmission } from './reviewDocument';
import { reviewHref, submittedConsultations } from './studentReviews';
import './teaching.css';
import './review.css';

interface StudentCopy { submission: ReviewSubmission; review: Review & { feedback: NonNullable<Review['feedback']> } }

const EMPTY: Feedback = { went_well: '', to_improve: '', notes: '', turns: {}, annotations: [], grade: { scores: {} } };
const list = (items: string[]) => items.length ? items.join(', ') : 'none';
const noop = () => {};

/** The student's read-only copy of a review their teacher has sent. */
export default function StudentReview({ id, onBack }: { id: string; onBack(): void }) {
  const [copy, setCopy] = useState<StudentCopy>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    caseRequest<StudentCopy>(`/api/v1/teaching/reviews/${encodeURIComponent(id)}`).then(setCopy, failure => setError(
      failure instanceof CaseRequestError ? failure.message : 'The review service is not reachable. Try again in a moment.'));
  }, [id]);

  const header = <div className="review-toolbar">
    <button type="button" className="secondary" onClick={onBack}>← Back</button>
    <span className="review-status">{copy?.review.feedback.sent_at ? `Sent by your teacher ${submittedLabel(copy.review.feedback.sent_at)}` : ''}</span>
    {copy && <button type="button" className="teacher-primary" disabled={busy} onClick={() => {
      setBusy(true);
      void downloadReviewPdf(copy.submission, copy.review, { ...EMPTY, ...copy.review.feedback })
        .catch(() => setError('Unable to create the PDF.')).finally(() => setBusy(false));
    }}>{busy ? 'Preparing PDF…' : 'Download PDF'}</button>}
  </div>;

  if (!copy) return <main className="teacher"><div className="teacher-content"><section className="review" aria-label="Teacher review">
    {header}
    {error ? <p role="alert" className="progress-error">{error}</p> : <p role="status">Loading your review…</p>}
  </section></div></main>;

  const { submission, review } = copy;
  const feedback: Feedback = { ...EMPTY, ...review.feedback };
  const facts = summarise(submission, review);
  const penalties = communicationPenalties(submission, feedback);
  const withdrawal = withdrawalOf(submission);
  const grade = overallGrade(feedback.grade.scores, penalties.points);
  const scored = CRITERIA.flatMap(criterion => feedback.grade.scores[criterion.key] ?? []);
  let number = 0;

  function renderLine(sequence: number, speaker: Speaker, text: string) {
    number += 1;
    const notes = marksOn(feedback.annotations, sequence, speaker, text).filter(mark => mark.note.trim() || mark.follow_up?.trim());
    return <div className={`review-line review-turn review-turn--${speaker}`}>
      <p className="review-line-text">
        <span className="speaker">{speaker === 'student' ? 'You' : 'Patient'} <span className="review-line-number">[{number}]</span>:</span>{' '}
        <TranscriptLine sequence={sequence} speaker={speaker} text={text} annotations={feedback.annotations} onSelect={noop} onOpen={noop} />
      </p>
      <div className="review-margin">{notes.map(mark => <div key={mark.id} className="review-margin-card" data-kind={mark.kind}>
        {mark.note.trim() && <span className="review-margin-said"><b>Could have said:</b> {mark.note}</span>}
        {mark.follow_up?.trim() && <span className="review-margin-comment">{mark.follow_up}</span>}
      </div>)}</div>
    </div>;
  }

  const written = ([['What went well', feedback.went_well], ['What to improve', feedback.to_improve], ['Further thoughts', feedback.notes]] as const)
    .filter(([, text]) => text.trim());

  return <main className="teacher"><div className="teacher-content"><section className="review review--student" aria-label={`Teacher review of ${submission.session.case.title}`}>
    {header}
    {error && <p role="alert" className="progress-error">{error}</p>}
    <article className="review-doc">
      <header className="review-doc-head">
        <h1 id="review-title">Consultation review</h1>
        <p className="review-case">{submission.session.case.title}</p>
        <dl className="review-meta">
          <div><dt>Student:</dt><dd>{submission.student}</dd></div>
          <div><dt>Patient:</dt><dd>{submission.session.case.patient_name}</dd></div>
          <div><dt>Submitted:</dt><dd>{submittedLabel(submission.submitted_at)}</dd></div>
        </dl>
      </header>

      <section className="review-abstract" aria-labelledby="review-summary-title">
        <h2 id="review-summary-title">Summary</h2>
        <p><b>Your diagnosis:</b> {submission.diagnosis || 'none entered'}</p>
        <p><b>Case diagnosis:</b> {review.diagnosis}</p>
        <p><b>Case checklist ({facts.found.length} of {facts.expected.length} captured):</b> {list(facts.found.map(topicLabel))}.
          {facts.checklistDetails.map(({ label, topics }) => <span key={label}> <b>{label}:</b> {topics.map(topicLabel).join(', ')}.</span>)}</p>
        {!!facts.skippedExams.length && <p><b>Examinations not performed:</b> {list(facts.skippedExams.map(exam => exam.label))}.</p>}
        {penalties.points > 0 && <p><b>Communication deductions:</b> {penalties.points} point{penalties.points === 1 ? '' : 's'} off your grade. See the marked lines below.</p>}
        {withdrawal && <p><b>The patient ended the consultation:</b> “{withdrawal.closing_line}”</p>}
      </section>

      <section className="review-doc-section" aria-labelledby="student-feedback-title">
        <h2 id="student-feedback-title">Your teacher’s feedback</h2>
        <p className="review-overall" data-rating={grade?.rating}><b>Overall grade:</b> {grade
          ? <><strong>{grade.label}</strong>, {grade.points}/{grade.max} points</> : 'not graded yet'}</p>
        {written.length ? written.map(([title, text]) => <div key={title}>
          <h3>{title}</h3><p className="teacher-verbatim">{text.trim()}</p>
        </div>) : <p>Your teacher left notes on the transcript below.</p>}
      </section>

      <section className="review-doc-section review-dialogue" aria-labelledby="student-transcript-title">
        <h2 id="student-transcript-title">Transcript with your teacher’s notes</h2>
        <div className="review-script">
          {renderLine(0, 'patient', submission.session.opening.text)}
          {submission.session.companion && <p className="review-companion">
            <strong>{submission.session.companion.name}</strong>
            <span className="review-companion-relation">{submission.session.companion.relation}</span>
            {' '}{submission.session.companion.intro}
          </p>}
          {facts.history.map(turn => {
            if (turn.kind === 'exam') return <div key={turn.sequence} className="review-exam">
              <span className="review-exam-tag">Examination</span>
              <p>{turn.region}, {turn.action?.replaceAll('_', ' ')}. {turn.finding || turn.reply.text}</p>
            </div>;
            const mark = feedback.turns[turn.sequence]?.mark;
            return <div key={turn.sequence} className={`review-exchange${mark ? ` review-exchange--${mark}` : ''}`}>
              {turn.student_text !== undefined && renderLine(turn.sequence, 'student', turn.student_text ?? '')}
              {penalties.incidents.filter(entry => entry.sequence === turn.sequence && !entry.dismissed).map(entry =>
                <p key="incident" className="review-incident"><b>Communication deduction:</b> you {incidentReason(entry.incident)} (“{entry.incident.quote}”). 1 point off your grade.</p>)}
              {renderLine(turn.sequence, 'patient', turn.reply.text)}
              {turn.companion_line && <p className="review-companion" title="Companion statement shown for context">
                <strong>{turn.companion_line.name}</strong> {turn.companion_line.text}
              </p>}
              {withdrawal?.sequence === turn.sequence && <p className="review-withdrawal">The patient ended the consultation here.</p>}
              {mark && <p className="review-mark-label">{mark === 'good' ? 'Your teacher marked this exchange good.' : 'Your teacher marked this exchange to improve.'}</p>}
            </div>;
          })}
        </div>
      </section>

      <section className="review-doc-section" aria-labelledby="student-grade-title">
        <h2 id="student-grade-title">Grade</h2>
        <table className="review-rubric">
          <thead><tr><th scope="col">Criterion</th><th scope="col">Score</th></tr></thead>
          <tbody>{CRITERIA.map(criterion => <tr key={criterion.key}>
            <th scope="row">{criterion.label}<span>{criterion.description}</span></th>
            <td>{feedback.grade.scores[criterion.key] ? `${feedback.grade.scores[criterion.key]} / 5` : 'Not scored'}</td>
          </tr>)}</tbody>
          <tfoot>
            {penalties.points > 0 && <tr><th scope="row">Communication deductions</th><td>−{penalties.points}</td></tr>}
            <tr><th scope="row">Total</th><td>{scored.length ? `${Math.max(0, scored.reduce((sum, value) => sum + value, 0) - penalties.points)}/${scored.length * 5}` : 'Not scored'}</td></tr>
          </tfoot>
        </table>
        <ol className="review-bands" aria-label="Grade bands">
          {bandRanges().map(band => <li key={band.rating} data-rating={band.rating} aria-current={grade?.rating === band.rating || undefined}>
            {band.label} <span>{band.min === 0 ? `below ${band.max + 1}` : `${band.min}–${band.max}`}</span>
          </li>)}
        </ol>
      </section>

      <section className="review-doc-section" aria-labelledby="student-work-title">
        <h2 id="student-work-title">Your written work</h2>
        {!submission.notes.trim() && !submission.plan.trim() ? <p>No notes or plan submitted.</p> : <>
          <h3>Notes</h3><p className="teacher-verbatim">{submission.notes.trim() || 'None.'}</p>
          <h3>Plan</h3><p className="teacher-verbatim">{submission.plan.trim() || 'None.'}</p>
        </>}
      </section>
    </article>
  </section></div></main>;
}

type Status = { title: string; grade: string } | 'waiting' | 'error';

/** The student's submitted consultations on this browser, with their teacher's reviews once sent. */
export function MyReviews() {
  const [items] = useState(submittedConsultations);
  const [status, setStatus] = useState<Record<string, Status>>({});
  useEffect(() => {
    for (const item of items) {
      caseRequest<StudentCopy>(`/api/v1/teaching/reviews/${encodeURIComponent(item.id)}`).then(copy => {
        const grade = overallGrade(copy.review.feedback.grade?.scores, communicationPenalties(copy.submission, copy.review.feedback).points);
        setStatus(current => ({ ...current, [item.id]: { title: copy.submission.session.case.title, grade: grade ? `${grade.label}, ${grade.points}/${grade.max}` : 'Not graded' } }));
      }, failure => setStatus(current => ({ ...current, [item.id]: failure instanceof CaseRequestError && failure.status === 404 ? 'waiting' : 'error' })));
    }
  }, [items]);

  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  async function openByCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCodeError('');
    try {
      const found = await caseRequest<{ session_id: string }>(`/api/v1/teaching/reviews/code/${encodeURIComponent(code.trim())}`);
      location.href = reviewHref(found.session_id);
    } catch (failure) {
      setCodeError(failure instanceof CaseRequestError ? failure.message : 'The review service is not reachable. Try again in a moment.');
    }
  }
  const byCode = <form className="my-reviews-code" onSubmit={openByCode}>
    <label>Open with a review code<input value={code} onChange={event => setCode(event.target.value)} required
      placeholder="e.g. K7QM-2XPF" autoComplete="off" spellCheck={false} maxLength={12} /></label>
    <button type="submit" className="teacher-primary">Open review</button>
    {codeError && <p role="alert">{codeError}</p>}
  </form>;

  if (!items.length) return <>{byCode}<p>Consultations you submit from this browser also appear here. Your teacher’s review shows up once they send it.</p></>;
  return <>{byCode}<ul className="my-reviews">{items.map(item => {
    const state = status[item.id];
    return <li key={item.id}>
      {state && typeof state === 'object'
        ? <a href={reviewHref(item.id)}><strong>{state.title}</strong><span>Review ready · {state.grade}</span></a>
        : <div><strong>Submitted {submittedLabel(item.submitted_at)}</strong>
          <span>{state === 'waiting' ? 'Waiting for your teacher' : state === 'error' ? 'Could not check. Try again later.' : 'Checking…'}</span>
          {item.code && <span>Review code {item.code}</span>}</div>}
    </li>;
  })}</ul></>;
}
