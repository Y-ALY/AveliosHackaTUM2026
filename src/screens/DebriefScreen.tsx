import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ResultsVisit from '../debrief/ResultsVisitPanel';
import BadNewsSection from '../debrief/BadNewsSection';
import { personas } from '../personas';
import type { LogEvent, TranscriptLine } from '../voice/types';
import { visibleText } from '../voice/visibleText';
import { analyzeExams, analyzeFacts, analyzeNotes, compareFacts, isDialogueTurn, scorePlan, type ExamAnalysis, type SessionView } from '../debrief/analyze.js';
import type { CaseKey } from '../debrief/caseKeys.js';
import type { DebriefFixture } from '../debrief/fixture';
import { useDebriefSession, type LiveSession, type LoadedSession } from '../debrief/useDebriefData';
import { caseRequest, sessionPath } from '../encounter/api';
import CounselingScore from '../debrief/CounselingScore';
import TrustCard from '../debrief/TrustCard';
import type { EvaluationRequest, StudentEvaluation, TranscriptRef } from '../encounter/evaluation';
import EvaluationCards from '../debrief/EvaluationCards';
import { deliveredTranscript } from '../debrief/transcriptEvidence';
import TeachingSubmission from '../teaching/TeachingSubmission';
import { analyzeCommunication, possibleJargon, studentLines } from '../debrief/communication.js';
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
  initialSession?: SessionView;
  submissionId?: string;
  clinicalReasoning?: string;
  chartPlan?: string;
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
      const finding = turn.finding || key?.finding || turn.reply.text;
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
  const { caught, missed, unscreened, unconfirmed, unassessed } = cues.clinical;
  const explored = cues.patient.filter(cue => cue.explored).length;
  return <section className="debrief-brief debrief-cues" aria-labelledby="debrief-cues">
    <h2 id="debrief-cues">Missed &amp; caught cues</h2>
    <h3>Clinical cues</h3>
    <p className="debrief-note">Key symptoms and safety-screen topics from the case.</p>
    <p><strong>Caught</strong> {caught.length ? list(caught) : 'None yet.'}</p>
    {!!missed.length && <p><strong>Missed</strong> {list(missed)}</p>}
    {!!unscreened.length && <p><strong>Red flags not screened</strong> {list(unscreened, false)}</p>}
    {!!unconfirmed.length && <p><strong>Reply not confirmed</strong> {list(unconfirmed, false)}</p>}
    {!!unassessed.length && <p><strong>Unassessed when the patient ended the visit</strong> {list(unassessed, false)}</p>}
    <h3>Patient cues</h3>
    <p className="debrief-note">Worries, hesitations and remarks from the patient or a companion.
      {!!cues.patient.length && <> You explored {explored} of {cues.patient.length}.</>}</p>
    {cues.patient.length ? <ul className="debrief-cue-list">
      {cues.patient.map(cue => <li key={cue.id} data-explored={cue.explored}>
        <span className="debrief-cue-tag">{cue.explored ? 'Explored' : 'No direct follow-up'}</span>
        {' '}<strong>{cue.speaker === 'Patient' ? CUE_LABELS[cue.kind] : cue.speaker}</strong> “{cue.quote}”
        <span className="debrief-note"> {cue.followUp ? <>You asked next: “{cue.followUp.text}”</> : 'No question followed.'}</span>
      </li>)}
    </ul> : <p>No worries or personal cues came up in this consultation.</p>}
  </section>;
}

