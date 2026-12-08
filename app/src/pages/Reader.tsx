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
import { recognizeImage } from '../lib/ocr'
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

  // PDF & OCR state
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null)
  const [pdfName, setPdfName] = useState<string | null>(null)
  const [pdfPage, setPdfPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [pdfPages, setPdfPages] = useState(0)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [ocrProgress, setOcrProgress] = useState<number | null>(null)
  const [pageImageUrl, setPageImageUrl] = useState<string | null>(null)
  const [showOriginal, setShowOriginal] = useState(false)

  // Lookup state
  const [lookup, setLookup] = useState<LookupResult | null>(null)
  const [lookupLoading, setLookupLoading] = useState(false)
  const [meaningDraft, setMeaningDraft] = useState('')
  const [sentenceDraft, setSentenceDraft] = useState('')
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  const cardMap = useMemo(() => new Map(cards.map((c) => [c.wordId, c])), [cards])

  // Deep-link support: #/reader?add=word&sentence=...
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

  async function runOcrOnUrl(imageUrl: string) {
    setOcrProgress(0)
    try {
      const ocrText = await recognizeImage(imageUrl, (pct) => setOcrProgress(pct))
      setText(ocrText || '(Không nhận diện được chữ nào trên trang này.)')
      setEditingText(false)
    } finally {
      setOcrProgress(null)
    }
  }

  async function renderPdfPage(doc: pdfjsLib.PDFDocumentProxy, pageNum: number, forceOcr = false) {
    const target = Math.max(1, Math.min(pageNum, doc.numPages))
    setPdfLoading(true)
    setOcrProgress(null)
    try {
      const page = await doc.getPage(target)
      const content = await page.getTextContent()
      const items = content.items as Array<{ str?: string; hasEOL?: boolean }>
      let extracted = ''
      for (const it of items) {
        if (!it.str) continue
        extracted += it.str + (it.hasEOL ? '\n' : ' ')
      }
      extracted = extracted.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()

      // Render high-res page image for viewing original layout & OCR
      const viewport = page.getViewport({ scale: 2.0 })
      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      const ctx = canvas.getContext('2d')!
      await page.render({ canvasContext: ctx, viewport, canvas }).promise
      const dataUrl = canvas.toDataURL('image/png')
      setPageImageUrl(dataUrl)
      setPdfPage(target)
      setPageInput(String(target))
      setEditingText(false)

      if (forceOcr || extracted.length < 40) {
        setPdfLoading(false)
        await runOcrOnUrl(dataUrl)
      } else {
        setText(extracted)
      }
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
      setShowOriginal(false)
      await renderPdfPage(doc, 1)
    } catch {
      alert('Không đọc được file PDF này. Hãy thử copy văn bản hoặc chụp ảnh trang đề rồi bấm "Mở ảnh đề (OCR)".')
      setPdfLoading(false)
    }
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    setPdfDocRefUrl(url)
    setPdfName(file.name)
    setPdfPages(0)
    setPageImageUrl(url)
    setShowOriginal(false)
    await runOcrOnUrl(url)
  }

  function setPdfDocRefUrl(_url: string) {
    pdfDocRef.current = null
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
      <h1>📰 Đọc đề PDF / Ảnh / Báo &amp; Tra từ nhanh</h1>

      <div className="card stack">
        <div className="between">
          <div className="row">
            <label className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
              📄 Mở file PDF đề thi
              <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={handlePdfUpload} />
            </label>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              🖼️ Mở ảnh đề (OCR)
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImageUpload} />
            </label>
            <button type="button" className="btn btn-sm" onClick={() => setEditingText((v) => !v)}>
              {editingText ? '✓ Xong (bấm để tra từ)' : '✏️ Dán văn bản'}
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
              style={{ width: 180, padding: '6px 10px' }}
              placeholder="Tra nhanh 1 từ..."
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Tra
            </button>
          </form>
        </div>

        {(pdfName || pageImageUrl) && (
          <div className="between small" style={{ background: '#f8fafc', padding: '8px 12px', borderRadius: 10 }}>
            <div className="row">
              <strong>{pdfName}</strong>
              {pdfPages > 0 && (
                <form
                  className="row"
                  style={{ gap: 6 }}
                  onSubmit={(e) => {
                    e.preventDefault()
                    const n = Number(pageInput)
                    if (pdfDocRef.current && n >= 1 && n <= pdfPages) {
                      void renderPdfPage(pdfDocRef.current, n)
                    }
                  }}
                >
                  <span>Trang</span>
                  <input
                    className="input"
                    style={{ width: 58, padding: '3px 6px', textAlign: 'center' }}
                    value={pageInput}
                    onChange={(e) => setPageInput(e.target.value)}
                  />
                  <span>/ {pdfPages}</span>
                </form>
              )}
              {pdfLoading && <span className="muted">(đang tải trang...)</span>}
              {ocrProgress !== null && (
                <span className="chip active">🔍 Đang nhận diện chữ (OCR)... {ocrProgress}%</span>
              )}
            </div>

            <div className="row">
              {pageImageUrl && (
                <>
                  <button type="button" className="btn btn-sm" onClick={() => setShowOriginal((v) => !v)}>
                    {showOriginal ? '📝 Ẩn ảnh gốc' : '👁️ Xem trang gốc'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={ocrProgress !== null || pdfLoading}
                    onClick={() => void runOcrOnUrl(pageImageUrl)}
                  >
                    🔍 Quét OCR trang này
                  </button>
                </>
              )}
              {pdfPages > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pdfPage <= 1 || pdfLoading || ocrProgress !== null}
                    onClick={() => pdfDocRef.current && void renderPdfPage(pdfDocRef.current, pdfPage - 1)}
                  >
                    ← Trước
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pdfPage >= pdfPages || pdfLoading || ocrProgress !== null}
                    onClick={() => pdfDocRef.current && void renderPdfPage(pdfDocRef.current, pdfPage + 1)}
                  >
                    Sau →
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {showOriginal && pageImageUrl && (
        <div className="card">
          <img
            src={pageImageUrl}
            alt="Trang đề gốc"
            style={{ width: '100%', maxHeight: 520, objectFit: 'contain', borderRadius: 8 }}
          />
        </div>
      )}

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
