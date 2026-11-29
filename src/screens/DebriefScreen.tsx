import { useEffect, useMemo, useState } from 'react';
import ResultsVisit from '../debrief/ResultsVisitPanel';
import { personas } from '../personas';
import type { LogEvent, TranscriptLine } from '../voice/types';
import { visibleText } from '../voice/visibleText';
import { analyzeExams, analyzeFacts, analyzeNotes, compareFacts, isDialogueTurn, scorePlan, type ExamAnalysis } from '../debrief/analyze.js';
import type { CaseKey } from '../debrief/caseKeys.js';
import type { DebriefFixture } from '../debrief/fixture';
import { useDebriefSession, type LiveSession } from '../debrief/useDebriefData';
import { sessionPath } from '../encounter/api';
import { analyzeCommunication, studentLines } from '../debrief/communication.js';
import { nextPractice } from '../debrief/reportCard';
import { planChoices } from '../plan/planExtras.js';
import { analyzeCues, CUE_LABELS, type CueAnalysis } from '../debrief/cues';
import { incidentReason, topicLabel } from '../teaching/reviewDocument';
import '../teaching/review.css';
import '../debrief.css';

export interface DebriefScreenProps {
  log: LogEvent[];
  transcript: TranscriptLine[];
  notes: string;
  plan: string;
  personaId: string;
  patientSessionId?: string;
  diagnosis?: string;
  engine?: string;
  preview: boolean;
  completedPlanSections?: number;
  mock?: boolean;
  checkupOnly?: boolean;
}

function ExamFindings({ exams }: { exams: ExamAnalysis }) {
  return <ul className="debrief-findings">
    {exams.performed.map(({ turn, key }) => {
      const finding = turn.finding || turn.reply.text;
      return <li key={turn.event_id}>
        <strong>{key?.label ?? `${topicLabel(turn.maneuver || turn.action)} · ${turn.side} ${turn.region}`}</strong>
        <p>{finding}{turn.reply.pain_score != null && <> <span className="debrief-note">Pain {turn.reply.pain_score}/10.</span></>}</p>
      </li>;
    })}
  </ul>;
}

const list = (items: { topic: string; label: string; redFlag: boolean }[], flag = true) =>
  items.map(item => item.label + (flag && item.redFlag && item.topic !== 'negatives' ? ' (red flag)' : '')).join(', ') + '.';

function CueSection({ cues }: { cues: CueAnalysis }) {
  const { caught, missed, unscreened } = cues.clinical;
  const explored = cues.patient.filter(cue => cue.explored).length;
  return <section className="debrief-brief debrief-cues" aria-labelledby="debrief-cues">
    <h2 id="debrief-cues">Missed &amp; caught cues</h2>
    <h3>Clinical cues</h3>
    <p className="debrief-note">Symptoms and red flags the patient revealed.</p>
    <p><strong>Caught</strong> {caught.length ? list(caught) : 'None yet.'}</p>
    {!!missed.length && <p><strong>Missed</strong> {list(missed)}</p>}
    {!!unscreened.length && <p><strong>Red flags not screened</strong> {list(unscreened, false)}</p>}
    <h3>Patient cues</h3>
    <p className="debrief-note">Worries, hesitations and remarks from the patient or a companion.
      {!!cues.patient.length && <> You explored {explored} of {cues.patient.length}.</>}</p>
    {cues.patient.length ? <ul className="debrief-cue-list">
      {cues.patient.map(cue => <li key={cue.id} data-explored={cue.explored}>
        <span className="debrief-cue-tag">{cue.explored ? 'Explored' : 'Glossed over'}</span>
        {' '}<strong>{cue.speaker === 'Patient' ? CUE_LABELS[cue.kind] : cue.speaker}</strong> “{cue.quote}”
        <span className="debrief-note"> {cue.followUp ? <>You asked next: “{cue.followUp.text}”</> : 'No question followed.'}</span>
      </li>)}
    </ul> : <p>No worries or personal cues came up in this consultation.</p>}
  </section>;
}

