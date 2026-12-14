import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, exportBackup, importBackup, restorePreviousBackup } from '../src/lib/db'
import { WORDS } from '../src/lib/data'
import { saveToReview, type LookupResult } from '../src/lib/dictionary'
import { markVerifiedKnown, undoVerifiedKnown, KNOWN_UNDO_KEY, parseKnownUndo } from '../src/lib/learningActions'
import { captureContext, getReadingContexts } from '../src/lib/readerContexts'

const entry: LookupResult = {
  word: 'quality assurance phrase', pos: 'phrase', ipa: '', meaning_vi: 'cụm từ kiểm thử',
  definition_en: 'A synthetic test phrase.', synonyms: [], word_family: [],
  example_en: 'We use a quality assurance phrase in this test.', source: 'manual',
}

describe('learning + reader + backup integration', () => {
  beforeEach(async () => {
    await Promise.all([db.cards.clear(), db.logs.clear(), db.kv.clear(), db.customWords.clear(), db.overrides.clear(), db.recovery.clear()])
  })

  it('roundtrips reader context and known undo through JSON and restores the pre-import state', async () => {
    const context = captureContext(entry.word, entry.example_en, { kind: 'pdf', name: 'synthetic.pdf', page: 2 })
    const customId = await saveToReview(entry, entry.meaning_vi, entry.example_en, context)
    const scheduled = await db.cards.get(customId)
    await markVerifiedKnown(db, WORDS[0].id)
    const payload = JSON.parse(JSON.stringify(await exportBackup()))

    // Represents genuine progress made after a saved file, not contained in that file.
    await markVerifiedKnown(db, WORDS[1].id)
    await importBackup(payload)
    expect(await db.cards.get(WORDS[1].id)).toBeUndefined()
    expect(await getReadingContexts(customId)).toEqual([expect.objectContaining({
      originalSentence: entry.example_en,
      source: { kind: 'pdf', name: 'synthetic.pdf', page: 2 },
    })])
    expect((await db.customWords.get(customId))?.word).toBe(entry.word)
    const restoredCard = await db.cards.get(customId)
    expect(restoredCard?.due).toBe(scheduled?.due)
    expect(restoredCard?.firstLearnedAt).toBe(scheduled?.firstLearnedAt)
    const undo = parseKnownUndo((await db.kv.get(KNOWN_UNDO_KEY))?.value)
    expect(undo?.wordId).toBe(WORDS[0].id)
    await undoVerifiedKnown(db, undo!)
    expect(await db.cards.get(WORDS[0].id)).toBeUndefined()
    expect(await db.cards.get(customId)).toBeDefined()

    await restorePreviousBackup()
    expect(await db.cards.get(WORDS[0].id)).toBeDefined()
    expect(await db.cards.get(WORDS[1].id)).toBeDefined()
    expect(await getReadingContexts(customId)).toHaveLength(1)
    expect(parseKnownUndo((await db.kv.get(KNOWN_UNDO_KEY))?.value)?.wordId).toBe(WORDS[1].id)
  })
})
