import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { canonicalBackup, safeSyncBackup } from '../src/lib/githubSync'
import { newCard } from '../src/lib/srs'

const now = new Date('2026-12-14T08:00:00.000Z')
const backup = () => ({
  version: 1, exportedAt: now.toISOString(),
  cards: [{wordId: 'tsl-invoice', status: 'learning', fsrs: newCard(now), due: now.getTime(), firstLearnedAt: now.getTime(), lastReviewedAt: now.getTime(), correct: 0, wrong: 0, source: 'learn'}],
  logs: [], overrides: [], customWords: [], kv: [],
})

describe('GitHub snapshot serialization', () => {
  it('preserves FSRS dates when sanitizing IndexedDB data', () => {
    const safe = safeSyncBackup(backup())
    expect((safe.cards[0].fsrs as {due: string}).due).toBe(now.toISOString())
  })
  it('fingerprints Date objects and JSON roundtrips identically regardless of export time', () => {
    const json = JSON.parse(JSON.stringify(backup()))
    json.exportedAt = '2026-12-15T08:00:00.000Z'
    expect(canonicalBackup(backup())).toBe(canonicalBackup(json))
  })
})
