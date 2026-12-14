import 'fake-indexeddb/auto'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { db, exportBackup, importBackup } from '../src/lib/db'
import { WORDS } from '../src/lib/data'
import { lookupWord, saveToReview, type LookupResult } from '../src/lib/dictionary'
import { captureContext, getReadingContexts, readerContextLink, readingSourceLabel, decodeReaderContexts } from '../src/lib/readerContexts'
import { newCard } from '../src/lib/srs'
import type { CardStatus } from '../src/lib/types'

function entry(word: string): LookupResult {
  return { word, pos: 'phrase', ipa: '', meaning_vi: 'nghĩa', definition_en: 'meaning', synonyms: [], word_family: [], example_en: '', source: 'manual' }
}
const source = { kind: 'pdf' as const, name: 'ETS Test 01.pdf', page: 8 }

beforeEach(async () => {
  await Promise.all([db.cards.clear(), db.customWords.clear(), db.kv.clear(), db.overrides.clear(), db.logs.clear()])
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('reader context persistence', () => {
  it('captures the original source before page changes and stores the edited sentence separately', async () => {
    const page = { ...source }
    const capture = captureContext('quantum workflow', 'Original OCR sentance.', page)
    page.page = 9
    page.name = 'another.pdf'
    const id = await saveToReview(entry('quantum workflow'), 'quy trình', 'Corrected sentence.', capture)
    const contexts = await getReadingContexts(id)
    expect(contexts).toHaveLength(1)
    expect(contexts[0]).toMatchObject({ originalSentence: 'Original OCR sentance.', sentence: 'Corrected sentence.', source })
    expect(readingSourceLabel(contexts[0].source)).toContain('trang 8')
    expect(readerContextLink(id, contexts[0].id)).toContain('contextId=')
  })

  it('deduplicates concurrent normalized custom phrase saves and their contexts', async () => {
    const capture = captureContext('quantum workflow', 'Use a quantum workflow.', source)
    const ids = await Promise.all([
      saveToReview(entry('  QUANTUM   Workflow '), 'quy trình', capture.originalSentence, capture),
      saveToReview(entry('quantum workflow'), 'quy trình', capture.originalSentence, capture),
    ])
    expect(ids[0]).toBe(ids[1])
    expect(await db.customWords.count()).toBe(1)
    expect(await db.cards.count()).toBe(1)
    expect(await getReadingContexts(ids[0])).toHaveLength(1)
    const custom = await db.customWords.toArray()
    expect((await lookupWord(' QUANTUM   WORKFLOW ', custom)).existingWord?.id).toBe(ids[0])
  })

  it('resolves a stale lookup to built-in words and retains separate source pages', async () => {
    const builtin = WORDS[0]
    const capture = captureContext(builtin.word, `We use ${builtin.word}.`, source)
    const id = await saveToReview(entry(`  ${builtin.word.toUpperCase()}  `), 'nghĩa', capture.originalSentence, capture)
    await saveToReview(entry(builtin.word), 'nghĩa', capture.originalSentence, { ...capture, source: { ...source, page: 9 } })
    expect(id).toBe(builtin.id)
    expect(await db.customWords.count()).toBe(0)
    expect(await getReadingContexts(id)).toHaveLength(2)
    expect((await lookupWord(builtin.word.toUpperCase(), WORDS)).existingWord?.id).toBe(id)
  })

  it.each<CardStatus>(['learning', 'known', 'suspended'])('leaves every existing %s card field untouched', async (status) => {
    const word = WORDS[0]
    const card = { wordId: word.id, status, fsrs: status === 'known' ? null : newCard(new Date(1_800_000_000_000)), due: 1_900_000_000_000, firstLearnedAt: 1_700_000_000_000, lastReviewedAt: 1_800_000_000_000, correct: 17, wrong: 4, source: 'placement' as const }
    await db.cards.put(card)
    const before = await db.cards.get(word.id)
    await saveToReview({ ...entry(word.word), existingWord: word }, 'đã sửa', 'A sentence.', captureContext(word.word, 'A sentence.', source))
    expect(await db.cards.get(word.id)).toEqual(before)
    expect(await getReadingContexts(word.id)).toHaveLength(1)
  })

  it('updates corrections without duplicating context and retains the original selected sentence', async () => {
    const capture = captureContext('quantum workflow', 'OCR original.', source)
    const id = await saveToReview(entry('quantum workflow'), 'một', 'First correction.', capture)
    const first = (await getReadingContexts(id))[0]
    await saveToReview(entry('quantum workflow'), 'hai', 'Second correction.', { ...capture, capturedAt: capture.capturedAt + 100 })
    expect(await getReadingContexts(id)).toEqual([{ ...first, meaningVi: 'hai', sentence: 'Second correction.' }])
  })

  it('roundtrips contexts for built-in/custom words through JSON backup without file bytes', async () => {
    const id = await saveToReview(entry('quantum workflow'), 'quy trình', 'Read it.', captureContext('quantum workflow', 'Read it.', source))
    await saveToReview(entry(WORDS[0].word), 'nghĩa', 'Builtin context.', captureContext(WORDS[0].word, 'Builtin context.', { kind: 'image', name: 'photo.png' }))
    const before = await getReadingContexts(id)
    const backup = JSON.parse(JSON.stringify(await exportBackup()))
    await db.kv.clear()
    await importBackup(backup)
    expect(await getReadingContexts(id)).toEqual(before)
    expect(await getReadingContexts(WORDS[0].id)).toHaveLength(1)
    expect(JSON.stringify(backup)).not.toContain('data:application/pdf')
  })

  it('rolls back card and custom word creation when context write fails', async () => {
    vi.spyOn(db.kv, 'put').mockRejectedValueOnce(new Error('disk full'))
    await expect(saveToReview(entry('quantum workflow'), 'nghĩa', 'Sentence.')).rejects.toThrow('disk full')
    expect(await db.cards.count()).toBe(0)
    expect(await db.customWords.count()).toBe(0)
  })

  it('recreates a custom word removed after lookup instead of leaving an orphan card', async () => {
    const id = await saveToReview(entry('quantum workflow'), 'nghĩa', 'Sentence.')
    const existingWord = await db.customWords.get(id)
    await db.customWords.clear()
    await db.cards.clear()
    const restoredId = await saveToReview({ ...entry('quantum workflow'), existingWord }, 'nghĩa', 'New sentence.')
    expect(await db.customWords.get(restoredId)).toBeDefined()
    expect(await db.cards.get(restoredId)).toBeDefined()
  })

  it('does not leak a previous sentence through dictionary cache', async () => {
    const first = await lookupWord('obscure quantum phrase', [], 'Private old sentence.')
    const second = await lookupWord('obscure quantum phrase', [], '')
    expect(first.example_en).toBe('Private old sentence.')
    expect(second.example_en).toBe('')
  })

  it('ignores malformed restored context values safely', () => {
    expect(decodeReaderContexts({ version: 1, byWordId: { bad: [null, {}, { source: {} }] } }).byWordId.bad).toEqual([])
    expect(decodeReaderContexts(null).version).toBe(1)
  })
})
