import { useMemo, useState } from 'react'
import type { CaseFile, PlanCategory, StudentPlan, Urgency } from '../shared/types'
import type { ScreenHooks } from '../shared/integration'
import { NotesPanel } from '../shared/NotesPanel'
import { defaultPlanReactions, scorePlan, type PlanScore } from './scorePlan'
import { PlanResult } from './PlanResult'

interface Props extends ScreenHooks {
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

export function PlanScreen({ caseFile, notes, onNotesChange, onDone, speak, log }: Props) {
  const [diagnosis, setDiagnosis] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [urgency, setUrgency] = useState<Urgency['id'] | null>(null)
  const [freeTextAdvice, setFreeTextAdvice] = useState('')
  const [result, setResult] = useState<{ score: PlanScore; reactions: string[]; plan: StudentPlan } | null>(null)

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
    for (const line of reactions) {
      speak?.(line, 'plan')
      log({ type: 'patient_reaction', text: line, trigger: 'plan' })
    }
    setResult({ score, reactions, plan })
  }

  if (result) {
    return (
      <div className="screen two-col">
        <NotesPanel notes={notes} onChange={onNotesChange} />
        <PlanResult
          caseFile={caseFile}
          score={result.score}
          reactions={result.reactions}
          onRetry={() => setResult(null)}
          onDone={() => onDone(result.score, result.plan)}
        />
      </div>
    )
  }

  return (
    <div className="screen two-col">
      <NotesPanel notes={notes} onChange={onNotesChange} />

      <section className="panel plan">
        <h2>Your plan for {caseFile.patient.name.split(' ')[0]}</h2>

        <label className="field">
          <span>Working diagnosis</span>
          <input value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} placeholder="What do you think is going on?" />
        </label>

        <div className="plan-grid">
          {SECTIONS.map((s) => (
            <fieldset key={s.id}>
              <legend>{s.title}</legend>
              {options[s.id].map((o) => (
                <label key={o.id} className="check">
                  <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggle(o.id)} />
                  {o.label}
                </label>
              ))}
              {s.id === 'referral' && referralBooked && (
                <div className="urgency">
                  <span>Book the appointment:</span>
                  {URGENCIES.map((u) => (
                    <label key={u.id} className="check">
                      <input type="radio" name="urgency" checked={urgency === u.id} onChange={() => setUrgency(u.id)} />
                      {u.label}
                    </label>
                  ))}
                </div>
              )}
              {s.id === 'advice' && (
                <textarea
                  className="free-advice"
                  value={freeTextAdvice}
                  onChange={(e) => setFreeTextAdvice(e.target.value)}
                  placeholder="Anything else you would tell him (optional)"
                />
              )}
            </fieldset>
          ))}
        </div>

        <button className="primary" disabled={!canSubmit} onClick={submit}>
          Explain the plan to {caseFile.patient.name.split(' ')[0]} →
        </button>
        {!canSubmit && (
          <p className="hint">
            Add a diagnosis and at least one item{referralBooked && urgency === null ? ', and pick when the appointment is' : ''}.
          </p>
        )}
      </section>
    </div>
  )
}
