import ResultsVisit from '../debrief/ResultsVisitPanel';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { personas } from '../personas';
import type { LogEvent } from '../voice/types';
import { analyzeExams, analyzeFacts, analyzeNotes, compareFacts, isDialogueTurn, scorePlan, trustTimeline, type DebriefLogEvent, type HistoryTurn } from '../debrief/analyze.js';
import type { CaseKey } from '../debrief/caseKeys.js';
import type { DebriefFixture } from '../debrief/fixture';
import { useDebriefSession, type LiveSession } from '../debrief/useDebriefData';
import { sessionPath } from '../encounter/api';
import { analyzeCommunication, studentLines } from '../debrief/communication.js';
import { CommunicationDeductions, CommunicationSection, Empty, ExamSection, FindingsSection, PlanSection, TrustSection } from '../debrief/DebriefSections';
import { factRows } from '../debrief/factRows.js';
import { nextPractice } from '../debrief/reportCard';
import FactTable from '../debrief/FactTable';
import BadNewsSection from '../debrief/BadNewsSection';
import { ChartWindow } from '../v9/ChartWindow';
import '../debrief.css';

export interface DebriefScreenProps {
  log: LogEvent[];
  notes: string;
  plan: string;
  personaId: string;
  /** FastAPI case session UUID. Its history is fetched from /api/v1/sessions/{id}/debrief. */
  patientSessionId?: string;
  /** Plan > "Working diagnosis & alternatives", shown verbatim beside the case diagnosis. */
  diagnosis?: string;
  /** Patient engine: "live" applies voice delivery rules (tool approvals need confirmed audio). */
  engine?: string;
  preview: boolean;
  startedAt: number | null;
  endedAt: number | null;
  completedPlanSections?: number;
  mock?: boolean;
  checkupOnly?: boolean;
}

function liveExplanation(live: LiveSession): ReactNode {
  switch (live.status) {
    case 'no-session': return 'No case session is linked. Start an interview with a case patient to record history and exams.';
    case 'loading': return 'Loading the case history…';
    case 'not-found': return 'The case service no longer has this session. Sessions live in memory and are lost when the backend restarts.';
    case 'unavailable': return live.message;
    default: return null;
  }
}

