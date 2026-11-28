import { useEffect, useState } from 'react';
import { caseRequest } from '../encounter/api';
import { Empty, Section, Tag } from './DebriefSections';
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
  return <Section wide id="debrief-bad-news" title="Breaking the news (SPIKES)"
    badge={review && <Tag tone={met === review.steps.length ? 'good' : met >= review.steps.length - 2 ? 'warn' : 'bad'}>
      {met} of {review.steps.length} steps</Tag>}>
    {!review ? <Empty title={error ? 'Review unavailable' : 'Loading the results visit…'}>{error}</Empty> : <>
      <p><strong>{review.report.test}:</strong> {review.report.finding}</p>
      <p className="debrief-meta">{review.report.teaching}</p>
      <p><Tag tone={review.settled ? 'good' : 'bad'}>{review.settled ? 'Patient settled' : 'Patient not settled'}</Tag> {review.outcome}</p>
      <ol className="spikes-steps">{review.steps.map(step => <li key={step.id} className={step.met ? 'met' : 'missed'}>
        <span className="spikes-letter" aria-hidden="true">{step.letter}</span>
        <div>
          <strong>{step.label}</strong> <span className="debrief-meta">{step.met ? 'Met' : 'Missed'}</span>
          {step.evidence.slice(0, 2).map(item => <p key={`${step.id}:${item.sequence}`} className="debrief-quote">
            Turn {item.sequence}: “{item.quote}”</p>)}
          {!step.met && TIPS[step.id] && <p className="debrief-ask">{TIPS[step.id]}</p>}
        </div>
      </li>)}</ol>
      <h3>How the news landed</h3>
      <ul className="debrief-list compact">
        <li>{review.disclosure.sequence == null ? 'The result was never given.'
          : `News given at turn ${review.disclosure.sequence}, after ${review.disclosure.turns_before_news} turn${review.disclosure.turns_before_news === 1 ? '' : 's'} of preparation${review.disclosure.blunt ? ', without warning: it landed hard.' : '.'}`}</li>
        {review.disclosure.unexplained_jargon.length > 0 && <li>Unexplained terms: {review.disclosure.unexplained_jargon.join(', ')}.</li>}
        <li>Emotional reactions: {review.cues.offered} offered, {review.cues.answered} acknowledged, {review.cues.missed} passed over.</li>
        {review.cues.missed_evidence.map(item => <li key={item.sequence} className="missed">
          Turn {item.sequence}, moved on while the patient was upset: “{item.quote}”</li>)}
      </ul>
    </>}
  </Section>;
}