export default function DebriefScreen({ log, transcript, notes, plan, personaId, patientSessionId, submissionId, clinicalReasoning = '', chartPlan,
  diagnosis = '', engine, preview, completedPlanSections, mock = false, checkupOnly = false, initialSession }: DebriefScreenProps) {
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
  const view: LoadedSession | undefined = session.status === 'ready' ? session.view
    : session.status === 'loading' && initialSession?.session_id === patientSessionId ? initialSession : undefined;
  const caseFacts = session.status === 'ready' ? session.facts : null;
  const sessionReady = session.status === 'ready';
  const withdrawal = view?.withdrawal;
  const sourceLog = sample?.log ?? log;
  const sourceNotes = sample?.notes ?? notes;
  const sourcePlan = sample?.plan ?? plan;
  const evidence = useMemo(() => deliveredTranscript(transcript, log, voice), [transcript, log, voice]);
  const chart: EvaluationRequest = useMemo(() => ({
    notes, plan: chartPlan ?? plan, diagnosis, clinical_reasoning: clinicalReasoning, transcript_refs: evidence.map(line => line.ref),
  }), [notes, chartPlan, plan, diagnosis, clinicalReasoning, evidence]);
  const evaluationPath = !mock && !preview && !checkupOnly && casePath;
  const [evaluation, setEvaluation] = useState<StudentEvaluation>();
  const [evaluationError, setEvaluationError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<{ chart: EvaluationRequest; path: string; attempt: number; result: Promise<StudentEvaluation> } | undefined>(undefined);
  useEffect(() => {
    if (!evaluationPath) return;
    let active = true;
    setEvaluationError(false);
    setEvaluation(undefined);
    if (request.current?.chart !== chart || request.current.path !== evaluationPath || request.current.attempt !== attempt) {
      request.current = { chart, path: evaluationPath, attempt, result: caseRequest<StudentEvaluation>(`${evaluationPath}/evaluation`, chart) };
    }
    request.current.result.then(result => { if (active) setEvaluation(result); }, () => { if (active) setEvaluationError(true); });
    return () => { active = false; };
  }, [chart, evaluationPath, attempt]);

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
    const strength = facts?.heard.find(item => item.expected && item.question && item.said);
    const confirmedTopics = strength && facts?.heard.filter(item => item.expected && (item === strength ||
      (strength.sequence !== null && item.sequence === strength.sequence && item.said === strength.said && item.speakerName === strength.speakerName)))
      .map(item => topicLabel(item.topic).toLowerCase());
    const delivered = voice ? sample ? sample.log.flatMap<TranscriptRef>(({ caseSequence, speaker, delivery }) => {
      if (caseSequence == null || speaker === 'system' || (speaker === 'patient' && delivery !== 'played' && delivery !== 'text')) return [];
      return [{ sequence: caseSequence, speaker }];
    }) : chart.transcript_refs : undefined;
    const cues = view && sessionReady ? analyzeCues({ history, facts: caseFacts, expected: view.expected_facts ?? caseKey?.coreTopics ?? [],
      asides: view.asides, endedAt: withdrawal?.sequence, delivered }) : null;
    return {
      facts, cues, practice, strength, confirmedTopics, wording: communication?.jargon.terms[0],
      exams: view ? analyzeExams({ exams: caseFacts ? caseKey?.exams ?? view.prepared_exams : [], history }) : null,
      score: caseKey && caseFacts ? scorePlan(sourcePlan, caseKey.planRubric, caseKey.caseId) : null,
      bookings: planChoices(caseKey?.caseId, sourcePlan).filter(choice => choice.kind !== 'medication' && choice.timings?.length),
      deduction: incidents.reduce((total, incident) => total + incident.points, 0),
      firstIncident: incidents[0],
      acknowledgments: new Set(sourceLog.filter(event => event.speaker === 'student' && event.exchangeId &&
        event.feedbackFlag === 'specific_acknowledgment' && event.feedbackExchangeId === event.exchangeId).map(event => event.exchangeId)),
      communicationTip: communication?.jargon.count || communication?.judging.count || communication?.stacked.count
        ? communication?.tips[0] : undefined,
    };
  }, [view, sessionReady, caseFacts, caseKey, sourceLog, voice, withdrawal, sourceNotes, sourcePlan, sample, chart.transcript_refs]);

  const lines = sample ? sample.log.flatMap((line, index) => line.speaker === 'system' ? [] : [{
    id: String(index),
    speaker: line.speaker,
    name: undefined, exchangeId: line.exchangeId, voiceOverlap: false,
    text: line.delivery === 'cut_off' ? 'Reply interrupted.' : line.delivery === 'unconfirmed' ? 'Reply could not be confirmed.' : line.text,
  }]) : transcript.flatMap(line => line.final ? [{
    id: line.id, speaker: line.speaker, name: line.name, exchangeId: line.exchangeId, voiceOverlap: line.voiceOverlap,
    text: line.delivery === 'interrupted' && !line.revealed ? 'Reply interrupted.' : visibleText(line),
  }] : []);
  const { exams, facts, cues, score, bookings, deduction, firstIncident, practice, strength, confirmedTopics, wording, communicationTip } = analysis;
  const skipped = exams?.expected.filter(item => !item.done).map(item => item.key.label) ?? [];
  const performed = exams?.performed.length ?? 0;
  const examExample = exams?.performed.find(({ key }) => key && 'coaching' in key) ?? exams?.performed.find(({ key }) => key) ?? exams?.performed[0];
  const examKey = examExample?.key;
  const examFinding = examExample?.turn.finding || examKey?.finding || examExample?.turn.reply.text;
  const examCoaching = examKey && 'coaching' in examKey ? examKey.coaching : undefined;
  const plainWording = wording?.plain && !strength && !practice?.note && !firstIncident ? wording : undefined;
  const historyTip = plainWording || (withdrawal && firstIncident) ? undefined : practice;
  const incidentTip = firstIncident && (withdrawal
    ? 'If the patient asks to stop, acknowledge what happened and respect their decision.'
    : 'Pause after the patient reacts. Acknowledge what you said, apologise, and ask if they want to continue.');
  const nextStep = plainWording ? `Use “${plainWording.plain}” for “${plainWording.term}”, then check what the patient understood.`
    : historyTip?.action ?? incidentTip ?? communicationTip;
  const patientName = view?.case.patient_name ?? personas.find(person => person.id === (sample?.personaId ?? personaId))?.name;
  const title = checkupOnly ? 'Check-up debrief' : sample ? 'Debrief' : 'Consultation report card';
  const loading = session.status === 'loading' || (preview && !sample && !fixtureError);
  const unavailable = !loading && (fixtureError || (!mock && (checkupOnly ? !exams : !caseFacts)));

  const examCount = exams && (sessionReady || performed > 0) && <>
    {performed ? `${performed} completed` : 'No exam recorded'}{!!exams.expected.length && !withdrawal &&
      <> · {exams.expected.length - skipped.length}/{exams.expected.length} key exams</>}
  </>;
  const examDetails = exams && <>
    {!!skipped.length && <p><strong>{withdrawal ? 'Unassessed exams' : 'Key exams not performed'}</strong> {skipped.join('; ')}.</p>}
    {!!performed && <ExamFindings exams={exams} />}
    {examCoaching && !checkupOnly && <p>{examCoaching}</p>}
  </>;
  const planFields = sample?.completedPlanSections ?? completedPlanSections;
  const rows: { label: string; metric: ReactNode; detail?: ReactNode }[] = [];
  const unassessedHistory = facts?.unassessed.filter(item => item.expected).length ?? 0;
  if (facts && (facts.expected.total || unassessedHistory)) {
    rows.push({ label: 'Key history', metric: <>
      {!!facts.expected.total && <>{facts.expected.heard} of {facts.expected.total} confirmed</>}
      {!!unassessedHistory && <> {unassessedHistory} remaining topic{unassessedHistory === 1 ? ' was' : 's were'} unassessed.</>}
    </>, detail: <ul className="debrief-checklist">{facts.items.filter(item => item.expected).map(item =>
      <li key={item.topic}><span>{topicLabel(item.topic)}</span><span className="debrief-status">{{
        heard: 'Confirmed', asked: 'Asked, not confirmed', 'not-heard': 'Delivery unconfirmed',
        missed: 'Not asked', 'not-asked': 'Not asked', unassessed: 'Unassessed',
      }[item.status]}</span></li>)}</ul> });
  }
  if (examCount) rows.push({ label: 'Exam actions', metric: examCount, detail: (performed || skipped.length) ? examDetails : undefined });
  if (planFields != null || score) rows.push({ label: 'Written plan', metric: <>
    {planFields != null && <span>{planFields}/4 fields filled</span>}
    {score && !score.empty && <> {planFields != null && '· '}<span>{score.score}/{score.max} rubric points</span></>}
  </>, detail: score?.items.length ? <>
    {score.empty && <p>No written plan was submitted.</p>}
    <ul className="debrief-checklist">{score.items.map(item => <li key={item.id}>
      <span>{item.label}</span>
      <span className="debrief-status">{score.empty ? `${item.weight} possible` : `${item.met ? item.weight : 0}/${item.weight} pts`}</span>
    </li>)}</ul>
    {!!score.wrongChoices && <p>{score.coverage} points matched the rubric. {score.wrongChoices} point{score.wrongChoices === 1 ? '' : 's'} deducted for incorrect chart selections.</p>}
  </> : undefined });
  const record = <>
    {!checkupOnly && (!preview || sample) && <div className="debrief-teaching-card">
      {nextStep && <section className="debrief-brief debrief-practice" aria-labelledby="debrief-next">
        <h2 id="debrief-next">Next practice</h2>
        <p className="debrief-action">{nextStep}</p>
        {historyTip?.reason && <p>{historyTip.reason}</p>}
        {plainWording && <p className="debrief-quote"><span>Your words</span> <q>{plainWording.quote}</q></p>}
        {historyTip?.quote && <p className="debrief-quote"><span>{historyTip.evidence}</span> <q>{historyTip.quote}</q></p>}
        {historyTip?.note && <p className="debrief-quote"><span>Your notes</span> <q>{historyTip.note}</q></p>}
        {firstIncident && <p><strong>{deduction} communication deduction{deduction === 1 ? '' : 's'}.</strong> You {incidentReason(firstIncident)}: <q>{firstIncident.quote}</q>.</p>}
      </section>}
      {strength ? <section className="debrief-brief debrief-strength" aria-labelledby="debrief-strength">
        <h2 id="debrief-strength">What worked</h2>
        <div className="debrief-exchange">
          <p className="debrief-quote"><span>Your question</span> <q>{strength.question}</q></p>
          <p className="debrief-quote"><span>{strength.speakerName ?? 'Patient'}</span> <q>{strength.said}</q></p>
        </div>
        {!!confirmedTopics?.length && <p>This exchange confirmed {confirmedTopics.join(', ')}.</p>}
      </section> : examFinding && examExample && <section className="debrief-brief debrief-strength" aria-label="Recorded exam">
        <h2>Recorded exam</h2>
        <p><strong>{examKey?.label ?? topicLabel(examExample.turn.maneuver || examExample.turn.action)}</strong></p>
        <p>{examFinding}</p>
      </section>}
      <div className="debrief-teaching-print">
        <dl>{rows.map(row => <div key={row.label}><dt>{row.label}</dt><dd className="debrief-metric">{row.metric}</dd></div>)}</dl>
        <p>What will I try next time?</p>
      </div>
    </div>}

    {!checkupOnly && (!preview || sample) && <section className="debrief-brief debrief-summary" aria-labelledby="debrief-summary">
      <h2 id="debrief-summary">Summary</h2>
      <div className="debrief-rows">{rows.map(({ label, metric, detail }) => <section key={label} aria-label={label}>
        {detail ? <details className="debrief-row">
          <summary><strong>{label}</strong> <span className="debrief-metric">{metric}</span></summary>
          <div className="debrief-row-body">{detail}</div>
        </details> : <p className="debrief-row-static"><strong>{label}</strong> <span className="debrief-metric">{metric}</span></p>}
      </section>)}</div>
      <dl className="debrief-diagnoses">
        <div><dt>Your diagnosis</dt><dd className="debrief-verbatim">{(sample?.diagnosis ?? diagnosis).trim() || 'No diagnosis submitted.'}</dd></div>
        {view?.case_diagnosis && <div><dt>Case diagnosis</dt><dd>{view.case_diagnosis}</dd></div>}
      </dl>
      {view && <CounselingScore history={view.history} />}
      {bookings.length > 0 && <p><strong>Booked</strong> {bookings.map(booking => `${booking.label} (${booking.timings?.join('; ')})`).join(', ')}.</p>}
      {withdrawal && <p><strong>Patient ended the consultation</strong> “{withdrawal.closing_line}”</p>}
    </section>}

    {checkupOnly && examCount && <section className="debrief-brief" aria-labelledby="debrief-exam-title">
      <h2 id="debrief-exam-title">Exam actions</h2>
      <p>{examCount}</p>{examDetails}
    </section>}
    {!checkupOnly && view?.personality && <TrustCard personality={view.personality} history={view.history} log={sourceLog} />}
    {!checkupOnly && cues && <CueSection cues={cues} />}
  </>;

  return <div className="debrief">
    <article className="review-doc debrief-document" aria-labelledby="debrief-title">
      <header className="review-doc-head">
        <h1 id="debrief-title">{title}</h1>
        {patientName && <p className="debrief-patient">{patientName}{view?.case.title && <> · {view.case.title}</>}</p>}
        {sample && <p className="debrief-note">Sample · incomplete encounter</p>}
      </header>

      {loading && <p role="status">Loading your debrief…</p>}
      {unavailable && <p className="debrief-note">{fixtureError ? 'The sample debrief is unavailable.' : 'Case feedback is unavailable for this consultation.'}</p>}
      {record}
      {evaluationPath && <EvaluationCards evaluation={evaluation} error={evaluationError} retry={() => setAttempt(value => value + 1)}
        sessionId={submissionId} casePath={evaluationPath} chart={chart} evidence={evidence} />}
      {checkupOnly && submissionId && casePath && !mock && <TeachingSubmission sessionId={submissionId} casePath={casePath} chart={chart} />}

      {!checkupOnly && !sample && view?.visit === 'results' && <BadNewsSection casePath={casePath} />}

      {!checkupOnly && lines.length > 0 && <details className="debrief-disclosure debrief-transcript">
        <summary>View transcript</summary>
        <div role="region" aria-label="Transcript">
          {lines.map(line => {
            const coach = line.speaker === 'student' && (!mock || preview);
            const terms = !coach ? [] : evaluation
              ? evaluation.jargon_flags.filter(flag => evidence[flag.transcript_index]?.id === line.id).map(flag => flag.term_used)
              : [...possibleJargon(line.text).values()];
            return <p key={line.id}><strong>{line.speaker === 'student' ? 'You' : line.speaker === 'companion' ? line.name ?? 'Companion' : 'Patient'}</strong> {line.text}
              {terms.length > 0 && <small className="debrief-note">Possible jargon · Try explaining {terms.map(term => `“${term}”`).join(', ')} in everyday words.</small>}
              {coach && line.exchangeId && analysis.acknowledgments.has(line.exchangeId) &&
                <small className="debrief-note">You named the patient’s concern and checked that you understood it.</small>}
              {coach && voice && line.voiceOverlap &&
                <small className="debrief-note">Patient audio was still playing when you started this voice turn.</small>}
            </p>;
          })}
        </div>
      </details>}
    </article>

    {!checkupOnly && !preview && view && <ResultsVisit key={view.session_id} caseId={view.case.id} patientName={view.case.patient_name}
      speechBase={voice && view.revision !== undefined ? `/api/voice/${view.session_id}/speech/${view.revision}/results-` : undefined} />}
  </div>;
}
