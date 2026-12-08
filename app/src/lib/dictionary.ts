import { WORD_BY_ID } from './data'
import { db } from './db'
import { newCard } from './srs'
import type { Word } from './types'

export interface LookupResult {
  word: string
  pos: string
  ipa: string
  meaning_vi: string
  definition_en: string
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

/** Extract the sentence surrounding `charIndex` in `text`. */
export function extractSentence(text: string, charIndex: number): string {
  if (!text) return ''
  const idx = Math.max(0, Math.min(charIndex, text.length - 1))
  let start = idx
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start--
  let end = idx
  while (end < text.length && !/[.!?\n]/.test(text[end])) end++
  if (end < text.length && /[.!?]/.test(text[end])) end++
  return text.slice(start, end).replace(/\s+/g, ' ').trim()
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
  const byLower = new Map(allWords.map((w) => [w.word.toLowerCase(), w]))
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
  synonyms: string[]
  extraPos: string[]
  example_en: string
  audio_url?: string
}

const freeDictCache = new Map<string, FreeDictInfo | null>()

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
    const ipa = entry.phonetic || entry.phonetics?.find((p) => p.text)?.text || ''
    const audio_url = entry.phonetics?.find((p) => p.audio)?.audio || undefined
    const firstM = entry.meanings?.[0]
    const pos = firstM?.partOfSpeech || 'noun'
    const firstD = firstM?.definitions?.[0]
    const definition_en = firstD?.definition || ''
    const example_en = firstD?.example || ''
    const synSet = new Set<string>()
    const extraPos: string[] = []
    for (const m of entry.meanings ?? []) {
      if (m.partOfSpeech && m.partOfSpeech !== pos) extraPos.push(`${resolvedWord} (${m.partOfSpeech})`)
      for (const s of m.synonyms ?? []) synSet.add(s)
      for (const d of m.definitions ?? []) {
        for (const s of d.synonyms ?? []) synSet.add(s)
      }
    }
    const info: FreeDictInfo = {
      resolvedWord,
      pos,
      ipa,
      definition_en,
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

  let meaning_vi = ''
  try {
    const tr = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(resolvedWord)}&langpair=en|vi`,
    )
    if (tr.ok) {
      const tj = (await tr.json()) as { responseData?: { translatedText?: string } }
      const txt = (tj.responseData?.translatedText || '').trim()
      if (txt && txt.toLowerCase() !== resolvedWord.toLowerCase()) {
        meaning_vi = txt.toLowerCase()
      }
    }
  } catch {
    // Ignore translation error
  }

  const out: LookupResult = {
    word: resolvedWord,
    pos,
    ipa,
    meaning_vi,
    definition_en,
    synonyms,
    word_family: [...familySet].slice(0, 6),
    example_en,
    audio_url,
    source: definition_en || meaning_vi ? 'api' : 'manual',
  }
  apiCache.set(clean, out)
  return out
}

export async function saveToReview(
  entry: LookupResult,
  meaningVi: string,
  sentence: string,
): Promise<string> {
  const now = Date.now()
  const finalMeaning = meaningVi.trim() || entry.meaning_vi || entry.definition_en || entry.word
  let wordId = entry.existingWord?.id

  if (!wordId) {
    const slug = entry.word.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    wordId = `custom-${slug || now}`
    const exText = sentence.trim() || entry.example_en || `We should review "${entry.word}" in context.`
    const match = exText.match(new RegExp(entry.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
    const target = match ? match[0] : ''
    const newWord: Word = {
      id: wordId,
      word: entry.word,
      rank: 9999,
      band: 'B9',
      pos: entry.pos || 'noun',
      ipa: entry.ipa || '',
      meaning_vi: finalMeaning,
      meaning_vi_extra: entry.synonyms.length ? `Đồng nghĩa: ${entry.synonyms.slice(0, 3).join(', ')}` : '',
      definition_en: entry.definition_en || finalMeaning,
      topic: 'Từ tự thêm',
      examples: [{ en: exText, vi: finalMeaning, target }],
      collocations: entry.synonyms.slice(0, 3),
      word_family: entry.word_family,
      image_query: entry.word,
      concreteness: 'abstract',
      images: [],
      audio: entry.audio_url ? { word_f: entry.audio_url } : {},
    }
    if (!WORD_BY_ID.has(wordId)) {
      await db.customWords.put(newWord)
    }
  } else if (meaningVi.trim() && meaningVi.trim() !== entry.existingWord?.meaning_vi) {
    const ov = await db.overrides.get(wordId)
    await db.overrides.put({ ...ov, wordId, meaning_vi: meaningVi.trim() })
  }

  const existingCard = await db.cards.get(wordId)
  if (!existingCard || existingCard.status === 'known') {
    const card = newCard(new Date(now))
    await db.cards.put({
      wordId,
      status: 'learning',
      fsrs: card,
      due: now, // due immediately so user can review it right away
      firstLearnedAt: now,
      lastReviewedAt: now,
      correct: 0,
      wrong: 0,
      source: 'learn',
    })
  } else {
    await db.cards.put({
      ...existingCard,
      due: now,
      lastReviewedAt: now,
    })
  }
  return wordId
}
