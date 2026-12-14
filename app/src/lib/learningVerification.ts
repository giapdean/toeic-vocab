import type { Word } from './types'

/** Deterministic options keep answer positions stable across saving/error rerenders. */
export function knownMeaningOptions(word: Word, deck: Word[]): { id: string; meaning: string }[] {
  const seed = [...word.id].reduce((sum, letter) => (Math.imul(sum, 31) + letter.charCodeAt(0)) >>> 0, 7)
  const choices: { id: string; meaning: string }[] = []
  const seen = new Set([word.meaning_vi.trim().toLocaleLowerCase()])
  for (let i = 0; i < deck.length && choices.length < 3; i++) {
    const candidate = deck[(seed + i) % deck.length]
    const meaning = candidate.meaning_vi.trim().toLocaleLowerCase()
    if (candidate.id === word.id || !meaning || seen.has(meaning)) continue
    seen.add(meaning)
    choices.push({ id: candidate.id, meaning: candidate.meaning_vi })
  }
  if (choices.length < 3) return [] // Insufficient distractors: learn normally, no trivial "verification".
  choices.splice(seed % 4, 0, { id: word.id, meaning: word.meaning_vi })
  return choices
}
