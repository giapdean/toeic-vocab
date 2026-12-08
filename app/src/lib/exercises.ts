import type { ExerciseType, Word } from './types'
import { shuffle, type Rng } from './placement'

export interface Option {
  key: string // word id (or text) used to check the answer
  label?: string // text shown
  image?: string // image url shown
}

export interface Exercise {
  type: ExerciseType
  word: Word
  prompt: string // instruction (Vietnamese)
  text?: string // text stimulus (word, meaning or sentence with blank)
  image?: string // image stimulus
  audio?: string // audio stimulus (relative file path)
  options?: Option[]
  answerKey: string // option key, or the expected typed text for dictation
}

export interface MediaCtx {
  imageOf: (w: Word) => string | undefined // honours user overrides
  audioOf: (w: Word, kind: 'word' | 'ex1' | 'ex2') => string | undefined
}

export const EXERCISE_LABEL: Record<ExerciseType, string> = {
  'image-to-word': 'Nhìn ảnh → chọn từ',
  'audio-to-image': 'Nghe → chọn ảnh',
  'audio-to-meaning': 'Nghe → chọn nghĩa',
  cloze: 'Điền từ vào câu',
  'sentence-listen': 'Nghe câu → chọn từ',
  dictation: 'Nghe → gõ từ',
  'word-to-image': 'Đọc từ → chọn ảnh',
  'meaning-to-word': 'Nghĩa → chọn từ',
}

const norm = (s: string) => s.trim().toLowerCase()

/** Choose `n` distractor words: same POS first, then same topic, distinct meaning & spelling. */
export function pickDistractorWords(target: Word, deck: Word[], n: number, rng: Rng, needImage?: MediaCtx): Word[] {
  const ok = (w: Word) =>
    w.id !== target.id &&
    norm(w.word) !== norm(target.word) &&
    norm(w.meaning_vi) !== norm(target.meaning_vi) &&
    (!needImage || !!needImage.imageOf(w))
  const tiers = [
    deck.filter((w) => ok(w) && w.pos === target.pos && w.topic === target.topic),
    deck.filter((w) => ok(w) && w.pos === target.pos && w.topic !== target.topic),
    deck.filter((w) => ok(w) && w.pos !== target.pos),
  ]
  const out: Word[] = []
  const seenMeaning = new Set<string>([norm(target.meaning_vi)])
  const seenImg = new Set<string>()
  const timg = needImage?.imageOf(target)
  if (timg) seenImg.add(timg)
  for (const tier of tiers) {
    for (const w of shuffle(tier, rng)) {
      if (out.length >= n) return out
      if (seenMeaning.has(norm(w.meaning_vi))) continue
      if (needImage) {
        const img = needImage.imageOf(w)!
        if (seenImg.has(img)) continue
        seenImg.add(img)
      }
      seenMeaning.add(norm(w.meaning_vi))
      out.push(w)
    }
  }
  return out
}

/** Apply the inflection seen in `target` (relative to `base`) to another word, roughly. */
export function inflectLike(base: string, target: string, other: string): string {
  const b = base.toLowerCase()
  const t = target.toLowerCase()
  if (t === b || other.includes(' ')) return other
  let suffix = ''
  if (t.startsWith(b)) suffix = t.slice(b.length)
  else if (b.endsWith('e') && t.startsWith(b.slice(0, -1))) suffix = t.slice(b.length - 1) // make -> making
  else if (b.endsWith('y') && t.startsWith(b.slice(0, -1))) suffix = t.slice(b.length - 1) // apply -> applies
  if (!suffix || suffix.length > 4) return other
  const o = other
  if (suffix === 'ing' || suffix === 'ed' || suffix === 'er' || suffix === 'est') {
    if (o.endsWith('e')) return o.slice(0, -1) + suffix
    return o + suffix
  }
  if (suffix === 'd') return o.endsWith('e') ? o + 'd' : o + 'ed'
  if (suffix === 's' || suffix === 'es' || suffix === 'ies') {
    if (/[^aeiou]y$/.test(o)) return o.slice(0, -1) + 'ies'
    if (/(s|x|z|ch|sh)$/.test(o)) return o + 'es'
    return o + 's'
  }
  if (suffix === 'ied') return /[^aeiou]y$/.test(o) ? o.slice(0, -1) + 'ied' : o + 'ed'
  return o + suffix
}

function capitalizeLike(sample: string, s: string): string {
  return sample[0] && sample[0] === sample[0].toUpperCase() && sample[0] !== sample[0].toLowerCase()
    ? s[0].toUpperCase() + s.slice(1)
    : s
}

export function available(type: ExerciseType, w: Word, deck: Word[], media: MediaCtx): boolean {
  const hasImg = !!media.imageOf(w)
  const hasAudio = !!media.audioOf(w, 'word')
  const imgDeckOk = deck.filter((d) => d.id !== w.id && media.imageOf(d)).length >= 3
  switch (type) {
    case 'image-to-word':
      return hasImg
    case 'audio-to-image':
      return hasAudio && hasImg && imgDeckOk
    case 'word-to-image':
      return hasImg && imgDeckOk
    case 'audio-to-meaning':
    case 'dictation':
      return hasAudio
    case 'sentence-listen':
      return !!media.audioOf(w, 'ex1') || !!media.audioOf(w, 'ex2')
    case 'cloze':
      return w.examples.some((e) => e.target && e.en.includes(e.target))
    case 'meaning-to-word':
      return true
  }
}

