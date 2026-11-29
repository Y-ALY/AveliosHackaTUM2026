import { useEffect, useRef, useState } from 'react';
import { modeHref, navigateTo, useLocationHref } from '../roleNavigation';
import { personas } from '../personas';
import { caseRequest } from '../encounter/api';
import ThemeToggle from '../components/ThemeToggle';
import { SceneHeader } from '../v9/SceneShell';
import AttemptReview, { RATINGS, ratingLabel, type ReviewSummary } from './AttemptReview';
import CaseBuilder, { teachingError } from './CaseBuilder';
import { CRITERIA, type ReviewSubmission } from './reviewDocument';
import type { CueAnalysis } from '../encounter/evaluation';
import './teaching.css';
import './progress.css';

interface Submission extends ReviewSubmission {
  cue_outcomes?: (Pick<CueAnalysis, 'id' | 'cue_type' | 'quote' | 'status'> & { trigger?: string })[];
}

const dateLabel = (date: string) => new Date(date).toLocaleString();

export default function TeacherDashboard({ onExit }: { onExit(): void }) {
  const { pathname } = new URL(useLocationHref());
  const [, , page, ...child] = pathname.replace(/\/+$/, '').split('/');
  const cases = page === 'cases';
  const demos = page === 'demos';
  const lastCasePath = useRef('/teacher/cases');
  useEffect(() => { if (cases) lastCasePath.current = pathname; }, [cases, pathname]);
  function openPage(path: string, replace = false) {
    const url = new URL(modeHref('/teacher'), location.origin);
    url.pathname = path;
    navigateTo(url.href, replace);
  }

  return <main className="teacher">
    <SceneHeader toolbar="entry-bar teacher-bar" onHome={onExit} tools={<ThemeToggle compact />} />
    <div className="teacher-content">
      <h1>Teacher dashboard</h1>
      <nav className="teacher-tabs" aria-label="Teacher dashboard">
        <button type="button" aria-pressed={!cases && !demos} onClick={() => openPage('/teacher')}>Student progress</button>
        <button type="button" aria-pressed={cases} onClick={() => openPage(lastCasePath.current)}>Patient case builder</button>
        <button type="button" aria-pressed={demos} onClick={() => openPage('/teacher/demos')}>Demo patients</button>
      </nav>
      {demos ? <nav className="teacher-panel" aria-labelledby="demo-patients">
        <h2 id="demo-patients">Demo patients</h2>
        <ul className="teacher-list">{personas.map(patient => {
          const url = new URL(modeHref('/student'), location.origin);
          url.searchParams.set('patient', patient.id);
          url.searchParams.delete('mood');
          return <li className="teacher-row" key={patient.id}>
            <a href={url.href}>{patient.name}</a><span>{patient.detail}</span>
          </li>;
        })}</ul>
      </nav> : cases ? <CaseBuilder stepPath={child.join('/')} openPage={openPage} />
        : <Progress reviewId={page === 'reviews' ? child.join('/') : ''} openPage={openPage} />}
    </div>
  </main>;
}

type SortKey = 'submitted' | 'student' | 'patient' | 'length' | 'status' | 'grade';
type Sort = { key: SortKey; descending: boolean };
const SORT_COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'student', label: 'Student' },
  { key: 'patient', label: 'Patient and case' },
  { key: 'length', label: 'Consultation length' },
  { key: 'submitted', label: 'Submitted' },
  { key: 'status', label: 'Review' },
  { key: 'grade', label: 'Grade' },
];
// Turn counts where a consultation stops being short or medium: a few questions, a focused history, a full interview.
const lengthLabel = (turns: number) => turns <= 3 ? 'Short' : turns <= 9 ? 'Medium' : 'Long';
const turnCount = (item: Submission) => item.session.history.filter(turn => turn.kind === 'dialogue').length;
const examCount = (item: Submission) => item.session.history.filter(turn => turn.kind === 'exam').length;

