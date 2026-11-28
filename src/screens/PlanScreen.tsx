// Owned by Ou (Person 3). Assessment and plan station.
import { useMemo, useState } from 'react'
import type { CaseFile, PlanCategory, PlanOption, StudentPlan, Urgency } from '../cases/types'
import NotesPanel from '../components/NotesPanel'
import { PlanResult } from '../components/PlanResult'
import { defaultPlanReactions, scorePlan, type PlanScore } from '../plan/scorePlan'
import type { StationHooks } from './stationHooks'
import './stations.css'

export interface PlanScreenProps extends StationHooks {
  caseFile: CaseFile
  notes: string
  onNotesChange: (notes: string) => void
  onDone: (score: PlanScore, plan: StudentPlan) => void
}

const SECTIONS: { id: PlanCategory; title: string }[] = [
  { id: 'medication', title: 'Prescriptions' },
  { id: 'test', title: 'Tests' },
  { id: 'referral', title: 'Referrals and appointments' },
  { id: 'advice', title: 'Advice for the patient' },
]

const URGENCIES: Urgency[] = [
  { id: 'emergency', label: 'Emergency (today)' },
  { id: 'urgent', label: 'Urgent (within 2 weeks)' },
  { id: 'routine', label: 'Routine (within 3 months)' },
]

/** Plain-language description of the plan for the live patient. */
function describePlan(caseFile: CaseFile, plan: StudentPlan): string {
  const all = Object.entries(caseFile.plan.options) as [PlanCategory, PlanOption[]][]
  const picked = (c: PlanCategory) => all.find(([k]) => k === c)![1].filter((o) => plan.selected.includes(o.id)).map((o) => o.label)
  const parts = [
    `the doctor thinks it is: ${plan.diagnosis}`,
    picked('medication').length ? `prescribes: ${picked('medication').join(', ')}` : '',
    picked('test').length ? `orders tests: ${picked('test').join(', ')}` : '',
    picked('referral').length
      ? `refers you to: ${picked('referral').join(', ')} (${URGENCIES.find((u) => u.id === plan.referralUrgency)?.label ?? 'no date yet'})`
      : '',
    picked('advice').length ? `advises: ${picked('advice').join(', ')}` : '',
    plan.freeTextAdvice.trim() ? `also says: ${plan.freeTextAdvice.trim()}` : '',
  ].filter(Boolean)
  return `[Doctor action: The doctor explains the plan. ${parts.join('; ')}. React in character in 1 to 3 short sentences: ask about or push back on whatever worries you most.]`
}

export default function PlanScreen({ caseFile, notes, onNotesChange, onDone, doctorAction, latestPatientLine, log }: PlanScreenProps) {
  const [diagnosis, setDiagnosis] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [urgency, setUrgency] = useState<Urgency['id'] | null>(null)
  const [freeTextAdvice, setFreeTextAdvice] = useState('')
  const [result, setResult] = useState<{ score: PlanScore; reactions: string[]; plan: StudentPlan; t: number } | null>(null)

  // Sorted by label so the right answers are not always at the top.
  const options = useMemo(() => {
    const out = {} as CaseFile['plan']['options']
    for (const s of SECTIONS) out[s.id] = [...caseFile.plan.options[s.id]].sort((a, b) => a.label.localeCompare(b.label))
    return out
  }, [caseFile])

  const referralBooked = caseFile.plan.options.referral.some((o) => selected.includes(o.id))
  const canSubmit = diagnosis.trim().length > 0 && selected.length > 0 && (!referralBooked || urgency !== null)

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function submit() {
    const plan: StudentPlan = { diagnosis, selected, referralUrgency: referralBooked ? urgency : null, freeTextAdvice }
    const score = scorePlan(caseFile.plan, plan)
    const reactions = defaultPlanReactions(caseFile.plan, plan)
    log({ type: 'plan_submitted', plan })
    log({ type: 'plan_scored', score: score.score, maxScore: score.maxScore, percent: score.percent })
    if (doctorAction) doctorAction(describePlan(caseFile, plan))
    else for (const line of reactions) log({ type: 'patient_reaction', text: line, trigger: 'plan' })
    setResult({ score, reactions, plan, t: Date.now() })
  }

  const live =
    result && latestPatientLine && latestPatientLine.t >= result.t && latestPatientLine.text ? [latestPatientLine.text] : null

  return (
    <div className="ep-station">
      <div className="station-heading">
        <div>
          <span className="eyebrow">ASSESSMENT / 03</span>
          <h1>Decide what happens next.</h1>
          <p>Name what you think is going on, then choose treatment, tests, referrals and advice.</p>
        </div>
      </div>

      <div className="ep-grid ep-grid-2">
        <NotesPanel notes={notes} onNotesChange={onNotesChange} />

        {result ? (
          <PlanResult
            caseFile={caseFile}
            score={result.score}
            reactions={live ?? result.reactions}
            onRetry={() => setResult(null)}
            onDone={() => onDone(result.score, result.plan)}
          />
        ) : (
          <section className="panel ep-plan">
            <div className="panel-heading">
              <h2>Your plan</h2>
              <span className="small-tag">SHARED WITH THE PATIENT</span>
            </div>
            <div className="ep-scroll ep-plan-body">
              <label className="ep-field">
                <span>Working diagnosis</span>
                <input value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} placeholder="What do you think is going on?" />
              </label>

              <div className="ep-plan-grid">
                {SECTIONS.map((s) => (
                  <fieldset key={s.id}>
                    <legend>{s.title}</legend>
                    {options[s.id].map((o) => (
                      <label key={o.id} className="ep-check">
                        <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggle(o.id)} />
                        {o.label}
                      </label>
                    ))}
                    {s.id === 'referral' && referralBooked && (
                      <div className="ep-urgency">
                        <span>Book the appointment:</span>
                        {URGENCIES.map((u) => (
                          <label key={u.id} className="ep-check">
                            <input type="radio" name="urgency" checked={urgency === u.id} onChange={() => setUrgency(u.id)} />
                            {u.label}
                          </label>
                        ))}
                      </div>
                    )}
                    {s.id === 'advice' && (
                      <textarea
                        className="ep-free-advice"
                        value={freeTextAdvice}
                        onChange={(e) => setFreeTextAdvice(e.target.value)}
                        placeholder="Anything else you would tell the patient (optional)"
                      />
                    )}
                  </fieldset>
                ))}
              </div>
            </div>
            <div className="panel-footer ep-footer">
              <button className="primary" disabled={!canSubmit} onClick={submit}>
                Explain the plan to the patient →
              </button>
              {!canSubmit && (
                <span>
                  Add a diagnosis and at least one item{referralBooked && urgency === null ? ', and pick when the appointment is' : ''}.
                </span>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
