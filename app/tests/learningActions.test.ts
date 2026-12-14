import 'fake-indexeddb/auto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToeicVocabDB } from '../src/lib/db'
import { createLearningGuard, KNOWN_UNDO_KEY, markVerifiedKnown, parseKnownUndo, undoVerifiedKnown } from '../src/lib/learningActions'
import type { CardRow } from '../src/lib/types'

const database = new ToeicVocabDB('learning-actions-tests')
const prior: CardRow = { wordId: 'prior', status: 'learning', fsrs: { stability: 30 }, due: 1234, firstLearnedAt: 10, lastReviewedAt: 20, correct: 8, wrong: 2, source: 'learn' }
beforeEach(async () => {
  vi.restoreAllMocks()
  await Promise.all([database.cards.clear(), database.kv.clear(), database.logs.clear()])
})
afterAll(async () => { await database.delete() })

describe('safe known-word actions', () => {
  it('ignores malformed backup undo metadata without crashing', () => {
    for (const value of [null, {}, [], 'text', { wordId: 'x' }, { wordId: 'x', card: {} }, { wordId: 'x', card: prior }]) {
      expect(parseKnownUndo(value)).toBeUndefined()
    }
  })
  it('marks only a new verified word and writes no mastery logs', async () => {
    await database.cards.add(prior)
    const undo = await markVerifiedKnown(database, 'new', 50)
    expect((await database.cards.get('new'))?.source).toBe('skip')
    expect(await database.cards.get('prior')).toEqual(prior)
    expect(await database.logs.count()).toBe(0)
    expect((await database.kv.get(KNOWN_UNDO_KEY))?.value).toEqual(undo)
  })
  it('refuses to replace an existing SRS or placement card', async () => {
    await database.cards.add(prior)
    await expect(markVerifiedKnown(database, 'prior')).rejects.toThrow('Không ghi đè')
    expect(await database.cards.get('prior')).toEqual(prior)
    expect(await database.kv.get(KNOWN_UNDO_KEY)).toBeUndefined()
  })
  it('undo returns the word to unseen availability, preserving every previous card', async () => {
    await database.cards.add(prior)
    const undo = await markVerifiedKnown(database, 'new', 50)
    await undoVerifiedKnown(database, undo)
    expect(await database.cards.get('new')).toBeUndefined()
    expect(await database.cards.get('prior')).toEqual(prior)
    expect(await database.kv.get(KNOWN_UNDO_KEY)).toBeUndefined()
  })
  it('allows only the latest known mark to be undone', async () => {
    const first = await markVerifiedKnown(database, 'first', 10)
    const second = await markVerifiedKnown(database, 'second', 20)
    await expect(undoVerifiedKnown(database, first)).rejects.toThrow('Tiến độ đã thay đổi')
    await undoVerifiedKnown(database, second)
    expect(await database.cards.get('first')).toEqual(first.card)
  })
  it('refuses undo when another tab has changed a card', async () => {
    const undo = await markVerifiedKnown(database, 'new', 50)
    const changed = { ...prior, wordId: 'new' }
    await database.cards.put(changed)
    await expect(undoVerifiedKnown(database, undo)).rejects.toThrow('không xóa')
    expect(await database.cards.get('new')).toEqual(changed)
  })
  it('atomic undo token failure does not leave a skipped card behind', async () => {
    vi.spyOn(database.kv, 'put').mockRejectedValueOnce(new Error('Disk full'))
    await expect(markVerifiedKnown(database, 'new')).rejects.toThrow('Disk full')
    expect(await database.cards.get('new')).toBeUndefined()
  })
  it('simultaneous marks cannot replace or duplicate a card', async () => {
    const writes = await Promise.allSettled([markVerifiedKnown(database, 'new', 10), markVerifiedKnown(database, 'new', 20)])
    expect(writes.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await database.cards.count()).toBe(1)
  })
})

describe('synchronous exercise guard', () => {
  it('blocks busy and already completed callbacks but admits the next exercise', () => {
    const guard = createLearningGuard()
    expect(guard.claim('session:word:0')).toBe(true)
    expect(guard.claim('session:word:0')).toBe(false)
    expect(guard.claim('session:word:1')).toBe(false)
    guard.finish('session:word:0', true)
    expect(guard.claim('session:word:0')).toBe(false)
    expect(guard.claim('session:word:1')).toBe(true)
  })
  it('allows retry after failed persistence', () => {
    const guard = createLearningGuard()
    expect(guard.claim('known')).toBe(true)
    guard.finish('known', false)
    expect(guard.isBusy()).toBe(false)
    expect(guard.claim('known')).toBe(true)
  })
})
