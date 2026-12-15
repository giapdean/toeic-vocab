import { afterEach, describe, it, expect, vi } from 'vitest'
import { candidateLemmas, extractSentence, findLocalWord, lookupWord, normalizeToken } from '../src/lib/dictionary'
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

  afterEach(() => vi.unstubAllGlobals())

  it('extracts surrounding sentence cleanly without bleeding across passages or breaking on abbreviations', () => {
    const txt = 'First sentence. Employees must comply with safety rules! Last sentence.'
    const idx = txt.indexOf('comply')
    expect(extractSentence(txt, idx)).toBe('Employees must comply with safety rules!')

    const toeic = '(D) The renovations will make the counter more accessible. Passage 8 I recently found old photos for Mr. Naidu as closely as possible to the originals. A colleague helped.'
    const pIdx = toeic.indexOf('possible')
    expect(extractSentence(toeic, pIdx)).toBe('I recently found old photos for Mr. Naidu as closely as possible to the originals.')
  })

  it('prefers substantive adjective sense over stub noun gloss from Free Dictionary', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('dictionaryapi.dev')) {
        return new Response(JSON.stringify([{
          word: 'possible',
          phonetic: '/ˈpɒsɪbl/',
          meanings: [
            { partOfSpeech: 'noun', definitions: [{ definition: 'A possible one.' }] },
            { partOfSpeech: 'adjective', definitions: [{ definition: 'Able but not certain to happen; neither probable nor impossible.', example: 'It is possible to finish today.' }] },
          ],
        }]), { status: 200 })
      }
      return new Response(JSON.stringify({ responseData: { translatedText: 'có thể' } }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const res = await lookupWord('possible', [])
    expect(res.pos).toBe('adjective')
    expect(res.definition_en).toContain('Able but not certain')
    expect(res.senses?.length).toBe(2)
  })
})
