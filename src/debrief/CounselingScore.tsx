import type { CounselingAssessment } from '../encounter/api';

export default function CounselingScore({ history }: {
  history: { kind: string; counseling?: CounselingAssessment | null; student_text?: string }[];
}) {
  const turns = history.flatMap(turn => turn.counseling ? [{ assessment: turn.counseling, text: turn.student_text }] : []);
  if (!turns.length) return history.some(turn => turn.kind === 'exam')
    ? <p>No patient explanation was recorded during prescribing.</p> : null;
  const clear = turns.filter(({ assessment }) => assessment.relevance === 'related' && !assessment.unexplained_terms.length);
  const criteria = [
    { label: 'Explained a recorded exam finding', evidence: clear.find(({ assessment }) => assessment.finding_sequence !== null) },
    { label: 'Explained the likely diagnosis', evidence: clear.find(({ assessment }) => assessment.diagnosis) },
    { label: 'Gave a relevant next step', evidence: clear.find(({ assessment }) => assessment.next_step) },
  ];
  return <details className="debrief-disclosure">
    <summary>Patient explanation · {criteria.filter(item => item.evidence).length}/3 practice points</summary>
    <ul>{criteria.map(({ label, evidence }) => <li key={label}><b>{evidence ? '1' : '0'}/1</b> {label}
      {evidence?.text && <> · <q>{evidence.text}</q></>}</li>)}</ul>
    {turns.filter(({ assessment }) => assessment.relevance === 'unrelated' || assessment.unexplained_terms.length > 0)
      .map(({ assessment, text }, index) => <p key={index}><q>{text}</q> · {assessment.relevance === 'unrelated'
        ? 'Unrelated to this consultation.' : 'Explain in everyday words: ' + assessment.unexplained_terms.join(', ') + '.'}</p>)}
  </details>;
}
