import { WORD_BY_ID } from './data'
import { db } from './db'
import { newCard } from './srs'
import type { Word } from './types'
import { appendReadingContext, captureContext, decodeReaderContexts, READER_CONTEXTS_KEY, type ContextCapture } from './readerContexts'

export interface WordSense {
  pos: string
  definition_en: string
  example_en?: string
}

export interface LookupResult {
  word: string
  pos: string
  ipa: string
  meaning_vi: string
  definition_en: string
  senses?: WordSense[]
  synonyms: string[]
  word_family: string[]
  example_en: string
  audio_url?: string
  source: 'local' | 'api' | 'manual'
  existingWord?: Word
}

const apiCache = new Map<string, LookupResult>()

export function normalizeToken(raw: string): string {
  return raw
    .trim()
    .replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

export function candidateLemmas(word: string): string[] {
  const w = normalizeToken(word)
  if (!w) return []
  const cands = new Set<string>([w])
  const parts = w.split(' ')
  if (parts.length >= 2) {
    const rest = parts.slice(1).join(' ')
    for (const first of candidateLemmas(parts[0])) {
      cands.add(`${first} ${rest}`)
    }
    return [...cands]
  }
  if (w.endsWith('ies') && w.length > 4) cands.add(w.slice(0, -3) + 'y')
  if (w.endsWith('es') && w.length > 3) {
    cands.add(w.slice(0, -2))
    cands.add(w.slice(0, -1))
  }
  if (w.endsWith('s') && w.length > 3 && !w.endsWith('ss')) cands.add(w.slice(0, -1))
  if (w.endsWith('ied') && w.length > 4) cands.add(w.slice(0, -3) + 'y')
  if (w.endsWith('ed') && w.length > 3) {
    cands.add(w.slice(0, -2))
    cands.add(w.slice(0, -1))
    if (w.length > 4 && w[w.length - 3] === w[w.length - 4]) cands.add(w.slice(0, -3))
  }
  if (w.endsWith('ing') && w.length > 4) {
    cands.add(w.slice(0, -3))
    cands.add(w.slice(0, -3) + 'e')
    if (w.length > 5 && w[w.length - 4] === w[w.length - 5]) cands.add(w.slice(0, -4))
  }
  if (w.endsWith('ly') && w.length > 4) {
    cands.add(w.slice(0, -2))
    if (w.endsWith('ily')) cands.add(w.slice(0, -3) + 'y')
  }
  if (w.endsWith('er') && w.length > 4) cands.add(w.slice(0, -2))
  if (w.endsWith('est') && w.length > 5) cands.add(w.slice(0, -3))
  return [...cands]
}

const ABBREV_RE = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|Inc|Co|Ltd|Corp|vs|No|Jan|Feb|Mar|Apr|Aug|Sept|Sep|Oct|Nov|Dec|e\.g|i\.e)$/i

function isSentenceBoundary(text: string, dotIndex: number): boolean {
  const ch = text[dotIndex]
  if (ch === '\n' || ch === '?' || ch === '!') return true
  if (ch !== '.') return false
  // Don't split decimal numbers (e.g. 3.5) or common titles/abbreviations (e.g. Mr. Naidu)
  if (dotIndex > 0 && /\d/.test(text[dotIndex - 1]) && dotIndex + 1 < text.length && /\d/.test(text[dotIndex + 1])) return false
  const before = text.slice(Math.max(0, dotIndex - 12), dotIndex)
  if (ABBREV_RE.test(before)) return false
  return true
}

/** Extract the single sentence surrounding `charIndex` in `text`. */
export function extractSentence(text: string, charIndex: number): string {
  if (!text) return ''
  const idx = Math.max(0, Math.min(charIndex, text.length - 1))
  let start = idx
  while (start > 0 && !isSentenceBoundary(text, start - 1)) start--
  let end = idx
  while (end < text.length && !isSentenceBoundary(text, end)) end++
  if (end < text.length && /[.!?]/.test(text[end])) end++
  let sentence = text.slice(start, end).replace(/\s+/g, ' ').trim()
  // Strip leading TOEIC passage headers / option labels if OCR merged lines
  sentence = sentence.replace(/^(?:Passage\s+\d+\s+|\([A-D]\)\s+)/i, '').trim()
  return sentence
}

function findStemFamily(word: string, allWords: Word[]): string[] {
  const stem = word.slice(0, Math.max(4, Math.floor(word.length * 0.7)))
  if (stem.length < 4) return []
  return allWords
    .filter((w) => w.word.toLowerCase() !== word && w.word.toLowerCase().startsWith(stem))
    .slice(0, 5)
    .map((w) => `${w.word} (${w.pos})`)
}

export function findLocalWord(raw: string, allWords: Word[]): Word | undefined {
  const lemmas = candidateLemmas(raw)
  if (lemmas.length === 0) return undefined
  const byLower = new Map(allWords.map((w) => [normalizeToken(w.word), w]))
  for (const l of lemmas) {
    const hit = byLower.get(l)
    if (hit) return hit
  }
  return undefined
}

