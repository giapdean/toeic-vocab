import { describe, it, expect } from 'vitest'
import { buildPlacementTest, knownRate, scorePlacement, BANDS } from '../src/lib/placement'
import type { Band, PoolWord } from '../src/lib/types'

function makePool(): PoolWord[] {
  const out: PoolWord[] = []
  for (const band of BANDS) {
    for (let i = 0; i < 15; i++) {
      out.push({
        word: `${band}_w${i}`,
        pos: i % 2 === 0 ? 'noun' : 'verb',
        meaning_vi: `nghĩa_${band}_${i}`,
        band,
        id: band.startsWith('B') && Number(band[1]) >= 4 ? `tsl-${band}-${i}` : undefined,
      })
    }
  }
  return out
}

describe('placement', () => {
  it('applies guess correction and clamps to [0, 1]', () => {
    expect(knownRate(9, 0, 9)).toBe(1)
    expect(knownRate(0, 9, 9)).toBe(0)
    expect(knownRate(3, 3, 9)).toBeCloseTo(2 / 9)
  })

  it('builds 50 questions across 6 bands with 4 distinct options', () => {
    const pool = makePool()
    const qs = buildPlacementTest(pool, () => 0.42)
    expect(qs).toHaveLength(50)
    for (const q of qs) {
      expect(q.options).toHaveLength(4)
      expect(new Set(q.options).size).toBe(4)
      expect(q.options[q.answer]).toBe(q.word.meaning_vi)
    }
  })

  it('scores all correct as near max vocab and records known TSL ids', () => {
    const pool = makePool()
    const qs = buildPlacementTest(pool, () => 0.3)
    const res = scorePlacement(qs, qs.map(() => 'correct'), 1000)
    expect(res.vocabEstimate).toBe(4042)
    expect(res.knownWordIds.length).toBe(9 + 9 + 8) // B4 + B5 + B6
  })

  it('treats unknown without penalty', () => {
    const pool = makePool()
    const qs = buildPlacementTest(pool, () => 0.1)
    const ans = qs.map((q) => (q.word.band === ('B1' as Band) ? 'correct' : 'unknown'))
    const res = scorePlacement(qs, ans, 1000)
    expect(res.bandRates.B1).toBe(1)
    expect(res.bandRates.B2).toBe(0)
    expect(res.vocabEstimate).toBe(1000)
  })
})
