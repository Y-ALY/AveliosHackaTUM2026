import { useState, type Dispatch, type SetStateAction, type ReactNode } from 'react';
import type { Session } from '../encounter/api';
import { ChartWindow } from '../v9/ChartWindow';
import type { PatientVoice } from '../voice/types';
import { TIMINGS, NO_FOLLOW_UP, addFollowUp, addReferral, appendLine, appointmentsIn, bookingEntries, bookingLine, reconcileReferrals, examChartRows, medicationsIn, pickList, planChoices, planReactions, planToText } from '../plan/planExtras.js';

/** Referral priority maps onto the existing booking timings. */
const PRIORITY_TIMING = { Urgent: 'today', Soon: 'within 1 week', Routine: 'routine' } as const;
const PATIENT_ADVICE = 'Patient explanation for ';
import PrescriptionReview from '../plan/PrescriptionReview';
import VisitClosure, { type PlanDelivery } from '../plan/VisitClosure';
import '../plan/planExtras.css';

export interface Plan { summary: string; differential: string; investigations: string; management: string }
export const emptyPlan: Plan = { summary: '', differential: '', investigations: '', management: '' };

const chartClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

function ChartEntry({ type, time, children }: { type: 'Exam' | 'Medication'; time?: number; children: ReactNode }) {
  return <article className="plan-row plan-record">
    <span className={`plan-type plan-type-${type.toLowerCase()}`}>{type}</span>
    <div><div className="t-label">{time === undefined ? 'Today' :
      <time dateTime={new Date(time).toISOString()}>Today, {chartClock.format(time)}</time>}</div>
      {children}
    </div>
  </article>;
}

/** What was ordered, named on the button before the result is given to the student. */
const RESULT_TESTS: Record<string, string> = { 'wrist-fall': 'X-ray of the wrist', 'ankle-twist': 'X-ray of the ankle',
  'shoulder-overhead': 'Ultrasound of the shoulder' };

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
  /** Booking lines sent from the Referral form (owned by App so the export can record each action's kind). */
  referralLines?: string[];
  onReferralLinesChange?: Dispatch<SetStateAction<string[]>>;
  /** Start the results visit, where the student breaks the imaging result to the patient. */
  onResults?: () => void;
  resultsBusy?: boolean;
}

