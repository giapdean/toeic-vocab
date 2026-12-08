import { createEmptyCard, fsrs, Rating, type Card, type Grade } from 'ts-fsrs'

// Day-based scheduling (no intra-day learning steps): in-session repetition of wrong
// answers is handled by the session queue instead.
const scheduler = fsrs({ enable_fuzz: true, enable_short_term: false, request_retention: 0.9 })

export { Rating }

export function newCard(now: Date): Card {
  return createEmptyCard(now)
}

export function schedule(card: Card | null, grade: Grade, now: Date): Card {
  const base: Card = card ?? createEmptyCard(now)
  return scheduler.next(base, now, grade).card
}

/** Rating after the learn phase (intro + 3 exercises). */
export function gradeFromLearn(wrongCount: number): Grade {
  if (wrongCount === 0) return Rating.Good
  if (wrongCount === 1) return Rating.Hard
  return Rating.Again
}

/** Rating for a single review exercise. */
export function gradeFromReview(correct: boolean, ms: number, isTyping = false): Grade {
  if (!correct) return Rating.Again
  const slow = isTyping ? 20_000 : 10_000
  const fast = isTyping ? 6_000 : 2_500
  if (ms > slow) return Rating.Hard
  if (ms < fast) return Rating.Easy
  return Rating.Good
}

/** Revive Dates after IndexedDB/JSON roundtrip (backup import stores ISO strings). */
export function reviveCard(raw: unknown): Card | null {
  if (!raw) return null
  const c = { ...(raw as Record<string, unknown>) } as unknown as Card & Record<string, unknown>
  c.due = new Date(c.due as unknown as string)
  if (c.last_review) c.last_review = new Date(c.last_review as unknown as string)
  return c
}
