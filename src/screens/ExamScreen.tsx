// Owned by Ou (Person 3). Physical examination station.
import { useState } from 'react'
import type { BodyRegionId, CaseFile, ExamAction } from '../cases/types'
import NotesPanel from '../components/NotesPanel'
import { BodyMap } from '../components/BodyMap'
import { reactionToShow, type StationHooks } from './stationHooks'
import './stations.css'

export interface ExamScreenProps extends StationHooks {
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

export default function ExamScreen({ caseFile, notes, onNotesChange, onDone, doctorAction, latestPatientLine, log }: ExamScreenProps) {
  const [selected, setSelected] = useState<BodyRegionId | null>(null)
  const [findings, setFindings] = useState<Finding[]>([])
  const [lastAction, setLastAction] = useState<{ t: number; fallback: string | null } | null>(null)

  const region = caseFile.exam.find((r) => r.id === selected) ?? null
  const done = new Set(findings.map((f) => f.action.id))
  const examined = new Set(caseFile.exam.filter((r) => r.actions.some((a) => done.has(a.id))).map((r) => r.id))
  const patientLine = reactionToShow(latestPatientLine, lastAction?.t ?? null, lastAction?.fallback ?? null)

  function perform(action: ExamAction) {
    if (!region || done.has(action.id)) return
    setFindings((prev) => [{ regionLabel: region.label, action }, ...prev])
    setLastAction({ t: Date.now(), fallback: action.patientReaction ?? null })
    log({ type: 'exam_action', regionId: region.id, actionId: action.id, finding: action.finding, abnormal: action.abnormal })
    if (doctorAction) {
      const hint = action.patientReaction ? ` A reaction could be like: "${action.patientReaction}"` : ''
      doctorAction(`[Doctor action: The doctor examines you (${region.label.toLowerCase()}): ${action.label.toLowerCase()}. React briefly and naturally in character, one short sentence or a small sound.${hint}]`)
    } else if (action.patientReaction) {
      log({ type: 'patient_reaction', text: action.patientReaction, trigger: `exam:${action.id}` })
    }
  }

  return (
    <div className="ep-station">
      <div className="station-heading">
        <div>
          <span className="eyebrow">EXAMINATION ROOM / 02</span>
          <h1>Examine your patient.</h1>
          <p>Choose a body area, then decide what to look at, listen to, press or measure.</p>
        </div>
      </div>

      <div className="ep-grid ep-grid-3">
        <NotesPanel notes={notes} onNotesChange={onNotesChange} />

        <section className="panel ep-exam">
          <div className="panel-heading">
            <h2>Body</h2>
            <span className="small-tag">CLICK AN AREA</span>
          </div>
          <div className="ep-exam-body">
            <BodyMap selected={selected} examined={examined} onSelect={setSelected} />
            <div className="ep-actions">
              {region ? (
                <>
                  <h3>{region.label}</h3>
                  {region.actions.map((a) => (
                    <button key={a.id} className="ep-action" disabled={done.has(a.id)} onClick={() => perform(a)}>
                      <span aria-hidden>{TOOL_ICON[a.tool]}</span> {a.label}
                    </button>
                  ))}
                </>
              ) : (
                <p>No area selected yet.</p>
              )}
            </div>
          </div>
          {patientLine && (
            <div className="ep-patient-line" aria-live="polite">
              <span className="speaker">PATIENT</span>“{patientLine}”
            </div>
          )}
        </section>

        <section className="panel ep-findings">
          <div className="panel-heading">
            <h2>Findings</h2>
            <span className="small-tag">{findings.length} RECORDED</span>
          </div>
          <div className="ep-scroll">
            {findings.length === 0 && <p className="panel-hint">Nothing examined yet.</p>}
            <ul>
              {findings.map(({ regionLabel, action }) => (
                <li key={action.id}>
                  <span className="ep-finding-label">
                    {regionLabel} · {action.label}
                  </span>
                  {action.finding}
                </li>
              ))}
            </ul>
          </div>
          <div className="panel-footer ep-footer">
            <button className="primary" onClick={onDone}>
              Continue to plan →
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
