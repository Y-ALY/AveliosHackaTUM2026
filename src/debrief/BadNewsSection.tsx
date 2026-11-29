import { useEffect, useState } from 'react';
import { caseRequest } from '../encounter/api';
import '../results/results.css';

interface Quote { sequence: number; quote: string }
export interface ResultsReview {
  report: { test: string; finding: string; teaching: string };
  kind: 'bad' | 'mixed' | 'good';
  steps: { id: string; letter: string; label: string; met: boolean; evidence: Quote[] }[];
  disclosure: { sequence: number | null; warned: boolean; blunt: boolean; turns_before_news: number | null; unexplained_jargon: string[] };
  cues: { offered: number; answered: number; missed: number; missed_evidence: Quote[] };
  outcome: string;
  settled: boolean;
  turns: number;
}

/** What to practise next for each SPIKES step that was missed. */
const TIPS: Record<string, string> = {
  setting: 'Open by checking it is a good moment: “Is now a good time to talk about the results?”',
  perception: 'Before the news, ask what they already think: “What do you understand about why we did the X-ray?”',
  invitation: 'Ask how much they want to know: “Would you like me to go through the results in detail?”',
  accuracy: 'Read the report again before you speak. The patient believed what you said first.',
  knowledge: 'Give a warning shot (“I’m afraid it’s not the news we were hoping for”), then the result in plain words.',
  emotions: 'When the patient reacts, stop and name it before the plan: “I can see this is a lot to take in.”',
  strategy: 'Make the plan meet their worry about daily life, then check: “Does that make sense? Any questions?”',
};

/**
 * Breaking the news, scored on SPIKES (Baile et al. /**
 * Breaking the news, scored on SPIKES (Baile et al. 2000) by the case service from the results visit. Every step
 * quotes the student's own words, so a teacher can see why it was met or missed.
 */
export default function BadNewsSection({ casePath }: { casePath?: string }) {
  const [review, setReview] = useState<ResultsReview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!casePath) return;
    let live = true;
    caseRequest<ResultsReview>(`${casePath}/results-review`).then(result => { if (live) setReview(result); },
      failure => { if (live) setError(failure instanceof Error ? failure.message : 'The review is unavailable.'); });
    return () => { live = false; };
  }, [casePath]);
  const met = review?.steps.filter(step => step.met).length ?? 0;
  const missed = review?.steps.filter(step => !step.met) ?? [];
  return <section className="debrief-brief" id="debrief-bad-news" aria-labelledby="debrief-bad-news-title">
    <h2 id="debrief-bad-news-title">Breaking the news</h2>
    {!review ? <p role="status">{error ? `Review unavailable. ${error}` : 'Loading the results visit…'}</p> : <>
      <p><strong>SPIKES</strong> {met} of {review.steps.length} steps met. {review.settled ? 'The patient settled.' : 'The patient did not settle.'} {review.outcome}</p>
      <p>{review.disclosure.sequence == null ? 'The result was never given.'
        : `News given at turn ${review.disclosure.sequence}, after ${review.disclosure.turns_before_news} turn${review.disclosure.turns_before_news === 1 ? '' : 's'} of preparation${review.disclosure.blunt ? ', without warning: it landed hard.' : '.'}`}
        {' '}Emotional reactions: {review.cues.offered} offered, {review.cues.answered} acknowledged.</p>
      {missed[0] && TIPS[missed[0].id] && <p><strong>Next time</strong> {TIPS[missed[0].id]}</p>}
      <details className="debrief-disclosure">
        <summary>View SPIKES steps</summary>
        <p><strong>{review.report.test}:</strong> {review.report.finding} {review.report.teaching}</p>
        <ol className="spikes-steps">{review.steps.map(step => <li key={step.id} className={step.met ? 'met' : 'missed'}>
          <span className="spikes-letter" aria-hidden="true">{step.letter}</span>
          <div>
            <strong>{step.label}</strong> {step.met ? 'Met' : 'Missed'}
            {step.evidence.slice(0, 2).map(item => <p key={`${step.id}:${item.sequence}`}>Turn {item.sequence}: “{item.quote}”</p>)}
            {!step.met && TIPS[step.id] && <p>{TIPS[step.id]}</p>}
          </div>
        </li>)}</ol>
        {review.disclosure.unexplained_jargon.length > 0 && <p>Unexplained terms: {review.disclosure.unexplained_jargon.join(', ')}.</p>}
        {review.cues.missed_evidence.map(item => <p key={item.sequence}>Turn {item.sequence}, moved on while the patient was upset: “{item.quote}”</p>)}
      </details>
    </>}
  </section>;
}
