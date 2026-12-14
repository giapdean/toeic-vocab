import { describe, expect, it } from 'vitest'
import { learningRecommendation, MIN_EVIDENCE_WORDS } from '../src/lib/learningRecommendation'
import { selectUnseen } from '../src/lib/deckOrder'
import { knownMeaningOptions } from '../src/lib/learningVerification'
import type { Band, LogRow, PlacementResult, Word } from '../src/lib/types'

const now = new Date('2026-12-14T12:00:00Z').getTime()
function word(band: Band, i: number): Word {
  return { id: `${band}-${i}`, word: `${band}-${i}`, band, rank: i, pos: 'noun', ipa: '', meaning_vi: `nghĩa ${band} ${i}`, definition_en: '', topic: '', examples: [], collocations: [], word_family: [], image_query: '', concreteness: 'abstract', images: [], audio: {} }
}
const bands: Band[] = ['B4', 'B5', 'B6', 'B7', 'B8', 'B9']
const deck = bands.flatMap((b) => Array.from({ length: 20 }, (_, i) => word(b, i)))
const available = new Set(bands)
const placement = { ts: now - 20 * 86400000, bandRates: { B1: 1, B2: 1, B3: 1, B4: 1, B5: 1, B6: 0.3, B7: 0, B8: 0, B9: 0 }, bandCounts: {}, vocabEstimate: 3000, knownWordIds: [] } as PlacementResult
function results(band: Band, correctCount: number, count = MIN_EVIDENCE_WORDS, time = now - 10000): LogRow[] {
  return Array.from({ length: count }, (_, i) => ({ wordId: `${band}-${i}`, ts: time + i, mode: 'srs', exercise: 'dictation', correct: i < correctCount }))
}
const recommend = (logs: LogRow[], p: PlacementResult | null = placement, avail = available) => learningRecommendation(p, avail, deck, logs, now)

describe('adaptive learning recommendation', () => {
  it('starts at B4 without placement and at first non-mastered band with placement', () => {
    expect(recommend([], null).band).toBe('B4')
    expect(recommend([]).band).toBe('B6')
  })
  it('requires eight DISTINCT words rather than repeated successful exercises', () => {
    expect(recommend(results('B6', 7, 7)).band).toBe('B6')
    expect(recommend(Array.from({ length: 30 }, (_, i) => ({ ...results('B6', 1, 1)[0], ts: now - 100 + i }))).band).toBe('B6')
  })
  it('raises only one adjacent band for a successful evidence window', () => {
    expect(recommend(results('B6', 7)).band).toBe('B7') // 87.5%
    expect(recommend(results('B6', 6)).band).toBe('B6') // 75%
    expect(recommend(results('B4', 8), null).band).toBe('B5')
    expect(recommend(results('B6', 20, 20)).band).toBe('B7') // old-band evidence cannot leap further
  })
  it('low accuracy lowers one band, with a B4 floor', () => {
    expect(recommend(results('B6', 4)).band).toBe('B5') // 50%
    expect(recommend(results('B6', 5)).band).toBe('B6') // 62.5%
    expect(recommend(results('B4', 0), null).band).toBe('B4')
  })
  it('requires new evidence at the new band for another adjustment', () => {
    const logs = [...results('B6', 8, 8, now - 2000), ...results('B7', 8, 8, now - 1000)]
    expect(recommend(logs).band).toBe('B8')
    expect(recommend([...results('B7', 8, 8, now - 2000), ...results('B6', 8, 8, now - 1000)]).band).toBe('B7')
  })
  it('counts real learning too but combines same-word attempts conservatively', () => {
    const learned = results('B6', 8).map((l) => ({ ...l, mode: 'learn' as const }))
    expect(recommend(learned).band).toBe('B7')
    const mistakes = learned.slice(0, 4).map((l) => ({ ...l, ts: l.ts + 100, correct: false }))
    expect(recommend([...learned, ...mistakes]).band).toBe('B5')
  })
  it('never treats intro/skip marks, placement, or range exercises as evidence', () => {
    const fakeMastery = [
      ...results('B6', 8).map((l) => ({ ...l, exercise: 'intro' as const })),
      ...results('B6', 8).map((l) => ({ ...l, mode: 'placement' as const })),
      ...results('B6', 8).map((l) => ({ ...l, mode: 'range' as const })),
    ]
    expect(recommend(fakeMastery).band).toBe('B6')
    expect(recommend(fakeMastery).distinctWords).toBe(0)
  })
  it('ignores stale, future, and pre-placement evidence without changing placement', () => {
    const before = JSON.stringify(placement)
    expect(recommend(results('B6', 8, 8, now - 31 * 86400000)).band).toBe('B6')
    expect(recommend(results('B6', 8, 8, now - 21 * 86400000)).band).toBe('B6')
    expect(recommend(results('B6', 8, 8, now + 10000)).band).toBe('B6')
    expect(JSON.stringify(placement)).toBe(before)
  })
  it('falls forward on exhaustion, then lower, and represents an empty deck honestly', () => {
    expect(recommend([], placement, new Set(['B4', 'B8'])).band).toBe('B8')
    expect(recommend([], placement, new Set(['B4', 'B5'])).band).toBe('B5')
    expect(recommend([], placement, new Set()).band).toBeNull()
    expect(recommend([], placement, new Set(['B8'])).explanation).toContain('hết từ mới')
  })
  it('uses recommendation in auto only; manual and hardest modes are unaffected', () => {
    expect(selectUnseen(deck, new Set(), 'auto', placement, 'B7')[0].band).toBe('B7')
    expect(selectUnseen(deck, new Set(), 'B4', placement, 'B7')).toEqual(selectUnseen(deck, new Set(), 'B4', placement))
    expect(selectUnseen(deck, new Set(), 'hardest', placement, 'B4')).toEqual(selectUnseen(deck, new Set(), 'hardest', placement))
    expect(selectUnseen(deck, new Set(deck.map((w) => w.id)), 'auto', placement, 'B7')).toEqual([])
  })
})

describe('known-word meaning verification', () => {
  it('offers exactly one correct meaning and three distinct distractors with stable ordering', () => {
    const options = knownMeaningOptions(deck[0], deck)
    expect(options).toHaveLength(4)
    expect(options.filter((o) => o.id === deck[0].id)).toHaveLength(1)
    expect(new Set(options.map((o) => o.meaning)).size).toBe(4)
    expect(options).toEqual(knownMeaningOptions(deck[0], deck))
  })
  it('keeps all four answer positions possible even for long word IDs', () => {
    const positions = [0, 1, 2, 3].map((i) => {
      const target = { ...deck[0], id: `custom-this-is-a-long-vocabulary-word-identifier-${i}` }
      return knownMeaningOptions(target, deck).findIndex((option) => option.id === target.id)
    })
    expect(new Set(positions).size).toBe(4)
  })
  it('does not allow trivial verification without enough distinct distractors', () => {
    expect(knownMeaningOptions(deck[0], [deck[0]])).toEqual([])
  })
})
