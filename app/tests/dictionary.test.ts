import { describe, it, expect } from 'vitest'
import { candidateLemmas, extractSentence, findLocalWord, normalizeToken } from '../src/lib/dictionary'
import type { Word } from '../src/lib/types'

const sample: Word[] = [
  {
    id: 'tsl-comply',
    word: 'comply',
    rank: 1,
    band: 'B4',
    pos: 'verb',
    ipa: '/kəmˈplaɪ/',
    meaning_vi: 'tuân thủ',
    definition_en: 'to obey a rule',
    topic: 'Office',
    examples: [{ en: 'We comply with rules.', vi: 'Chúng tôi tuân thủ.', target: 'comply' }],
    collocations: [],
    word_family: ['compliance (n)'],
    image_query: 'comply',
    concreteness: 'abstract',
    images: [],
    audio: {},
  },
]

describe('dictionary', () => {
  it('normalizes tokens and generates base lemmas', () => {
    expect(normalizeToken('"Complies,"')).toBe('complies')
    expect(candidateLemmas('complies')).toContain('comply')
    expect(candidateLemmas('revising')).toContain('revise')
    expect(candidateLemmas('abides by')).toContain('abide by')
    expect(findLocalWord('complied', sample)?.id).toBe('tsl-comply')
  })

  it('extracts surrounding sentence cleanly', () => {
    const txt = 'First sentence. Employees must comply with safety rules! Last sentence.'
    const idx = txt.indexOf('comply')
    expect(extractSentence(txt, idx)).toBe('Employees must comply with safety rules!')
  })
})
