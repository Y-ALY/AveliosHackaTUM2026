import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { personas } from '../personas';
import type { LogEvent } from '../voice/types';
import { analyzeExams, analyzeFacts, analyzeNotes, compareFacts, scorePlan, trustTimeline, type DebriefLogEvent, type HistoryTurn } from '../debrief/analyze.js';
import type { CaseKey } from '../debrief/caseKeys.js';
import type { DebriefFixture } from '../debrief/fixture';
import { useDebriefSession, type LiveSession } from '../debrief/useDebriefData';
import { analyzeCommunication, studentLines } from '../debrief/communication.js';
import { CommunicationSection, ComparisonSection, DiagnosisLead, Empty, ExamSection, FindingsSection, PlanSection, Tag, TrustSection } from '../debrief/DebriefSections';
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
  onExport?: () => void;
  completedPlanSections?: number;
  mock?: boolean;
}

const previewRequested = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debrief') === 'fixture';

function liveExplanation(live: LiveSession): ReactNode {
  switch (live.status) {
    case 'no-session': return 'No case session is linked. Start an interview with a case patient to record history and exams.';
    case 'loading': return 'Loading the case history…';
    case 'not-found': return 'The case service no longer has this session. Sessions live in memory and are lost when the backend restarts.';
    case 'unavailable': return live.message;
    default: return null;
  }
}

export default function DebriefScreen({ log, notes, plan, personaId, patientSessionId, diagnosis = '', engine, onExport, completedPlanSections, mock = false }: DebriefScreenProps) {
  const [preview, setPreview] = useState(previewRequested);
  const [reviewOpen, setReviewOpen] = useState(false);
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
  const liveSession = useDebriefSession(patientSessionId, !preview);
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
    return {
      facts: factAnalysis,
      notes: notesAnalysis,
      comparison: compareFacts(factAnalysis, notesAnalysis),
      exams: session.status === 'ready' ? analyzeExams({ exams: caseKey?.exams, history }) : null,
      plan: caseKey ? scorePlan(source.plan, caseKey.planRubric, caseKey.caseId) : null,
      communication: analyzeCommunication(studentLines({ log: source.log, history })),
      trust: trustTimeline(source.log, undefined, history),
    };
  }, [session, caseKey, mockPersona, source.log, source.notes, source.plan, source.voice]);

  const patientName = session.status === 'ready' ? session.view.case.patient_name : caseKey?.patientName;
  const title = session.status === 'ready' ? session.view.case.title : caseKey?.title;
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
  const printedOn = new Date().toLocaleString();

  return <section className="debrief">
    <div className="station-heading">
      <div><span className="eyebrow">04 / DEBRIEF</span><h1>Reflect on your consultation</h1>
        <p>{patientName ? <>{patientName}{title ? ` · ${title}` : ''}</> : 'No patient selected yet.'}</p>
        <p className="debrief-print-meta">Avelios Virtual Patient · consultation debrief · {printedOn}{preview ? ' · SAMPLE DATA' : ''}</p></div>
      <div className="debrief-actions">
        {onExport && <button className="primary" onClick={onExport}>Export complete session</button>}
        <button className="secondary" onClick={() => window.print()}>Save as PDF</button>
        {preview ? <button className="secondary" onClick={() => setPreview(false)}>← Back to my session</button>
          : <button className="secondary" onClick={() => setPreview(true)}>Preview sample session</button>}
      </div>
    </div>

    {(!preview || showingFixture) && <DiagnosisLead caseDiagnosis={caseDiagnosis} submitted={source.diagnosis} open={reviewOpen} onToggle={() => setReviewOpen(open => !open)} unavailable={diagnosisWhy} />}
    {!preview && <div className="debrief-stats"><p>{completedPlanSections ?? 0}/4 plan sections completed</p></div>}
    {preview && <div className="debrief-banner" role="note"><strong>SAMPLE DATA</strong>{fixtureError ? 'The sample session could not be loaded.' : fixture
      ? <span>{fixture.provenance} None of this is your consultation.</span> : <span>Loading sample session…</span>}</div>}

    {!preview && <div className="debrief-sources" aria-label="Data sources">
      <Tag tone={session.status === 'ready' ? 'good' : mockPersona ? 'neutral' : 'warn'}>
        {session.status === 'ready' ? `case session ${session.view.session_id.slice(0, 8)}` : mockPersona ? 'scripted mock' : session.status === 'loading' ? 'loading case session' : 'no case history'}</Tag>
      <Tag>{source.voice ? 'voice: audio must be confirmed' : 'text replies'}</Tag>
      <Tag tone={log.length ? 'good' : 'warn'}>{log.length} log events</Tag>
      <Tag tone={notes.trim() ? 'good' : 'warn'}>{notes.trim() ? 'notes' : 'no notes'}</Tag>
    </div>}

    {preview && !fixture ? <Empty title={fixtureError ? 'Sample unavailable' : 'Loading sample…'} />
      : keys && !caseKey ? <Empty title={`No debrief key for persona “${source.personaId || 'none'}”.`}>
        Facts, exams and a rubric exist for wrist-fall, ankle-twist and shoulder-overhead. Use “Preview sample session” to see a complete debrief.</Empty>
      : <>
        <div id="debrief-review" hidden={!reviewOpen}>
          <div className="debrief-summary">
            <Stat label="Expected facts heard" value={analysis.facts ? `${analysis.facts.expected.heard}/${analysis.facts.expected.total}` : '—'} hint={analysis.facts ? `${analysis.facts.missed.length} missed` : 'no fact list'} />
            <Stat label="Asked, not confirmed" value={analysis.facts ? String(analysis.facts.asked.length) : '—'} hint={analysis.facts ? `${analysis.facts.notHeard.length} approved, not heard` : 'no fact list'} />
            <Stat label="Key exams" value={analysis.exams && analysis.exams.expected.length ? `${analysis.exams.expected.filter(e => e.done).length}/${analysis.exams.expected.length}` : '—'} hint={analysis.exams ? `${analysis.exams.performed.length} performed` : 'no exam history'} />
            <Stat label="Plan score" value={analysis.plan && !analysis.plan.empty ? `${analysis.plan.percent}%` : '—'} hint={analysis.plan ? (analysis.plan.empty ? 'no plan written' : `${analysis.plan.score}/${analysis.plan.max} · provisional`) : 'no rubric'} />
          </div>
          <div className="debrief-grid">
            <FindingsSection caseId={caseKey?.caseId} facts={analysis.facts} unavailable={factsUnavailable} />
            <ComparisonSection rows={analysis.comparison} notesEmpty={!source.notes.trim()} hasFacts={!!analysis.facts} />
            <ExamSection exams={analysis.exams} unavailable={why} />
            <PlanSection plan={source.plan} score={analysis.plan} caseKey={caseKey} />
            <CommunicationSection analysis={analysis.communication} />
            <TrustSection timeline={analysis.trust} />
          </div>
        </div>
      </>}
  </section>;
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <div className="debrief-stat"><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>;
}
