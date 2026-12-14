import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import { db, exportBackup, importBackup, getDueCards, getStreak } from '../src/lib/db'
import { newCard } from '../src/lib/srs'

describe('db', () => {
  beforeEach(async () => {
    await Promise.all([db.cards.clear(), db.logs.clear(), db.kv.clear(), db.overrides.clear(), db.customWords.clear()])
  })

  it('queries due cards, calculates streak, and roundtrips backups', async () => {
    const now = new Date(2026, 11, 8, 12, 0, 0)
    await db.cards.put({
      wordId: 'tsl-invoice',
      status: 'learning',
      fsrs: newCard(now),
      due: now.getTime() - 1000,
      firstLearnedAt: now.getTime() - 86_400_000,
      lastReviewedAt: now.getTime() - 86_400_000,
      correct: 2,
      wrong: 0,
      source: 'learn',
    })
    await db.logs.bulkAdd([
      { wordId: 'tsl-invoice', ts: now.getTime() - 86_400_000, mode: 'learn', exercise: 'cloze', correct: true },
      { wordId: 'tsl-invoice', ts: now.getTime(), mode: 'srs', exercise: 'dictation', correct: true },
    ])
    expect(await getDueCards(now.getTime())).toHaveLength(1)
    expect(await getStreak(now)).toBe(2)

    await db.customWords.put({
      id: 'custom-abide',
      word: 'abide',
      rank: 9999,
      band: 'B9',
      pos: 'verb',
      ipa: '/əˈbaɪd/',
      meaning_vi: 'tuân theo',
      definition_en: 'accept or act in accordance with',
      topic: 'Từ tự thêm',
      examples: [{ en: 'We abide by the rules.', vi: 'tuân theo', target: 'abide' }],
      collocations: [],
      word_family: [],
      image_query: 'abide',
      concreteness: 'abstract',
      images: [],
      audio: {},
    })

    const backup = await exportBackup()
    await db.cards.clear()
    await db.customWords.clear()
    await importBackup(backup)
    expect(await db.cards.count()).toBe(1)
    expect(await db.logs.count()).toBe(2)
    expect(await db.customWords.count()).toBe(1)
  })
})
