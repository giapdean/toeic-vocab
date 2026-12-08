import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useSearchParams } from 'react-router-dom'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { db } from '../lib/db'
import {
  extractSentence,
  findLocalWord,
  lookupWord,
  normalizeToken,
  saveToReview,
  type LookupResult,
} from '../lib/dictionary'
import { playAudio } from '../lib/media'
import { useAllWords } from '../lib/useAllWords'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

const SAMPLE_TEXT = `Subject: Quarterly Budget Revision and Compliance Notice

Please be advised that all department heads must submit their revised budget proposals by Friday. We must strictly abide by the updated procurement guidelines to avoid any unnecessary discrepancies during the upcoming audit. Employees who wish to request reimbursement for travel expenses should attach all original receipts and obtain prior approval from their supervisor.`

export default function Reader() {
  const { allWords } = useAllWords()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const [searchParams, setSearchParams] = useSearchParams()

  const [text, setText] = useState(SAMPLE_TEXT)
  const [editingText, setEditingText] = useState(false)
  const [quickQuery, setQuickQuery] = useState('')

  // PDF state
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null)
  const [pdfName, setPdfName] = useState<string | null>(null)
  const [pdfPage, setPdfPage] = useState(1)
  const [pdfPages, setPdfPages] = useState(0)
  const [pdfLoading, setPdfLoading] = useState(false)

  // Lookup state
  const [lookup, setLookup] = useState<LookupResult | null>(null)
  const [lookupLoading, setLookupLoading] = useState(false)
  const [meaningDraft, setMeaningDraft] = useState('')
  const [sentenceDraft, setSentenceDraft] = useState('')
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  const cardMap = useMemo(() => new Map(cards.map((c) => [c.wordId, c])), [cards])

  // Deep-link support from Chrome Extension: #/reader?add=word&sentence=...
  useEffect(() => {
    const addWord = searchParams.get('add')
    const sent = searchParams.get('sentence') ?? ''
    if (addWord && allWords.length > 0) {
      void openLookup(addWord, sent)
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, allWords.length])

  async function openLookup(rawWord: string, sentence = '') {
    setLookupLoading(true)
    setSavedMsg(null)
    const res = await lookupWord(rawWord, allWords, sentence)
    setLookup(res)
    setMeaningDraft(res.meaning_vi)
    setSentenceDraft(res.example_en || sentence)
    setLookupLoading(false)
  }

  async function renderPdfPage(doc: pdfjsLib.PDFDocumentProxy, pageNum: number) {
    setPdfLoading(true)
    try {
      const page = await doc.getPage(pageNum)
      const content = await page.getTextContent()
      const items = content.items as Array<{ str?: string; hasEOL?: boolean }>
      let out = ''
      for (const it of items) {
        if (!it.str) continue
        out += it.str + (it.hasEOL ? '\n' : ' ')
      }
      setText(out.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim())
      setPdfPage(pageNum)
      setEditingText(false)
    } finally {
      setPdfLoading(false)
    }
  }

  async function handlePdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setPdfLoading(true)
    try {
      const buf = await file.arrayBuffer()
      const doc = await pdfjsLib.getDocument({ data: buf }).promise
      pdfDocRef.current = doc
      setPdfName(file.name)
      setPdfPages(doc.numPages)
      await renderPdfPage(doc, 1)
    } catch {
      alert('Không đọc được file PDF này. Hãy thử copy đoạn văn bản và dán vào ô Văn bản.')
      setPdfLoading(false)
    }
  }

  async function handleSaveToReview() {
    if (!lookup) return
    await saveToReview(lookup, meaningDraft, sentenceDraft)
    setSavedMsg(`Đã thêm "${lookup.word}" vào danh sách Ôn tập FSRS!`)
  }

  function speak(word: string, audioUrl?: string) {
    if (audioUrl) {
      void playAudio(audioUrl)
      return
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(word)
      u.lang = 'en-US'
      window.speechSynthesis.speak(u)
    }
  }

  // Tokenize text into clickable word tokens + whitespace/punctuation
  const tokens = useMemo(() => {
    const out: Array<{ text: string; isWord: boolean; offset: number }> = []
    const re = /[A-Za-z]+(?:[-'][A-Za-z]+)*/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) {
        out.push({ text: text.slice(last, m.index), isWord: false, offset: last })
      }
      out.push({ text: m[0], isWord: true, offset: m.index })
      last = m.index + m[0].length
    }
    if (last < text.length) out.push({ text: text.slice(last), isWord: false, offset: last })
    return out
  }, [text])

  const existingCard = lookup?.existingWord ? cardMap.get(lookup.existingWord.id) : undefined

  return (
    <div className="stack">
      <h1>📰 Đọc đề PDF / Báo &amp; Tra từ nhanh</h1>

      <div className="card stack">
        <div className="between">
          <div className="row">
            <label className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
              📄 Mở file PDF đề thi
              <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={handlePdfUpload} />
            </label>
            <button type="button" className="btn btn-sm" onClick={() => setEditingText((v) => !v)}>
              {editingText ? '✓ Xong (bấm để tra từ)' : '✏️ Dán văn bản đề'}
            </button>
          </div>

          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              if (quickQuery.trim()) void openLookup(quickQuery.trim())
            }}
          >
            <input
              className="input"
              style={{ width: 190, padding: '6px 10px' }}
              placeholder="Tra nhanh 1 từ..."
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Tra
            </button>
          </form>
        </div>

        {pdfName && pdfPages > 0 && (
          <div className="between small" style={{ background: '#f8fafc', padding: '8px 12px', borderRadius: 10 }}>
            <span>
              <strong>{pdfName}</strong> — Trang {pdfPage} / {pdfPages} {pdfLoading ? '(đang đọc...)' : ''}
            </span>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                disabled={pdfPage <= 1 || pdfLoading}
                onClick={() => pdfDocRef.current && void renderPdfPage(pdfDocRef.current, pdfPage - 1)}
              >
                ← Trang trước
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={pdfPage >= pdfPages || pdfLoading}
                onClick={() => pdfDocRef.current && void renderPdfPage(pdfDocRef.current, pdfPage + 1)}
              >
                Trang sau →
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="reader-grid">
        <div className="card">
          {editingText ? (
            <textarea
              className="input"
              rows={14}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Dán đoạn văn đề TOEIC (Part 5, 6, 7) hoặc bài báo tiếng Anh vào đây..."
            />
          ) : (
            <div className="reader-text">
              <div className="muted small" style={{ marginBottom: 10 }}>
                Chạm vào bất kỳ từ nào để xem nghĩa, đồng nghĩa, word family và thêm vào Ôn tập (từ gạch chân là từ trong kho chưa học):
              </div>
              {tokens.map((tok, i) => {
                if (!tok.isWord) return <span key={i}>{tok.text}</span>
                const clean = normalizeToken(tok.text)
                const local = clean.length >= 3 ? findLocalWord(clean, allWords) : undefined
                const isUnlearned = local && !cardMap.has(local.id)
                const isActive = lookup?.word.toLowerCase() === (local?.word.toLowerCase() ?? clean)
                return (
                  <span
                    key={i}
                    className={`reader-word ${isUnlearned ? 'unlearned' : ''} ${isActive ? 'selected' : ''}`}
                    onClick={() => void openLookup(tok.text, extractSentence(text, tok.offset))}
                  >
                    {tok.text}
                  </span>
                )
              })}
            </div>
          )}
        </div>

        <div className="card stack" style={{ alignSelf: 'start', position: 'sticky', top: 16 }}>
          {lookupLoading && <div className="muted">Đang tra từ điển...</div>}

          {!lookupLoading && !lookup && (
            <div className="muted">
              Bấm vào một từ bên cạnh (hoặc nhập vào ô &quot;Tra nhanh 1 từ&quot;) để xem nghĩa, từ đồng nghĩa và word family.
            </div>
          )}

          {!lookupLoading && lookup && (
            <div className="stack">
              <div className="between">
                <div>
                  <div className="row">
                    <h2 style={{ margin: 0 }}>{lookup.word}</h2>
                    <span className="chip">{lookup.pos}</span>
                    {lookup.existingWord && <span className="chip active">{lookup.existingWord.band}</span>}
                  </div>
                  {lookup.ipa && <div className="muted small">{lookup.ipa}</div>}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => speak(lookup.word, lookup.audio_url)}
                >
                  🔊 Nghe
                </button>
              </div>

              <label className="stack" style={{ gap: 4 }}>
                <span className="small muted">Nghĩa tiếng Việt (có thể sửa lại cho sát ngữ cảnh):</span>
                <input
                  className="input"
                  value={meaningDraft}
                  onChange={(e) => setMeaningDraft(e.target.value)}
                  placeholder="Nhập nghĩa tiếng Việt..."
                />
              </label>

              {lookup.definition_en && (
                <div className="small">
                  <strong>Định nghĩa:</strong> <span className="muted">{lookup.definition_en}</span>
                </div>
              )}

              {lookup.synonyms.length > 0 && (
                <div className="stack" style={{ gap: 4 }}>
                  <span className="small">
                    <strong>Từ đồng nghĩa (Synonyms):</strong>
                  </span>
                  <div className="row">
                    {lookup.synonyms.map((s) => (
                      <button key={s} type="button" className="chip" onClick={() => void openLookup(s, sentenceDraft)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {lookup.word_family.length > 0 && (
                <div className="small">
                  <strong>Gia đình từ (Word family):</strong>{' '}
                  <span className="muted">{lookup.word_family.join(' · ')}</span>
                </div>
              )}

              <label className="stack" style={{ gap: 4 }}>
                <span className="small muted">Câu ngữ cảnh lưu kèm (dùng cho bài tập điền chỗ trống):</span>
                <textarea
                  className="input small"
                  rows={2}
                  value={sentenceDraft}
                  onChange={(e) => setSentenceDraft(e.target.value)}
                />
              </label>

              <button type="button" className="btn btn-primary" onClick={() => void handleSaveToReview()}>
                {existingCard?.status === 'learning'
                  ? '✓ Đã có trong Ôn tập (Cập nhật)'
                  : '➕ Thêm vào Ôn Tập (FSRS)'}
              </button>

              {savedMsg && <div className="alert alert-success small">{savedMsg}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
