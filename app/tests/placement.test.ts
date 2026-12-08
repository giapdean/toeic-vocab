import { describe, it, expect } from 'vitest'
import { buildPlacementTest, knownRate, scorePlacement, shouldUnlockAdvanced, BANDS } from '../src/lib/placement'
import type { Band, PoolWord } from '../src/lib/types'

function makePool(): PoolWord[] {
  const out: PoolWord[] = []
  for (const band of BANDS) {
    for (let i = 0; i < 12; i++) {
      out.push({
        word: `${band}_w${i}`,
        pos: i % 2 === 0 ? 'noun' : 'verb',
        meaning_vi: `nghĩa_${band}_${i}`,
        band,
        id: Number(band[1]) >= 4 ? `w-${band}-${i}` : undefined,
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

  it('builds 54 questions across 9 bands with 4 distinct options', () => {
    const pool = makePool()
    const qs = buildPlacementTest(pool, () => 0.42)
    expect(qs).toHaveLength(54)
    for (const q of qs) {
      expect(q.options).toHaveLength(4)
      expect(new Set(q.options).size).toBe(4)
      expect(q.options[q.answer]).toBe(q.word.meaning_vi)
    }
  })

  it('scores all correct as max vocab (7514) and records known learnable ids', () => {
    const pool = makePool()
    const qs = buildPlacementTest(pool, () => 0.3)
    const res = scorePlacement(qs, qs.map(() => 'correct'), 1000)
    expect(res.vocabEstimate).toBe(7514)
    expect(res.knownWordIds.length).toBe(6 * 6) // B4..B9 (6 bands * 6 questions)
  })

  it('unlocks advanced stage when foundational >= 45% and stops early otherwise', () => {
    const pool = makePool()
    const qs = buildPlacementTest(pool, () => 0.2)
    const stage1 = qs.slice(0, 36)
    const lowAns = stage1.map(() => 'unknown' as const)
    expect(shouldUnlockAdvanced(stage1, lowAns)).toBe(false)
    const earlyRes = scorePlacement(stage1, lowAns, 1000)
    expect(earlyRes.vocabEstimate).toBe(0)
    expect(earlyRes.bandCounts.B7.total).toBe(0)

    const highAns = stage1.map((q) => (q.word.band === ('B1' as Band) || q.word.band === ('B2' as Band) ? 'correct' : 'unknown'))
    expect(shouldUnlockAdvanced(stage1, highAns)).toBe(true)
  })
})
