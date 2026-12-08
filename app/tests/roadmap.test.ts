import { describe, it, expect } from 'vitest'
import { computeRoadmap } from '../src/lib/roadmap'

describe('roadmap', () => {
  const today = new Date(2026, 11, 8) // 2026-12-08

  it('computes feasible roadmap when enough days and minutes', () => {
    const r = computeRoadmap({
      currentVocab: 3500,
      targetToeic: 780, // targetVocab = 4500, gap = 1000
      minutesPerDay: 45, // maxNewByTime = floor(45 / 2.7) = 16
      examDate: '2027-04-08', // 121 days -> studyDays = 102
      availableWords: 1500,
      today,
    })
    expect(r.gap).toBe(1000)
    expect(r.wordsToLearn).toBe(1000)
    expect(r.newPerDay).toBe(10) // ceil(1000 / 102)
    expect(r.feasible).toBe(true)
  })

  it('warns and suggests adjustments when deadline is too tight', () => {
    const r = computeRoadmap({
      currentVocab: 2000,
      targetToeic: 930, // targetVocab = 6500, gap = 4500
      minutesPerDay: 15,
      examDate: '2026-12-28', // 20 days
      availableWords: 2000,
      today,
    })
    expect(r.feasible).toBe(false)
    expect(r.suggestion).toBeTruthy()
    expect(r.deckShortfall).toBe(2500)
  })
})
