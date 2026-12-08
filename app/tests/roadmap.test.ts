import { describe, it, expect } from 'vitest'
import { computeRoadmap } from '../src/lib/roadmap'

describe('roadmap', () => {
  const today = new Date(2026, 11, 8) // 2026-12-08

  it('computes feasible roadmap when enough days and minutes', () => {
    const r = computeRoadmap({
      currentVocab: 2800,
      targetToeic: 750, // targetVocab = 3400, gap = 600
      minutesPerDay: 30, // maxNewByTime = floor(30 / 2.7) = 11
      examDate: '2027-03-08', // 90 days -> studyDays = 76
      availableWords: 1000,
      today,
    })
    expect(r.gap).toBe(600)
    expect(r.wordsToLearn).toBe(600)
    expect(r.newPerDay).toBe(8) // ceil(600 / 76)
    expect(r.feasible).toBe(true)
  })

  it('warns and suggests adjustments when deadline is too tight', () => {
    const r = computeRoadmap({
      currentVocab: 2000,
      targetToeic: 850, // targetVocab = 3800, gap = 1800
      minutesPerDay: 15,
      examDate: '2026-12-28', // 20 days
      availableWords: 1200,
      today,
    })
    expect(r.feasible).toBe(false)
    expect(r.suggestion).toBeTruthy()
    expect(r.deckShortfall).toBe(600)
  })
})