export default function DebriefScreen({ log, transcript, notes, plan, personaId, patientSessionId, diagnosis = '', engine, preview, completedPlanSections, mock = false, checkupOnly = false }: DebriefScreenProps) {
  const [fixture, setFixture] = useState<DebriefFixture>();
  const [fixtureError, setFixtureError] = useState(false);
  const [keys, setKeys] = useState<{ caseKeyFor(id: string): CaseKey | undefined }>();

  useEffect(() => {
    let active = true;
    void import('../debrief/caseKeys.js').then(module => { if (active) setKeys(module); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!preview) return;
    let active = true;
    void import('../debrief/fixture').then(module => module.loadFixture()).then(
      sample => { if (active) setFixture(sample); },
      () => { if (active) setFixtureError(true); },
    );
    return () => { active = false; };
  }, [preview]);

  const sample = preview ? fixture : undefined;
  const voice = (sample?.engine ?? engine) === 'live';
  const casePath = patientSessionId ? sessionPath(patientSessionId, voice) : undefined;
  const liveSession = useDebriefSession(patientSessionId, !preview, casePath);
  const session: LiveSession = sample ? { status: 'ready', view: sample.session, facts: sample.session.facts } : liveSession;
  const caseKey = keys?.caseKeyFor(sample?.personaId ?? personaId);
  const view = session.status === 'ready' ? session.view : undefined;
  const caseFacts = session.status === 'ready' ? session.facts : null;
  const withdrawal = view?.withdrawal;
  const sourceLog = sample?.log ?? log;
  const sourceNotes = sample?.notes ?? notes;
  const sourcePlan = sample?.plan ?? plan;

  const analysis = useMemo(() => {
    const history = view?.history ?? [];
    const facts = analyzeFacts({
      facts: caseFacts, expectedFacts: view?.expected_facts ?? caseKey?.coreTopics ?? [],
      history, log: sourceLog, voice, withdrawn: Boolean(withdrawal),
    });
    const dialogue = history.filter(isDialogueTurn);
    const incidents = dialogue.flatMap(turn => turn.communication_incident ? [turn.communication_incident] : []);
    const communication = analyzeCommunication(studentLines({ log: sourceLog, history }));
    const practice = nextPractice(compareFacts(facts, analyzeNotes(sourceNotes, facts?.items)), caseKey?.caseId);
    const cues = view ? analyzeCues({ history, facts: caseFacts, expected: view.expected_facts ?? caseKey?.coreTopics ?? [],
      asides: view.asides, endedAt: withdrawal?.sequence }) : null;
    return {
      facts, cues,
      exams: view ? analyzeExams({ exams: caseKey?.exams ?? view.prepared_exams, history }) : null,
      score: caseKey && !mock ? scorePlan(sourcePlan, caseKey.planRubric, caseKey.caseId) : null,
      bookings: planChoices(caseKey?.caseId, sourcePlan).filter(choice => choice.kind !== 'medication' && choice.timings?.length),
      deduction: incidents.reduce((total, incident) => total + incident.points, 0),
      firstIncident: incidents[0],
      nextStep: practice?.action ?? (communication?.jargon.count || communication?.judging.count || communication?.stacked.count
        ? communication?.tips[0] : undefined),
    };
  }, [view, caseFacts, caseKey, sourceLog, voice, withdrawal, sourceNotes, sourcePlan, mock]);

  const lines = sample ? sample.log.flatMap((line, index) => line.speaker === 'system' ? [] : [{
    id: String(index),
    speaker: line.speaker,
    name: undefined,
    text: line.delivery === 'cut_off' ? 'Reply interrupted.' : line.delivery === 'unconfirmed' ? 'Reply could not be confirmed.' : line.text,
  }]) : transcript.flatMap(line => line.final ? [{
    id: line.id, speaker: line.speaker, name: line.name,
    text: line.delivery === 'interrupted' && !line.revealed ? 'Reply interrupted.' : visibleText(line),
  }] : []);
  const { exams, facts, cues, score, bookings, deduction, firstIncident, nextStep } = analysis;
  const skipped = exams?.expected.filter(item => !item.done).map(item => item.key.label) ?? [];
  const performed = exams?.performed.length ?? 0;
  const patientName = view?.case.patient_name ?? personas.find(person => person.id === (sample?.personaId ?? personaId))?.name;
  const title = checkupOnly ? 'Check-up debrief' : sample ? 'Debrief' : 'Consultation report card';
  const loading = session.status === 'loading' || (preview && !sample && !fixtureError);
  const unavailable = !loading && (fixtureError || (!mock && (checkupOnly ? !exams : !caseFacts)));

  return <div className="debrief">
    <article className="review-doc debrief-document" aria-labelledby="debrief-title">
      <header className="review-doc-head">
        <h1 id="debrief-title">{title}</h1>
        {patientName && <p className="debrief-patient">{patientName}{view?.case.title && <> · {view.case.title}</>}</p>}
        {sample && <p className="debrief-note">Sample · incomplete encounter</p>}
      </header>

      {loading && <p role="status">Loading your debrief…</p>}
      {unavailable && <p className="debrief-note">{fixtureError ? 'The sample debrief is unavailable.' : 'Case feedback is unavailable for this consultation.'}</p>}
      {!checkupOnly && (!preview || sample) && <section className="review-abstract debrief-brief" aria-labelledby="debrief-summary">
        <h2 id="debrief-summary">Summary</h2>
        <p><strong>Your diagnosis</strong> <span className="debrief-verbatim">{(sample?.diagnosis ?? diagnosis).trim() || 'No diagnosis submitted.'}</span></p>
        {view?.case_diagnosis && <p><strong>Case diagnosis</strong> {view.case_diagnosis}</p>}
        {facts && (!!facts.expected.total || (!!withdrawal && !!facts.unassessed.length)) && <p><strong>Key history</strong>
          {!!facts.expected.total && <> {facts.expected.heard} of {facts.expected.total} confirmed.</>}
          {withdrawal && !!facts.unassessed.length && <> {facts.unassessed.length} remaining topic{facts.unassessed.length === 1 ? ' was' : 's were'} unassessed.</>}
        </p>}
        {!!completedPlanSections && <p><strong>Plan</strong> {completedPlanSections}/4 sections completed.
          {score && !score.empty && <> Practice score {score.score}/{score.max}.</>}</p>}
        {bookings.length > 0 && <p><strong>Booked</strong> {bookings.map(booking => `${booking.label} (${booking.timings?.join('; ')})`).join(', ')}.</p>}
        {withdrawal && <p><strong>Patient ended the consultation</strong> “{withdrawal.closing_line}”</p>}
      </section>}

      {exams && <section className="debrief-brief" aria-labelledby="debrief-exam-title">
        <h2 id="debrief-exam-title">Exam actions</h2>
        <p>{performed ? `${performed} completed` : 'No exam actions were recorded.'}{!!exams.expected.length && !withdrawal &&
          <> · {exams.expected.length - skipped.length}/{exams.expected.length} key exams</>}</p>
        {!!skipped.length && <p><strong>{withdrawal ? 'Unassessed exams' : 'Key exams not performed'}</strong> {skipped.join('; ')}.</p>}
        {!!performed && (checkupOnly ? <ExamFindings exams={exams} /> : <details className="debrief-disclosure">
          <summary>View exam findings</summary>
          <ExamFindings exams={exams} />
        </details>)}
      </section>}

      {!checkupOnly && cues && <CueSection cues={cues} />}

      {!checkupOnly && (nextStep || firstIncident) && <section className="debrief-brief" aria-labelledby="debrief-next">
        <h2 id="debrief-next">Next practice</h2>
        {firstIncident && <p><strong>{deduction} communication deduction{deduction === 1 ? '' : 's'}.</strong> You {incidentReason(firstIncident)}: “{firstIncident.quote}”.</p>}
        {nextStep && <p>{nextStep}</p>}
      </section>}

      {!checkupOnly && lines.length > 0 && <details className="debrief-disclosure debrief-transcript">
        <summary>View transcript</summary>
        <div role="region" aria-label="Transcript">
          {lines.map(line => <p key={line.id}><strong>{line.speaker === 'student' ? 'You' : line.speaker === 'companion' ? line.name ?? 'Companion' : 'Patient'}</strong> {line.text}</p>)}
        </div>
      </details>}
    </article>

    {!checkupOnly && !preview && view && <ResultsVisit key={view.session_id} caseId={view.case.id} patientName={view.case.patient_name}
      speechBase={voice && view.revision !== undefined ? `/api/voice/${view.session_id}/speech/${view.revision}/results-` : undefined} />}
  </div>;
}
