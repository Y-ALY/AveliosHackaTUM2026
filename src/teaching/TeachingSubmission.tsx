import { useState, type FormEvent } from 'react';
import { caseRequest } from '../encounter/api';
import type { EvaluationRequest } from '../encounter/evaluation';
import { rememberSubmission } from './studentReviews';
import './teaching.css';

export default function TeachingSubmission({ sessionId, casePath, chart }: {
  sessionId: string;
  casePath: string;
  chart: EvaluationRequest;
}) {
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const student = String(new FormData(event.currentTarget).get('student')).trim();
    if (!student) return;
    setError('');
    setBusy(true);
    try {
      const result = await caseRequest<{ already_submitted: boolean; review_code: string }>(`${casePath}/submission`, { student, ...chart });
      rememberSubmission({ id: sessionId, student, submitted_at: new Date().toISOString(), code: result.review_code });
      setCode(result.review_code);
      setReceipt(result.already_submitted ? 'This consultation was already submitted.' : 'Consultation submitted for teacher review.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to submit the consultation.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="teaching-submission">
    {receipt ? <><p role="status">{receipt}</p><p>Your review code is <strong className="review-code">{code}</strong>. When your teacher sends their review, open it from My reviews on the start screen, or enter this code there on any device.</p></> : <form onSubmit={submit}>
      <label className="teacher-field">Student name or demo ID<input name="student" required maxLength={160} disabled={busy} /></label>
      <button type="submit" className="teacher-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for teacher review'}</button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </div>;
}
