import { useEffect, useRef, useState } from 'react';

export type PlanDelivery = 'scripted' | 'played' | 'unconfirmed' | 'unavailable';
const deliveryText: Record<PlanDelivery, string> = {
  scripted: 'Scripted patient reaction.',
  played: 'Played in the live consultation.',
  unconfirmed: 'Voice playback could not be confirmed. Showing the scripted reaction.',
  unavailable: 'Live voice is unavailable. Showing the scripted reaction.',
};
type Reaction = { line: string; delivery: PlanDelivery | 'pending' };

export default function VisitClosure({ hasBooking, line, patientName, patientAdvice, live, withdrawn, onSpeakPlan, onPlanExplained, onDebrief }: {
  hasBooking: boolean; line?: string; patientName: string; live: boolean;
  patientAdvice: string[];
  withdrawn?: boolean;
  onSpeakPlan?: (line: string) => Promise<boolean>; onDebrief: () => void;
  onPlanExplained?: (line: string, delivery: PlanDelivery) => void;
}) {
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const timer = useRef<number | null>(null);
  const closed = useRef(false);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); timer.current = null; }, []);
  const firstName = patientName.split(' ')[0];

  if (withdrawn) return <section className="scene-card plan-dialogue" aria-label="Visit closure">
    <p>The patient has ended the consultation.</p>
    <button className="primary" type="button" onClick={onDebrief}>Finish and view debrief</button>
  </section>;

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
      <button className="primary" type="button" disabled={reaction?.delivery === 'pending'} onClick={onDebrief}>Finish and view debrief</button>
    </div>
  </section>;
}