export default function PlanScreen({ plan, onChange, onDebrief, session, caseId = '', patientName = 'The patient', voice, live = false, onSpeakPlan, onPlanExplained, revealedFacts = [], referralLines: sharedReferralLines, onReferralLinesChange, onResults, resultsBusy }: PlanScreenProps) {
  const options = pickList(caseId);
  const [code, setCode] = useState('');
  const [certainty, setCertainty] = useState('Suspected');
  const [side, setSide] = useState('Not applicable');
  // Referral (destination + priority) and follow-up (clinic + interval) both write the existing
  // "Referral booked: <service>, <timing>." line, so export, scoring and choice reviews are unchanged.
  const referralOptions = options.referral.filter(o => o.label !== NO_FOLLOW_UP);
  const [referral, setReferral] = useState(referralOptions[0]?.label ?? '');
  const [priority, setPriority] = useState<keyof typeof PRIORITY_TIMING>('Soon');
  const [referralExplanation, setReferralExplanation] = useState('');
  const [specialty, setSpecialty] = useState(options.referral[0].label);
  const [timing, setTiming] = useState(TIMINGS[1]);
  const [medicationTimes, setMedicationTimes] = useState(() => new Map<string, number>());
  const medications = medicationsIn(plan.management);
  const exams = examChartRows(session?.history ?? [], voice?.log ?? []);
  const noFollowUp = specialty === NO_FOLLOW_UP;
  const hasNoFollowUp = planChoices(caseId, plan.management).some(choice => choice.id === 'no-follow-up');
  // Lines sent from the Referral form, so each form keeps its own status and duplicate checks.
  const [localReferralLines, setLocalReferralLines] = useState<string[]>([]);
  const referralLines = sharedReferralLines ?? localReferralLines;
  const setReferralLines = onReferralLinesChange ?? setLocalReferralLines;
  const entries = bookingEntries(plan.management, caseId);
  const isReferral = (entry: { service: string; timing: string }) => referralLines.includes(bookingLine(entry.service, entry.timing));
  const referralsSent = entries.filter(isReferral);
  const followUps = entries.filter(entry => !isReferral(entry));
  const bookings = appointmentsIn(plan.management, caseId);
  const reactionLine = planReactions(caseId, plan, 1, revealedFacts)[0];
  const patientAdvice = plan.management.split('\n').filter(line => line.startsWith(PATIENT_ADVICE))
    .map(line => line.slice(PATIENT_ADVICE.length));
  const sameService = followUps.some(booking => booking.service === specialty);
  const due = specialty === 'Emergency department today' ? 'today' : timing;
  const withBooking = addFollowUp(plan.management, specialty, due, caseId, referralLines);
  const canBook = withBooking !== plan.management;
  const referralDue = referral === 'Emergency department today' ? 'today' : PRIORITY_TIMING[priority];
  const withReferral = addReferral(plan.management, referral, referralDue, caseId, referralLines);
  const canRefer = withReferral !== plan.management;
  const updateField = (key: keyof Plan, value: string) => {
    if (key === 'management') {
      setReferralLines(lines => reconcileReferrals(plan.management, value, lines));
      const now = Date.now();
      setMedicationTimes(previous => new Map(medicationsIn(value).map(line => [line, previous.get(line) ?? now])));
    }
    onChange({ ...plan, [key]: value });
  };

  return <div className="plan-screen">
    <ChartWindow title="Patient chart" header={[
      { label: 'Name', value: patientName },
      { label: 'Visit', value: 'Acute, today' },
    ]}>
      <nav className="plan-shortcuts" aria-label="Patient chart sections">
        <a href="#plan-entries-title">Chart entries</a><a href="#plan-code">Diagnosis</a>
        <a href="#plan-medication">E-prescription</a><a href="#plan-referral">Referral</a>
        <a href="#plan-appointment">Follow-up</a>
      </nav>
      <div className="plan-columns">
        <section className="plan-entries" aria-labelledby="plan-entries-title">
          <h2 id="plan-entries-title" tabIndex={-1}>Chart entries</h2>
          {exams.map(exam => <ChartEntry key={exam.sequence} type="Exam" time={exam.time}>
            {exam.description}{exam.site && <div className="t-label">{exam.site}</div>}
          </ChartEntry>)}
          {medications.map((line, i) => <ChartEntry key={`${line}-${i}`} type="Medication" time={medicationTimes.get(line)}>
            {line.slice(line.indexOf(': ') + 2)}
          </ChartEntry>)}
          {([
            ['summary', 'History', 'Clinical summary'],
            ['differential', 'Diagnosis', 'Working diagnosis & alternatives'],
            ['investigations', 'Referral', 'Proposed investigations'],
            ['management', 'Treatment', 'Management & safety-netting'],
          ] as const).map(([key, badge, label]) => <div className="plan-row" key={key}>
            <span className={`plan-type plan-type-${key}`}>{badge}</span>
            <div><label htmlFor={`plan-${key}`}>{label}</label>
              <textarea id={`plan-${key}`} rows={2} value={plan[key]} onChange={e => updateField(key, e.target.value)} />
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
          <PrescriptionReview caseId={caseId} management={plan.management}
            heardMedication={voice?.log.filter(event => event.speaker === 'patient' && (event.delivery === 'played' || event.delivery === 'text') && event.factsRevealed?.includes('medications')).at(-1)?.text}
            onAdd={management => updateField('management', management)} />
          <form className="plan-form" aria-labelledby="plan-referral-title" onSubmit={e => {
            e.preventDefault();
            if (!canRefer) return;
            setReferralLines(lines => [...lines, bookingLine(referral, referralDue)]);
            const explanation = referralExplanation.replace(/\s+/g, ' ').trim();
            updateField('management', explanation ? appendLine(withReferral, `${PATIENT_ADVICE}${referral}: ${explanation}`) : withReferral);
            setReferralExplanation('');
          }}>
            <header id="plan-referral-form" tabIndex={-1}><h2 id="plan-referral-title">Referral</h2>
              <button type="submit" disabled={!canRefer}>Send referral</button>
            </header>
            <p className="plan-referral-guidance">If the diagnosis is uncertain, explain what you suspect and what needs checking. Arrange review or referral when indicated. If there are red flags, arrange urgent assessment and explain when to seek help.</p>
            <div className="plan-fields plan-inline-fields">
              <label>Refer to<select id="plan-referral" value={referral} onChange={e => setReferral(e.target.value)}>
                {referralOptions.map(o => <option key={o.id}>{o.label}</option>)}
              </select></label>
              <label>Priority<select value={referral === 'Emergency department today' ? 'Urgent' : priority}
                disabled={referral === 'Emergency department today'} onChange={e => setPriority(e.target.value as keyof typeof PRIORITY_TIMING)}>
                {Object.keys(PRIORITY_TIMING).map(p => <option key={p}>{p}</option>)}
              </select></label>
            </div>
            <div className="plan-fields">
              <label>What will you tell the patient?
                <textarea rows={2} value={referralExplanation} onChange={e => setReferralExplanation(e.target.value)}
                  placeholder="Explain why they need review, how soon, and what to do if symptoms worsen." />
              </label>
            </div>
            <div className="plan-referrals" role="status">
              {referralsSent.length > 0 && <>
                <h3>{referralsSent.length === 1 ? 'Referral sent' : 'Referrals sent'}</h3>
                <ul>{referralsSent.map(({ service, timing }) => <li key={service + timing}>{service} · {timing}</li>)}</ul>
              </>}
            </div>
          </form>
          <form className="plan-form" aria-labelledby="plan-follow-up-title" onSubmit={e => { e.preventDefault(); if (canBook) updateField('management', withBooking); }}>
            <header id="plan-appointment" tabIndex={-1}><h2 id="plan-follow-up-title">Follow-up</h2>
              <button type="submit" disabled={!canBook}>{noFollowUp ? 'Record decision' : 'Book appointment'}</button>
            </header>
            <div className="plan-fields plan-inline-fields">
              <label>Follow-up clinic<select id="plan-follow-up" value={specialty} onChange={e => setSpecialty(e.target.value)}>
                {options.referral.map(o => <option key={o.id}>{o.label}</option>)}
              </select></label>
              {!noFollowUp && <label>Interval<select value={due} disabled={specialty === 'Emergency department today'} onChange={e => setTiming(e.target.value)}>
                {TIMINGS.map(s => <option key={s}>{s}</option>)}
              </select></label>}
            </div>
            <div className="plan-appointment" role="status">
              {followUps.length > 0 && <>
                <h3>{followUps.length === 1 ? 'Simulated appointment booked' : 'Simulated appointments booked'}</h3>
                <ul>{followUps.map(({ service, timing }) => <li key={service + timing}>{service} · {timing}</li>)}</ul>
              </>}
              {hasNoFollowUp && <p>No follow-up requested. Edit Management to change this decision.</p>}
              {!hasNoFollowUp && (sameService || (noFollowUp && followUps.length > 0)) && <p>Edit the existing appointment in Management to change this booking.</p>}
            </div>
          </form>
        </div>
      </div>
    </ChartWindow>
    <VisitClosure key={JSON.stringify([planToText(plan), reactionLine])} hasBooking={bookings.length > 0} line={reactionLine} patientName={patientName} patientAdvice={patientAdvice}
      live={live} onSpeakPlan={onSpeakPlan} onPlanExplained={onPlanExplained} onDebrief={onDebrief}
      results={onResults && session?.results_available && session.visit !== 'results'
        ? { test: RESULT_TESTS[session.case.id] ?? 'result', onStart: onResults, busy: resultsBusy } : undefined} />
  </div>;
}
