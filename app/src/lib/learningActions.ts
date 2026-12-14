import type { ToeicVocabDB } from './db'
import type { CardRow } from './types'

export const KNOWN_UNDO_KEY = 'learning.latestKnownUndo'
export interface KnownUndo { wordId: string; card: CardRow }

/** Backups may contain arbitrary safe JSON in kv; never trust a persisted undo token. */
export function parseKnownUndo(value: unknown): KnownUndo | undefined {
  if (!value || typeof value !== 'object') return undefined
  const token = value as Partial<KnownUndo>
  const card = token.card
  if (typeof token.wordId !== 'string' || !card || typeof card !== 'object' || card.wordId !== token.wordId) return undefined
  if (card.status !== 'known' || card.source !== 'skip' || card.fsrs !== null || card.correct !== 0 || card.wrong !== 0) return undefined
  if (![card.due, card.firstLearnedAt, card.lastReviewedAt].every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined
  return token as KnownUndo
}

/** Never overwrite a card created by another tab or a previous learning session. */
export async function markVerifiedKnown(database: ToeicVocabDB, wordId: string, now = Date.now()): Promise<KnownUndo> {
  return database.transaction('rw', database.cards, database.kv, async () => {
    if (await database.cards.get(wordId)) throw new Error('Từ này đã có tiến độ. Không ghi đè dữ liệu hiện có.')
    const card: CardRow = {
      wordId, status: 'known', fsrs: null, due: Number.MAX_SAFE_INTEGER,
      firstLearnedAt: now, lastReviewedAt: now, correct: 0, wrong: 0, source: 'skip',
    }
    const undo = { wordId, card }
    await database.cards.add(card)
    await database.kv.put({ key: KNOWN_UNDO_KEY, value: undo })
    return undo
  })
}

/** Compare-and-delete: undo must never remove subsequently changed SRS data. */
export async function undoVerifiedKnown(database: ToeicVocabDB, undo: KnownUndo): Promise<void> {
  await database.transaction('rw', database.cards, database.kv, async () => {
    const latest = parseKnownUndo((await database.kv.get(KNOWN_UNDO_KEY))?.value)
    const current = await database.cards.get(undo.wordId)
    if (JSON.stringify(latest) !== JSON.stringify(undo) || JSON.stringify(current) !== JSON.stringify(undo.card)) {
      throw new Error('Tiến độ đã thay đổi ở nơi khác; không xóa để tránh mất dữ liệu.')
    }
    await database.cards.delete(undo.wordId)
    await database.kv.delete(KNOWN_UNDO_KEY)
  })
}

/** Synchronous claim before any await also blocks callbacks from an old rendered exercise. */
export function createLearningGuard() {
  let busy = false
  const completed = new Set<string>()
  return {
    claim(key: string) {
      if (busy || completed.has(key)) return false
      busy = true
      return true
    },
    finish(key: string, success: boolean) {
      if (success) completed.add(key)
      busy = false
    },
    isBusy: () => busy,
  }
}
