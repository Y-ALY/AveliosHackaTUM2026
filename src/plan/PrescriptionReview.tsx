import { useEffect, useRef, useState } from 'react';
import { appendLine } from './planExtras.js';

interface Feedback {
  status: 'reviewed';
  drug: string;
  dose: string;
  contraindications: string;
  priorMedication: string;
  reference: string | null;
}

const unavailable = 'Prescription review is unavailable. You can still add your own draft to the simulated plan.';

export default function PrescriptionReview({ caseId, management, heardMedication, onAdd }: {
  caseId: string; management: string; heardMedication?: string; onAdd: (management: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const [feedback, setFeedback] = useState<Feedback | 'pending' | 'unavailable' | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  const prescription = draft.trim().replace(/\s+/g, ' ');
  const withPrescription = appendLine(management, `Prescription: ${prescription}`);

  async function review() {
    if (!prescription || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 10000);
    setFeedback('pending');
    try {
      const response = await fetch('/api/prescription-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId, prescription }), signal: controller.signal,
      });
      const result = response.ok ? await response.json() : null;
      if (request.current === controller) setFeedback(result?.status === 'reviewed' ? result : 'unavailable');
    } catch {
      if (request.current === controller) setFeedback('unavailable');
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) request.current = null;
    }
  }

  return <div className="plan-prescription">
    <label htmlFor="prescription-draft">Free-text prescription</label>
    <p className="t-label" id="prescription-help">Enter one proposed medicine, formulation, dose, route and schedule. Check your draft or add it to Management.</p>
    <textarea id="prescription-draft" rows={2} maxLength={1000} aria-describedby="prescription-help" value={draft} onChange={e => {
      request.current?.abort(); request.current = null;
      setDraft(e.target.value); setFeedback(null);
    }} />
    <div className="plan-actions">
      <button className="secondary" type="button" disabled={!prescription || feedback === 'pending'} onClick={review}>Check prescription</button>
      <button className="secondary" type="button" disabled={!prescription || withPrescription === management} onClick={() => onAdd(withPrescription)}>Add prescription to plan</button>
    </div>
    <div role="status">
      {feedback === 'pending' && <p>Checking this draft against the simulated case…</p>}
      {feedback === 'unavailable' && <p>{unavailable}</p>}
      {feedback && typeof feedback === 'object' && <div className="plan-review">
        <h3>Educational prescription review</h3>
        <dl>
          <dt>Drug choice</dt><dd>{feedback.drug}</dd>
          <dt>Dose and schedule</dt><dd>{feedback.dose}</dd>
          <dt>Prior medication</dt><dd>{heardMedication && <p>Patient’s recorded answer: “{heardMedication}”</p>}{feedback.priorMedication}</dd>
          <dt>Contraindications and interactions</dt><dd>{feedback.contraindications}</dd>
        </dl>
        {feedback.reference && <a href={feedback.reference} target="_blank" rel="noreferrer">NHS adult medicine reference ↗</a>}
      </div>}
    </div>
  </div>;
}
