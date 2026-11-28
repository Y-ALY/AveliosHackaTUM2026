import { useEffect, useRef, useState } from 'react';

export type PlanDelivery = 'scripted' | 'played' | 'unconfirmed' | 'unavailable';
const deliveryText: Record<PlanDelivery, string> = {
  scripted: 'Scripted patient reaction.',
  played: 'Played in the live consultation.',
  unconfirmed: 'Voice playback could not be confirmed. Showing the scripted reaction.',
  unavailable: 'Live voice is unavailable. Showing the scripted reaction.',
};
type Reaction = { line: string; delivery: PlanDelivery | 'pending' };

/** "X-ray of the wrist" → "X-ray", "Ultrasound of the shoulder" → "ultrasound". */
const resultName = (test: string) => {
  const name = test.split(' of ')[0];
  return /^[A-Z]-/.test(name) ? name : name[0].toLowerCase() + name.slice(1);
};

export default function VisitClosure({ hasBooking, line, patientName, patientAdvice, live, onSpeakPlan, onPlanExplained, onDebrief, results }: {
  hasBooking: boolean; line?: string; patientName: string; live: boolean;
  /** The imaging result is back: go and tell the patient. */
  results?: { test: string; onStart: () => void; busy?: boolean };
  patientAdvice: string[];
  onSpeakPlan?: (line: string) => Promise<boolean>; onDebrief: () => void;
  onPlanExplained?: (line: string, delivery: PlanDelivery) => void;
}) {
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const timer = useRef<number | null>(null);
  const closed = useRef(false);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); timer.current = null; }, []);
  const firstName = patientName.split(' ')[0];

  async function closeVisit() {
    if (timer.current !== null || closed.current || !line) return;
    const report = (delivery: PlanDelivery) => {
      closed.current = delivery === 'played' || delivery === 'scripted';
      setReaction({ line, delivery });
      onPlanExplained?.(line, delivery);
    };
    if (!live || !onSpeakPlan) {
      report(live ? 'unavailable' : 'scripted');
      return;
    }
    setReaction({ line, delivery: 'pending' });
    const deadline = window.setTimeout(() => {
      timer.current = null;
      report('unconfirmed');
    }, 15000);
    timer.current = deadline;
    let played = false;
    try { played = await onSpeakPlan(line); } catch { /* Show the authored text if voice fails. */ }
    if (timer.current !== deadline) return;
    window.clearTimeout(deadline);
    timer.current = null;
    report(played ? 'played' : 'unconfirmed');
  }

  return <section className="scene-card plan-dialogue" aria-labelledby="plan-close-title">
    <div>
      <div className="scene-nametag"><h2 id="plan-close-title">{patientName}</h2><span>Listening to your plan</span></div>
      <div className="plan-reactions" role="status">
        {reaction && <>
          {reaction.delivery === 'pending' ? <p>Waiting for {firstName}’s spoken reaction…</p> : <>
            {patientAdvice.length > 0 && <div aria-label="Your explanation to the patient">
              {patientAdvice.map(advice => <p key={advice}>{advice}</p>)}
            </div>}
            <blockquote>“{reaction.line}”</blockquote>
            <p>{deliveryText[reaction.delivery]}</p>
          </>}
          {!hasBooking && <p>No appointment booked in this simulation.</p>}
        </>}
      </div>
    </div>
    <div className="plan-actions">
      <button className="secondary" type="button" disabled={!line || closed.current || reaction?.delivery === 'pending'} onClick={closeVisit}>
        {closed.current ? 'Visit closed' : reaction && reaction.delivery !== 'pending' ? 'Retry patient reaction' : 'Explain the plan'}
      </button>
      {results && <button className="secondary" type="button" disabled={results.busy || reaction?.delivery === 'pending'}
        onClick={results.onStart}>The {resultName(results.test)} is back: tell {firstName}</button>}
      <button className="primary" type="button" disabled={reaction?.delivery === 'pending'} onClick={onDebrief}>Finish and view debrief</button>
    </div>
  </section>;
}
