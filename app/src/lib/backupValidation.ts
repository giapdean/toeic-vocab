import type { BackupPayload } from './db'

type Obj = Record<string, unknown>
const bands = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9']
function invalid(path: string): never { throw new Error(`File sao lưu không hợp lệ: ${path}`) }
function object(value: unknown, path: string): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date) invalid(path)
  return value as Obj
}
function array(value: unknown, path: string): unknown[] { if (!Array.isArray(value)) invalid(path); return value }
function text(value: unknown, path: string, nonempty = false): void {
  if (typeof value !== 'string' || (nonempty && !value.trim())) invalid(path)
}
function number(value: unknown, path: string, min = -Infinity, max = Infinity): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid(path)
}
function count(value: unknown, path: string): void { number(value, path, 0); if (!Number.isSafeInteger(value)) invalid(path) }
function boolean(value: unknown, path: string): void { if (typeof value !== 'boolean') invalid(path) }
function choice(value: unknown, values: readonly unknown[], path: string): void { if (!values.includes(value)) invalid(path) }
function date(value: unknown, path: string): void {
  if (!(value instanceof Date) && typeof value !== 'string') invalid(path)
  if (!Number.isFinite(new Date(value as string).getTime())) invalid(path)
}
function strings(value: unknown, path: string): void { array(value, path).forEach((x, i) => text(x, `${path}[${i}]`)) }
function optionalText(row: Obj, keys: string[], path: string): void {
  for (const key of keys) if (row[key] !== undefined) text(row[key], `${path}.${key}`)
}
// Reject non-data values, cycles, invalid dates and nonfinite numbers even in additive metadata.
function safeData(value: unknown, path: string, ancestors = new Set<object>(), depth = 0): void {
  if (depth > 100) invalid(`${path}: quá nhiều cấp dữ liệu`)
  if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') { number(value, path); return }
  if (value instanceof Date) { date(value, path); return }
  if (typeof value !== 'object' || ancestors.has(value)) invalid(path)
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) invalid(path)
  ancestors.add(value)
  for (const [key, child] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') invalid(`${path}.${key}`)
    safeData(child, `${path}.${key}`, ancestors, depth + 1)
  }
  ancestors.delete(value)
}
function uniqueRows(rows: unknown[], key: string, path: string, optional = false): void {
  const seen = new Set<unknown>()
  rows.forEach((value, i) => {
    const row = object(value, `${path}[${i}]`)
    if (optional && row[key] === undefined) return
    if (seen.has(row[key])) invalid(`${path}: trùng ${key}`)
    seen.add(row[key])
  })
}
function fsrs(value: unknown, path: string): void {
  if (value === null) return
  const row = object(value, path)
  date(row.due, `${path}.due`)
  for (const key of ['stability', 'difficulty', 'elapsed_days', 'scheduled_days']) number(row[key], `${path}.${key}`, 0)
  for (const key of ['reps', 'lapses']) count(row[key], `${path}.${key}`)
  // Older ts-fsrs versions did not store learning_steps.
  if (row.learning_steps !== undefined) count(row.learning_steps, `${path}.learning_steps`)
  choice(row.state, [0, 1, 2, 3], `${path}.state`)
  if (row.last_review !== undefined && row.last_review !== null) date(row.last_review, `${path}.last_review`)
}
function validateKv(value: unknown, path: string): void {
  const row = object(value, path)
  text(row.key, `${path}.key`, true)
  if (!Object.hasOwn(row, 'value') || row.value === undefined) invalid(`${path}.value`)
  if (row.key === 'settings') {
    const s = object(row.value, `${path}.value`)
    choice(s.voice, ['f', 'm', 'both'], `${path}.voice`)
    boolean(s.autoplay, `${path}.autoplay`)
    optionalText(s, ['pexelsKey'], path)
  } else if (row.key === 'goal' && row.value !== null) {
    const g = object(row.value, `${path}.value`)
    number(g.targetToeic, `${path}.targetToeic`, 0, 990)
    number(g.minutesPerDay, `${path}.minutesPerDay`, 0)
    number(g.createdAt, `${path}.createdAt`)
    if (g.examDate !== undefined) {
      text(g.examDate, `${path}.examDate`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(g.examDate as string)) invalid(`${path}.examDate`)
      date(g.examDate, `${path}.examDate`)
      if (new Date(g.examDate as string).toISOString().slice(0, 10) !== g.examDate) invalid(`${path}.examDate`)
    }
  } else if (row.key === 'placement' && row.value !== null) {
    const p = object(row.value, `${path}.value`)
    number(p.ts, `${path}.ts`)
    number(p.vocabEstimate, `${path}.vocabEstimate`, 0)
    strings(p.knownWordIds, `${path}.knownWordIds`)
    const rates = object(p.bandRates, `${path}.bandRates`)
    const counts = object(p.bandCounts, `${path}.bandCounts`)
    // v1 files from earlier decks may contain only B1–B6/B7. Preserve their
    // results and fill new bands with unanswered zeroes, never infer known words.
    if (!bands.some((band) => Object.hasOwn(rates, band) && Object.hasOwn(counts, band))) invalid(`${path}.bandRates`)
    for (const band of bands) {
      const hasRate = Object.hasOwn(rates, band), hasCount = Object.hasOwn(counts, band)
      if (hasRate !== hasCount) invalid(`${path}.${band}: thiếu cặp tỷ lệ/số câu`)
      if (!hasRate) {
        rates[band] = 0
        counts[band] = { correct: 0, wrong: 0, unknown: 0, total: 0 }
      }
      number(rates[band], `${path}.bandRates.${band}`, 0, 1)
      const c = object(counts[band], `${path}.bandCounts.${band}`)
      for (const key of ['correct', 'wrong', 'unknown', 'total']) count(c[key], `${path}.${band}.${key}`)
      if ((c.correct as number) + (c.wrong as number) + (c.unknown as number) !== c.total) invalid(`${path}.${band}.total`)
    }
  }
}
function word(value: unknown, path: string): void {
  const w = object(value, path)
  for (const key of ['id', 'word']) text(w[key], `${path}.${key}`, true)
  for (const key of ['pos', 'ipa', 'meaning_vi', 'definition_en', 'topic', 'image_query']) text(w[key], `${path}.${key}`)
  optionalText(w, ['meaning_vi_extra'], path)
  number(w.rank, `${path}.rank`, 0)
  choice(w.band, bands, `${path}.band`)
  choice(w.concreteness, ['concrete', 'abstract'], `${path}.concreteness`)
  strings(w.collocations, `${path}.collocations`)
  strings(w.word_family, `${path}.word_family`)
  array(w.examples, `${path}.examples`).forEach((v, i) => {
    const e = object(v, `${path}.examples[${i}]`)
    for (const key of ['en', 'vi', 'target']) text(e[key], `${path}.examples[${i}].${key}`)
  })
  array(w.images, `${path}.images`).forEach((v, i) => {
    const image = object(v, `${path}.images[${i}]`)
    for (const key of ['url', 'credit']) text(image[key], `${path}.images[${i}].${key}`)
    optionalText(image, ['thumb', 'link'], `${path}.images[${i}]`)
  })
  optionalText(object(w.audio, `${path}.audio`), ['word_f', 'word_m', 'ex1', 'ex2'], `${path}.audio`)
}