export function makeExercise(type: ExerciseType, w: Word, deck: Word[], media: MediaCtx, rng: Rng = Math.random): Exercise {
  const wordOpts = (ds: Word[]) => shuffle([w, ...ds], rng).map((d) => ({ key: d.id, label: d.word }))
  switch (type) {
    case 'image-to-word':
      return {
        type, word: w, prompt: 'Ảnh này minh hoạ từ nào?', image: media.imageOf(w),
        options: wordOpts(pickDistractorWords(w, deck, 3, rng)), answerKey: w.id,
      }
    case 'audio-to-image':
    case 'word-to-image': {
      const ds = pickDistractorWords(w, deck, 3, rng, media)
      return {
        type, word: w,
        prompt: type === 'audio-to-image' ? 'Nghe và chọn ảnh đúng' : 'Chọn ảnh đúng với từ',
        text: type === 'word-to-image' ? w.word : undefined,
        audio: type === 'audio-to-image' ? media.audioOf(w, 'word') : undefined,
        options: shuffle([w, ...ds], rng).map((d) => ({ key: d.id, image: media.imageOf(d) })),
        answerKey: w.id,
      }
    }
    case 'audio-to-meaning':
      return {
        type, word: w, prompt: 'Nghe và chọn nghĩa đúng', audio: media.audioOf(w, 'word'),
        options: shuffle([w, ...pickDistractorWords(w, deck, 3, rng)], rng).map((d) => ({ key: d.id, label: d.meaning_vi })),
        answerKey: w.id,
      }
    case 'meaning-to-word':
      return {
        type, word: w, prompt: 'Từ nào có nghĩa này?', text: w.meaning_vi,
        options: wordOpts(pickDistractorWords(w, deck, 3, rng)), answerKey: w.id,
      }
    case 'dictation':
      return { type, word: w, prompt: 'Nghe và gõ lại từ', audio: media.audioOf(w, 'word'), answerKey: w.word }
    case 'sentence-listen': {
      const idx = media.audioOf(w, 'ex1') ? 0 : 1
      return {
        type, word: w, prompt: 'Nghe câu và chọn từ xuất hiện trong câu',
        audio: media.audioOf(w, idx === 0 ? 'ex1' : 'ex2'),
        options: wordOpts(pickDistractorWords(w, deck, 3, rng)), answerKey: w.id,
      }
    }
    case 'cloze': {
      const ex = shuffle(w.examples.filter((e) => e.target && e.en.includes(e.target)), rng)[0]
      const ds = pickDistractorWords(w, deck, 3, rng)
      const options = shuffle(
        [
          { key: w.id, label: ex.target },
          ...ds.map((d) => ({ key: d.id, label: capitalizeLike(ex.target, inflectLike(w.word, ex.target, d.word)) })),
        ],
        rng,
      )
      return {
        type, word: w, prompt: 'Chọn từ phù hợp điền vào chỗ trống',
        text: ex.en.replace(ex.target, '_____'), options, answerKey: w.id,
      }
    }
  }
}

export function checkAnswer(ex: Exercise, given: string): boolean {
  if (ex.type === 'dictation') {
    const clean = (s: string) => norm(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '')
    return clean(given) === clean(ex.answerKey)
  }
  return given === ex.answerKey
}

const IMAGE_TYPES: ExerciseType[] = ['image-to-word', 'word-to-image']
const AUDIO_TYPES: ExerciseType[] = ['audio-to-image', 'audio-to-meaning', 'dictation']
const CONTEXT_TYPES: ExerciseType[] = ['cloze', 'sentence-listen']

/** Learn phase: one image-, one audio- and one context-based exercise (with fallbacks). */
export function learnSet(w: Word, deck: Word[], media: MediaCtx, rng: Rng = Math.random): Exercise[] {
  const pick = (types: ExerciseType[]) => shuffle(types, rng).find((t) => available(t, w, deck, media))
  const chosen = [pick(IMAGE_TYPES), pick(AUDIO_TYPES), pick(CONTEXT_TYPES)].map((t) => t ?? 'meaning-to-word')
  return chosen.map((t) => makeExercise(t, w, deck, media, rng))
}

/** Review: one random exercise among those available. */
export function reviewExercise(w: Word, deck: Word[], media: MediaCtx, rng: Rng = Math.random): Exercise {
  const all: ExerciseType[] = [...IMAGE_TYPES, ...AUDIO_TYPES, ...CONTEXT_TYPES, 'meaning-to-word']
  const t = shuffle(all, rng).find((x) => available(x, w, deck, media)) ?? 'meaning-to-word'
  return makeExercise(t, w, deck, media, rng)
}
