import { useEffect, useMemo, useRef, useState } from 'react';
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
  const view: LoadedSession | undefined = session.status === 'ready' ? session.view
    : session.status === 'loading' && initialSession?.session_id === patientSessionId ? initialSession : undefined;
  const demoPersona = personas.find(person => person.id === (sample?.personaId ?? personaId));
  const caseKey = keys?.caseKeyFor(view?.case.clinical_case_id ?? demoPersona?.clinicalCaseId ?? (sample?.personaId ?? personaId));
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
  const canEvaluate = Boolean(view && !view.case_text);
  const [evaluation, setEvaluation] = useState<StudentEvaluation>();
  const [evaluationError, setEvaluationError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<{ chart: EvaluationRequest; path: string; attempt: number; result: Promise<StudentEvaluation> } | undefined>(undefined);
  useEffect(() => {
    if (!evaluationPath || !canEvaluate) return;
    let active = true;
    setEvaluationError(false);
    setEvaluation(undefined);
    if (request.current?.chart !== chart || request.current.path !== evaluationPath || request.current.attempt !== attempt) {
      request.current = { chart, path: evaluationPath, attempt, result: caseRequest<StudentEvaluation>(`${evaluationPath}/evaluation`, chart) };
    }
    request.current.result.then(result => { if (active) setEvaluation(result); }, () => { if (active) setEvaluationError(true); });
    return () => { active = false; };
  }, [chart, evaluationPath, attempt, canEvaluate]);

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
      (strength.sequence !== null && item.sequence === strength.sequence)))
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
  const planGap = !withdrawal && score && !score.empty ? score.items.filter(item => !item.met).sort((a, b) => b.weight - a.weight)[0] : undefined;
  const plainWording = wording?.plain && !strength && !practice?.note && !firstIncident ? wording : undefined;
  const historyTip = plainWording || (withdrawal && firstIncident) ? undefined : practice;
  const incidentTip = firstIncident && (withdrawal
    ? 'If the patient asks to stop, acknowledge what happened and respect their decision.'
    : 'Pause after the patient reacts. Acknowledge what you said, apologise, and ask if they want to continue.');
  const nextStep = plainWording ? `Use “${plainWording.plain}” for “${plainWording.term}”, then check what the patient understood.`
    : historyTip?.action ?? incidentTip ?? communicationTip;
  const patientName = view?.case.patient_name ?? demoPersona?.name;
  const title = checkupOnly ? 'Check-up debrief' : sample ? 'Debrief' : 'Consultation report card';
  const loading = session.status === 'loading' || (preview && !sample && !fixtureError);
  const unavailable = !loading && (fixtureError || (!mock && (checkupOnly ? !exams : !caseFacts)));

  const record = <>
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
      {view && <CounselingScore history={view.history} />}
      {bookings.length > 0 && <p><strong>Booked</strong> {bookings.map(booking => `${booking.label} (${booking.timings?.join('; ')})`).join(', ')}.</p>}
      {withdrawal && <p><strong>Patient ended the consultation</strong> “{withdrawal.closing_line}”</p>}
    </section>}

    {!checkupOnly && (nextStep || strength) && <div className="debrief-coaching">
      {nextStep && <section className="debrief-brief debrief-practice" aria-labelledby="debrief-next">
        <h2 id="debrief-next">Next practice</h2>
        <p><strong>{nextStep}</strong></p>
        {plainWording && <p className="debrief-quote"><span>Your words</span> <q>{plainWording.quote}</q></p>}
        {historyTip?.quote && <p className="debrief-quote"><span>{historyTip.evidence}</span> <q>{historyTip.quote}</q></p>}
        {historyTip?.note && <p className="debrief-quote"><span>Your notes</span> <q>{historyTip.note}</q></p>}
        {historyTip?.reason && <p>{historyTip.reason}</p>}
        {firstIncident && <p><strong>{deduction} communication deduction{deduction === 1 ? '' : 's'}.</strong> You {incidentReason(firstIncident)}: “{firstIncident.quote}”.</p>}
      </section>}
      {strength && <section className="debrief-brief debrief-strength" aria-labelledby="debrief-strength">
        <h2 id="debrief-strength">What worked</h2>
        <p className="debrief-quote"><span>Your question</span> <q>{strength.question}</q></p>
        <p className="debrief-quote"><span>{strength.speakerName ?? 'Patient'}</span> <q>{strength.said}</q></p>
        {!!confirmedTopics?.length && <p>This exchange confirmed {confirmedTopics.join(', ')}.</p>}
      </section>}
    </div>}

    {!checkupOnly && view?.personality && <TrustCard personality={view.personality} history={view.history} log={sourceLog} />}

    {exams && (sessionReady || performed > 0) && <section className="debrief-brief" aria-labelledby="debrief-exam-title">
      <h2 id="debrief-exam-title">Exam actions</h2>
      <p>{performed ? `${performed} completed` : 'No exam actions were recorded.'}{!!exams.expected.length && !withdrawal &&
        <> · {exams.expected.length - skipped.length}/{exams.expected.length} key exams</>}</p>
      {!!skipped.length && <p><strong>{withdrawal ? 'Unassessed exams' : 'Key exams not performed'}</strong> {skipped.join('; ')}.</p>}
      {!checkupOnly && examExample && examFinding && <div className="debrief-exam-example">
        <p><strong>{examKey?.label ?? topicLabel(examExample.turn.maneuver || examExample.turn.action)}</strong><br />{examFinding}</p>
        <p>{examCoaching ?? <>Explain how this finding supports or challenges your working diagnosis and what it changes in your plan.</>}</p>
      </div>}
      {!!performed && (checkupOnly ? <ExamFindings exams={exams} /> : <details className="debrief-disclosure debrief-exam-details">
        <summary>View exam findings</summary>
        <ExamFindings exams={exams} />
      </details>)}
    </section>}

    {!checkupOnly && planGap && <section className="debrief-brief" aria-labelledby="debrief-plan">
      <h2 id="debrief-plan">Written plan</h2>
      <p>The case checklist could not find this item in your plan.</p>
      <p><strong>{planGap.label}.</strong></p>
      <p>Write down the decision you would make and what finding would lead you to make it.</p>
    </section>}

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
      {evaluationPath && <EvaluationCards caseText={view?.case_text} evaluation={evaluation} error={evaluationError} retry={() => setAttempt(value => value + 1)}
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
      speechBase={voice && !view.case_text && view.revision !== undefined ? `/api/voice/${view.session_id}/speech/${view.revision}/results-` : undefined} />}
  </div>;
}
