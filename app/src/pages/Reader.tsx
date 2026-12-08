import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useSearchParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, FileText, Image as ImageIcon, Pencil, Plus, ScanText, Search, Volume2 } from 'lucide-react'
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
import { recognizeImage, type WordBox } from '../lib/ocr'
import { useAllWords } from '../lib/useAllWords'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

const SAMPLE_TEXT = `Subject: Quarterly Budget Revision and Compliance Notice

Please be advised that all department heads must submit their revised budget proposals by Friday. We must strictly abide by the updated procurement guidelines to avoid any unnecessary discrepancies during the upcoming audit. Employees who wish to request reimbursement for travel expenses should attach all original receipts and obtain prior approval from their supervisor.`

interface PdfTextItem {
  str?: string
  hasEOL?: boolean
  transform: number[]
  width: number
  height: number
}

function extractPdfWordBoxes(items: PdfTextItem[], viewport: pdfjsLib.PageViewport): WordBox[] {
  const boxes: WordBox[] = []
  const vw = viewport.width
  const vh = viewport.height
  if (vw <= 0 || vh <= 0) return boxes

  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx]
    if (!it.str || !/[A-Za-z]{2,}/.test(it.str) || it.width <= 0) continue
    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform)
    const fontHeight = Math.hypot(tx[2], tx[3]) || it.height * viewport.scale || 14
    const itemLeft = tx[4]
    const itemTop = tx[5] - fontHeight * 0.9
    const itemWidth = it.width * viewport.scale
    const itemHeight = fontHeight * 1.25

    const lineCtx = items
      .slice(Math.max(0, idx - 6), Math.min(items.length, idx + 8))
      .map((x) => x.str || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()

    const totalLen = it.str.length || 1
    const re = /[A-Za-z]+(?:[-'][A-Za-z]+)*/g
    let m: RegExpExecArray | null
    while ((m = re.exec(it.str)) !== null) {
      if (m[0].length < 2) continue
      const leftPx = itemLeft + (m.index / totalLen) * itemWidth
      const widthPx = (m[0].length / totalLen) * itemWidth
      boxes.push({
        text: m[0],
        leftPct: (leftPx / vw) * 100,
        topPct: (itemTop / vh) * 100,
        widthPct: (widthPx / vw) * 100,
        heightPct: (itemHeight / vh) * 100,
        context: lineCtx,
      })
    }
  }
  return boxes
}

export default function Reader() {
  const { allWords } = useAllWords()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const [searchParams, setSearchParams] = useSearchParams()

  const [text, setText] = useState(SAMPLE_TEXT)
  const [viewMode, setViewMode] = useState<'page' | 'text'>('text')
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
  const [pageSize, setPageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [wordBoxes, setWordBoxes] = useState<WordBox[]>([])
  const [selectedBoxes, setSelectedBoxes] = useState<Set<number>>(new Set())
  const pageWrapRef = useRef<HTMLDivElement | null>(null)
  const dragOrigin = useRef<{ xPct: number; yPct: number; pxX: number; pxY: number } | null>(null)
  const [dragRect, setDragRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const justDragged = useRef(false)

  // Lookup state
  const [lookup, setLookup] = useState<LookupResult | null>(null)
  const [lookupLoading, setLookupLoading] = useState(false)
  const [meaningDraft, setMeaningDraft] = useState('')
  const [sentenceDraft, setSentenceDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [saveErr, setSaveErr] = useState<string | null>(null)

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
    setSaveErr(null)
    const res = await lookupWord(rawWord, allWords, sentence)
    setLookup(res)
    setMeaningDraft(res.meaning_vi)
    setSentenceDraft(res.example_en || sentence)
    setLookupLoading(false)
  }

  async function runOcrOnImage(imageUrl: string, w: number, h: number) {
    setOcrProgress(0)
    try {
      const ocr = await recognizeImage(imageUrl, w, h, (pct) => setOcrProgress(pct))
      setText(ocr.text || '(Không nhận diện được chữ nào trên trang này.)')
      setWordBoxes(ocr.boxes)
      setSelectedBoxes(new Set())
    } finally {
      setOcrProgress(null)
    }
  }

  async function renderPdfPage(doc: pdfjsLib.PDFDocumentProxy, pageNum: number, forceOcr = false) {
    const target = Math.max(1, Math.min(pageNum, doc.numPages))
    setPdfLoading(true)
    setOcrProgress(null)
    setSelectedBoxes(new Set())
    try {
      const page = await doc.getPage(target)
      const viewport = page.getViewport({ scale: 2.0 })
      const content = await page.getTextContent()
      const items = content.items as PdfTextItem[]
      let extracted = ''
      for (const it of items) {
        if (!it.str) continue
        extracted += it.str + (it.hasEOL ? '\n' : ' ')
      }
      extracted = extracted.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()

      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      const ctx = canvas.getContext('2d')!
      await page.render({ canvasContext: ctx, viewport, canvas }).promise
      const dataUrl = canvas.toDataURL('image/png')

      setPageImageUrl(dataUrl)
      setPageSize({ w: viewport.width, h: viewport.height })
      setPdfPage(target)
      setPageInput(String(target))
      setViewMode('page')
      setEditingText(false)

      const pdfBoxes = extractPdfWordBoxes(items, viewport)
      if (!forceOcr && pdfBoxes.length >= 10) {
        setWordBoxes(pdfBoxes)
        setText(extracted)
      } else {
        setWordBoxes([])
        setPdfLoading(false)
        await runOcrOnImage(dataUrl, viewport.width, viewport.height)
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
      await renderPdfPage(doc, 1)
    } catch {
      alert('Không đọc được file PDF này. Hãy thử chụp ảnh trang đề rồi bấm "Mở ảnh đề (OCR)".')
      setPdfLoading(false)
    }
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    pdfDocRef.current = null
    setPdfName(file.name)
    setPdfPages(0)
    setPageImageUrl(url)
    setViewMode('page')
    setEditingText(false)
    setWordBoxes([])

    const img = new Image()
    img.onload = () => {
      setPageSize({ w: img.naturalWidth, h: img.naturalHeight })
      void runOcrOnImage(url, img.naturalWidth, img.naturalHeight)
    }
    img.src = url
  }

  async function handleSaveToReview() {
    if (!lookup || saving) return
    setSaving(true)
    setSavedMsg(null)
    setSaveErr(null)
    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('DB_BLOCKED')), 4000),
      )
      await Promise.race([saveToReview(lookup, meaningDraft, sentenceDraft), timeout])
      setSavedMsg(`Đã thêm "${lookup.word}" vào danh sách Ôn tập FSRS!`)
    } catch (err) {
      const isBlocked = err instanceof Error && err.message === 'DB_BLOCKED'
      setSaveErr(
        isBlocked
          ? 'Cơ sở dữ liệu đang bị khóa bởi 1 tab TOEIC Vocab cũ đang mở. Hãy đóng các tab TOEIC Vocab khác rồi tải lại trang (F5) và bấm lại.'
          : `Không lưu được từ: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
      )
    } finally {
      setSaving(false)
    }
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
      <h1>Đọc đề PDF / Ảnh / Báo &amp; Tra từ nhanh</h1>

      <div className="card stack">
        <div className="between">
          <div className="row">
            <label className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
              <FileText size={15} />
              <span>Mở file PDF đề thi</span>
              <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={handlePdfUpload} />
            </label>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <ImageIcon size={15} />
              <span>Mở ảnh đề (OCR)</span>
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImageUpload} />
            </label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setViewMode('text')
                setEditingText((v) => !v)
              }}
            >
              {editingText ? <Check size={15} /> : <Pencil size={15} />}
              <span>{editingText ? 'Xong (bấm để tra từ)' : 'Dán văn bản'}</span>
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
              placeholder="Tra nhanh từ / cụm từ..."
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
                <span className="chip active">
                  <ScanText size={14} />
                  <span>Đang nhận diện chữ trên trang (OCR)... {ocrProgress}%</span>
                </span>
              )}
            </div>

            <div className="row">
              {pageImageUrl && (
                <>
                  <button
                    type="button"
                    className={`chip ${viewMode === 'page' ? 'active' : ''}`}
                    onClick={() => {
                      setViewMode('page')
                      setEditingText(false)
                    }}
                  >
                    <FileText size={14} />
                    <span>Xem trang PDF</span>
                  </button>
                  <button
                    type="button"
                    className={`chip ${viewMode === 'text' ? 'active' : ''}`}
                    onClick={() => {
                      setViewMode('text')
                      setEditingText(false)
                    }}
                  >
                    <Pencil size={14} />
                    <span>Dạng chữ</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={ocrProgress !== null || pdfLoading}
                    onClick={() => void runOcrOnImage(pageImageUrl, pageSize.w, pageSize.h)}
                  >
                    <Search size={14} />
                    <span>Quét lại OCR</span>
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
                    <ChevronLeft size={15} />
                    <span>Trước</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pdfPage >= pdfPages || pdfLoading || ocrProgress !== null}
                    onClick={() => pdfDocRef.current && void renderPdfPage(pdfDocRef.current, pdfPage + 1)}
                  >
                    <span>Sau</span>
                    <ChevronRight size={15} />
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="reader-grid">
        <div className="card">
          {viewMode === 'page' && pageImageUrl ? (
            <div className="stack">
              <div className="muted small">
                {wordBoxes.length > 0
                  ? `Bấm vào 1 từ hoặc kéo bôi đen chọn cụm từ ngay trên trang đề (${wordBoxes.length} từ):`
                  : ocrProgress !== null
                    ? 'Đang định vị từng từ trên trang để bạn bấm trực tiếp...'
                    : 'Chưa phát hiện chữ — thử bấm "Quét lại OCR".'}
              </div>
              <div
                ref={pageWrapRef}
                className="pdf-page-wrap"
                onMouseDown={(e) => {
                  if (e.button !== 0 || !pageWrapRef.current) return
                  const r = pageWrapRef.current.getBoundingClientRect()
                  const xPct = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))
                  const yPct = Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100))
                  dragOrigin.current = { xPct, yPct, pxX: e.clientX, pxY: e.clientY }
                  setDragRect(null)
                }}
                onMouseMove={(e) => {
                  if (!dragOrigin.current || !pageWrapRef.current) return
                  const dist = Math.hypot(e.clientX - dragOrigin.current.pxX, e.clientY - dragOrigin.current.pxY)
                  if (dist < 8) return
                  const r = pageWrapRef.current.getBoundingClientRect()
                  const xPct = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))
                  const yPct = Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100))
                  setDragRect({
                    left: Math.min(dragOrigin.current.xPct, xPct),
                    top: Math.min(dragOrigin.current.yPct, yPct),
                    width: Math.abs(xPct - dragOrigin.current.xPct),
                    height: Math.abs(yPct - dragOrigin.current.yPct),
                  })
                }}
                onMouseUp={(e) => {
                  if (!dragOrigin.current) return
                  const dist = Math.hypot(e.clientX - dragOrigin.current.pxX, e.clientY - dragOrigin.current.pxY)
                  const rect = dragRect
                  dragOrigin.current = null
                  setDragRect(null)
                  if (dist < 8 || !rect) return
                  justDragged.current = true
                  setTimeout(() => {
                    justDragged.current = false
                  }, 50)
                  const rx2 = rect.left + rect.width
                  const ry2 = rect.top + rect.height
                  const hits = wordBoxes
                    .map((b, idx) => ({ b, idx }))
                    .filter(({ b }) => b.leftPct < rx2 && b.leftPct + b.widthPct > rect.left && b.topPct < ry2 && b.topPct + b.heightPct > rect.top)
                  if (hits.length === 0) return
                  hits.sort((a, c) => {
                    const rowDiff = Math.round(a.b.topPct / 1.5) - Math.round(c.b.topPct / 1.5)
                    return rowDiff !== 0 ? rowDiff : a.b.leftPct - c.b.leftPct
                  })
                  const phrase = hits.map((h) => h.b.text.replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')).filter(Boolean).join(' ')
                  if (!phrase) return
                  setSelectedBoxes(new Set(hits.map((h) => h.idx)))
                  void openLookup(phrase, hits[0].b.context)
                }}
              >
                <img src={pageImageUrl} alt="Trang PDF" draggable={false} />
                {wordBoxes.map((b, i) => (
                  <button
                    key={i}
                    type="button"
                    title={b.text}
                    className={`pdf-word-box ${selectedBoxes.has(i) ? 'selected' : ''}`}
                    style={{
                      left: `${b.leftPct}%`,
                      top: `${b.topPct}%`,
                      width: `${b.widthPct}%`,
                      height: `${b.heightPct}%`,
                    }}
                    onClick={() => {
                      if (justDragged.current) return
                      setSelectedBoxes(new Set([i]))
                      void openLookup(b.text, b.context)
                    }}
                  />
                ))}
                {dragRect && (
                  <div
                    className="pdf-select-rect"
                    style={{
                      left: `${dragRect.left}%`,
                      top: `${dragRect.top}%`,
                      width: `${dragRect.width}%`,
                      height: `${dragRect.height}%`,
                    }}
                  />
                )}
              </div>
            </div>
          ) : editingText ? (
            <textarea
              className="input"
              rows={14}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Dán đoạn văn đề TOEIC (Part 5, 6, 7) hoặc bài báo tiếng Anh vào đây..."
            />
          ) : (
            <div
              className="reader-text"
              onMouseUp={() => {
                const sel = window.getSelection()?.toString().trim() ?? ''
                const words = sel.split(/\s+/).filter(Boolean)
                if (words.length >= 2 && words.length <= 12 && sel.length <= 120 && /[a-zA-Z]/.test(sel)) {
                  const pos = text.indexOf(sel)
                  const ctx = pos >= 0 ? extractSentence(text, pos) : sel
                  void openLookup(sel, ctx)
                }
              }}
            >
              <div className="muted small" style={{ marginBottom: 10 }}>
                Chạm vào 1 từ hoặc bôi đen cả cụm từ để tra nghĩa, đồng nghĩa, word family và thêm vào Ôn tập (từ gạch chân là từ trong kho chưa học):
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
              Bấm trực tiếp vào một từ trên trang PDF / văn bản (hoặc nhập vào ô &quot;Tra nhanh 1 từ&quot;) để xem nghĩa,
              từ đồng nghĩa (Free Dictionary API) và word family.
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
                  <Volume2 size={15} />
                  <span>Nghe</span>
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
                    <strong>Từ đồng nghĩa (Free Dictionary):</strong>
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

              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleSaveToReview()}>
                {saving ? null : existingCard?.status === 'learning' ? <Check size={16} /> : <Plus size={16} />}
                <span>
                  {saving
                    ? 'Đang lưu...'
                    : existingCard?.status === 'learning'
                      ? 'Đã có trong Ôn tập (Cập nhật)'
                      : 'Thêm vào Ôn Tập (FSRS)'}
                </span>
              </button>

              {savedMsg && (
                <div className="alert alert-success small between">
                  <span>{savedMsg}</span>
                  <Link to="/review" style={{ fontWeight: 700 }}>
                    → Vào Ôn lịch ngay
                  </Link>
                </div>
              )}
              {saveErr && <div className="alert alert-warn small">{saveErr}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
