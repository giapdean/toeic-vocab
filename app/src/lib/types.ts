// Core domain types shared across the app.

export type PlacementBand = 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6'
export type Band = PlacementBand | 'B7' | 'B8' | 'B9'

export interface Example {
  en: string
  vi: string
  target: string // exact substring of `en` where the word appears
}

export interface WordImage {
  url: string // display size (Pexels "medium" etc.)
  thumb?: string
  credit: string
  link?: string
}

export interface Word {
  id: string
  word: string
  rank: number
  band: Band
  pos: string
  ipa: string
  meaning_vi: string
  meaning_vi_extra?: string
  definition_en: string
  topic: string
  examples: Example[]
  collocations: string[]
  word_family: string[]
  image_query: string
  concreteness: 'concrete' | 'abstract'
  images: WordImage[]
  audio: { word_f?: string; word_m?: string; ex1?: string; ex2?: string }
}

export interface PoolWord {
  word: string
  pos: string
  meaning_vi: string
  band: Band
  id?: string // set when the word is from the learnable TSL deck
}

export type CardStatus = 'learning' | 'known' | 'suspended'

export interface CardRow {
  wordId: string
  status: CardStatus
  fsrs: unknown | null // serialized ts-fsrs Card (null for 'known' words)
  due: number // ms epoch, Infinity-like large number when not scheduled
  firstLearnedAt: number
  lastReviewedAt: number
  correct: number
  wrong: number
  source: 'placement' | 'learn' | 'skip'
}

export type Mode = 'learn' | 'srs' | 'range' | 'placement'

export type ExerciseType =
  | 'image-to-word'
  | 'audio-to-image'
  | 'audio-to-meaning'
  | 'cloze'
  | 'sentence-listen'
  | 'dictation'
  | 'word-to-image'
  | 'meaning-to-word'

export interface LogRow {
  id?: number
  wordId: string
  ts: number
  mode: Mode
  exercise: ExerciseType | 'intro'
  correct: boolean
  rating?: number
  ms?: number
}

export interface PlacementResult {
  ts: number
  bandRates: Record<PlacementBand, number>
  bandCounts: Record<PlacementBand, { correct: number; wrong: number; unknown: number; total: number }>
  vocabEstimate: number
  knownWordIds: string[]
}

export interface Goal {
  targetToeic: number
  examDate?: string // yyyy-mm-dd
  minutesPerDay: number
  createdAt: number
}

export interface Settings {
  voice: 'f' | 'm' | 'both'
  autoplay: boolean
  pexelsKey?: string
}