function CohortInsights({ submissions, reviewed, pendingOnly, toggle }: { submissions: Submission[];
  reviewed: Record<string, ReviewSummary>; pendingOnly: boolean; toggle(): void }) {
  const clinical = new Map<string, { label: string; title: string; missed: number; total: number }>();
  for (const { session, cue_outcomes } of submissions) {
    for (const cue of cue_outcomes ?? []) {
      if (cue.cue_type !== 'clinical') continue;
      const key = JSON.stringify([session.case.id, session.case.version, cue.id]);
      const count = clinical.get(key) ?? { label: cue.trigger ?? cue.quote, title: session.case.title, total: 0, missed: 0 };
      count.total++;
      if (cue.status === 'missed') count.missed++;
      clinical.set(key, count);
    }
  }
  const blindSpot = [...clinical.values()].filter(cue => cue.missed > 0)
    .sort((a, b) => b.missed / b.total - a.missed / a.total || b.total - a.total)[0];
  const recent = [...submissions].sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at))
    .flatMap(item => reviewed[item.session.session_id]?.rubric_scores ?? []).filter(scores => Object.keys(scores).length).slice(0, 20);
  const averages = CRITERIA.flatMap(({ key, label }) => {
    const scores = recent.flatMap(grade => grade[key] ?? []);
    return scores.length ? [{ label, average: scores.reduce((sum, n) => sum + n, 0) / scores.length, count: scores.length }] : [];
  }).sort((a, b) => a.average - b.average);
  const lowest = averages[0];
  const pending = submissions.filter(item => !hasTeacherReview(reviewed[item.session.session_id])).length;
  return <section className="cohort-insights" aria-label="Cohort insights">
    <div><h3>Most missed clinical cue</h3>{blindSpot ? <p><strong>{Math.round(100 * blindSpot.missed / blindSpot.total)}%</strong> missed “{blindSpot.label}” in {blindSpot.title} ({blindSpot.missed} of {blindSpot.total}).</p>
      : <p>{clinical.size ? 'Students followed up on every evaluated clinical cue.' : 'No evaluated clinical cues yet.'}</p>}</div>
    <div><h3>Communication trend</h3>{lowest ? <p><strong>{averages.filter(item => item.average === lowest.average).map(item => item.label).join(' / ')}</strong> averaged {lowest.average.toFixed(1)}/5, the lowest across the latest {recent.length} graded {recent.length === 1 ? 'consultation' : 'consultations'}.</p>
      : <p>No teacher rubric scores yet.</p>}</div>
    <div><h3>Pending reviews</h3><p><strong>{pending}</strong> to review</p>
      <button className="secondary" type="button" aria-pressed={pendingOnly} onClick={toggle}>Filter unreviewed</button></div>
  </section>;
}

function hasTeacherReview(summary: ReviewSummary | undefined) {
  return !!summary && !summary.ai_draft;
}

