import { describe, expect, it } from 'vitest'
import { stableAngina } from '../cases/stableAngina'
import { defaultPlanReactions, diagnosisMatches, scorePlan } from './scorePlan'
import type { StudentPlan } from '../shared/types'

const plan = stableAngina.plan
const allRequired = Object.values(plan.options).flat().filter((o) => o.verdict === 'required').map((o) => o.id)
const allGood = Object.values(plan.options)
  .flat()
  .filter((o) => o.verdict === 'required' || o.verdict === 'recommended')
  .map((o) => o.id)

const base: StudentPlan = { diagnosis: '', selected: [], referralUrgency: null, freeTextAdvice: '' }

describe('scorePlan', () => {
  it('gives 100% for the ideal plan', () => {
    const s = scorePlan(plan, { ...base, diagnosis: 'Stable angina', selected: allGood, referralUrgency: 'urgent' })
    expect(s.percent).toBe(100)
    expect(s.items.every((i) => i.outcome === 'correct')).toBe(true)
  })

  it('lists every required option as missed for an empty plan', () => {
    const s = scorePlan(plan, base)
    expect(s.score).toBe(0)
    const missed = s.items.filter((i) => i.outcome === 'missed').map((i) => i.option.id)
    expect(missed.sort()).toEqual([...allRequired].sort())
  })

  it('flags an MRI as a mistake and lowers the score', () => {
    const good = scorePlan(plan, { ...base, diagnosis: 'angina', selected: allRequired, referralUrgency: 'urgent' })
    const withMri = scorePlan(plan, {
      ...base,
      diagnosis: 'angina',
      selected: [...allRequired, 'mri_brain'],
      referralUrgency: 'urgent',
    })
    expect(withMri.score).toBe(good.score - 2)
    expect(withMri.items.find((i) => i.option.id === 'mri_brain')?.outcome).toBe('mistake')
  })

  it('checks referral urgency only when a referral is booked', () => {
    expect(scorePlan(plan, base).urgencyCorrect).toBeNull()
    expect(scorePlan(plan, { ...base, selected: ['cardiology'], referralUrgency: 'routine' }).urgencyCorrect).toBe(false)
    expect(scorePlan(plan, { ...base, selected: ['cardiology'], referralUrgency: 'urgent' }).urgencyCorrect).toBe(true)
  })

  it('never goes below zero', () => {
    const s = scorePlan(plan, { ...base, selected: ['antibiotics', 'ibuprofen', 'mri_brain', 'neurology'] })
    expect(s.score).toBe(0)
  })
})

describe('diagnosisMatches', () => {
  it('accepts common ways to write it', () => {
    for (const d of ['Stable angina', 'suspected CAD', 'Coronary artery disease', 'IHD']) {
      expect(diagnosisMatches(d, plan.diagnosisKeywords)).toBe(true)
    }
  })
  it('rejects other diagnoses', () => {
    for (const d of ['muscle strain', 'reflux', '']) {
      expect(diagnosisMatches(d, plan.diagnosisKeywords)).toBe(false)
    }
  })
})

describe('defaultPlanReactions', () => {
  it('returns lines for picked options that have one', () => {
    const lines = defaultPlanReactions(plan, { ...base, selected: ['cardiology', 'aspirin', 'mri_brain'] })
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/stress test/)
  })
})
