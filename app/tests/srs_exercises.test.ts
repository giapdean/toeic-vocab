import { describe, it, expect } from 'vitest'
import { newCard, schedule, Rating, gradeFromLearn, gradeFromReview, reviveCard } from '../src/lib/srs'
import { learnSet, reviewExercise, checkAnswer, inflectLike, type MediaCtx } from '../src/lib/exercises'
import type { Word } from '../src/lib/types'

const sampleDeck: Word[] = [
  {
    id: 'tsl-invoice', word: 'invoice', rank: 19, band: 'B4', pos: 'noun', ipa: '/ˈɪnvɔɪs/',
    meaning_vi: 'hóa đơn', definition_en: 'a bill', topic: 'Finance & Banking',
    examples: [{ en: 'Please pay the invoice today.', vi: 'Hãy thanh toán hóa đơn.', target: 'invoice' }, { en: 'We sent the invoice.', vi: 'Chúng tôi đã gửi hóa đơn.', target: 'invoice' }],
    collocations: ['pay an invoice'], word_family: [], image_query: 'invoice', concreteness: 'concrete',
    images: [{ url: 'https://img/invoice.jpg', credit: 'A' }],
    audio: { word_f: 'inv_f.mp3', word_m: 'inv_m.mp3', ex1: 'inv_ex1.mp3', ex2: 'inv_ex2.mp3' },
  },
  {
    id: 'tsl-receipt', word: 'receipt', rank: 33, band: 'B4', pos: 'noun', ipa: '/rɪˈsiːt/',
    meaning_vi: 'biên lai', definition_en: 'proof of payment', topic: 'Finance & Banking',
    examples: [{ en: 'Keep your receipt.', vi: 'Giữ biên lai.', target: 'receipt' }, { en: 'Ask for a receipt.', vi: 'Xin biên lai.', target: 'receipt' }],
    collocations: [], word_family: [], image_query: 'receipt', concreteness: 'concrete',
    images: [{ url: 'https://img/receipt.jpg', credit: 'B' }],
    audio: { word_f: 'rec_f.mp3' },
  },
  {
    id: 'tsl-refund', word: 'refund', rank: 14, band: 'B4', pos: 'noun', ipa: '/ˈriːfʌnd/',
    meaning_vi: 'tiền hoàn lại', definition_en: 'money returned', topic: 'Finance & Banking',
    examples: [{ en: 'I want a refund.', vi: 'Tôi muốn hoàn tiền.', target: 'refund' }, { en: 'Full refund.', vi: 'Hoàn đủ.', target: 'refund' }],
    collocations: [], word_family: [], image_query: 'refund', concreteness: 'abstract',
    images: [{ url: 'https://img/refund.jpg', credit: 'C' }],
    audio: { word_f: 'ref_f.mp3' },
  },
  {
    id: 'tsl-budget', word: 'budget', rank: 50, band: 'B4', pos: 'noun', ipa: '/ˈbʌdʒɪt/',
    meaning_vi: 'ngân sách', definition_en: 'spending plan', topic: 'Finance & Banking',
    examples: [{ en: 'Within budget.', vi: 'Trong ngân sách.', target: 'budget' }, { en: 'Annual budget.', vi: 'Ngân sách năm.', target: 'budget' }],
    collocations: [], word_family: [], image_query: 'budget', concreteness: 'abstract',
    images: [{ url: 'https://img/budget.jpg', credit: 'D' }],
    audio: { word_f: 'bud_f.mp3' },
  },
]

const media: MediaCtx = {
  imageOf: (w) => w.images[0]?.url,
  audioOf: (w, k) => (k === 'word' ? w.audio.word_f : w.audio[k]),
}

describe('srs & exercises', () => {
  it('schedules FSRS cards forward and revives Dates', () => {
    const now = new Date('2026-12-08T10:00:00Z')
    const c0 = newCard(now)
    const c1 = schedule(c0, Rating.Good, now)
    expect(c1.due.getTime()).toBeGreaterThan(now.getTime())
    const revived = reviveCard(JSON.parse(JSON.stringify(c1)))!
    expect(revived.due instanceof Date).toBe(true)
    expect(gradeFromLearn(0)).toBe(Rating.Good)
    expect(gradeFromLearn(2)).toBe(Rating.Again)
    expect(gradeFromReview(false, 1000)).toBe(Rating.Again)
    expect(gradeFromReview(true, 1500)).toBe(Rating.Easy)
  })

  it('builds learnSet (image + audio + context) and checks dictation cleanly', () => {
    const exs = learnSet(sampleDeck[0], sampleDeck, media, () => 0.2)
    expect(exs).toHaveLength(3)
    const r = reviewExercise(sampleDeck[0], sampleDeck, media, () => 0.4)
    expect(r.word.id).toBe('tsl-invoice')
    expect(checkAnswer({ type: 'dictation', word: sampleDeck[0], prompt: '', answerKey: 'résumé' }, 'resume')).toBe(true)
    expect(inflectLike('apply', 'applies', 'reply')).toBe('replies')
  })
})
