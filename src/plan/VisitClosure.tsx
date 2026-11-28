import { useEffect, useRef, useState } from 'react';

export type PlanDelivery = 'scripted' | 'played' | 'unconfirmed' | 'unavailable';
const deliveryText: Record<PlanDelivery, string> = {
  scripted: 'Scripted patient reaction.',
  played: 'Played in the live consultation.',
  unconfirmed: 'Voice playback could not be confirmed. Showing the scripted reaction.',
  unavailable: 'Live voice is unavailable. Showing the scripted reaction.',
};
type Reaction = { line: string; delivery: PlanDelivery | 'pending' };

export default function VisitClosure({ bookings, line, patientName, live, onSpeakPlan, onPlanExplained, onDebrief }: {
  bookings: { service: string; timing: string }[]; line?: string; patientName: string; live: boolean;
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

  return <section className="panel plan-extra plan-extra-wide" aria-labelledby="plan-close-title">
    <h2 id="plan-close-title">Close the visit with {firstName}</h2>
    <div className="plan-appointment" role="status">
      {bookings.length > 0 && <>
        <h3>{bookings.length === 1 ? 'Simulated appointment booked' : 'Simulated appointments booked'}</h3>
        <ul>{bookings.map(({ service, timing }) => <li key={service + timing}><strong>{service}</strong><span>{timing}</span></li>)}</ul>
      </>}
    </div>
    {reaction && !bookings.length && <p>No appointment booked in this simulation.</p>}
    <div className="plan-booking">
      <button className="secondary" type="button" disabled={!line || closed.current || reaction?.delivery === 'pending'} onClick={closeVisit}>
        {closed.current ? 'Visit closed' : reaction && reaction.delivery !== 'pending' ? 'Retry patient reaction' : 'Explain the plan and close visit'}
      </button>
      <button className="primary" type="button" disabled={reaction?.delivery === 'pending'} onClick={onDebrief}>Review consultation →</button>
    </div>
    <div className="plan-reactions" role="status">
      {reaction && <>
        <h3>Patient reaction</h3>
        {reaction.delivery === 'pending' ? <p>Waiting for {firstName}’s spoken reaction…</p> : <>
          <blockquote><span className="t-label">{patientName}</span>“{reaction.line}”</blockquote>
          <p>{deliveryText[reaction.delivery]}</p>
        </>}
      </>}
    </div>
  </section>;
}
