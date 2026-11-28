import type { LogEvent } from './types'

/**
 * How the exam and plan screens talk to the rest of the app.
 *
 * - `speak` (Antonio / Yousef): make the patient say a line. Pass the default
 *   line from the case file plus a trigger so the patient engine can replace it
 *   with an in-persona line and play it through the Realtime voice session.
 *   If it is not provided, the screens just show the line as text.
 * - `log` (Jason): every exam action and the plan go into the session log.
 */
export interface ScreenHooks {
  speak?: (defaultLine: string, trigger: string) => void
  log: (event: NewLogEvent) => void
}

/** A log event without its timestamp; the logger adds `t`. */
export type NewLogEvent = LogEvent extends infer E ? (E extends LogEvent ? Omit<E, 't'> : never) : never
