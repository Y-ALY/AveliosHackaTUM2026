import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { personas } from '../personas';
import type { LogEvent } from '../voice/types';
import { analyzeExams, analyzeFacts, analyzeNotes, compareFacts, scorePlan, trustTimeline, type DebriefLogEvent, type HistoryTurn } from '../debrief/analyze.js';
import type { CaseKey } from '../debrief/caseKeys.js';
import type { DebriefFixture } from '../debrief/fixture';
import { useDebriefSession, type LiveSession } from '../debrief/useDebriefData';
import { sessionPath } from '../encounter/api';
import { analyzeCommunication, studentLines } from '../debrief/communication.js';
import { CommunicationSection, Empty, ExamSection, FindingsSection, PlanSection, TrustSection } from '../debrief/DebriefSections';
import { factRows } from '../debrief/factRows.js';
import FactTable from '../debrief/FactTable';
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

export default function DebriefScreen({ log, notes, plan, personaId, patientSessionId, diagnosis = '', engine, preview, startedAt, endedAt, completedPlanSections, mock = false }: DebriefScreenProps) {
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

  const analysis = useMemo(() => {
    const history: HistoryTurn[] = session.status === 'ready' ? session.view.history : [];
    // The text preview supplies dialogue but has no author-designated expected findings.
    const facts = mockPersona ? { chief_complaint: mockPersona.complaint, timing: mockPersona.answer } : session.status === 'ready' ? session.facts : null;
    const expectedFacts = mockPersona ? [] : session.status === 'ready' ? session.view.expected_facts ?? caseKey?.coreTopics ?? [] : [];
    const factAnalysis = analyzeFacts({ facts, expectedFacts, history, log: source.log, voice: source.voice });
    const notesAnalysis = analyzeNotes(source.notes, factAnalysis?.items);
    const rows = compareFacts(factAnalysis, notesAnalysis);
    return {
      facts: factAnalysis,
      comparison: factRows(rows, caseKey?.caseId),
      exams: session.status === 'ready' ? analyzeExams({ exams: caseKey?.exams, history }) : null,
      plan: caseKey ? scorePlan(source.plan, caseKey.planRubric, caseKey.caseId) : null,
      communication: analyzeCommunication(studentLines({ log: source.log, history })),
      trust: trustTimeline(source.log, undefined, history),
    };
  }, [session, caseKey, mockPersona, source.log, source.notes, source.plan, source.voice]);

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
  const header = [
    { label: 'Name', value: patientName },
    { label: 'Age', value: persona ? `${persona.age} years` : 'Unavailable' },
    { label: 'Duration', value: seconds == null ? 'Unavailable' : `${Math.floor(seconds / 60)} min ${seconds % 60} s` },
    { label: 'Interview mode', value: source.voice ? 'Voice' : mockPersona ? 'Mock text' : 'Text' },
    { label: 'Session ID', value: (session.status === 'ready' ? session.view.session_id : patientSessionId)?.slice(0, 8) ?? 'Unavailable' },
    { label: 'Audio', value: 'Spoken details count only when playback is confirmed' },
  ];
  const [diagnosisTitle, imaging] = caseDiagnosis?.split(/(?<=\.) (?=(?:No imaging|Imaging)\b)/) ?? [];
  const { facts, exams } = analysis;
  const sections = [
    { label: 'Summary', target: 'debrief-summary' },
    { label: 'Key history details', target: 'debrief-findings', detail: facts?.expected.total ? `${facts.expected.heard} of ${facts.expected.total}` : undefined },
    { label: 'Asked, not confirmed', target: facts ? 'debrief-asked' : 'debrief-findings', detail: facts?.asked.length },
    { label: 'Approved, not heard', target: facts ? 'debrief-approved' : 'debrief-findings', detail: facts?.notHeard.length },
    { label: 'Case, responses and notes', target: 'debrief-compare' },
    { label: 'Exam review', target: 'debrief-exams', detail: exams?.performed.length },
    { label: 'Plan scoring', target: 'debrief-plan', detail: 'Provisional' },
    { label: 'Communication', target: 'debrief-communication', detail: analysis.communication?.turns },
    { label: 'Patient trust over time', target: 'debrief-trust', detail: 'Internal simulator metric' },
  ];

  return <div className="debrief">
    {preview && !fixture ? <Empty title={fixtureError ? 'Sample unavailable' : 'Loading sample…'} />
      : <ChartWindow title="Debrief" header={header} badge={showingFixture ? 'Sample · incomplete encounter' : undefined}>
        <p className="debrief-print-meta">Avelios Virtual Patient · consultation debrief · {new Date(reviewedAt).toLocaleString()}</p>
        <div className="debrief-layout">
          <nav className="debrief-nav" aria-label="Debrief sections">
            {sections.map(({ label, target, detail }) => <a key={label} href={`#${target}`}
              onClick={() => setActiveSection(label)} aria-current={activeSection === label ? 'location' : undefined}>
              {label}{detail != null && <small>{detail}</small>}
            </a>)}
          </nav>
          <div className="debrief-report">
            <section id="debrief-summary" className="debrief-summary" aria-label="Summary">
              <div><span className="t-label">Case diagnosis</span>
                <h2 className="debrief-diagnosis">{diagnosisTitle ?? 'The case diagnosis is not available.'}</h2>
                {(imaging || !caseDiagnosis) && <p className="debrief-meta">{imaging === 'No imaging result is part of the encounter.'
                  ? 'No imaging result is available for this case.' : imaging ?? diagnosisWhy}</p>}
              </div>
              <div><h3 className="t-label">Your diagnosis as entered</h3>
                <p className="debrief-verbatim">{source.diagnosis.trim() ? source.diagnosis : 'No diagnosis submitted.'}</p>
              </div>
              <div><h3 className="t-label">Score</h3>
                {facts?.expected.total ? <p><strong>{facts.expected.heard} of {facts.expected.total}</strong> key history details heard</p>
                  : <p className="debrief-meta">No key history details available.</p>}
                {analysis.plan && !analysis.plan.empty ? <p><strong>{analysis.plan.percent}%</strong> provisional plan score</p>
                  : <p className="debrief-meta">{analysis.plan ? 'No plan was written.' : 'No rubric available.'}</p>}
              </div>
            </section>
            <FactTable rows={analysis.comparison} notesEmpty={!source.notes.trim()} hasFacts={!!facts && !mockPersona} />
            <FindingsSection caseId={caseKey?.caseId} facts={facts} unavailable={factsUnavailable} />
            <ExamSection exams={exams} unavailable={why} />
            <PlanSection plan={source.plan} score={analysis.plan} caseKey={caseKey} completed={preview ? undefined : completedPlanSections} />
            <CommunicationSection analysis={analysis.communication} />
            <TrustSection timeline={analysis.trust} />
            {showingFixture && <details className="debrief-details"><summary>About the sample session</summary><p>{fixture.provenance}</p></details>}
            {keys && !caseKey && <Empty title={`No debrief key for persona “${source.personaId || 'none'}”.`} />}
          </div>
        </div>
      </ChartWindow>}
  </div>;
}
