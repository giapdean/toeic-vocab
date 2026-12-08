import { describe, it, expect } from 'vitest'
import { vocabToToeic, toeicToVocab, toeicRange, MAX_VOCAB } from '../src/lib/mapping'

describe('mapping', () => {
  it('maps vocab extremes and monotonically increases', () => {
    expect(vocabToToeic(0)).toBe(10)
    expect(vocabToToeic(MAX_VOCAB)).toBe(990)
    expect(vocabToToeic(3400)).toBe(750)
    expect(vocabToToeic(2800)).toBe(600)
    expect(vocabToToeic(3600)).toBeGreaterThan(vocabToToeic(2800))
  })

  it('inverts toeicToVocab consistently', () => {
    expect(toeicToVocab(600)).toBe(2800)
    expect(toeicToVocab(750)).toBe(3400)
    expect(toeicToVocab(850)).toBe(3800)
  })

  it('returns "có khả năng đạt" bracket around estimate', () => {
    const r = toeicRange(3400)
    expect(r.min).toBe(750)
    expect(r.max).toBe(850)
    expect(r.estimate).toBe(750)
  })
})