export default function DebriefScreen({ log, notes, plan, personaId, patientSessionId, diagnosis = '', engine, preview, startedAt, endedAt, completedPlanSections, mock = false, checkupOnly = false }: DebriefScreenProps) {
  const [reviewedAt] = useState(Date.now);
  const [activeSection, setActiveSection] = useState('Summary');
  const [fixture, setFixture] = useState<DebriefFixture | null>(null);
  const [fixtureError, setFixtureError] = useState(false);
  const [keys, setKeys] = useState<{ caseKeyFor(id: string): CaseKey | undefined } | null>(null);

  // Answer keys and the sample session load on demand so instructor data stays out of the interview bundle.
  useEffect(() => { let live = true; import('../debrief/caseKeys.js').then(m => { if (live) setKeys(m); }); return () => { live = false; }; }, []);
  useEffect(() => {
    if (!preview || fixture) return;
    let live = true;
    import('../debrief/fixture').then(m => m.loadFixture()).then(f => { if (live) setFixture(f); }, () => { if (live) setFixtureError(true); });
    return () => { live = false; };
  }, [preview, fixture]);

  const showingFixture = preview && !!fixture;
  const source = showingFixture
    ? { log: fixture.log, notes: fixture.notes, plan: fixture.plan, personaId: fixture.personaId, diagnosis: fixture.diagnosis, voice: fixture.engine === 'live' }
    : { log: log as DebriefLogEvent[], notes, plan, personaId, diagnosis, voice: engine === 'live' };
  const casePath = patientSessionId ? sessionPath(patientSessionId, engine === 'live') : undefined;
  const liveSession = useDebriefSession(patientSessionId, !preview, casePath);
  const session: LiveSession = showingFixture ? { status: 'ready', view: fixture.session, facts: fixture.session.facts } : liveSession;
  const caseKey = keys?.caseKeyFor(source.personaId);
  const mockPersona = mock && !preview ? personas.find(persona => persona.id === source.personaId) : undefined;
  const withdrawal = session.status === 'ready' ? session.view.withdrawal : undefined;

  const analysis = useMemo(() => {
    const history: HistoryTurn[] = session.status === 'ready' ? session.view.history : [];
    // The text preview supplies dialogue but has no author-designated expected findings.
    const facts = mockPersona ? { chief_complaint: mockPersona.complaint, timing: mockPersona.answer } : session.status === 'ready' ? session.facts : null;
    const expectedFacts = mockPersona ? [] : session.status === 'ready' ? session.view.expected_facts ?? caseKey?.coreTopics ?? [] : [];
    const factAnalysis = analyzeFacts({ facts, expectedFacts, history, log: source.log, voice: source.voice, withdrawn: Boolean(withdrawal) });
    const notesAnalysis = analyzeNotes(source.notes, factAnalysis?.items);
    const rows = compareFacts(factAnalysis, notesAnalysis);
    return {
      facts: factAnalysis,
      comparison: factRows(rows, caseKey?.caseId),
      practice: nextPractice(rows, caseKey?.caseId),
      exams: session.status === 'ready' ? analyzeExams({ exams: caseKey?.exams ?? session.view.prepared_exams, history }) : null,
      plan: caseKey ? scorePlan(source.plan, caseKey.planRubric, caseKey.caseId) : null,
      communication: analyzeCommunication(studentLines({ log: source.log, history })),
      trust: trustTimeline(source.log, undefined, history),
    };
  }, [session, caseKey, mockPersona, source.log, source.notes, source.plan, source.voice, withdrawal]);

  const persona = personas.find(person => person.id === source.personaId);
  const patientName = session.status === 'ready' ? session.view.case.patient_name : persona?.name ?? 'Unknown patient';
  const caseDiagnosis = session.status === 'ready' ? session.view.case_diagnosis ?? null : null;
  const why = mockPersona ? 'Scripted mock interviews have no backend case session.' : liveExplanation(session);
  const diagnosisWhy = session.status === 'ready' ? 'This case service did not return a diagnosis (it needs the /debrief endpoint).' : why;
  const factsUnavailable = session.status === 'ready' && !session.facts
    ? 'The case service returned history without a fact list. The /debrief endpoint is needed for facts.'
    : why;

  // Save as PDF: expand every collapsed detail while printing so the PDF holds the full debrief.
  useEffect(() => {
    const opened: HTMLDetailsElement[] = [];
    const before = () => document.querySelectorAll<HTMLDetailsElement>('.debrief details:not([open])').forEach(el => { el.open = true; opened.push(el); });
    const after = () => { opened.splice(0).forEach(el => { el.open = false; }); };
    window.addEventListener('beforeprint', before); window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);
  const start = showingFixture ? fixture.log.at(0)?.t : startedAt;
  const end = showingFixture ? fixture.log.at(-1)?.t : endedAt ?? reviewedAt;
  const seconds = start != null && end != null ? Math.max(0, Math.floor((end - start) / 1000)) : null;
  const sessionDetails = [
    { label: 'Age', value: persona ? `${persona.age} years` : 'Unavailable' },
    { label: 'Duration', value: seconds == null ? 'Unavailable' : `${Math.floor(seconds / 60)} min ${seconds % 60} s` },
    { label: 'Interview mode', value: source.voice ? 'Voice' : mockPersona ? 'Mock text' : 'Text' },
    { label: 'Session ID', value: (session.status === 'ready' ? session.view.session_id : patientSessionId)?.slice(0, 8) ?? 'Unavailable' },
    { label: 'Audio', value: 'Spoken details count only when playback is confirmed' },
  ];
  const { facts, exams, practice } = analysis;
  const diagnosisWithImaging = caseDiagnosis?.match(/^(.+?\.)\s+((?:No imaging|Imaging)\b.*)$/s);
  const keyFindings = facts?.heard.filter(item => item.expected) ?? [];
  const example = keyFindings.find(item => item.text && item.said?.includes(item.text));
  const resultsVisit = session.status === 'ready' && (session.view as { visit?: string }).visit === 'results' && !showingFixture;
  const sections = [
    { label: 'Summary', target: 'debrief-summary' },
    { label: 'Key history details', target: 'debrief-findings', detail: facts?.expected.total ? `${facts.expected.heard} of ${facts.expected.total}` : undefined },
    { label: 'Asked, not confirmed', target: facts ? 'debrief-asked' : 'debrief-findings', detail: facts?.asked.length },
    { label: 'Approved, not heard', target: facts ? 'debrief-approved' : 'debrief-findings', detail: facts?.notHeard.length },
    { label: 'Case, responses and notes', target: 'debrief-compare' },
    { label: 'Exam review', target: 'debrief-exams', detail: exams?.performed.length },
    { label: 'Plan scoring', target: 'debrief-plan', detail: 'Provisional' },
    ...(resultsVisit ? [{ label: 'Breaking the news', target: 'debrief-bad-news', detail: 'SPIKES' }] : []),
    { label: 'Communication', target: 'debrief-communication', detail: analysis.communication?.turns },
    { label: 'Patient trust over time', target: 'debrief-trust', detail: 'Internal simulator metric' },
  ];

  if (checkupOnly) return <div className="debrief">
    <ChartWindow title="Check-up debrief" header={[{ label: 'Name', value: patientName }]}>
      <ExamSection exams={exams} unavailable={why} withdrawn={Boolean(withdrawal)} />
    </ChartWindow>
  </div>;

  return <div className="debrief">
    {preview && !fixture ? <Empty title={fixtureError ? 'Sample unavailable' : 'Loading sample…'} />
      : <ChartWindow title={showingFixture ? "Debrief" : "Consultation report card"} header={[{ label: 'Name', value: patientName }]} badge={showingFixture ? 'Sample · incomplete encounter' : undefined}>
        <p className="debrief-print-meta">Avelios Virtual Patient · consultation debrief · {new Date(reviewedAt).toLocaleString()}</p>
        <section id="debrief-summary" className="debrief-summary" aria-label="Summary">
          {withdrawal && <div><h3>Patient ended the consultation</h3>
            <p>“{withdrawal.closing_line}”</p>
            <p className="debrief-meta">Exchange {withdrawal.sequence} · Remaining interview and exam opportunities are unassessed.</p>
          </div>}
          <div><span className="t-label">Case diagnosis</span>
            <h2 className="debrief-diagnosis">{diagnosisWithImaging?.[1] ?? caseDiagnosis ?? 'The case diagnosis is not available.'}</h2>
            {diagnosisWithImaging && <p className="debrief-meta">{diagnosisWithImaging[2]}</p>}
            {!caseDiagnosis && <p className="debrief-meta">{diagnosisWhy}</p>}
          </div>
          <div><h3 className="t-label">Your diagnosis as entered</h3>
            <p className="debrief-verbatim">{source.diagnosis.trim() ? source.diagnosis : 'No diagnosis submitted.'}</p>
          </div>
          <div><h3>Key history findings</h3>
            {facts?.expected.total ? <>
              <p><strong>{facts.expected.heard} of {facts.expected.total}</strong> confirmed{keyFindings.length > 0 && <> · {keyFindings.map(item => item.topic.replaceAll('_', ' ')).join(', ')}</>}</p>
              {example && <><p>“{example.text}”</p><p className="debrief-meta">{example.sequence != null && <>Turn {example.sequence} · </>}{example.delivery === 'played' ? 'Audio played' : 'Shown as text'}</p></>}
            </> : <p>{factsUnavailable || 'No key history findings are available for this encounter.'}</p>}
          </div>
          <div><h3>Next practice</h3>
            {practice ? <><p>{practice.action}</p>
              <p className="debrief-meta">{practice.turn != null && <>Turn {practice.turn} · </>}{practice.evidence}{practice.quote && <> · “{practice.quote}”</>}</p>
            </> : <p>No practice suggestion from the available evidence.</p>}
          </div>
        </section>
        {!preview && session.status === 'ready' && <ResultsVisit key={'results-' + session.view.session_id}
          caseId={session.view.case.id} patientName={patientName}
          speechBase={source.voice && session.view.revision !== undefined
            ? '/api/voice/' + session.view.session_id + '/speech/' + session.view.revision + '/results-'
            : undefined} />}
        <details className="debrief-review" key={showingFixture ? 'fixture' : patientSessionId ?? source.personaId}>
          <summary>View review</summary>
          <div className="debrief-layout">
            <nav className="debrief-nav" aria-label="Debrief sections">
              {sections.map(({ label, target, detail }) => <a key={label} href={`#${target}`}
                onClick={() => setActiveSection(label)} aria-current={activeSection === label ? 'location' : undefined}>
                {label}{detail != null && <small>{detail}</small>}
              </a>)}
            </nav>
            <div className="debrief-report">
              <FindingsSection caseId={caseKey?.caseId} facts={facts} unavailable={factsUnavailable} withdrawn={Boolean(withdrawal)} />
              <FactTable rows={analysis.comparison} notesEmpty={!source.notes.trim()} hasFacts={!!facts && !mockPersona} />
              <ExamSection exams={exams} unavailable={why} withdrawn={Boolean(withdrawal)} />
              <PlanSection plan={source.plan} score={analysis.plan} caseKey={caseKey} completed={preview ? undefined : completedPlanSections} />
              {resultsVisit && <BadNewsSection casePath={casePath} />}
              <CommunicationSection analysis={analysis.communication} />
              {session.status === 'ready' && <CommunicationDeductions turns={session.view.history.filter(isDialogueTurn)} />}
              <TrustSection timeline={analysis.trust} />
              <dl className="debrief-session">{sessionDetails.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
              {showingFixture && <details className="debrief-details"><summary>About the sample session</summary><p>{fixture.provenance}</p></details>}
              {keys && !caseKey && session.status !== 'ready' && <Empty title={`No debrief key for persona “${source.personaId || 'none'}”.`} />}
            </div>
          </div>
        </details>
      </ChartWindow>}
  </div>;
}
