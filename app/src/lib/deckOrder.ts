import type { Band, PlacementBand, PlacementResult, Word } from './types'

export type LearnMode = 'auto' | 'B4' | 'B5' | 'B6' | 'B7' | 'B8' | 'B9' | 'hardest'

const LEARN_BANDS: Band[] = ['B4', 'B5', 'B6', 'B7', 'B8', 'B9']
const BAND_NUM: Record<string, number> = { B4: 4, B5: 5, B6: 6, B7: 7, B8: 8, B9: 9 }

function bandRate(placement: PlacementResult | null | undefined, b: Band): number {
  if (!placement) return 0
  return placement.bandRates?.[b as PlacementBand] ?? 0
}

/**
 * First band in B4..B7 (that still has unseen words) where placement mastery < 80%.
 * If all available bands have >=80%, returns the highest available band.
 */
export function recommendedBand(
  placement: PlacementResult | null | undefined,
  availableBands: Set<Band>,
): Band {
  const present = LEARN_BANDS.filter((b) => availableBands.has(b))
  if (present.length === 0) return 'B4'
  if (!placement) return present[0]
  return present.find((b) => bandRate(placement, b) < 0.8) ?? present[present.length - 1]
}

/**
 * Select and order unseen words according to the user's chosen LearnMode + placement test.
 */
export function selectUnseen(
  deck: Word[],
  cardSet: Set<string>,
  mode: LearnMode,
  placement?: PlacementResult | null,
  adaptiveBand?: Band | null,
): Word[] {
  const unseen = deck.filter((w) => !cardSet.has(w.id))
  if (mode === 'B4' || mode === 'B5' || mode === 'B6' || mode === 'B7' || mode === 'B8' || mode === 'B9') {
    const list = unseen.filter((w) => w.band === mode)
    if (bandRate(placement, mode) >= 0.6) {
      return [...list].sort((a, b) => b.rank - a.rank)
    }
    return list
  }
  if (mode === 'hardest') {
    return [...unseen].sort((a, b) => {
      const bd = (BAND_NUM[b.band] ?? 0) - (BAND_NUM[a.band] ?? 0)
      return bd !== 0 ? bd : b.rank - a.rank
    })
  }
  // 'auto': start from recommendedBand upward, then wrap to any earlier bands
  const avail = new Set(unseen.map((w) => w.band))
  const start = adaptiveBand && avail.has(adaptiveBand) ? adaptiveBand : recommendedBand(placement, avail)
  const startIdx = LEARN_BANDS.indexOf(start)
  const bandOrder = [...LEARN_BANDS.slice(startIdx), ...LEARN_BANDS.slice(0, startIdx)]
  const rankMap = new Map(bandOrder.map((b, i) => [b, i]))
  return [...unseen].sort((a, b) => {
    const bo = (rankMap.get(a.band) ?? 99) - (rankMap.get(b.band) ?? 99)
    if (bo !== 0) return bo
    // Inside a band where user already knows >=60%, surface harder (higher-rank) words first
    if (bandRate(placement, a.band) >= 0.6) return b.rank - a.rank
    return a.rank - b.rank
  })
}
