interface PlanScreenProps {
  plan: string;
  onChange: (value: string) => void;
  onDebrief: () => void;
}

export default function PlanScreen({ plan, onChange, onDebrief }: PlanScreenProps) {
  return <section>
    <div className="station-heading"><div><span className="eyebrow">03 / PLAN</span><h1>Assessment &amp; plan</h1></div></div>
    <form className="panel plan-entry" onSubmit={event => { event.preventDefault(); onDebrief(); }}>
      <label htmlFor="plan">Your assessment and next steps</label>
      <p id="plan-hint">Summarize your impression, what you would do next, and what follow-up you would discuss with the patient.</p>
      <textarea id="plan" name="plan" rows={8} value={plan} aria-describedby="plan-hint" onChange={event => onChange(event.target.value)} />
      <button type="submit" className="primary">Review consultation →</button>
    </form>
  </section>;
}