function Progress({ reviewId, openPage }: { reviewId: string; openPage(path: string): void }) {
  const [submissions, setSubmissions] = useState<Submission[]>();
  const [error, setError] = useState('');
  const [student, setStudent] = useState('');
  const [status, setStatus] = useState<'' | 'pending' | 'reviewed'>('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'submitted', descending: true });
  const [reviewed, setReviewed] = useState<Record<string, ReviewSummary>>({});
  const refresh = () => {
    setError('');
    void Promise.all([caseRequest<Submission[]>('/api/v1/teaching/submissions'),
      caseRequest<Record<string, ReviewSummary>>('/api/v1/teaching/feedback')]).then(([list, feedback]) => {
      setSubmissions(list);
      setReviewed(feedback);
    }, e => setError(teachingError(e)));
  };
  useEffect(refresh, []);
  const open = submissions?.find(item => encodeURIComponent(item.session.session_id) === reviewId);
  if (open) return <AttemptReview key={reviewId} item={open} onBack={() => { openPage('/teacher'); refresh(); }}
    onSaved={updated => setReviewed(items => ({ ...items, [open.session.session_id]: updated }))} />;
  if (reviewId) return <section className="teacher-panel" aria-label="Consultation review">
    <button type="button" className="secondary" onClick={() => openPage('/teacher')}>← All submissions</button>
    {error ? <><p role="alert">{error}</p><button type="button" onClick={refresh}>Retry</button></>
      : submissions ? <p role="alert">This consultation is unavailable in the submitted consultations.</p>
      : <p role="status">Loading consultation…</p>}
  </section>;

  const students = new Map<string, string>();
  for (const item of submissions ?? []) students.set(item.student.toLowerCase(), item.student);
  const query = search.trim().toLowerCase();
  const isReviewed = (item: Submission) => hasTeacherReview(reviewed[item.session.session_id]);
  const visible = (submissions ?? []).filter(item => (!student || item.student.toLowerCase() === student)
    && (!status || (status === 'reviewed') === isReviewed(item))
    && (!query || [item.student, item.session.case.patient_name, item.session.case.title,
      item.session.companion?.name, item.session.companion?.relation].some(text => text?.toLowerCase().includes(query))));
  const value = (item: Submission): string | number => ({
    submitted: Date.parse(item.submitted_at),
    student: item.student.toLowerCase(),
    patient: `${item.session.case.patient_name} ${item.session.case.title}`.toLowerCase(),
    length: turnCount(item),
    status: reviewed[item.session.session_id]?.sent_at ? 2 : isReviewed(item) ? 1 : 0,
    // Best grade highest; ungraded below every grade.
    grade: RATINGS.length - (RATINGS.findIndex(rating => rating.key === reviewed[item.session.session_id]?.rating) + 1 || RATINGS.length + 1),
  })[sort.key];
  const sorted = [...visible].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    // Ties keep the newest submission first.
    return (sort.descending ? -order : order) || Date.parse(b.submitted_at) - Date.parse(a.submitted_at);
  });
  const longest = Math.max(1, ...sorted.map(turnCount));
  const pending = visible.filter(item => !isReviewed(item)).length;
  const sortBy = (key: SortKey) => setSort(current => current.key === key
    ? { key, descending: !current.descending }
    // Dates and lengths read best biggest first; names read best A to Z; unreviewed work comes first.
    : { key, descending: key === 'submitted' || key === 'length' || key === 'grade' });

  return <section className="teacher-panel progress" aria-labelledby="teacher-progress">
    <div className="teacher-row">
      <div>
        <h2 id="teacher-progress">Submitted consultations</h2>
        {!!submissions?.length && <p className="t-label progress-summary">
          {visible.length} {visible.length === 1 ? 'consultation' : 'consultations'} · {new Set(visible.map(item => item.student.toLowerCase())).size} students · {pending} to review
        </p>}
      </div>
      <button type="button" className="secondary" onClick={refresh}>{error ? 'Retry' : 'Refresh'}</button>
    </div>
    {error && <p role="alert" className="progress-error">{error}</p>}
    {!submissions && !error && <p role="status">Loading consultations…</p>}
    {submissions && <CohortInsights submissions={submissions} reviewed={reviewed} pendingOnly={status === 'pending'}
      toggle={() => setStatus(status === 'pending' ? '' : 'pending')} />}
    {submissions?.length === 0 && <p>No submissions yet.</p>}
    {!!submissions?.length && <>
      <div className="progress-filters">
        <label className="teacher-field">Search
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Student, patient, companion or case" />
        </label>
        <label className="teacher-field">Student
          <select value={student} onChange={event => setStudent(event.target.value)}>
            <option value="">All students</option>
            {[...students].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="teacher-field">Review status
          <select value={status} onChange={event => setStatus(event.target.value as typeof status)}>
            <option value="">All</option>
            <option value="pending">To review</option>
            <option value="reviewed">Reviewed</option>
          </select>
        </label>
      </div>
      {sorted.length ? <table className="progress-table">
        <caption className="visually-hidden">Submitted consultations. Select a column heading to sort.</caption>
        <thead><tr>
          {SORT_COLUMNS.map(column => <th key={column.key} scope="col"
            aria-sort={sort.key === column.key ? (sort.descending ? 'descending' : 'ascending') : undefined}>
            <button type="button" onClick={() => sortBy(column.key)}>
              {column.label}<span aria-hidden="true" className="progress-sort">{sort.key === column.key ? (sort.descending ? '↓' : '↑') : '↕'}</span>
            </button>
          </th>)}
          <th scope="col"><span className="visually-hidden">Open</span></th>
        </tr></thead>
        <tbody>{sorted.map(item => {
          const id = item.session.session_id;
          const turns = turnCount(item);
          const guest = item.session.companion;
          const openReview = () => openPage(`/teacher/reviews/${encodeURIComponent(id)}`);
          return <tr key={id} onClick={openReview}>
            <th scope="row">{item.student}</th>
            <td><strong>{item.session.case.patient_name}</strong><span>{item.session.case.title}</span>
              {guest && <span>With {guest.name} · {guest.relation}</span>}
            </td>
            <td>
              <span className="progress-length" data-length={lengthLabel(turns).toLowerCase()}>
                <span className="progress-length-bar" aria-hidden="true"><span style={{ inlineSize: `${Math.max(4, turns / longest * 100)}%` }} /></span>
                {lengthLabel(turns)} · {turns} {turns === 1 ? 'question' : 'questions'}
              </span>
              <span>{examCount(item)} {examCount(item) === 1 ? 'exam' : 'exams'}</span>
            </td>
            <td><time dateTime={item.submitted_at}>{dateLabel(item.submitted_at)}</time></td>
            <td>{isReviewed(item)
              ? reviewed[id].sent_at
                ? <span className="review-badge" data-status="sent">Sent to student</span>
                : <span className="review-badge" data-status="reviewed">Reviewed</span>
              : <span className="review-badge" data-status="pending">To review</span>}</td>
            <td>{(() => {
              const summary = reviewed[id];
              if (!summary?.rating && summary?.score == null) return <span className="progress-ungraded">Not graded</span>;
              return <>
                {summary.rating && <span className="progress-grade" data-rating={summary.rating}>{ratingLabel(summary.rating)}</span>}
                {summary.score != null && <span>{summary.score}/{summary.max_score} points</span>}
              </>;
            })()}</td>
            <td><button type="button" className="teacher-primary" onClick={event => { event.stopPropagation(); openReview(); }}>
              Open review<span className="visually-hidden"> of {item.student}, {item.session.case.patient_name}</span>
            </button></td>
          </tr>;
        })}</tbody>
      </table> : <p>No consultations match these filters.</p>}
    </>}
  </section>;
}
