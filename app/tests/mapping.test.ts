import { describe, it, expect } from 'vitest'
import { vocabToToeic, toeicToVocab, toeicRange } from '../src/lib/mapping'

describe('mapping', () => {
  it('maps vocab extremes and monotonically increases', () => {
    expect(vocabToToeic(0)).toBe(10)
    expect(vocabToToeic(7500)).toBe(990)
    expect(vocabToToeic(3500)).toBe(650)
    expect(vocabToToeic(5500)).toBe(860)
    expect(vocabToToeic(6500)).toBeGreaterThan(vocabToToeic(4500))
  })

  it('inverts toeicToVocab consistently', () => {
    expect(toeicToVocab(500)).toBe(2500)
    expect(toeicToVocab(650)).toBe(3500)
    expect(toeicToVocab(930)).toBe(6500)
    expect(toeicToVocab(990)).toBe(7500)
  })

  it('returns "có khả năng đạt" bracket around estimate', () => {
    const r = toeicRange(5500)
    expect(r.min).toBe(860)
    expect(r.max).toBe(930)
    expect(r.estimate).toBe(860)
  })
})
