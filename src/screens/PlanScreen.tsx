// owned by Person 3/4 — student-authored plan, included in session export.
export interface Plan { summary: string; differential: string; investigations: string; management: string }
export const emptyPlan: Plan = { summary: '', differential: '', investigations: '', management: '' };
export default function PlanScreen({ plan, onChange, onDebrief }: { plan: Plan; onChange: (plan: Plan) => void; onDebrief: () => void }) {
  return <section className="workflow-screen"><span className="eyebrow">03 / PLAN</span><h1>Assessment & plan</h1><p>Record your reasoning and proposed next steps.</p><div className="plan-grid">{([
    ['summary', 'Clinical summary'], ['differential', 'Working diagnosis & alternatives'], ['investigations', 'Proposed investigations'], ['management', 'Management & safety-netting'],
  ] as const).map(([key, label]) => <label className="panel plan-field" key={key}><h2>{label}</h2><textarea value={plan[key]} onChange={e => onChange({ ...plan, [key]: e.target.value })} placeholder="Type here…" /></label>)}</div><button className="primary" onClick={onDebrief}>Review consultation →</button></section>;
}