interface FreeDictInfo {
  resolvedWord: string
  pos: string
  ipa: string
  definition_en: string
  senses: WordSense[]
  synonyms: string[]
  extraPos: string[]
  example_en: string
  audio_url?: string
}

const freeDictCache = new Map<string, FreeDictInfo | null>()

function scoreSense(sense: WordSense, word: string): number {
  let score = 0
  const def = sense.definition_en.trim()
  const lower = def.toLowerCase()
  const w = word.toLowerCase()
  // Prefer substantive definitions over stub glosses like "A possible one."
  if (def.length >= 25) score += 4
  else if (def.length >= 16) score += 2
  if (lower === `a ${w} one.` || lower.startsWith(`a ${w} `) || lower.startsWith('someone or something')) score -= 4
  if (sense.example_en) score += 2
  if (['adjective', 'verb', 'noun', 'adverb'].includes(sense.pos)) score += 2
  return score
}

async function fetchFreeDict(word: string): Promise<FreeDictInfo | null> {
  const k = word.toLowerCase()
  if (freeDictCache.has(k)) return freeDictCache.get(k) ?? null
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(k)}`)
    if (!res.ok) {
      freeDictCache.set(k, null)
      return null
    }
    const data = (await res.json()) as Array<{
      word?: string
      phonetic?: string
      phonetics?: Array<{ text?: string; audio?: string }>
      meanings?: Array<{
        partOfSpeech?: string
        synonyms?: string[]
        definitions?: Array<{ definition?: string; example?: string; synonyms?: string[] }>
      }>
    }>
    const entry = data[0]
    if (!entry) {
      freeDictCache.set(k, null)
      return null
    }
    const resolvedWord = entry.word || k
    const ipa = data.map((e) => e.phonetic || e.phonetics?.find((p) => p.text)?.text || '').find(Boolean) || ''
    const audio_url = data.map((e) => e.phonetics?.find((p) => p.audio)?.audio).find(Boolean) || undefined
    const synSet = new Set<string>()
    const posSet = new Set<string>()
    const senses: WordSense[] = []
    const seenSense = new Set<string>()
    for (const item of data) {
      for (const m of item.meanings ?? []) {
        const p = m.partOfSpeech || 'noun'
        posSet.add(p)
        for (const s of m.synonyms ?? []) synSet.add(s)
        for (const d of m.definitions ?? []) {
          for (const s of d.synonyms ?? []) synSet.add(s)
          const def = (d.definition || '').trim()
          const key = `${p}:${def.toLowerCase()}`
          if (def && !seenSense.has(key) && senses.length < 8) {
            seenSense.add(key)
            senses.push({ pos: p, definition_en: def, example_en: d.example?.trim() || undefined })
          }
        }
      }
    }
    const ranked = [...senses].sort((a, b) => scoreSense(b, resolvedWord) - scoreSense(a, resolvedWord))
    const best = ranked[0]
    const pos = best?.pos || 'noun'
    const definition_en = best?.definition_en || ''
    const example_en = best?.example_en || ''
    const extraPos = [...posSet].filter((p) => p !== pos).map((p) => `${resolvedWord} (${p})`)
    const info: FreeDictInfo = {
      resolvedWord,
      pos,
      ipa,
      definition_en,
      senses: ranked.slice(0, 6),
      synonyms: [...synSet].slice(0, 6),
      extraPos,
      example_en,
      audio_url,
    }
    freeDictCache.set(k, info)
    return info
  } catch {
    return null
  }
}

export async function translateEnToVi(text: string): Promise<string> {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 450)
  if (!clean) return ''
  try {
    const tr = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=en|vi`,
    )
    if (!tr.ok) return ''
    const tj = (await tr.json()) as { responseData?: { translatedText?: string } }
    const txt = (tj.responseData?.translatedText || '').trim()
    if (!txt || txt.toLowerCase() === clean.toLowerCase()) return ''
    return txt
  } catch {
    return ''
  }
}

