import { toeicToVocab, toeicRange } from './mapping'

export const MIN_PER_NEW_WORD = 1.5 // intro + 3 exercises
export const MIN_PER_REVIEW = 0.3
export const REVIEWS_PER_NEW = 4 // steady-state FSRS review load per daily new word
export const MIN_PER_NEW_TOTAL = MIN_PER_NEW_WORD + MIN_PER_REVIEW * REVIEWS_PER_NEW // 2.7
export const REVIEW_ONLY_TAIL = 0.15 // last 15% of the period is review-only
export const MAX_NEW_PER_DAY = 50
const DAY = 86_400_000

export interface RoadmapInput {
  currentVocab: number
  targetToeic: number
  minutesPerDay: number
  examDate?: string // yyyy-mm-dd (local)
  availableWords: number // learnable words not yet known/learned in the app deck
  today?: Date
}

export interface Roadmap {
  targetVocab: number
  targetRange: { min: number; max: number; estimate: number }
  currentRange: { min: number; max: number; estimate: number }
  gap: number // vocab still needed (>= 0)
  wordsToLearn: number // min(gap, availableWords)
  deckShortfall: number // gap that the current deck cannot cover
  daysLeft: number | null
  studyDays: number | null
  newPerDay: number
  estMinutesPerDay: number
  feasible: boolean
  maxNewByTime: number
  finishDate: string // yyyy-mm-dd when the words would be done at newPerDay
  suggestion?: string
}

export function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function toYmd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d)
  r.setDate(r.getDate() + n)
  return r
}

export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY)
}

export function computeRoadmap(input: RoadmapInput): Roadmap {
  const today = startOfDay(input.today ?? new Date())
  const targetVocab = toeicToVocab(input.targetToeic)
  const gap = Math.max(0, targetVocab - Math.round(input.currentVocab))
  const wordsToLearn = Math.min(gap, Math.max(0, input.availableWords))
  const deckShortfall = gap - wordsToLearn
  const maxNewByTime = Math.max(1, Math.min(MAX_NEW_PER_DAY, Math.floor(input.minutesPerDay / MIN_PER_NEW_TOTAL)))

  let daysLeft: number | null = null
  let studyDays: number | null = null
  let newPerDay: number
  if (input.examDate) {
    daysLeft = daysBetween(today, parseLocalDate(input.examDate))
    studyDays = Math.max(1, Math.floor(Math.max(0, daysLeft) * (1 - REVIEW_ONLY_TAIL)))
    newPerDay = wordsToLearn === 0 ? 0 : Math.ceil(wordsToLearn / studyDays)
  } else {
    newPerDay = wordsToLearn === 0 ? 0 : Math.min(maxNewByTime, wordsToLearn)
  }
  const estMinutesPerDay = Math.round(newPerDay * MIN_PER_NEW_TOTAL)
  const feasible =
    (daysLeft === null || daysLeft > 0 || wordsToLearn === 0) &&
    newPerDay <= maxNewByTime &&
    newPerDay <= MAX_NEW_PER_DAY
  const pace = Math.max(1, Math.min(newPerDay || maxNewByTime, maxNewByTime))
  const finishDate = toYmd(addDays(today, Math.ceil(wordsToLearn / pace)))

  let suggestion: string | undefined
  if (!feasible && wordsToLearn > 0) {
    const needDays = Math.ceil(Math.ceil(wordsToLearn / maxNewByTime) / (1 - REVIEW_ONLY_TAIL))
    const needMinutes = Math.ceil(newPerDay * MIN_PER_NEW_TOTAL)
    const reachable = studyDays !== null ? Math.round(input.currentVocab + maxNewByTime * studyDays) : null
    suggestion =
      `Với ${input.minutesPerDay} phút/ngày bạn học được tối đa ~${maxNewByTime} từ mới/ngày. ` +
      `Hãy tăng lên ~${needMinutes} phút/ngày, hoặc lùi ngày thi tới ${toYmd(addDays(today, needDays))}` +
      (reachable !== null ? `, hoặc chấp nhận mục tiêu ~${toeicRange(reachable).estimate} điểm.` : '.')
  }

  return {
    targetVocab,
    targetRange: toeicRange(targetVocab),
    currentRange: toeicRange(input.currentVocab),
    gap,
    wordsToLearn,
    deckShortfall,
    daysLeft,
    studyDays,
    newPerDay,
    estMinutesPerDay,
    feasible,
    maxNewByTime,
    finishDate,
    suggestion,
  }
}
