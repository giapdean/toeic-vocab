import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  db, exportBackup, getRecoveryInfo, importBackup, resetAllData, restorePreviousBackup,
  validateBackup, ToeicVocabDB, type BackupPayload,
} from '../src/lib/db'
import { newCard, reviveCard } from '../src/lib/srs'
import { scorePlacement } from '../src/lib/placement'
import type { CardRow, Word } from '../src/lib/types'

const now = new Date('2026-12-14T12:00:00.000Z')
const card = (wordId = 'current'): CardRow => ({
  wordId, status: 'learning', fsrs: newCard(now), due: now.getTime(), firstLearnedAt: now.getTime(),
  lastReviewedAt: now.getTime(), correct: 0, wrong: 0, source: 'learn',
})
const word: Word = {
  id: 'custom-invoice', word: 'invoice', rank: 9999, band: 'B9', pos: 'noun', ipa: '',
  meaning_vi: 'hóa đơn', definition_en: 'a bill', topic: 'Office', examples: [{ en: 'Send the invoice.', vi: '', target: 'invoice' }],
  collocations: [], word_family: [], image_query: 'invoice', concreteness: 'abstract', images: [], audio: {},
}
const incoming = (): BackupPayload => ({
  version: 1, exportedAt: now.toISOString(), cards: [card('incoming')],
  logs: [{ id: 1, wordId: 'incoming', ts: now.getTime(), mode: 'learn', exercise: 'intro', correct: true }],
  kv: [{ key: 'settings', value: { voice: 'both', autoplay: true } }], overrides: [], customWords: [word],
})

beforeEach(async () => {
  await resetAllData()
  await db.recovery.clear()
  await db.cards.put(card())
  await db.kv.put({ key: 'settings', value: { voice: 'f', autoplay: false, pexelsKey: 'secret-local-key' } })
})

