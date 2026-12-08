import type { Band, PlacementBand } from './types'

/**
 * Vocab size -> TOEIC mapping (heuristic, editable).
 * Based on Chujo & Oghigian (2009): ~3,000 word families (~4,000 words) for 95% coverage of
 * TOEIC texts; 800+ needs ~98% coverage. Vocab is measured on NGSL (2,809) + TSL (1,233).
 * Piecewise-linear points [vocab, toeic].
 */
export const MAPPING_POINTS: [number, number][] = [
  [0, 10],
  [1500, 300],
  [2500, 500],
  [3500, 650],
  [4500, 780],
  [5500, 860],
  [6500, 930],
  [7500, 990],
]

/** Brackets shown to the user as "có khả năng đạt" ranges. */
export const BRACKETS: { vocabMin: number; vocabMax: number; toeicMin: number; toeicMax: number }[] = [
  { vocabMin: 0, vocabMax: 1500, toeicMin: 10, toeicMax: 300 },
  { vocabMin: 1500, vocabMax: 2500, toeicMin: 300, toeicMax: 500 },
  { vocabMin: 2500, vocabMax: 3500, toeicMin: 500, toeicMax: 650 },
  { vocabMin: 3500, vocabMax: 4500, toeicMin: 650, toeicMax: 780 },
  { vocabMin: 4500, vocabMax: 5500, toeicMin: 780, toeicMax: 860 },
  { vocabMin: 5500, vocabMax: 6500, toeicMin: 860, toeicMax: 930 },
  { vocabMin: 6500, vocabMax: 7500, toeicMin: 930, toeicMax: 990 },
]

export const BAND_SIZES: Record<PlacementBand, number> = {
  B1: 1000,
  B2: 1000,
  B3: 809,
  B4: 411,
  B5: 411,
  B6: 411,
  B7: 1172,
  B8: 800,
  B9: 1500,
}
export const MAX_VOCAB = Object.values(BAND_SIZES).reduce((a, b) => a + b, 0)

export const BAND_LABELS: Record<Band, string> = {
  B1: 'Cơ bản 1–1000',
  B2: 'Thông dụng 1001–2000',
  B3: 'Thông dụng 2001–2800',
  B4: 'TOEIC cốt lõi',
  B5: 'TOEIC trung cấp',
  B6: 'TOEIC nâng cao',
  B7: 'TOEIC 800+ · Kinh doanh nâng cao',
  B8: 'Học thuật · Part 7 (850–950)',
  B9: 'Chuyên sâu 900–990 · C1 & Phrasal',
}

function interp(x: number, pts: [number, number][]): number {
  if (x <= pts[0][0]) return pts[0][1]
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
  }
  return pts[pts.length - 1][1]
}

const round5 = (n: number) => Math.round(n / 5) * 5

/** Point estimate of TOEIC score for a vocab size. */
export function vocabToToeic(vocab: number): number {
  return Math.min(990, Math.max(10, round5(interp(vocab, MAPPING_POINTS))))
}

/** Vocab size needed to likely reach a TOEIC score. */
export function toeicToVocab(score: number): number {
  const inv = MAPPING_POINTS.map(([v, t]) => [t, v] as [number, number])
  return Math.round(interp(Math.min(990, Math.max(10, score)), inv))
}

/** "Có khả năng đạt" range around the estimate (bracket of the table). */
export function toeicRange(vocab: number): { min: number; max: number; estimate: number } {
  const b = BRACKETS.find((x) => vocab < x.vocabMax) ?? BRACKETS[BRACKETS.length - 1]
  return { min: b.toeicMin, max: b.toeicMax, estimate: vocabToToeic(vocab) }
}
