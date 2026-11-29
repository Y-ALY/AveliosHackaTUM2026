import { personas } from '../personas';
import { useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction, type ReactNode } from 'react';
import InterviewControls from '../components/InterviewControls';
import CompanionBubble from '../components/CompanionBubble';
import type { Session } from '../encounter/api';
import { ChartWindow } from '../v9/ChartWindow';
import { navigateTo, useLocationHref } from '../roleNavigation';
import type { PatientVoice, TranscriptLine } from '../voice/types';
import { visibleText } from '../voice/visibleText';
import { TIMINGS, NO_FOLLOW_UP, PRESCRIPTION_PREFIX, addFollowUp, addReferral, appendLine, appointmentsIn, bookingEntries, bookingLine, reconcileReferrals, examChartRows, medicationsIn, pickList, planChoices, planReactions, planToText } from '../plan/planExtras.js';

/** Referral priority maps onto the existing booking timings. */
const PRIORITY_TIMING = { Urgent: 'today', Soon: 'within 1 week', Routine: 'routine' } as const;
const PATIENT_ADVICE = 'Patient explanation for ';
import PrescriptionReview from '../plan/PrescriptionReview';
import VisitClosure, { type PlanDelivery } from '../plan/VisitClosure';
import '../plan/planExtras.css';
import '../prescribe/prescribe.css';

export interface Plan { summary: string; differential: string; clinical_reasoning: string; investigations: string; management: string }
export const emptyPlan: Plan = { summary: '', differential: '', clinical_reasoning: '', investigations: '', management: '' };

const tabs = ['Chart entries', 'E-prescription', 'Follow-up'] as const;
const chartKeys = ['entries', 'prescription', 'follow-up'];
const fields = [
  ['summary', 'History', 'Clinical summary'],
  ['differential', 'Diagnosis', 'Working diagnosis & alternatives'],
  ['investigations', 'Referral', 'Proposed investigations'],
  ['management', 'Treatment', 'Management & safety-netting'],
] as const;
const diagnosisPrompt = 'If you considered an alternative, name it and explain which finding favors your working diagnosis.';

const chartClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

