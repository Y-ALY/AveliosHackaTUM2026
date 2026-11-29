import { useEffect, useState } from 'react';
import { caseRequest, CaseRequestError } from '../encounter/api';
import type { EvaluationRequest, StudentEvaluation } from '../encounter/evaluation';
import { MAX_PER_CRITERION } from '../../shared/grading.js';
import { CRITERIA, type Review } from '../teaching/reviewDocument';
import TeachingSubmission from '../teaching/TeachingSubmission';
import { reviewHref } from '../teaching/studentReviews';
import CueOutcomes from './CueOutcomes';
import type { deliveredTranscript } from './transcriptEvidence';

export default function EvaluationCards({ evaluation, caseText, error, retry, sessionId, casePath, chart, evidence }: {
  evaluation?: StudentEvaluation;
  caseText?: boolean;
  error: boolean;
  retry(): void;
  sessionId?: string;
  casePath: string;
  chart: EvaluationRequest;
  evidence: ReturnType<typeof deliveredTranscript>;
}) {
  const [feedback, setFeedback] = useState<Review['feedback']>();
  const [reviewError, setReviewError] = useState(false);
  const [check, setCheck] = useState(0);
  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    setReviewError(false);
    caseRequest<{ review: Pick<Review, 'feedback'> }>(`/api/v1/teaching/reviews/${encodeURIComponent(sessionId)}`)
      .then(({ review }) => { if (active) setFeedback(review.feedback?.sent_at ? review.feedback : null); }, reason => {
        if (!active) return;
        setFeedback(null);
        setReviewError(!(reason instanceof CaseRequestError && reason.status === 404));
      });
    return () => { active = false; };
  }, [sessionId, check]);

  const status = error ? 'Evaluation unavailable.' : 'Evaluating the consultation…';
  const highlights = feedback?.annotations?.flatMap(mark => {
    const line = evidence.find(({ ref }) => ref.sequence === mark.sequence && ref.speaker === mark.speaker);
    if (mark.kind !== 'highlight' || !line || mark.start < 0 || mark.end > line.text.length) return [];
    const quote = line.text.slice(mark.start, mark.end);
    return quote ? [{ ...mark, quote }] : [];
  }) ?? [];

  return <div className="debrief-cards">
    {evaluation ? <>
      <section className="debrief-card debrief-card--wide" aria-labelledby="debrief-evaluation-cues">
        <h2 id="debrief-evaluation-cues">Cues from the conversation evaluation</h2>
        <CueOutcomes cues={evaluation.cues_analysis} />
      </section>
      <section className="debrief-card" aria-labelledby="debrief-jargon">
        <h2 id="debrief-jargon">Jargon &amp; empathy check</h2>
        {evaluation.jargon_flags.length ? <ul>{evaluation.jargon_flags.map((flag, i) => {
          const line = evidence[flag.transcript_index];
          return <li key={i}>
            {line?.ref.speaker === 'student' && <p className="debrief-quote"><span>Your words</span> <q>{line.text}</q></p>}
            <p>Try <q>{flag.plain_language_alternative}</q> for <q>{flag.term_used}</q>.</p>
          </li>;
        })}</ul> : <p>No jargon was flagged in your recorded wording.</p>}
      </section>
      <section className="debrief-card" aria-labelledby="debrief-ice">
        <h2 id="debrief-ice">ICE framework tracker</h2>
        <dl className="debrief-ice">{(['ideas', 'concerns', 'expectations'] as const).map(key => {
          const finding = evaluation.ice_coverage[key];
          return <div key={key}><dt>{key[0].toUpperCase() + key.slice(1)} <span className="cue-status" data-status={finding.covered ? 'caught' : 'missed'}>{finding.covered ? 'Covered' : 'Not covered'}</span></dt>
            {finding.quote && <dd><q>{finding.quote}</q></dd>}</div>;
        })}</dl>
      </section>
    </> : !caseText && <section className="debrief-card debrief-card--wide debrief-card--status" aria-labelledby="debrief-evaluation-status">
      <h2 id="debrief-evaluation-status">Conversation evaluation</h2>
      <p role="status">{status}</p>
      {error && <button type="button" className="text-button" onClick={retry}>Retry evaluation</button>}
    </section>}
    <section className="debrief-card debrief-card--wide" aria-labelledby="debrief-attending">
      <h2 id="debrief-attending">Attending physician’s review</h2>
      {feedback ? <>
        {CRITERIA.map(({ key, label }) => feedback.grade?.scores?.[key] != null && <p key={key}><b>{label}</b> {feedback.grade.scores[key]}/{MAX_PER_CRITERION}</p>)}
        {([['What went well', feedback.went_well], ['What to improve', feedback.to_improve], ['Further thoughts', feedback.notes]] as const)
          .map(([label, text]) => text?.trim() && <div key={label}><h3>{label}</h3><p className="debrief-verbatim">{text}</p></div>)}
        {!!highlights.length && <><h3>Teacher highlights</h3><ul>{highlights.map(mark => <li key={mark.id}>
          <q>{mark.quote}</q>{mark.note && <p>{mark.note}</p>}{mark.follow_up && <p>{mark.follow_up}</p>}
        </li>)}</ul></>}
        {sessionId && <a href={reviewHref(sessionId)}>Open released review</a>}
      </> : <>
        <p>{reviewError ? 'Could not check for a released review.' : sessionId && feedback === undefined ? 'Checking for a released review…' : 'No review has been released.'}
          {sessionId && <> <button type="button" className="text-button" onClick={() => setCheck(value => value + 1)}>Check for review</button></>}</p>
        {sessionId && <TeachingSubmission sessionId={sessionId} casePath={casePath} chart={chart} />}
      </>}
    </section>
  </div>;
}
