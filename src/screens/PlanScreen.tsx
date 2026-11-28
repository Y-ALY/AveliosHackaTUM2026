// owned by Person 3/4 — student-authored plan, included in session export.
// Ou: adds appointment booking and "explain the plan to the patient". Both work on the
// same free-text Plan, so export and the debrief's plan scoring are unchanged.
import { useState } from 'react';
import type { PatientVoice } from '../voice/types';
import { TIMINGS, NO_FOLLOW_UP, addBooking, appendLine, appointmentsIn, medicationLine, medicationsIn, pickList, planChoices, planToText } from '../plan/planExtras.js';
import PrescriptionReview from '../plan/PrescriptionReview';
import VisitClosure, { type PlanDelivery } from '../plan/VisitClosure';
import '../plan/planExtras.css';

export interface Plan { summary: string; differential: string; investigations: string; management: string }
export const emptyPlan: Plan = { summary: '', differential: '', investigations: '', management: '' };

export interface PlanScreenProps {
  plan: Plan;
  onChange: (plan: Plan) => void;
  onDebrief: () => void;
  /** Case id of the consultation (backend case id), used for scripted reactions. */
  caseId?: string;
  patientName?: string;
  voice?: PatientVoice;
  live?: boolean;
  onSpeakPlan?: (line: string) => Promise<boolean>;
  onPlanExplained?: (line: string, delivery: PlanDelivery) => void;
  revealedFacts?: string[];
}

export default function PlanScreen({ plan, onChange, onDebrief, caseId = '', patientName = 'The patient', voice, live = false, onSpeakPlan, onPlanExplained, revealedFacts = [] }: PlanScreenProps) {
  const options = pickList(caseId);
  const [medication, setMedication] = useState(options.medication[0].label);
  const [specialty, setSpecialty] = useState(options.referral[0].label);
  const [timing, setTiming] = useState(TIMINGS[1]);
  const medications = medicationsIn(plan.management);
  const noFollowUp = specialty === NO_FOLLOW_UP;
  const hasNoFollowUp = planChoices(caseId, plan.management).some(choice => choice.id === 'no-follow-up');
  const bookings = appointmentsIn(plan.management, caseId);
  const sameService = bookings.some(booking => booking.service === specialty);
  const due = specialty === 'Emergency department today' ? 'today' : timing;
  const withBooking = addBooking(plan.management, specialty, due, caseId);
  const canBook = withBooking !== plan.management;
  const book = () => {
    if (canBook) onChange({ ...plan, management: withBooking });
  };
  const prescribe = () => onChange({ ...plan, management: appendLine(plan.management, medicationLine(medication)) });

  return <section className="workflow-screen"><span className="eyebrow">03 / PLAN</span><h1>Assessment & plan</h1><p>Record your reasoning and proposed next steps.</p><div className="plan-grid">{([
    ['summary', 'Clinical summary'], ['differential', 'Working diagnosis & alternatives'], ['investigations', 'Proposed investigations'], ['management', 'Management & safety-netting'],
  ] as const).map(([key, label]) => <label className="panel plan-field" key={key}><h2>{label}</h2><textarea value={plan[key]} onChange={e => onChange({ ...plan, [key]: e.target.value })} placeholder="Type here…" /></label>)}</div>

    <div className="plan-extras">
      <section className="panel plan-extra">
        <h2>Prescribe</h2>
        <p>Select a case medication or write your own prescription.</p>
        <div className="plan-booking">
          <label>Medication<select value={medication} onChange={e => setMedication(e.target.value)}>{options.medication.map(o => <option key={o.id}>{o.label}</option>)}</select></label>
          <button className="secondary" type="button" onClick={prescribe}>Prescribe</button>
        </div>
        {medications.length > 0 && <ul className="plan-bookings">{medications.map((m, i) => <li key={`${m}-${i}`}>{m.replace('Medication: ', '')}</li>)}</ul>}
        <PrescriptionReview caseId={caseId} management={plan.management}
          heardMedication={voice?.log.filter(event => event.speaker === 'patient' && (event.delivery === 'played' || event.delivery === 'text') && event.factsRevealed?.includes('medications')).at(-1)?.text}
          onAdd={management => onChange({ ...plan, management })} />
      </section>

      <section className="panel plan-extra">
        <h2>Book an appointment</h2>
        <p>Referrals and follow-ups are added to Management & safety-netting.</p>
        <div className="plan-booking">
          <label>Service<select value={specialty} onChange={e => setSpecialty(e.target.value)}>{options.referral.map(o => <option key={o.id}>{o.label}</option>)}</select></label>
          {!noFollowUp && <label>When<select value={due} disabled={specialty === 'Emergency department today'} onChange={e => setTiming(e.target.value)}>{TIMINGS.map(s => <option key={s}>{s}</option>)}</select></label>}
          <button className="secondary" type="button" disabled={!canBook} onClick={book}>{noFollowUp ? 'Record decision' : 'Book'}</button>
        </div>
        {hasNoFollowUp && <p>No follow-up requested. Edit Management to change this decision.</p>}
        {!hasNoFollowUp && (sameService || (noFollowUp && bookings.length > 0)) && <p>Edit the existing appointment in Management to change this booking.</p>}
      </section>

      <VisitClosure key={planToText(plan)} caseId={caseId} plan={plan} patientName={patientName}
        live={live} onSpeakPlan={onSpeakPlan} onPlanExplained={onPlanExplained} revealedFacts={revealedFacts} onDebrief={onDebrief} />
    </div></section>;
}
