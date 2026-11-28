import type { ExamPlanEvent } from '../cases/types'

/** An exam or plan event without its timestamp; App adds `t`. */
export type NewExamPlanEvent = ExamPlanEvent extends infer E ? (E extends ExamPlanEvent ? Omit<E, 't'> : never) : never

/**
 * What the exam and plan screens get from App (Ou ↔ Antonio ↔ Jason).
 *
 * - `doctorAction`: tells the live patient what the doctor just did. App wires it
 *   to voice.sendSystemEvent, which sends "[Doctor action: …]" into the Realtime
 *   session so the patient reacts in character. Only passed while connected.
 * - `latestPatientLine`: the newest patient transcript line, so the screens can
 *   show the live reaction. Until one arrives after an action, the screens show
 *   the default line from the case file.
 * - `log`: structured events for the session log and Jason's debrief.
 */
export interface StationHooks {
  doctorAction?: (description: string) => void
  latestPatientLine: { text: string; t: number } | null
  log: (event: NewExamPlanEvent) => void
}

/** Shows the live patient line if it arrived after `since`, else the fallback. */
export function reactionToShow(
  latest: StationHooks['latestPatientLine'],
  since: number | null,
  fallback: string | null,
): string | null {
  if (since !== null && latest && latest.t >= since && latest.text) return latest.text
  return fallback
}