describe('safe backup validation', () => {
  it('accepts legacy v1 without customWords and JSON FSRS dates', async () => {
    const payload = incoming()
    delete payload.customWords
    await importBackup(JSON.parse(JSON.stringify(payload)))
    const saved = await db.cards.get('incoming')
    expect(reviveCard(saved?.fsrs)?.due).toEqual(now)
    expect(await db.customWords.count()).toBe(0)
  })

  it.each([
    ['missing cards', (p: any) => { delete p.cards }],
    ['missing logs', (p: any) => { delete p.logs }],
    ['missing kv', (p: any) => { delete p.kv }],
    ['missing overrides', (p: any) => { delete p.overrides }],
    ['wrong custom words', (p: any) => { p.customWords = {} }],
    ['unknown version', (p: any) => { p.version = 2 }],
    ['invalid export date', (p: any) => { p.exportedAt = 'not a date' }],
    ['nonfinite due', (p: any) => { p.cards[0].due = Infinity }],
    ['negative count', (p: any) => { p.cards[0].wrong = -1 }],
    ['invalid status', (p: any) => { p.cards[0].status = 'invalid' }],
    ['partial FSRS', (p: any) => { p.cards[0].fsrs = { lapses: 0 } }],
    ['FSRS invalid date', (p: any) => { p.cards[0].fsrs.due = 'bad date' }],
    ['FSRS nonfinite stability', (p: any) => { p.cards[0].fsrs.stability = NaN }],
    ['nested word example', (p: any) => { p.customWords[0].examples = [{ en: 12 }] }],
    ['nested word audio', (p: any) => { p.customWords[0].audio.word_f = 12 }],
    ['nested word image', (p: any) => { p.customWords[0].images = [{ url: 12, credit: '' }] }],
    ['settings voice', (p: any) => { p.kv[0].value.voice = 'invalid' }],
    ['goal nested type', (p: any) => { p.kv = [{ key: 'goal', value: { targetToeic: 500, minutesPerDay: '20', createdAt: 1 } }] }],
    ['placement incomplete', (p: any) => { p.kv = [{ key: 'placement', value: {} }] }],
    ['nonfinite metadata', (p: any) => { p.kv.push({ key: 'readerContexts', value: { x: Infinity } }) }],
    ['invalid log', (p: any) => { p.logs[0].correct = 'yes' }],
    ['invalid override', (p: any) => { p.overrides = [{ wordId: 'incoming', note: 1 }] }],
    ['duplicate cards', (p: any) => { p.cards.push(p.cards[0]) }],
    ['duplicate logs', (p: any) => { p.logs.push(p.logs[0]) }],
    ['duplicate kv', (p: any) => { p.kv.push(p.kv[0]) }],
    ['duplicate overrides', (p: any) => { p.overrides = [{ wordId: 'x' }, { wordId: 'x' }] }],
    ['duplicate words', (p: any) => { p.customWords.push(p.customWords[0]) }],
  ])('rejects %s before mutation', async (_label, corrupt) => {
    const before = await exportBackup()
    const payload = structuredClone(incoming())
    corrupt(payload)
    await expect(importBackup(payload)).rejects.toThrow('File sao lưu không hợp lệ')
    const after = await exportBackup()
    expect({ ...after, exportedAt: before.exportedAt }).toEqual(before)
    expect(await getRecoveryInfo()).toBeNull()
  })

  it('accepts actual settings, goal, placement and additive reader metadata without dropping fields', async () => {
    const payload = incoming()
    const contexts = { version: 1, byWordId: { 'custom-invoice': [{
      id: 'context-1', capturedAt: now.getTime(), originalSentence: 'An invoice.', sentence: 'An invoice.',
      selectedText: 'invoice', source: { kind: 'pdf', name: 'lesson.pdf', page: 2 },
    }] } }
    const sources = [{ kind: 'image', name: 'lesson.png', sentence: 'An invoice.' }]
    payload.customWords = [{ ...word, sources } as Word]
    payload.kv.push(
      { key: 'goal', value: { targetToeic: 700, minutesPerDay: 25, createdAt: now.getTime(), examDate: '2027-02-28' } },
      { key: 'placement', value: scorePlacement([], [], now.getTime()) },
      { key: 'readerContexts', value: contexts },
    )
    await importBackup(payload)
    const exported = await exportBackup()
    expect(exported.kv.find((x) => x.key === 'readerContexts')?.value).toEqual(contexts)
    expect(exported.customWords?.[0]).toMatchObject({ sources })
  })

  it.each([6, 7])('normalizes a legacy %i-band placement without mutating its original results', async (bandCount) => {
    const payload = incoming()
    const placement = scorePlacement([], [], now.getTime())
    placement.bandRates.B1 = 0.5
    placement.bandCounts.B1 = { correct: 1, wrong: 0, unknown: 1, total: 2 }
    for (let n = bandCount + 1; n <= 9; n++) {
      delete (placement.bandRates as Record<string, unknown>)[`B${n}`]
      delete (placement.bandCounts as Record<string, unknown>)[`B${n}`]
    }
    payload.kv.push({ key: 'placement', value: placement })
    await importBackup(payload)
    const stored = (await db.kv.get('placement'))?.value as typeof placement
    expect(stored.bandRates.B1).toBe(0.5)
    expect(stored.bandRates.B9).toBe(0)
    expect(stored.bandCounts.B9).toEqual({ correct: 0, wrong: 0, unknown: 0, total: 0 })
    expect(placement.bandRates).not.toHaveProperty('B9')
  })

  it('rejects inconsistent legacy placement band pairs before mutation', async () => {
    const payload = incoming()
    const placement = scorePlacement([], [], now.getTime())
    delete (placement.bandRates as Record<string, unknown>).B9
    payload.kv.push({ key: 'placement', value: placement })
    await expect(importBackup(payload)).rejects.toThrow('File sao lưu không hợp lệ')
    expect(await db.cards.get('current')).toBeDefined()
  })

  it('detaches validated payload from its input', () => {
    const input = incoming()
    const result = validateBackup(input)
    input.cards[0].wordId = 'changed'
    expect(result.cards[0].wordId).toBe('incoming')
  })
})

