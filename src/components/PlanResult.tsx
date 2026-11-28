import type { CaseFile } from '../cases/types'
import type { ItemOutcome, PlanScore } from '../plan/scorePlan'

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
  const items = [...score.items].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome))

  return (
    <section className="panel ep-result">
      <div className="panel-heading">
        <h2>How the plan landed</h2>
        <span className="small-tag">PLAN SCORE</span>
      </div>
      <div className="ep-scroll ep-result-body">
        {reactions.length > 0 && (
          <div aria-live="polite">
            {reactions.map((r) => (
              <div key={r} className="ep-patient-line">
                <span className="speaker">PATIENT</span>“{r}”
              </div>
            ))}
          </div>
        )}

        <div className="ep-score">
          <strong>{score.percent}%</strong>
          <span>
            {score.score} of {score.maxScore} points
          </span>
        </div>

        <p className={score.diagnosisCorrect ? 'ep-ok' : 'ep-bad'}>
          Diagnosis: {score.diagnosisCorrect ? 'correct.' : 'not quite.'} Expected: {caseFile.plan.diagnosisAnswer}.
        </p>
        {score.urgencyCorrect !== null && (
          <p className={score.urgencyCorrect ? 'ep-ok' : 'ep-bad'}>
            Appointment timing: {score.urgencyCorrect ? 'right.' : 'not right.'} {caseFile.plan.urgencyReason}
          </p>
        )}

        <ul className="ep-outcomes">
          {items.map(({ option, outcome }) => (
            <li key={option.id} className={`ep-outcome ${outcome}`}>
              <span className="ep-tag">{OUTCOME_TEXT[outcome]}</span>
              <strong>{option.label}</strong>
              <span className="ep-reason">{option.reason}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="panel-footer ep-footer">
        <button className="secondary" onClick={onRetry}>
          Change the plan
        </button>
        <button className="primary" onClick={onDone}>
          Finish and see debrief →
        </button>
      </div>
    </section>
  )
}
