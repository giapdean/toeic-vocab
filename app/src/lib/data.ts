import type { PoolWord, Word } from './types'
import rawWords from '../data/words.json'
import rawPool from '../data/placement_pool.json'

export const WORDS: Word[] = rawWords as Word[]
export const PLACEMENT_POOL: PoolWord[] = rawPool as PoolWord[]

export const WORD_BY_ID: Map<string, Word> = new Map(WORDS.map((w) => [w.id, w]))

const BAND_ORDER: Record<string, number> = { B4: 0, B5: 1, B6: 2, B7: 3, B8: 4, B9: 5 }

/** Learnable deck ordered by band (B4 -> B5 -> B6), then TOEIC frequency rank. */
export const ORDERED_DECK: Word[] = [...WORDS].sort((a, b) => {
  const bd = (BAND_ORDER[a.band] ?? 9) - (BAND_ORDER[b.band] ?? 9)
  return bd !== 0 ? bd : a.rank - b.rank
})

export const TOPICS: string[] = Array.from(new Set(WORDS.map((w) => w.topic))).sort()
