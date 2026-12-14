import type { Band, LogRow, PlacementResult, Word } from './types'

export const LEARNING_BANDS: Band[] = ['B4', 'B5', 'B6', 'B7', 'B8', 'B9']
export const MIN_EVIDENCE_WORDS = 8
export const EVIDENCE_DAYS = 30
export interface LearningRecommendation {
  band: Band | null
  evidenceBand: Band
  distinctWords: number
  accuracy: number | null
  explanation: string
}

/** Pure recommendation only: never changes placement, cards, or FSRS. */
export function learningRecommendation(
  placement: PlacementResult | null | undefined,
  available: Set<Band>,
  deck: Word[],
  logs: LogRow[],
  now = Date.now(),
): LearningRecommendation {
  const base = LEARNING_BANDS.find((band) => (placement?.bandRates[band] ?? 0) < 0.8) ?? 'B9'
  let index = LEARNING_BANDS.indexOf(base)
  const wordBands = new Map(deck.map((word) => [word.id, word.band]))
  const cutoff = Math.max(now - EVIDENCE_DAYS * 86400000, placement?.ts ?? 0)
  // One conservative outcome per word/day: repeating an easy exercise cannot inflate mastery.
  const days = new Map<string, { wordId: string; band: Band; ts: number; correct: boolean }>()
  for (const log of logs) {
    const band = wordBands.get(log.wordId)
    if (!band || log.ts < cutoff || log.ts > now || !['learn', 'srs'].includes(log.mode) || log.exercise === 'intro') continue
    const key = `${log.wordId}:${Math.floor(log.ts / 86400000)}`
    const prior = days.get(key)
    days.set(key, { wordId: log.wordId, band, ts: Math.max(prior?.ts ?? 0, log.ts), correct: log.correct && (prior?.correct ?? true) })
  }
  const sample = new Map<string, boolean>()
  let lastDecision: { band: Band; count: number; rate: number; movement: number } | null = null
  for (const result of [...days.values()].sort((a, b) => a.ts - b.ts || a.wordId.localeCompare(b.wordId))) {
    if (result.band !== LEARNING_BANDS[index]) continue
    sample.set(result.wordId, result.correct)
    if (sample.size < MIN_EVIDENCE_WORDS) continue
    const rate = [...sample.values()].filter(Boolean).length / sample.size
    const movement = rate >= 0.85 ? 1 : rate < 0.6 ? -1 : 0
    lastDecision = { band: LEARNING_BANDS[index], count: sample.size, rate, movement }
    index = Math.max(0, Math.min(LEARNING_BANDS.length - 1, index + movement))
    // A new decision needs a fresh window, never the same evidence twice.
    sample.clear()
  }
  const target = LEARNING_BANDS[index]
  const present = LEARNING_BANDS.filter((band) => available.has(band))
  const band = available.has(target) ? target : (present.find((b) => LEARNING_BANDS.indexOf(b) > index) ?? present.at(-1) ?? null)
  const explanation = lastDecision
    ? `${lastDecision.count} từ khác nhau ở ${lastDecision.band}: ${Math.round(lastDecision.rate * 100)}% đúng trong cửa sổ học/ôn gần đây. ${lastDecision.movement > 0 ? 'Đề xuất tăng tối đa 1 band mỗi cửa sổ.' : lastDecision.movement < 0 ? 'Đề xuất giảm tối đa 1 band để củng cố.' : 'Giữ mức hiện tại.'}`
    : `${placement ? 'Mốc khởi đầu từ bài test' : 'Chưa có bài test, bắt đầu từ B4'}. Có ${sample.size}/${MIN_EVIDENCE_WORDS} từ khác nhau ở ${target}; chưa đủ bằng chứng để đổi mức.`
  return {
    band,
    evidenceBand: target,
    distinctWords: lastDecision?.count ?? sample.size,
    accuracy: lastDecision?.rate ?? (sample.size ? [...sample.values()].filter(Boolean).length / sample.size : null),
    explanation: `${explanation} Chỉ tính ${EVIDENCE_DAYS} ngày gần nhất, không tính bỏ qua/đánh dấu đã biết.${band && band !== target ? ` ${target} hết từ mới; tạm chọn ${band}.` : ''}${band ? '' : ' Đã hết từ mới.'}`,
  }
}