describe('atomic backup replacement and recovery', () => {
  it('upgrades an existing v2 database preserving all five tables and creating recovery', async () => {
    const name = 'backup-upgrade-test'
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(2).stores({
      cards: 'wordId, status, due, firstLearnedAt, lastReviewedAt', logs: '++id, wordId, ts, mode',
      kv: 'key', overrides: 'wordId', customWords: 'id, word',
    })
    const payload = incoming()
    await old.table('cards').add(payload.cards[0])
    await old.table('logs').add(payload.logs[0])
    await old.table('kv').add(payload.kv[0])
    await old.table('overrides').add({ wordId: 'incoming', note: 'preserve me' })
    await old.table('customWords').add(word)
    old.close()
    const upgraded = new ToeicVocabDB(name)
    try {
      await upgraded.open()
      expect(upgraded.verno).toBe(5)
      expect(await upgraded.syncMeta.count()).toBe(0)
      expect(await upgraded.localDocs.count()).toBe(0)
      expect(await upgraded.cards.get('incoming')).toEqual(payload.cards[0])
      expect(await upgraded.logs.get(1)).toEqual(payload.logs[0])
      expect(await upgraded.kv.get('settings')).toEqual(payload.kv[0])
      expect(await upgraded.overrides.get('incoming')).toEqual({ wordId: 'incoming', note: 'preserve me' })
      expect(await upgraded.customWords.get(word.id)).toEqual(word)
      expect(await upgraded.recovery.count()).toBe(0)
      await upgraded.recovery.add({ id: 'previous', savedAt: now.toISOString(), payload })
      expect(await upgraded.recovery.count()).toBe(1)
    } finally { upgraded.close(); await Dexie.delete(name) }
  })

  it('exports a consistent read transaction and redacts Pexels without changing local settings', async () => {
    const transaction = vi.spyOn(db, 'transaction')
    const payload = await exportBackup()
    expect(transaction.mock.calls.some((call) => call[0] === 'r')).toBe(true)
    transaction.mockRestore()
    expect(JSON.stringify(payload)).not.toContain('secret-local-key')
    expect(payload.kv[0].value).toEqual({ voice: 'f', autoplay: false })
    expect((await db.kv.get('settings'))?.value).toHaveProperty('pexelsKey', 'secret-local-key')
    expect(payload).not.toHaveProperty('recovery')
  })

  it('persists a one-level recovery point and restores all previous tables after reopening', async () => {
    await db.customWords.put(word)
    await db.overrides.put({ wordId: 'current', note: 'old note' })
    await db.logs.add({ wordId: 'current', ts: now.getTime(), mode: 'learn', exercise: 'intro', correct: true })
    await importBackup(incoming())
    expect(await db.cards.get('current')).toBeUndefined()
    expect(await getRecoveryInfo()).not.toBeNull()
    db.close()
    await db.open()
    await restorePreviousBackup()
    expect(await db.cards.get('current')).toBeDefined()
    expect(await db.cards.get('incoming')).toBeUndefined()
    expect(await db.customWords.get(word.id)).toEqual(word)
    expect((await db.overrides.get('current'))?.note).toBe('old note')
    expect((await db.logs.toArray())[0].wordId).toBe('current')
    expect((await db.kv.get('settings'))?.value).toHaveProperty('pexelsKey', 'secret-local-key')
    expect(await db.recovery.count()).toBe(1)
    expect((await db.recovery.get('previous'))?.payload).not.toHaveProperty('recovery')
  })

  it('aborts table replacement and retains the old recovery on a late write failure', async () => {
    await importBackup(incoming())
    const recoveryBefore = await db.recovery.get('previous')
    const fail = () => { throw new Error('Simulated quota/write failure') }
    db.customWords.hook('creating', fail)
    try { await expect(importBackup(incoming())).rejects.toThrow('Simulated') }
    finally { db.customWords.hook('creating').unsubscribe(fail) }
    expect(await db.cards.get('incoming')).toBeDefined()
    expect(await db.customWords.count()).toBe(1)
    expect(await db.recovery.get('previous')).toEqual(recoveryBefore)
  })

  it('fails safely if recovery storage fails', async () => {
    const fail = () => { throw new Error('Recovery write failed') }
    db.recovery.hook('creating', fail)
    try { await expect(importBackup(incoming())).rejects.toThrow('Recovery write failed') }
    finally { db.recovery.hook('creating').unsubscribe(fail) }
    expect(await db.cards.get('current')).toBeDefined()
    expect(await db.cards.get('incoming')).toBeUndefined()
  })

  it('aborts a failed restore without losing current data or its recovery', async () => {
    await importBackup(incoming())
    const recoveryBefore = await db.recovery.get('previous')
    const fail = () => { throw new Error('Restore write failed') }
    db.cards.hook('creating', fail)
    try { await expect(restorePreviousBackup()).rejects.toThrow('Restore write failed') }
    finally { db.cards.hook('creating').unsubscribe(fail) }
    expect(await db.cards.get('incoming')).toBeDefined()
    expect(await db.customWords.get(word.id)).toEqual(word)
    expect(await db.recovery.get('previous')).toEqual(recoveryBefore)
  })

  it('reset clears all current tables but retains recovery', async () => {
    await importBackup(incoming())
    await resetAllData()
    for (const table of [db.cards, db.logs, db.kv, db.overrides, db.customWords]) expect(await table.count()).toBe(0)
    expect(await getRecoveryInfo()).not.toBeNull()
    await restorePreviousBackup()
    expect(await db.cards.get('current')).toBeDefined()
  })

  it('refuses missing or malformed recovery without touching current data', async () => {
    await expect(restorePreviousBackup()).rejects.toThrow('Chưa có')
    await db.recovery.put({ id: 'previous', savedAt: now.toISOString(), payload: { ...incoming(), logs: null } as any })
    await expect(restorePreviousBackup()).rejects.toThrow('File sao lưu không hợp lệ')
    expect(await db.cards.get('current')).toBeDefined()
  })
})
