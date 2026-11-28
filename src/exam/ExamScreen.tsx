import { useState } from 'react'
import type { BodyRegionId, CaseFile, ExamAction } from '../shared/types'
import type { ScreenHooks } from '../shared/integration'
import { NotesPanel } from '../shared/NotesPanel'
import { BodyMap } from './BodyMap'

interface Props extends ScreenHooks {
  caseFile: CaseFile
  notes: string
  onNotesChange: (notes: string) => void
  onDone: () => void
}

interface Finding {
  regionLabel: string
  action: ExamAction
}

const TOOL_ICON: Record<ExamAction['tool'], string> = { look: '👁', listen: '🩺', press: '✋', measure: '📏' }

export function ExamScreen({ caseFile, notes, onNotesChange, onDone, speak, log }: Props) {
  const [selected, setSelected] = useState<BodyRegionId | null>(null)
  const [findings, setFindings] = useState<Finding[]>([])
  const [patientLine, setPatientLine] = useState<string | null>(null)

  const region = caseFile.exam.find((r) => r.id === selected) ?? null
  const done = new Set(findings.map((f) => f.action.id))
  const examined = new Set(
    caseFile.exam.filter((r) => r.actions.some((a) => done.has(a.id))).map((r) => r.id),
  )

  function perform(action: ExamAction) {
    if (!region || done.has(action.id)) return
    setFindings((prev) => [{ regionLabel: region.label, action }, ...prev])
    log({ type: 'exam_action', regionId: region.id, actionId: action.id, finding: action.finding, abnormal: action.abnormal })
    if (action.patientReaction) {
      setPatientLine(action.patientReaction)
      speak?.(action.patientReaction, `exam:${action.id}`)
      log({ type: 'patient_reaction', text: action.patientReaction, trigger: `exam:${action.id}` })
    }
  }

  return (
    <div className="screen three-col">
      <NotesPanel notes={notes} onChange={onNotesChange} />

      <section className="panel exam-centre">
        <h2>Examine {caseFile.patient.name.split(' ')[0]}</h2>
        <p className="hint">Click a body area, then choose what to do.</p>
        <div className="exam-body">
          <BodyMap selected={selected} examined={examined} onSelect={setSelected} />
          <div className="actions">
            {region ? (
              <>
                <h3>{region.label}</h3>
                {region.actions.map((a) => (
                  <button key={a.id} className="action" disabled={done.has(a.id)} onClick={() => perform(a)}>
                    <span aria-hidden>{TOOL_ICON[a.tool]}</span> {a.label}
                  </button>
                ))}
              </>
            ) : (
              <p className="hint">No area selected.</p>
            )}
          </div>
        </div>
        {patientLine && (
          <blockquote className="patient-line" aria-live="polite">
            <strong>{caseFile.patient.name.split(' ')[0]}:</strong> “{patientLine}”
          </blockquote>
        )}
      </section>

      <aside className="panel findings">
        <h2>Findings</h2>
        {findings.length === 0 && <p className="hint">Nothing examined yet.</p>}
        <ul>
          {findings.map(({ regionLabel, action }) => (
            <li key={action.id}>
              <span className="finding-label">
                {regionLabel} · {action.label}
              </span>
              {action.finding}
            </li>
          ))}
        </ul>
        <button className="primary" onClick={onDone}>
          Continue to plan →
        </button>
      </aside>
    </div>
  )
}
