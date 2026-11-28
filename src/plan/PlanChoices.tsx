// Ou: explains each medication and referral picked on the Plan screen, including why
// a wrong pick is wrong. Rendered inside the debrief's plan section.
import { planChoices } from './planExtras.js';

const TONE = { good: 'good', okay: 'warn', wrong: 'bad' } as const;
const ROW = { good: 'found', okay: 'warn', wrong: 'missed' } as const;
const LABEL = { good: 'Good choice', okay: 'Okay', wrong: 'Wrong choice' } as const;

export default function PlanChoices({ caseId, plan }: { caseId: string | undefined; plan: string }) {
  const choices = planChoices(caseId, plan);
  if (!choices.length) return null;
  const wrong = choices.filter(c => c.verdict === 'wrong').length;
  return <div className="plan-choices">
    <h3>Prescriptions and referrals {wrong > 0 && <span className="debrief-tag bad">{wrong} wrong</span>}</h3>
    <ul className="debrief-list compact">{choices.map(c => <li key={`${c.kind}-${c.id}`} className={ROW[c.verdict]}>
      <div className="debrief-row-head"><strong>{c.kind === 'medication' ? 'Prescribed' : c.id === 'no-follow-up' ? 'Follow-up decision' : 'Booked'}: {c.label}{c.timings?.length ? ` (${c.timings.join('; ')})` : c.timing ? ` (${c.timing})` : ''}</strong><span className={`debrief-tag ${TONE[c.verdict]}`}>{LABEL[c.verdict]}</span></div>
      <span className="debrief-meta">{c.reason}</span></li>)}</ul>
  </div>;
}
