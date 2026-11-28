// owned by Person 3/4 — student-authored plan, included in session export.
// Ou: adds appointment booking and "explain the plan to the patient". Both work on the
// same free-text Plan, so export and the debrief's plan scoring are unchanged.
import { useState } from 'react';
import type { PatientVoice } from '../voice/types';
import { TIMINGS, addBooking, appendLine, bookingsIn, medicationLine, medicationsIn, pickList, planReactions } from '../plan/planExtras.js';
import '../plan/planExtras.css';

export interface Plan { summary: string; differential: string; investigations: string; management: string }
export const emptyPlan: Plan = { summary: '', differential: '', investigations: '', management: '' };
interface Explanation {
  plan: Plan;
  caseId?: string;
  sessionId?: string;
  lines: string[];
  delivery: 'text' | 'pending' | 'unconfirmed' | 'played';
}

export interface PlanScreenProps {
  plan: Plan;
  onChange: (plan: Plan) => void;
  onDebrief: () => void;
  /** Case id of the consultation (backend case id), used for scripted reactions. */
  caseId?: string;
  patientName?: string;
  /** The student selected live voice, including when the transport is unavailable. */
  voice?: PatientVoice;
  live?: boolean;
}

export default function PlanScreen({ plan, onChange, onDebrief, caseId, patientName = 'The patient', voice, live = false }: PlanScreenProps) {
  const options = pickList(caseId ?? '');
  const [medication, setMedication] = useState(options.medication[0].label);
  const [specialty, setSpecialty] = useState(options.referral[0].label);
  const [timing, setTiming] = useState(TIMINGS[1]);
  const medications = medicationsIn(plan.management);
  const [reaction, setReaction] = useState<Explanation | null>(null);
  const sessionId = voice?.patientSessionId;
  const explained = reaction?.plan === plan && reaction.caseId === caseId && reaction.sessionId === sessionId ? reaction : null;
  const bookings = bookingsIn(plan.management);
  const hasPlan = Object.values(plan).some(value => value.trim());
  const firstName = patientName.split(' ')[0];

  const book = () => onChange({ ...plan, management: addBooking(plan.management, specialty, timing) });
  const prescribe = () => onChange({ ...plan, management: appendLine(plan.management, medicationLine(medication)) });

  const explain = async () => {
    if (explained?.delivery === 'pending') return;
    const revealedFacts = voice?.log.filter(event => event.speaker === 'patient' && (event.delivery === 'played' || event.delivery === 'text'))
      .flatMap(event => event.factsRevealed ?? []) ?? [];
    const lines = planReactions(caseId ?? '', plan, 3, revealedFacts);
    const request: Explanation = { plan, caseId, sessionId, lines, delivery: live ? 'pending' : 'text' };
    setReaction(request);
    if (!live) return;
    const played = sessionId && voice?.status === 'live' && voice.sendPlanReaction
      ? await voice.sendPlanReaction(sessionId, lines.join(' ')).catch(() => false)
      : false;
    setReaction(current => current === request ? { ...request, delivery: played ? 'played' : 'unconfirmed' } : current);
  };

  return <section className="workflow-screen"><span className="eyebrow">03 / PLAN</span><h1>Assessment & plan</h1><p>Record your reasoning and proposed next steps.</p><div className="plan-grid">{([
    ['summary', 'Clinical summary'], ['differential', 'Working diagnosis & alternatives'], ['investigations', 'Proposed investigations'], ['management', 'Management & safety-netting'],
  ] as const).map(([key, label]) => <label className="panel plan-field" key={key}><h2>{label}</h2><textarea value={plan[key]} onChange={e => onChange({ ...plan, [key]: e.target.value })} placeholder="Type here…" /></label>)}</div>

    <div className="plan-extras">
      <section className="panel plan-extra">
        <h2>Prescribe</h2>
        <p>Added to Management & safety-netting. Each choice is reviewed in the debrief.</p>
        <div className="plan-booking">
          <label>Medication<select value={medication} onChange={e => setMedication(e.target.value)}>{options.medication.map(o => <option key={o.id}>{o.label}</option>)}</select></label>
          <button className="secondary" type="button" onClick={prescribe}>Prescribe</button>
        </div>
        {medications.length > 0 && <ul className="plan-bookings">{medications.map((m, i) => <li key={`${m}-${i}`}>{m.replace('Medication: ', '')}</li>)}</ul>}
      </section>

      <section className="panel plan-extra">
        <h2>Book an appointment</h2>
        <p>Referrals and follow-ups are added to Management & safety-netting.</p>
        <div className="plan-booking">
          <label>Service<select value={specialty} onChange={e => setSpecialty(e.target.value)}>{options.referral.map(o => <option key={o.id}>{o.label}</option>)}</select></label>
          <label>When<select value={timing} onChange={e => setTiming(e.target.value)}>{TIMINGS.map(s => <option key={s}>{s}</option>)}</select></label>
          <button className="secondary" type="button" onClick={book}>Book</button>
        </div>
        {bookings.length > 0 && <ul className="plan-bookings">{bookings.map((b, i) => <li key={`${b}-${i}`}>{b.replace('Referral booked: ', '')}</li>)}</ul>}
      </section>

      <section className="panel plan-extra plan-extra-wide">
        <h2>Explain the plan to {firstName}</h2>
        <p>{firstName} reacts to your plan.</p>
        <button className="secondary" type="button" disabled={!hasPlan || explained?.delivery === 'pending'} onClick={explain}>{explained ? 'Explain again' : 'Explain the plan'}</button>
        {explained && <div className="plan-reactions" aria-live="polite">
          {explained.delivery === 'pending' && <p>Waiting for {firstName}’s spoken reaction…</p>}
          {explained.delivery === 'unconfirmed' && <p>Voice playback could not be confirmed. Showing the scripted reaction.</p>}
          {explained.delivery === 'played' && <p>Played in the live consultation.</p>}
          {explained.delivery !== 'pending' && explained.lines.map((line, i) => <blockquote key={`${i}-${line}`}><span className="eyebrow">{patientName.toUpperCase()}</span>“{line}”</blockquote>)}
        </div>}
      </section>
    </div>

    <button className="primary" onClick={onDebrief}>Review consultation →</button></section>;
}