function ChartEntry({ type, time, children }: { type: 'Exam findings' | 'Medication'; time?: number; children: ReactNode }) {
  return <article className="plan-row plan-record">
    <span className="plan-type">{type}</span>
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
  onQuote(line: TranscriptLine): void;
  session?: Session | null;
  encounterId?: string;
  plan: Plan;
  onChange: (plan: Plan) => void;
  onFinish(): void;
  peekPatient: boolean;
  voiceControlsVisible: boolean;
  patient: ReactNode;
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

export default function PlanScreen({ plan, onChange, onFinish, onQuote, peekPatient, voiceControlsVisible, patient, session, encounterId, caseId = '', patientName = 'The patient', voice, live = false, onSpeakPlan, onPlanExplained, revealedFacts = [], referralLines: sharedReferralLines, onReferralLinesChange, onResults, resultsBusy }: PlanScreenProps) {
  const persona = personas.find(p => p.id === caseId);
  const clinicalCaseId = session?.case.clinical_case_id ?? persona?.clinicalCaseId ?? caseId;
  const options = pickList(clinicalCaseId);
  const url = new URL(useLocationHref());
  const tab = Math.max(0, chartKeys.indexOf(url.searchParams.get('chart') ?? 'entries'));
  const tabId = useId();
  const finishDialog = useRef<HTMLDialogElement>(null);
  const withdrawn = Boolean(voice?.withdrawal ?? session?.withdrawal);
  const reply = voice?.status === 'live' && !withdrawn ? voice.transcript.filter(line => line.speaker === 'patient').at(-1) : undefined;
  useLayoutEffect(() => {
    if (voiceControlsVisible && reply?.caseSequence) voice?.acknowledgeReply?.(reply.caseSequence);
  }, [voiceControlsVisible, reply, voice?.acknowledgeReply]);
  const referralOptions = options.referral.filter(o => o.label !== NO_FOLLOW_UP);
  const draftKey = encounterId && 'avelios.chart-inputs.v1.' + encounterId;
  const [draft, setDraft] = useState(() => {
    const initial = {
      category: 'summary' as keyof Plan, entry: '', prescription: '', medication: '', code: '', certainty: 'Suspected', side: 'Not applicable',
      referral: referralOptions[0]?.label ?? '', priority: 'Soon' as keyof typeof PRIORITY_TIMING,
      referralExplanation: '', referralEdited: false, specialty: options.referral[0].label, timing: TIMINGS[1], followUpEdited: false,
      medicationTimes: {} as Record<string, number>,
    };
    try {
      const stored = draftKey && sessionStorage.getItem(draftKey);
      return stored ? { ...initial, ...JSON.parse(stored) as Partial<typeof initial> } : initial;
    } catch { return initial; }
  });
  const { category, entry, prescription, code, certainty, side, referral, priority, referralExplanation, referralEdited,
    specialty, timing, followUpEdited, medicationTimes } = draft;
  const edit = (patch: Partial<typeof draft>) => setDraft(current => ({ ...current, ...patch }));
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    if (!draftKey) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft));
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [draft, draftKey]);
  const medications = medicationsIn(plan.management);
  const exams = examChartRows(session?.history ?? [], voice?.log ?? []);
  const noFollowUp = specialty === NO_FOLLOW_UP;
  const hasNoFollowUp = planChoices(clinicalCaseId, plan.management).some(choice => choice.id === 'no-follow-up');
  // Lines sent from the Referral form, so each form keeps its own status and duplicate checks.
  const [localReferralLines, setLocalReferralLines] = useState<string[]>([]);
  const referralLines = sharedReferralLines ?? localReferralLines;
  const setReferralLines = onReferralLinesChange ?? setLocalReferralLines;
  const entries = bookingEntries(plan.management, clinicalCaseId);
  const isReferral = (entry: { service: string; timing: string }) => referralLines.includes(bookingLine(entry.service, entry.timing));
  const referralsSent = entries.filter(isReferral);
  const followUps = entries.filter(entry => !isReferral(entry));
  const bookings = appointmentsIn(plan.management, clinicalCaseId);
  const reactionLine = planReactions(caseId, plan, 1, revealedFacts)[0];
  const patientAdvice = plan.management.split('\n').filter(line => line.startsWith(PATIENT_ADVICE))
    .map(line => line.slice(PATIENT_ADVICE.length));
  const sameService = followUps.some(booking => booking.service === specialty);
  const due = specialty === 'Emergency department today' ? 'today' : timing;
  const withBooking = addFollowUp(plan.management, specialty, due, clinicalCaseId, referralLines);
  const canBook = withBooking !== plan.management;
  const referralDue = referral === 'Emergency department today' ? 'today' : PRIORITY_TIMING[priority];
  const withReferral = addReferral(plan.management, referral, referralDue, clinicalCaseId, referralLines);
  const canRefer = withReferral !== plan.management;
  const updateField = (key: keyof Plan, value: string) => {
    if (key === 'management') {
      setReferralLines(lines => reconcileReferrals(plan.management, value, lines));
      const now = Date.now();
      edit({ medicationTimes: Object.fromEntries(medicationsIn(value).map(line => [line, medicationTimes[line] ?? now])) });
    }
    onChange({ ...plan, [key]: value });
  };

  const diagnosisCode = code.trim() && `${code.trim()} · ${certainty} · ${side}`;
  const unsigned = prescription.trim().replace(/\s+/g, ' ');
  const drafts = [
    (entry.trim() || diagnosisCode) && 'Unsaved chart entry',
    referralEdited && canRefer && 'Unsent referral',
    followUpEdited && canBook && (noFollowUp ? 'Unrecorded follow-up decision' : 'Unbooked follow-up'),
    unsigned && appendLine(plan.management, PRESCRIPTION_PREFIX + unsigned) !== plan.management && 'Unsigned e-prescription',
  ].filter((draft): draft is string => Boolean(draft));
  const selectTab = (index: number) => {
    url.searchParams.set('chart', chartKeys[index]);
    navigateTo(url.href);
    document.getElementById(`${tabId}-body`)?.scrollTo(0, 0);
    document.getElementById(`${tabId}-tab-${index}`)?.focus();
  };

  return <div className="plan-screen" data-peek-patient={peekPatient}>
    <div className="prescribe-patient">{patient}</div>
    <ChartWindow title="Patient chart" badge="Training case · fictional patient" header={[
      { label: 'Name', value: patientName },
      { label: 'Age', value: persona ? `${persona.age} years` : 'Unknown' },
      { label: 'Sex', value: clinicalCaseId === 'wrist-fall' || clinicalCaseId === 'ankle-twist' ? 'Female' : clinicalCaseId === 'shoulder-overhead' ? 'Male' : 'Unknown' },
      { label: 'Visit', value: 'Acute, today' },
      { label: 'Insurer', value: 'Simulated insurer' },
    ]}>
      {storageError && <p role="status">This tab cannot save chart drafts for a page reload.</p>}
      <div className="prescribe-tabs" role="tablist" aria-label="Patient chart sections">
        {tabs.map((label, index) => <button type="button" role="tab" key={label} id={`${tabId}-tab-${index}`}
          aria-controls={`${tabId}-panel-${index}`} aria-selected={tab === index} tabIndex={tab === index ? 0 : -1}
          onClick={() => selectTab(index)} onKeyDown={event => {
            let next: number;
            switch (event.key) {
              case 'Home': next = 0; break;
              case 'End': next = tabs.length - 1; break;
              case 'ArrowLeft': next = (index - 1 + tabs.length) % tabs.length; break;
              case 'ArrowRight': next = (index + 1) % tabs.length; break;
              default: return;
            }
            event.preventDefault();
            selectTab(next);
          }}>{label}</button>)}
      </div>
      <div className="prescribe-body" id={`${tabId}-body`}>
        <div role="tabpanel" id={`${tabId}-panel-0`} aria-labelledby={`${tabId}-tab-0`} tabIndex={0} hidden={tab !== 0}>
          <div className="plan-columns">
            <section className="plan-entries" aria-labelledby="plan-entries-title">
              <h2 id="plan-entries-title">Chart entries</h2>
              {exams.map(exam => <ChartEntry key={exam.sequence} type="Exam findings" time={exam.time}>
                {exam.description}{exam.site && <div className="t-label">{exam.site}</div>}
              </ChartEntry>)}
              {medications.map((line, i) => <ChartEntry key={`${line}-${i}`} type="Medication" time={medicationTimes[line]}>
                {line.slice(line.indexOf(': ') + 2)}
              </ChartEntry>)}
              {fields.map(([key, badge, label]) => <div className="plan-row" key={key}>
                <span className="plan-type">{badge}</span>
                <div><label htmlFor={`plan-${key}`}>{label}</label>
                  <textarea id={`plan-${key}`} rows={2} value={plan[key]} onChange={e => updateField(key, e.target.value)}
                    aria-describedby={key === 'differential' ? 'plan-diagnosis-hint' : undefined} />
                  {key === 'differential' && <>
                    <label htmlFor="plan-clinical-reasoning">Differential &amp; reasoning</label>
                    <small id="plan-diagnosis-hint">Why rule out alternatives? Which findings favor your working diagnosis?</small>
                    <textarea id="plan-clinical-reasoning" rows={2} maxLength={20000} value={plan.clinical_reasoning}
                      aria-describedby="plan-diagnosis-hint" onChange={e => updateField('clinical_reasoning', e.target.value)} />
                  </>}
                </div>
              </div>)}
            </section>
            <div className="plan-forms">
              <form className="plan-form" aria-labelledby="add-entry-title" onSubmit={e => {
                e.preventDefault();
                const value = category === 'differential' && diagnosisCode ? appendLine(entry.trim(), diagnosisCode) : entry.trim();
                if (!value) return;
                updateField(category, appendLine(plan[category], value));
                edit({ entry: '', code: category === 'differential' ? '' : code });
              }}>
                <header><h2 id="add-entry-title">Add chart entry</h2></header>
                <div className="plan-fields">
                  <label>Category<select value={category} onChange={e => edit({ category: e.target.value as keyof Plan })}>
                    {fields.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
                  </select></label>
                  <div><label htmlFor="plan-entry">Entry</label>
                    {category === 'differential' && <small id="plan-entry-hint">{diagnosisPrompt}</small>}
                    <textarea id="plan-entry" rows={3} value={entry} onChange={e => edit({ entry: e.target.value })}
                      aria-describedby={category === 'differential' ? 'plan-entry-hint' : undefined} />
                  </div>
                  {category === 'differential' && <>
                    <label>ICD-10-GM code<input value={code} onChange={e => edit({ code: e.target.value })} /></label>
                    <label>Certainty<select value={certainty} onChange={e => edit({ certainty: e.target.value })}>
                      {['Confirmed', 'Suspected', 'Excluded', 'History of'].map(option => <option key={option}>{option}</option>)}
                    </select></label>
                    <label>Side<select value={side} onChange={e => edit({ side: e.target.value })}>
                      {['Right', 'Left', 'Both', 'Not applicable'].map(option => <option key={option}>{option}</option>)}
                    </select></label>
                  </>}
                  <button className="secondary" type="submit" disabled={!entry.trim() && !(category === 'differential' && diagnosisCode)}>Save entry</button>
                </div>
              </form>
              <form className="plan-form" aria-labelledby="plan-referral-title" onChange={() => edit({ referralEdited: true })} onSubmit={e => {
                e.preventDefault();
                if (!canRefer) return;
                setReferralLines(lines => [...lines, bookingLine(referral, referralDue)]);
                const explanation = referralExplanation.replace(/\s+/g, ' ').trim();
                updateField('management', explanation ? appendLine(withReferral, `${PATIENT_ADVICE}${referral}: ${explanation}`) : withReferral);
                edit({ referralExplanation: '', referralEdited: false });
              }}>
                <header id="plan-referral-form" tabIndex={-1}><h2 id="plan-referral-title">Referral</h2>
                  <button className="secondary" type="submit" disabled={!canRefer}>Send referral</button>
                </header>
                <div className="plan-fields plan-inline-fields">
                  <label>Refer to<select id="plan-referral" value={referral} onChange={e => edit({ referral: e.target.value })}>
                    {referralOptions.map(o => <option key={o.id}>{o.label}</option>)}
                  </select></label>
                  <label>Priority<select value={referral === 'Emergency department today' ? 'Urgent' : priority}
                    disabled={referral === 'Emergency department today'} onChange={e => edit({ priority: e.target.value as keyof typeof PRIORITY_TIMING })}>
                    {Object.keys(PRIORITY_TIMING).map(p => <option key={p}>{p}</option>)}
                  </select></label>
                </div>
                <p className="plan-referral-guidance">Explain what you suspect, what needs checking, and when to seek help.</p>
                <div className="plan-fields">
                  <label>What will you tell the patient?
                    <textarea rows={2} value={referralExplanation} onChange={e => edit({ referralExplanation: e.target.value })} />
                  </label>
                </div>
                <div className="plan-referrals" role="status">
                  {referralsSent.length > 0 && <>
                    <h3>{referralsSent.length === 1 ? 'Referral sent' : 'Referrals sent'}</h3>
                    <ul>{referralsSent.map(({ service, timing }) => <li key={service + timing}>{service} · {timing}</li>)}</ul>
                  </>}
                </div>
              </form>
            </div>
          </div>
        </div>
        <div role="tabpanel" id={`${tabId}-panel-1`} aria-labelledby={`${tabId}-tab-1`} className="plan-forms" tabIndex={0} hidden={tab !== 1}>
          <PrescriptionReview caseId={clinicalCaseId} management={plan.management} draft={prescription} onDraftChange={value => edit({ prescription: value })}
            medication={draft.medication} onMedicationChange={medication => edit({ medication })}
            heardMedication={voice?.log.filter(event => event.speaker === 'patient' && (event.delivery === 'played' || event.delivery === 'text') && event.factsRevealed?.includes('medications')).at(-1)?.text}
            onAdd={management => updateField('management', management)} />
        </div>
        <div role="tabpanel" id={`${tabId}-panel-2`} aria-labelledby={`${tabId}-tab-2`} className="plan-forms" tabIndex={0} hidden={tab !== 2}>
          <form className="plan-form" aria-labelledby="plan-follow-up-title" onChange={() => edit({ followUpEdited: true })} onSubmit={e => {
            e.preventDefault();
            if (!canBook) return;
            updateField('management', withBooking);
            edit({ followUpEdited: false });
          }}>
            <header id="plan-appointment" tabIndex={-1}><h2 id="plan-follow-up-title">Follow-up</h2>
              <button className="secondary" type="submit" disabled={!canBook}>{noFollowUp ? 'Record decision' : 'Book appointment'}</button>
            </header>
            <div className="plan-fields plan-inline-fields">
              <label>Follow-up clinic<select id="plan-follow-up" value={specialty} onChange={e => edit({ specialty: e.target.value })}>
                {options.referral.map(o => <option key={o.id}>{o.label}</option>)}
              </select></label>
              {!noFollowUp && <label>Interval<select value={due} disabled={specialty === 'Emergency department today'} onChange={e => edit({ timing: e.target.value })}>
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
      <footer className="prescribe-footer">
        <span>Finishing adds this consultation to your stats.</span>
        <button className="primary" type="button" onClick={() => finishDialog.current?.showModal()}>Finish consultation</button>
      </footer>
    </ChartWindow>
    <div className="prescribe-dialogue scene-card">
      <VisitClosure key={JSON.stringify([planToText(plan), reactionLine])} hasBooking={bookings.length > 0} line={reactionLine} patientName={patientName} patientAdvice={patientAdvice}
        live={live && !voice?.caseText} withdrawn={withdrawn} onSpeakPlan={onSpeakPlan} onPlanExplained={onPlanExplained}
        results={onResults && session?.results_available && session.visit !== 'results'
          ? { test: RESULT_TESTS[clinicalCaseId] ?? 'result', onStart: onResults, busy: resultsBusy } : undefined} />
      {voice?.status === 'live' && !withdrawn && <section className="plan-conversation" data-live-voice={live} aria-label="Talk to the patient">
        {voiceControlsVisible && <CompanionBubble transcript={voice.transcript} onQuote={onQuote} />}
        <p className="plan-patient-reply" aria-live="polite" aria-busy={Boolean(reply && !reply.final)}>
          {voiceControlsVisible && visibleText(reply)}
        </p>
        <InterviewControls voice={voice} visible={voiceControlsVisible} messageLabel="Explain your diagnosis and next steps" />
      </section>}
    </div>
    <dialog className="finish-consultation" ref={finishDialog} aria-labelledby="finish-title" aria-describedby="finish-description">
      <h1 id="finish-title">Finish consultation?</h1>
      <p id="finish-description">You can't return to {patientName.split(' ')[0]} after this. The consultation is added to your stats.</p>
      {drafts.length > 0 && <ul>{drafts.map(draft => <li key={draft}><span aria-hidden="true">▲ </span>{draft}</li>)}</ul>}
      <form method="dialog">
        <button className="secondary" type="submit" autoFocus>Resume consultation</button>
        <button className="primary" type="button" onClick={() => { finishDialog.current?.close(); onFinish(); }}>Finish consultation and view report card</button>
      </form>
    </dialog>
  </div>;
}
