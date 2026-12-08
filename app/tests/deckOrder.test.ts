import { describe, it, expect } from 'vitest'
import { recommendedBand, selectUnseen } from '../src/lib/deckOrder'
import type { Band, PlacementResult, Word } from '../src/lib/types'

function mkWord(id: string, band: Band, rank: number): Word {
  return {
    id,
    word: id,
    rank,
    band,
    pos: 'noun',
    ipa: '/x/',
    meaning_vi: 'nghĩa',
    definition_en: 'def',
    topic: 'Office',
    examples: [{ en: `Use ${id}.`, vi: 'dùng', target: id }, { en: `See ${id}.`, vi: 'xem', target: id }],
    collocations: [],
    word_family: [],
    image_query: id,
    concreteness: 'abstract',
    images: [],
    audio: {},
  }
}

const placementHigh: PlacementResult = {
  ts: 1,
  bandRates: { B1: 1, B2: 1, B3: 1, B4: 0.9, B5: 0.85, B6: 0.4, B7: 0, B8: 0, B9: 0 },
  bandCounts: {
    B1: { correct: 6, wrong: 0, unknown: 0, total: 6 },
    B2: { correct: 6, wrong: 0, unknown: 0, total: 6 },
    B3: { correct: 6, wrong: 0, unknown: 0, total: 6 },
    B4: { correct: 5, wrong: 0, unknown: 1, total: 6 },
    B5: { correct: 5, wrong: 1, unknown: 0, total: 6 },
    B6: { correct: 2, wrong: 0, unknown: 4, total: 6 },
    B7: { correct: 0, wrong: 0, unknown: 6, total: 6 },
    B8: { correct: 0, wrong: 0, unknown: 6, total: 6 },
    B9: { correct: 0, wrong: 0, unknown: 6, total: 6 },
  },
  vocabEstimate: 3500,
  knownWordIds: [],
}

describe('deckOrder', () => {
  const deck = [
    mkWord('w4a', 'B4', 1),
    mkWord('w5a', 'B5', 10),
    mkWord('w6a', 'B6', 20),
    mkWord('w6b', 'B6', 30),
    mkWord('w7a', 'B7', 5),
    mkWord('w7b', 'B7', 15),
  ]

  it('recommends B6 when B4 and B5 >= 80%', () => {
    expect(recommendedBand(placementHigh, new Set<Band>(['B4', 'B5', 'B6', 'B7']))).toBe('B6')
    const ordered = selectUnseen(deck, new Set(), 'auto', placementHigh)
    expect(ordered.map((w) => w.id)).toEqual(['w6a', 'w6b', 'w7a', 'w7b', 'w4a', 'w5a'])
  })

  it('orders hardest mode by band descending then rank descending', () => {
    const ordered = selectUnseen(deck, new Set(['w7a']), 'hardest', placementHigh)
    expect(ordered.map((w) => w.id)).toEqual(['w7b', 'w6b', 'w6a', 'w5a', 'w4a'])
  })

  it('skips mastered B6 and B7 in auto mode and jumps to B8', () => {
    const p = { ...placementHigh, bandRates: { ...placementHigh.bandRates, B6: 0.9, B7: 0.85 } }
    const d = [...deck, mkWord('w8a', 'B8', 1)]
    expect(recommendedBand(p, new Set<Band>(['B4', 'B5', 'B6', 'B7', 'B8']))).toBe('B8')
    const ordered = selectUnseen(d, new Set(), 'auto', p)
    expect(ordered[0].id).toBe('w8a')
  })
})
