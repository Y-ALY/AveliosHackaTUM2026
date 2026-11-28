import type { CasePlan, PlanCategory, PlanOption, StudentPlan, Verdict } from '../shared/types'

/** Points per verdict when the student picks the option. */
const PICK_POINTS: Record<Verdict, number> = { required: 2, recommended: 1, acceptable: 0, wrong: -2 }
const DIAGNOSIS_POINTS = 3
const URGENCY_POINTS = 1

export type ItemOutcome =
  | 'correct' // picked a required or recommended option
  | 'fine' // picked an acceptable option
  | 'mistake' // picked a wrong option
  | 'missed' // did not pick a required option
  | 'skipped' // did not pick a recommended option (minor)

export interface ScoredItem {
  option: PlanOption
  category: PlanCategory
  outcome: ItemOutcome
}

export interface PlanScore {
  score: number
  maxScore: number
  percent: number
  diagnosisCorrect: boolean
  urgencyCorrect: boolean | null // null if no referral was booked
  items: ScoredItem[]
}

export function diagnosisMatches(diagnosis: string, keywords: string[]): boolean {
  const d = diagnosis.toLowerCase()
  return keywords.some((k) => new RegExp(`\\b${k.toLowerCase()}`).test(d))
}

export function scorePlan(plan: CasePlan, student: StudentPlan): PlanScore {
  const picked = new Set(student.selected)
  const items: ScoredItem[] = []
  let score = 0
  let maxScore = DIAGNOSIS_POINTS

  for (const category of Object.keys(plan.options) as PlanCategory[]) {
    for (const option of plan.options[category]) {
      maxScore += Math.max(0, PICK_POINTS[option.verdict])
      if (picked.has(option.id)) {
        score += PICK_POINTS[option.verdict]
        const outcome: ItemOutcome =
          option.verdict === 'wrong' ? 'mistake' : option.verdict === 'acceptable' ? 'fine' : 'correct'
        items.push({ option, category, outcome })
      } else if (option.verdict === 'required') {
        items.push({ option, category, outcome: 'missed' })
      } else if (option.verdict === 'recommended') {
        items.push({ option, category, outcome: 'skipped' })
      }
    }
  }

  const diagnosisCorrect = diagnosisMatches(student.diagnosis, plan.diagnosisKeywords)
  if (diagnosisCorrect) score += DIAGNOSIS_POINTS

  const bookedReferral = plan.options.referral.some((o) => picked.has(o.id))
  let urgencyCorrect: boolean | null = null
  if (bookedReferral) {
    maxScore += URGENCY_POINTS
    urgencyCorrect = student.referralUrgency === plan.expectedReferralUrgency
    if (urgencyCorrect) score += URGENCY_POINTS
  }

  const clamped = Math.max(0, score)
  return {
    score: clamped,
    maxScore,
    percent: maxScore === 0 ? 0 : Math.round((clamped / maxScore) * 100),
    diagnosisCorrect,
    urgencyCorrect,
    items,
  }
}

/** Default patient lines for the chosen options, in the order the student picked them. */
export function defaultPlanReactions(plan: CasePlan, student: StudentPlan): string[] {
  const all = Object.values(plan.options).flat()
  return student.selected
    .map((id) => all.find((o) => o.id === id)?.patientReaction)
    .filter((r): r is string => Boolean(r))
}
