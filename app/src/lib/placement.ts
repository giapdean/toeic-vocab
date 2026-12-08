import type { PlacementBand, PlacementResult, PoolWord } from './types'
import { BAND_SIZES } from './mapping'

export const BANDS: PlacementBand[] = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9']
export const QUESTIONS_PER_BAND: Record<PlacementBand, number> = {
  B1: 6,
  B2: 6,
  B3: 6,
  B4: 6,
  B5: 6,
  B6: 6,
  B7: 6,
  B8: 6,
  B9: 6,
}

export interface PlacementQuestion {
  word: PoolWord
  options: string[] // Vietnamese meanings, shuffled
  answer: number // index into options
}

export type PlacementAnswer = 'correct' | 'wrong' | 'unknown'

export type Rng = () => number

export function shuffle<T>(arr: T[], rng: Rng = Math.random): T[] {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const norm = (s: string) => s.trim().toLowerCase()

/** Pick `n` distractor meanings, preferring the same part of speech, all distinct from the answer. */
export function pickDistractors(target: PoolWord, pool: PoolWord[], n: number, rng: Rng = Math.random): string[] {
  const used = new Set([norm(target.meaning_vi)])
  const out: string[] = []
  const samePos = shuffle(pool.filter((p) => p.pos === target.pos && p.word !== target.word), rng)
  const other = shuffle(pool.filter((p) => p.pos !== target.pos && p.word !== target.word), rng)
  for (const p of [...samePos, ...other]) {
    if (out.length >= n) break
    const m = norm(p.meaning_vi)
    if (!m || used.has(m)) continue
    used.add(m)
    out.push(p.meaning_vi)
  }
  return out
}

export function buildPlacementTest(pool: PoolWord[], rng: Rng = Math.random): PlacementQuestion[] {
  const qs: PlacementQuestion[] = []
  for (const band of BANDS) {
    const bandPool = pool.filter((p) => p.band === band && p.meaning_vi)
    const picked = shuffle(bandPool, rng).slice(0, QUESTIONS_PER_BAND[band])
    for (const w of picked) {
      const distractors = pickDistractors(w, bandPool.length >= 8 ? bandPool : pool, 3, rng)
      const options = shuffle([w.meaning_vi, ...distractors], rng)
      qs.push({ word: w, options, answer: options.indexOf(w.meaning_vi) })
    }
  }
  return qs // ordered easy -> hard (by band)
}

/** Guess-corrected known rate: (correct - wrong/3) / total, clamped to [0, 1]. */
export function knownRate(correct: number, wrong: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(1, Math.max(0, (correct - wrong / 3) / total))
}

/**
 * Decide after stage 1 (B1-B6, 36 questions) whether to unlock stage 2 (B7-B9).
 * Unlocks if foundational B1-B4 raw accuracy >= 45% OR at least 2 correct in B5-B6.
 */
export function shouldUnlockAdvanced(
  answeredQuestions: PlacementQuestion[],
  answers: PlacementAnswer[],
): boolean {
  let b14Total = 0
  let b14Correct = 0
  let b56Correct = 0
  answeredQuestions.forEach((q, i) => {
    const a = answers[i] ?? 'unknown'
    if (q.word.band === 'B1' || q.word.band === 'B2' || q.word.band === 'B3' || q.word.band === 'B4') {
      b14Total++
      if (a === 'correct') b14Correct++
    } else if (q.word.band === 'B5' || q.word.band === 'B6') {
      if (a === 'correct') b56Correct++
    }
  })
  return (b14Total > 0 && b14Correct / b14Total >= 0.45) || b56Correct >= 2
}

export function scorePlacement(questions: PlacementQuestion[], answers: PlacementAnswer[], now = Date.now()): PlacementResult {
  const bandCounts = Object.fromEntries(
    BANDS.map((b) => [b, { correct: 0, wrong: 0, unknown: 0, total: 0 }]),
  ) as PlacementResult['bandCounts']
  const knownWordIds: string[] = []
  questions.forEach((q, i) => {
    const a = answers[i] ?? 'unknown'
    const c = bandCounts[q.word.band as PlacementBand]
    if (c) {
      c.total++
      c[a]++
    }
    if (a === 'correct' && q.word.id) knownWordIds.push(q.word.id)
  })
  const bandRates = {} as Record<PlacementBand, number>
  let vocab = 0
  for (const b of BANDS) {
    const c = bandCounts[b]
    // A band with no questions (missing pool data) counts as 0 – conservative estimate
    bandRates[b] = c.total ? knownRate(c.correct, c.wrong, c.total) : 0
    vocab += BAND_SIZES[b] * bandRates[b]
  }
  return { ts: now, bandRates, bandCounts, vocabEstimate: Math.round(vocab), knownWordIds }
}
