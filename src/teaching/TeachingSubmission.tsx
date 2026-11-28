import { useState, type FormEvent } from 'react';
import { caseRequest } from '../encounter/api';
import { rememberSubmission } from './studentReviews';
import './teaching.css';

export default function TeachingSubmission({ sessionId, notes, plan, diagnosis }: {
  sessionId: string;
  notes: string;
  plan: string;
  diagnosis: string;
}) {
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const student = String(new FormData(event.currentTarget).get('student')).trim();
    if (!student) return;
    setError('');
    setBusy(true);
    try {
      const result = await caseRequest<{ already_submitted: boolean }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/submission`, { student, notes, plan, diagnosis });
      rememberSubmission({ id: sessionId, student, submitted_at: new Date().toISOString() });
      setReceipt(result.already_submitted ? 'This consultation was already submitted.' : 'Consultation submitted for teacher review.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to submit the consultation.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="teacher-panel teaching-submission" aria-labelledby="teaching-submission-title">
    <h2 id="teaching-submission-title">Teacher review</h2>
    {receipt ? <><p role="status">{receipt}</p><p>When your teacher sends their review, it appears under My reviews on the start screen.</p></> : <form onSubmit={submit}>
      <label className="teacher-field">Student name or demo ID<input name="student" required maxLength={160} disabled={busy} /></label>
      <button type="submit" className="teacher-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for teacher review'}</button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </section>;
}
