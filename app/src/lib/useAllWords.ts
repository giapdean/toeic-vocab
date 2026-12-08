import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ORDERED_DECK, WORDS } from './data'
import { db } from './db'
import type { Word } from './types'

export function useAllWords(): {
  allWords: Word[]
  wordById: Map<string, Word>
  customWords: Word[]
} {
  const customWords = useLiveQuery(() => db.customWords.toArray(), []) ?? []

  return useMemo(() => {
    const allWords = [...ORDERED_DECK, ...customWords]
    const wordById = new Map<string, Word>(WORDS.map((w) => [w.id, w]))
    for (const cw of customWords) wordById.set(cw.id, cw)
    return { allWords, wordById, customWords }
  }, [customWords])
}
