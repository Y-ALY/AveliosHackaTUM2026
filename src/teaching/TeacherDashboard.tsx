import { StreakBadge } from '../streak/StreakBadge';
import { recordTeacherActivity } from '../stats/store';
import { useEffect, useState } from 'react';
import { caseRequest, type Session } from '../encounter/api';
import ThemeToggle from '../components/ThemeToggle';
import CueHomeLink from '../components/CueHomeLink';
import AttemptReview, { RATINGS, ratingLabel, type ReviewSummary } from './AttemptReview';
import CaseBuilder, { teachingError } from './CaseBuilder';
import './teaching.css';
import './progress.css';

interface Submission {
  student: string;
  submitted_at: string;
  session: Session;
  diagnosis: string;
  expected_diagnosis: string;
  notes: string;
  plan: string;
}

const dateLabel = (date: string) => new Date(date).toLocaleString();

export default function TeacherDashboard({ onExit }: { onExit(): void }) {
  const [page, setPage] = useState<'progress' | 'cases'>('progress');

  return <main className="teacher">
    <header className="teacher-bar">
      <div className="cue-header-start">
        <CueHomeLink />
        <a className="entry-brand" href="/" onClick={event => { event.preventDefault(); onExit(); }}><span aria-hidden="true">V</span>Virtual Interview Patient</a>
      </div>
      <div className="teacher-row"><ThemeToggle /><button type="button" className="secondary" onClick={onExit}>Sign out</button></div>
    </header>
    <div className="teacher-content">
      <h1>Teacher dashboard</h1>
      <StreakBadge role="teacher" />
      <p className="t-label">Demo workspace · Use fictional student and patient names.</p>
      <nav className="teacher-tabs" aria-label="Teacher dashboard">
        <button type="button" aria-pressed={page === 'progress'} onClick={() => setPage('progress')}>Student progress</button>
        <button type="button" aria-pressed={page === 'cases'} onClick={() => setPage('cases')}>Patient case builder</button>
      </nav>
      {page === 'progress' ? <Progress /> : <CaseBuilder />}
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

function Progress() {
  const [submissions, setSubmissions] = useState<Submission[]>();
  const [error, setError] = useState('');
  const [student, setStudent] = useState('');
  const [status, setStatus] = useState<'' | 'pending' | 'reviewed'>('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'submitted', descending: true });
  const [reviewing, setReviewing] = useState('');
  const [reviewed, setReviewed] = useState<Record<string, ReviewSummary>>({});
  const refresh = () => {
    setError('');
    void caseRequest<Submission[]>('/api/v1/teaching/submissions').then(setSubmissions, e => setError(teachingError(e)));
    void caseRequest<Record<string, ReviewSummary>>('/api/v1/teaching/feedback').then(setReviewed, () => setReviewed({}));
  };
  useEffect(refresh, []);
  const openReview = (id: string) => {
    recordTeacherActivity();
    setReviewing(id);
  };
  const open = submissions?.find(item => item.session.session_id === reviewing);
  if (open) return <AttemptReview key={reviewing} item={open} onBack={() => setReviewing('')}
    onSaved={updated => setReviewed(items => ({ ...items, [reviewing]: updated }))} />;

  const students = new Map<string, string>();
  for (const item of submissions ?? []) students.set(item.student.toLowerCase(), item.student);
  const query = search.trim().toLowerCase();
  const isReviewed = (item: Submission) => !!reviewed[item.session.session_id];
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
    {submissions?.length === 0 && <p>When a student submits from Debrief, their consultation appears here. For demo data, run <code>npm run seed:teaching -- --reset</code>.</p>}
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
          return <tr key={id} onClick={() => openReview(id)}>
            <th scope="row">{item.student}</th>
            <td><strong>{item.session.case.patient_name}</strong><span>{item.session.case.title}</span>
              {guest && <span>With {guest.name} ? {guest.relation}</span>}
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
            <td><button type="button" className="teacher-primary" onClick={event => { event.stopPropagation(); openReview(id); }}>
              Open review<span className="visually-hidden"> of {item.student}, {item.session.case.patient_name}</span>
            </button></td>
          </tr>;
        })}</tbody>
      </table> : <p>No consultations match these filters.</p>}
    </>}
  </section>;
}
