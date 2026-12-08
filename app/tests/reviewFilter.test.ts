import { describe, it, expect } from 'vitest'
import { filterByRange, presetRange, isWeak } from '../src/lib/reviewFilter'
import type { CardRow, LogRow } from '../src/lib/types'

const localMs = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h, 0, 0).getTime()

describe('reviewFilter', () => {
  const now = new Date(2026, 11, 8, 15, 0, 0) // Dec 8, 2026 15:00 local

  it('computes local day boundaries for 7d and custom presets', () => {
    const [from7, to7] = presetRange('7d', now)
    expect(from7).toBe(localMs(2026, 12, 2, 0))
    expect(to7).toBe(localMs(2026, 12, 9, 0))

    const [fc, tc] = presetRange('custom', now, { from: '2026-11-01', to: '2026-11-01' })
    expect(fc).toBe(localMs(2026, 11, 1, 0))
    expect(tc).toBe(localMs(2026, 11, 2, 0))
  })

  it('filters by learned/reviewed basis and wrong/weak subsets', () => {
    const cards: CardRow[] = [
      { wordId: 'w1', status: 'learning', fsrs: { lapses: 0 }, due: 0, firstLearnedAt: localMs(2026, 12, 5), lastReviewedAt: localMs(2026, 12, 7), correct: 4, wrong: 0, source: 'learn' },
      { wordId: 'w2', status: 'learning', fsrs: { lapses: 1 }, due: 0, firstLearnedAt: localMs(2026, 11, 10), lastReviewedAt: localMs(2026, 12, 6), correct: 2, wrong: 2, source: 'learn' },
      { wordId: 'w3', status: 'known', fsrs: null, due: 0, firstLearnedAt: localMs(2026, 12, 5), lastReviewedAt: localMs(2026, 12, 5), correct: 0, wrong: 0, source: 'placement' },
    ]
    const logs: LogRow[] = [
      { wordId: 'w1', ts: localMs(2026, 12, 5), mode: 'learn', exercise: 'cloze', correct: true },
      { wordId: 'w2', ts: localMs(2026, 12, 6), mode: 'srs', exercise: 'dictation', correct: false },
    ]
    const range7 = presetRange('7d', now)
    expect(filterByRange(cards, logs, range7, 'learned', 'all')).toEqual(['w1'])
    expect(filterByRange(cards, logs, range7, 'reviewed', 'all')).toEqual(['w1', 'w2'])
    expect(filterByRange(cards, logs, range7, 'reviewed', 'wrong')).toEqual(['w2'])
    expect(filterByRange(cards, logs, range7, 'reviewed', 'weak')).toEqual(['w2'])
    expect(isWeak(cards[1])).toBe(true)
    expect(isWeak(cards[0])).toBe(false)
  })
})
