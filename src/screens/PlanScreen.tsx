import { useState } from 'react';
import type { Session } from '../encounter/api';
import { personas } from '../personas';
import { ChartWindow } from '../v9/ChartWindow';
import type { PatientVoice } from '../voice/types';
import { TIMINGS, NO_FOLLOW_UP, addBooking, appendLine, appointmentsIn, medicationLine, medicationsIn, pickList, planChoices, planReactions, planToText } from '../plan/planExtras.js';
import PrescriptionReview from '../plan/PrescriptionReview';
import VisitClosure, { type PlanDelivery } from '../plan/VisitClosure';
import '../plan/planExtras.css';

export interface Plan { summary: string; differential: string; investigations: string; management: string }
export const emptyPlan: Plan = { summary: '', differential: '', investigations: '', management: '' };

export interface PlanScreenProps {
  session?: Session | null;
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

export default function PlanScreen({ plan, onChange, onDebrief, session, caseId = '', patientName = 'The patient', voice, live = false, onSpeakPlan, onPlanExplained, revealedFacts = [] }: PlanScreenProps) {
  const persona = personas.find(p => p.id === caseId);
  const options = pickList(caseId);
  const [code, setCode] = useState('');
  const [certainty, setCertainty] = useState('Suspected');
  const [side, setSide] = useState('Not applicable');
  const [medication, setMedication] = useState(options.medication[0].label);
  const [specialty, setSpecialty] = useState(options.referral[0].label);
  const [timing, setTiming] = useState(TIMINGS[1]);
  const medications = medicationsIn(plan.management);
  const noFollowUp = specialty === NO_FOLLOW_UP;
  const hasNoFollowUp = planChoices(caseId, plan.management).some(choice => choice.id === 'no-follow-up');
  const bookings = appointmentsIn(plan.management, caseId);
  const reactionLine = planReactions(caseId, plan, 1, revealedFacts)[0];
  const sameService = bookings.some(booking => booking.service === specialty);
  const due = specialty === 'Emergency department today' ? 'today' : timing;
  const withBooking = addBooking(plan.management, specialty, due, caseId);
  const canBook = withBooking !== plan.management;
  const book = () => {
    if (canBook) onChange({ ...plan, management: withBooking });
  };
  const prescribe = () => onChange({ ...plan, management: appendLine(plan.management, medicationLine(medication)) });

  return <div className="plan-screen">
    <ChartWindow title="Patient chart" header={[
      { label: 'Name', value: patientName },
      { label: 'Age', value: persona ? `${persona.age} years` : 'Unknown' },
      { label: 'Case', value: session?.case.title ?? persona?.detail ?? 'Unknown' },
      { label: 'Visit', value: 'Acute, today' },
    ]}>
      <nav className="plan-shortcuts" aria-label="Patient chart sections">
        <a href="#plan-summary">Chart entries</a><a href="#plan-code">Diagnosis</a>
        <a href="#plan-medication">E-prescription</a><a href="#plan-referral">Referral</a>
        <a href="#plan-appointment">Appointment</a>
      </nav>
      <div className="plan-columns">
        <section className="plan-entries" aria-labelledby="plan-entries-title">
          <h2 id="plan-entries-title">Chart entries</h2>
          {([
            ['summary', 'History', 'Clinical summary'],
            ['differential', 'Diagnosis', 'Working diagnosis & alternatives'],
            ['investigations', 'Referral', 'Proposed investigations'],
            ['management', 'Treatment', 'Management & safety-netting'],
          ] as const).map(([key, badge, label]) => <div className="plan-row" key={key}>
            <span className={`plan-type plan-type-${key}`}>{badge}</span>
            <div><label htmlFor={`plan-${key}`}>{label}</label>
              <textarea id={`plan-${key}`} rows={2} value={plan[key]} onChange={e => onChange({ ...plan, [key]: e.target.value })} />
            </div>
          </div>)}
        </section>
        <div className="plan-forms">
          <form className="plan-form" aria-labelledby="plan-diagnosis-title" onSubmit={e => {
            e.preventDefault();
            if (code.trim()) onChange({ ...plan, differential: appendLine(plan.differential, `${code.trim()} · ${certainty} · ${side}`) });
          }}>
            <header><h2 id="plan-diagnosis-title">Diagnosis</h2><button type="submit" disabled={!code.trim()}>Add to diagnosis</button></header>
            <div className="plan-fields">
              <label>ICD-10-GM code<input id="plan-code" required value={code} onChange={e => setCode(e.target.value)} /></label>
              <label>Certainty<select value={certainty} onChange={e => setCertainty(e.target.value)}>
                {['Confirmed', 'Suspected', 'Excluded', 'History of'].map(option => <option key={option}>{option}</option>)}
              </select></label>
              <label>Side<select value={side} onChange={e => setSide(e.target.value)}>
                {['Right', 'Left', 'Both', 'Not applicable'].map(option => <option key={option}>{option}</option>)}
              </select></label>
            </div>
          </form>
          <form className="plan-form" aria-labelledby="plan-prescription-title" onSubmit={e => { e.preventDefault(); prescribe(); }}>
            <header><h2 id="plan-prescription-title">E-prescription</h2><button type="submit">Sign prescription</button></header>
            <div className="plan-fields plan-inline-fields">
              <label>Medication<select id="plan-medication" value={medication} onChange={e => setMedication(e.target.value)}>
                {options.medication.map(o => <option key={o.id}>{o.label}</option>)}
              </select></label>
            </div>
            {medications.length > 0 && <ul className="plan-bookings">{medications.map((m, i) => <li key={`${m}-${i}`}>{m.replace('Medication: ', '')}</li>)}</ul>}
            <PrescriptionReview caseId={caseId} management={plan.management}
              heardMedication={voice?.log.filter(event => event.speaker === 'patient' && (event.delivery === 'played' || event.delivery === 'text') && event.factsRevealed?.includes('medications')).at(-1)?.text}
              onAdd={management => onChange({ ...plan, management })} />
          </form>
          <form className="plan-form" aria-labelledby="plan-referral-title" onSubmit={e => { e.preventDefault(); book(); }}>
            <header id="plan-appointment" tabIndex={-1}><h2 id="plan-referral-title">Referral and follow-up</h2>
              <button type="submit" disabled={!canBook}>{noFollowUp ? 'Record decision' : 'Book appointment'}</button>
            </header>
            <div className="plan-fields plan-inline-fields">
              <label>Refer to<select id="plan-referral" value={specialty} onChange={e => setSpecialty(e.target.value)}>
                {options.referral.map(o => <option key={o.id}>{o.label}</option>)}
              </select></label>
              {!noFollowUp && <label>When<select value={due} disabled={specialty === 'Emergency department today'} onChange={e => setTiming(e.target.value)}>
                {TIMINGS.map(s => <option key={s}>{s}</option>)}
              </select></label>}
            </div>
            <div className="plan-appointment" role="status">
              {bookings.length > 0 && <>
                <h3>{bookings.length === 1 ? 'Simulated appointment booked' : 'Simulated appointments booked'}</h3>
                <ul>{bookings.map(({ service, timing }) => <li key={service}>{service} · {timing}</li>)}</ul>
              </>}
              {hasNoFollowUp && <p>No follow-up requested. Edit Management to change this decision.</p>}
              {!hasNoFollowUp && (sameService || (noFollowUp && bookings.length > 0)) && <p>Edit the existing appointment in Management to change this booking.</p>}
            </div>
          </form>
        </div>
      </div>
    </ChartWindow>
    <VisitClosure key={JSON.stringify([planToText(plan), reactionLine])} hasBooking={bookings.length > 0} line={reactionLine} patientName={patientName}
      live={live} onSpeakPlan={onSpeakPlan} onPlanExplained={onPlanExplained} onDebrief={onDebrief} />
  </div>;
}
