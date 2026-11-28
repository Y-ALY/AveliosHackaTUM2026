import type { CaseFile } from '../shared/types'
import type { ItemOutcome, PlanScore } from './scorePlan'

interface Props {
  caseFile: CaseFile
  score: PlanScore
  reactions: string[]
  onRetry: () => void
  onDone: () => void
}

const OUTCOME_TEXT: Record<ItemOutcome, string> = {
  correct: 'Good',
  fine: 'Okay',
  mistake: 'Wrong',
  missed: 'Missed',
  skipped: 'Worth adding',
}

const ORDER: ItemOutcome[] = ['mistake', 'missed', 'correct', 'skipped', 'fine']

export function PlanResult({ caseFile, score, reactions, onRetry, onDone }: Props) {
  const first = caseFile.patient.name.split(' ')[0]
  const items = [...score.items].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome))

  return (
    <section className="panel plan-result">
      {reactions.length > 0 && (
        <div className="reactions" aria-live="polite">
          <h2>{first} reacts</h2>
          {reactions.map((r) => (
            <blockquote key={r} className="patient-line">
              “{r}”
            </blockquote>
          ))}
        </div>
      )}

      <div className="score">
        <span className="big">{score.percent}%</span>
        <span>
          plan score ({score.score} of {score.maxScore} points)
        </span>
      </div>

      <p className={score.diagnosisCorrect ? 'ok' : 'bad'}>
        Diagnosis: {score.diagnosisCorrect ? 'correct.' : 'not quite.'} Expected: {caseFile.plan.diagnosisAnswer}.
      </p>
      {score.urgencyCorrect !== null && (
        <p className={score.urgencyCorrect ? 'ok' : 'bad'}>
          Appointment timing: {score.urgencyCorrect ? 'right.' : 'not right.'} {caseFile.plan.urgencyReason}
        </p>
      )}

      <ul className="outcomes">
        {items.map(({ option, outcome }) => (
          <li key={option.id} className={`outcome ${outcome}`}>
            <span className="tag">{OUTCOME_TEXT[outcome]}</span>
            <strong>{option.label}</strong>
            <span className="reason">{option.reason}</span>
          </li>
        ))}
      </ul>

      <div className="row">
        <button onClick={onRetry}>Change the plan</button>
        <button className="primary" onClick={onDone}>
          Finish and see debrief →
        </button>
      </div>
    </section>
  )
}
