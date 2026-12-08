import type { CardRow, LogRow } from './types'
import { addDays, parseLocalDate, startOfDay } from './roadmap'

export type RangePreset = '7d' | '14d' | '1m' | '2m' | '3m' | 'custom'
export type RangeBasis = 'learned' | 'reviewed'
export type RangeSubset = 'all' | 'wrong' | 'weak'

export const PRESETS: { id: RangePreset; label: string }[] = [
  { id: '7d', label: '1 tuần qua' },
  { id: '14d', label: '2 tuần qua' },
  { id: '1m', label: '1 tháng qua' },
  { id: '2m', label: '2 tháng qua' },
  { id: '3m', label: '3 tháng qua' },
  { id: 'custom', label: 'Tùy chỉnh' },
]

/**
 * Returns [from, to) in ms for a preset, using LOCAL day boundaries.
 * "1 tuần qua" = the last 7 days including today. Custom range is inclusive of both dates.
 */
export function presetRange(preset: RangePreset, now = new Date(), custom?: { from: string; to: string }): [number, number] {
  const endExclusive = addDays(startOfDay(now), 1)
  if (preset === 'custom') {
    if (!custom?.from || !custom?.to) throw new Error('Custom range needs from/to')
    let a = parseLocalDate(custom.from)
    let b = parseLocalDate(custom.to)
    if (a > b) [a, b] = [b, a]
    return [startOfDay(a).getTime(), addDays(startOfDay(b), 1).getTime()]
  }
  let start: Date
  if (preset === '7d') start = addDays(endExclusive, -7)
  else if (preset === '14d') start = addDays(endExclusive, -14)
  else {
    const months = preset === '1m' ? 1 : preset === '2m' ? 2 : 3
    start = startOfDay(now)
    start.setMonth(start.getMonth() - months)
    start = addDays(start, 1) // e.g. 1 month back from 8 Dec -> 9 Nov .. 8 Dec (inclusive)
  }
  return [start.getTime(), endExclusive.getTime()]
}

/** A card is "weak" when it has lapsed or its accuracy is below 70%. */
export function isWeak(c: CardRow): boolean {
  const total = c.correct + c.wrong
  const lapses = (c.fsrs as { lapses?: number } | null)?.lapses ?? 0
  return lapses > 0 || (total > 0 && c.correct / total < 0.7)
}

/**
 * Filter learned words by date range.
 * - basis 'learned': first learned within range
 * - basis 'reviewed': has at least one learn/review log within range
 * - subset 'wrong': answered wrong at least once within range (by logs); 'weak': see isWeak
 */
export function filterByRange(
  cards: CardRow[],
  logs: LogRow[],
  range: [number, number],
  basis: RangeBasis,
  subset: RangeSubset,
): string[] {
  const [from, to] = range
  const inRange = (t: number) => t >= from && t < to
  const learnedCards = cards.filter((c) => c.status === 'learning')
  const rangeLogs = logs.filter((l) => inRange(l.ts) && l.mode !== 'placement')
  let ids: Set<string>
  if (basis === 'learned') ids = new Set(learnedCards.filter((c) => inRange(c.firstLearnedAt)).map((c) => c.wordId))
  else {
    const learnedIds = new Set(learnedCards.map((c) => c.wordId))
    ids = new Set(rangeLogs.map((l) => l.wordId).filter((id) => learnedIds.has(id)))
  }
  if (subset === 'wrong') {
    const wrongIds = new Set(rangeLogs.filter((l) => !l.correct).map((l) => l.wordId))
    // for 'learned' basis also accept wrong answers at any time after learning
    if (basis === 'learned') logs.filter((l) => !l.correct && l.mode !== 'placement').forEach((l) => wrongIds.add(l.wordId))
    ids = new Set([...ids].filter((id) => wrongIds.has(id)))
  } else if (subset === 'weak') {
    const byId = new Map(learnedCards.map((c) => [c.wordId, c]))
    ids = new Set([...ids].filter((id) => {
      const c = byId.get(id)
      return c ? isWeak(c) : false
    }))
  }
  return [...ids]
}
