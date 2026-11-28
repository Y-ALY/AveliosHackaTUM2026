// Case file format. DRAFT: Yousef (patient engine) owns the case format, Ou
// added the `exam` and `plan` parts that the exam and plan screens need.
// Voice and transcript types live in src/voice/types.ts (Antonio).

/** A history fact the patient reveals through reveal_fact (Yousef). */
export interface CaseFact {
  id: string
  truth: string
  lay: string
  deflection: string
  minTrust: number
}

export interface ExamAction {
  id: string
  label: string // shown on the button, e.g. "Listen to the heart"
  tool: 'look' | 'listen' | 'press' | 'measure'
  finding: string // what the student observes
  abnormal: boolean // true if this finding is a clue
  patientReaction?: string // default spoken line; the engine may replace it per persona
}

export type BodyRegionId = 'head' | 'chest' | 'abdomen' | 'arms' | 'legs'

export interface ExamRegion {
  id: BodyRegionId
  label: string
  actions: ExamAction[]
}

/** How a plan option is judged for this case. */
export type Verdict = 'required' | 'recommended' | 'acceptable' | 'wrong'

export interface PlanOption {
  id: string
  label: string
  verdict: Verdict
  reason: string // shown in the debrief: why it is right or wrong
  patientReaction?: string // default spoken reaction when the student picks it
}

export type PlanCategory = 'medication' | 'test' | 'referral' | 'advice'

export interface Urgency {
  id: 'emergency' | 'urgent' | 'routine'
  label: string
}

export interface CasePlan {
  diagnosisKeywords: string[] // any match counts as a correct working diagnosis
  diagnosisAnswer: string // shown in the debrief
  options: Record<PlanCategory, PlanOption[]>
  /** Expected urgency for referrals the student books. */
  expectedReferralUrgency: Urgency['id']
  urgencyReason: string
}

export interface CaseFile {
  id: string
  title: string
  patient: { name: string; age: number; occupation: string }
  facts: CaseFact[]
  exam: ExamRegion[]
  plan: CasePlan
}

/** What the student submits on the plan screen. */
export interface StudentPlan {
  diagnosis: string
  selected: string[] // ids of chosen PlanOptions
  referralUrgency: Urgency['id'] | null
  freeTextAdvice: string
}

/**
 * Structured exam and plan events. They go into the shared session log as
 * LogEvent entries (src/voice/types.ts) with speaker 'system' and the event in
 * `data`, so Jason's debrief can read them.
 */
export type ExamPlanEvent =
  | { t: number; type: 'exam_action'; regionId: BodyRegionId; actionId: string; finding: string; abnormal: boolean }
  | { t: number; type: 'plan_submitted'; plan: StudentPlan }
  | { t: number; type: 'plan_scored'; score: number; maxScore: number; percent: number }
  | { t: number; type: 'patient_reaction'; text: string; trigger: string }
  | { t: number; type: 'notes_changed'; notes: string }