/** Validate and detach the entire payload before any IndexedDB mutation. */
export function validateBackup(input: unknown): BackupPayload {
  safeData(input, 'backup')
  const data = object(structuredClone(input), 'backup')
  if (data.version !== 1) invalid('version')
  date(data.exportedAt, 'exportedAt')
  const cards = array(data.cards, 'cards')
  const logs = array(data.logs, 'logs')
  const kv = array(data.kv, 'kv')
  const overrides = array(data.overrides, 'overrides')
  const customWords = data.customWords === undefined ? [] : array(data.customWords, 'customWords')
  for (const [rows, key, name] of [[cards, 'wordId', 'cards'], [kv, 'key', 'kv'], [overrides, 'wordId', 'overrides'], [customWords, 'id', 'customWords']] as const) uniqueRows(rows, key, name)
  uniqueRows(logs, 'id', 'logs', true)
  cards.forEach((value, i) => {
    const path = `cards[${i}]`, c = object(value, path)
    text(c.wordId, `${path}.wordId`, true)
    choice(c.status, ['learning', 'known', 'suspended'], `${path}.status`)
    choice(c.source, ['placement', 'learn', 'skip'], `${path}.source`)
    for (const key of ['due', 'firstLearnedAt', 'lastReviewedAt']) number(c[key], `${path}.${key}`)
    for (const key of ['correct', 'wrong']) count(c[key], `${path}.${key}`)
    fsrs(c.fsrs, `${path}.fsrs`)
  })
  logs.forEach((value, i) => {
    const path = `logs[${i}]`, l = object(value, path)
    if (l.id !== undefined) { count(l.id, `${path}.id`); if (l.id === 0) invalid(`${path}.id`) }
    text(l.wordId, `${path}.wordId`, true)
    number(l.ts, `${path}.ts`)
    choice(l.mode, ['learn', 'srs', 'range', 'placement'], `${path}.mode`)
    choice(l.exercise, ['image-to-word', 'audio-to-image', 'audio-to-meaning', 'cloze', 'sentence-listen', 'dictation', 'word-to-image', 'meaning-to-word', 'intro'], `${path}.exercise`)
    boolean(l.correct, `${path}.correct`)
    if (l.rating !== undefined) number(l.rating, `${path}.rating`, 1, 4)
    if (l.ms !== undefined) number(l.ms, `${path}.ms`, 0)
  })
  kv.forEach((value, i) => validateKv(value, `kv[${i}]`))
  overrides.forEach((value, i) => {
    const o = object(value, `overrides[${i}]`)
    text(o.wordId, `overrides[${i}].wordId`, true)
    optionalText(o, ['imageUrl', 'meaning_vi', 'note'], `overrides[${i}]`)
  })
  customWords.forEach((value, i) => word(value, `customWords[${i}]`))
  return { ...data, customWords } as unknown as BackupPayload
}