export async function lookupWord(rawWord: string, allWords: Word[], sentence = ''): Promise<LookupResult> {
  const clean = normalizeToken(rawWord)
  if (!clean) {
    return {
      word: rawWord.trim(),
      pos: 'noun',
      ipa: '',
      meaning_vi: '',
      definition_en: '',
      synonyms: [],
      word_family: [],
      example_en: sentence,
      source: 'manual',
    }
  }

  const local = findLocalWord(clean, allWords)
  if (local) {
    const fd = await fetchFreeDict(local.word)
    return {
      word: local.word,
      pos: local.pos,
      ipa: local.ipa || fd?.ipa || '',
      meaning_vi: local.meaning_vi,
      definition_en: local.definition_en || fd?.definition_en || '',
      senses: fd?.senses,
      synonyms: fd?.synonyms ?? [],
      word_family: local.word_family,
      example_en: sentence || local.examples[0]?.en || fd?.example_en || '',
      audio_url: local.audio?.word_f ?? local.audio?.word_m ?? fd?.audio_url,
      source: 'local',
      existingWord: local,
    }
  }

  const cached = apiCache.get(clean)
  if (cached) return { ...cached, example_en: sentence || cached.example_en }

  const isPhrase = clean.includes(' ')
  const fd = isPhrase ? null : await fetchFreeDict(clean)
  const pos = fd?.pos || (isPhrase ? 'phrase' : 'noun')
  const ipa = fd?.ipa || ''
  const definition_en = fd?.definition_en || ''
  const synonyms = fd?.synonyms || []
  const example_en = sentence || fd?.example_en || ''
  const audio_url = fd?.audio_url
  const resolvedWord = fd?.resolvedWord || clean
  const familySet = new Set<string>([...findStemFamily(clean, allWords), ...(fd?.extraPos ?? [])])

  const meaning_vi = (await translateEnToVi(resolvedWord)).toLowerCase()

  const out: LookupResult = {
    word: resolvedWord,
    pos,
    ipa,
    meaning_vi,
    definition_en,
    senses: fd?.senses,
    synonyms,
    word_family: [...familySet].slice(0, 6),
    example_en,
    audio_url,
    source: definition_en || meaning_vi ? 'api' : 'manual',
  }
  // Cache dictionary evidence only, never a previous reader's selected sentence.
  apiCache.set(clean, { ...out, example_en: fd?.example_en || '' })
  return out
}

export async function saveToReview(
  entry: LookupResult,
  meaningVi: string,
  sentence: string,
  context?: ContextCapture,
): Promise<string> {
  const now = Date.now()
  const clean = normalizeToken(entry.word)
  if (!clean) throw new Error('Từ cần lưu không hợp lệ')
  const finalMeaning = meaningVi.trim() || entry.meaning_vi || entry.definition_en || entry.word
  const captured = context ?? captureContext(entry.word, sentence, { kind: 'manual', name: 'Tra nhanh' })

  return db.transaction('rw', db.customWords, db.cards, db.overrides, db.kv, async () => {
    // Re-resolve inside the transaction: lookup results and allWords may predate a concurrent save.
    const customWords = await db.customWords.toArray()
    const builtin = [...WORD_BY_ID.values()].find((w) => normalizeToken(w.word) === clean)
    const existing = builtin ?? customWords.find((w) => normalizeToken(w.word) === clean)
      ?? (entry.existingWord ? WORD_BY_ID.get(entry.existingWord.id) ?? customWords.find((w) => w.id === entry.existingWord?.id) : undefined)
    let wordId = existing?.id
    if (!wordId) {
      const slug = clean.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      wordId = `custom-${slug || now}`
      // Distinct punctuation can produce the same slug. Never overwrite another word.
      if (WORD_BY_ID.has(wordId) || customWords.some((w) => w.id === wordId)) wordId += `-${crypto.randomUUID()}`
      const exText = sentence.trim() || entry.example_en || `We should review "${entry.word}" in context.`
      const match = exText.match(new RegExp(entry.word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
      const newWord: Word = {
        id: wordId,
        word: clean,
        rank: 9999,
        band: 'B9',
        pos: entry.pos || 'noun',
        ipa: entry.ipa || '',
        meaning_vi: finalMeaning,
        meaning_vi_extra: entry.synonyms.length ? `Đồng nghĩa: ${entry.synonyms.slice(0, 3).join(', ')}` : '',
        definition_en: entry.definition_en || finalMeaning,
        topic: 'Từ tự thêm',
        examples: [{ en: exText, vi: finalMeaning, target: match?.[0] ?? '' }],
        collocations: entry.synonyms.slice(0, 3),
        word_family: entry.word_family,
        image_query: clean,
        concreteness: 'abstract',
        images: [],
        audio: entry.audio_url ? { word_f: entry.audio_url } : {},
      }
      await db.customWords.add(newWord)
    } else if (meaningVi.trim() && meaningVi.trim() !== existing?.meaning_vi) {
      const ov = await db.overrides.get(wordId)
      await db.overrides.put({ ...ov, wordId, meaning_vi: meaningVi.trim() })
    }

    // Context capture is not a review or explicit reactivation: preserve every existing card field.
    if (!(await db.cards.get(wordId))) {
      await db.cards.add({
        wordId, status: 'learning', fsrs: newCard(new Date(now)), due: now,
        firstLearnedAt: now, lastReviewedAt: now, correct: 0, wrong: 0, source: 'learn',
      })
    }
    const row = await db.kv.get(READER_CONTEXTS_KEY)
    const contexts = appendReadingContext(decodeReaderContexts(row?.value), wordId, captured, sentence, finalMeaning)
    await db.kv.put({ key: READER_CONTEXTS_KEY, value: contexts })
    return wordId
  })
}
