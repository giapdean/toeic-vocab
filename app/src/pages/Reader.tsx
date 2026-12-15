import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useSearchParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Cloud, CloudUpload, FileText, Image as ImageIcon, Languages, Pencil, Plus, ScanText, Search, Trash2, Volume2, X } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { db } from '../lib/db'
import {
  extractSentence,
  findLocalWord,
  lookupWord,
  normalizeToken,
  saveToReview,
  translateEnToVi,
  type LookupResult,
} from '../lib/dictionary'
import { HighlightedSentence } from '../components/WordHelpers'
import { playAudio } from '../lib/media'
import { recognizeImage, type WordBox } from '../lib/ocr'
import { useAllWords } from '../lib/useAllWords'
import { takeCloudDocument } from '../lib/cloudDocument'
import { deleteLocalPdf, listLocalPdfs, openLocalPdf, saveLocalPdf, updateLocalPdfPage } from '../lib/localDocuments'
import { getGithubAccessToken, getGithubSessionSignal, useGithubSession } from '../lib/githubAuth'
import { GitHubApi, type GitHubDocument } from '../lib/githubApi'
import { getSyncBinding } from '../lib/githubSync'
import { captureContext, getReadingContexts, readingSourceLabel, type ContextCapture, type ReadingContext, type ReadingSource } from '../lib/readerContexts'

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

    const winStart = Math.max(0, idx - 8)
    const beforeStr = items.slice(winStart, idx).map((x) => x.str || '').join(' ')
    const winStr = items
      .slice(winStart, Math.min(items.length, idx + 10))
      .map((x) => x.str || '')
      .join(' ')

    const totalLen = it.str.length || 1
    const re = /[A-Za-z]+(?:[-'][A-Za-z]+)*/g
    let m: RegExpExecArray | null
    while ((m = re.exec(it.str)) !== null) {
      if (m[0].length < 2) continue
      const leftPx = itemLeft + (m.index / totalLen) * itemWidth
      const widthPx = (m[0].length / totalLen) * itemWidth
      const wordOffset = beforeStr.length + (beforeStr ? 1 : 0) + m.index
      const sentenceCtx = extractSentence(winStr, wordOffset)
      boxes.push({
        text: m[0],
        leftPct: (leftPx / vw) * 100,
        topPct: (itemTop / vh) * 100,
        widthPct: (widthPx / vw) * 100,
        heightPct: (itemHeight / vh) * 100,
        context: sentenceCtx || winStr.replace(/\s+/g, ' ').trim(),
      })
    }
  }
  return boxes
}

export default function Reader() {
  const { allWords } = useAllWords()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const localDocs = useLiveQuery(() => listLocalPdfs(), []) ?? []
  const syncBinding = useLiveQuery(() => getSyncBinding(), [])
  const githubSession = useGithubSession()
  const [searchParams, setSearchParams] = useSearchParams()

  const [text, setText] = useState(SAMPLE_TEXT)
  const [viewMode, setViewMode] = useState<'page' | 'text'>('text')
  const [editingText, setEditingText] = useState(false)
  const [quickQuery, setQuickQuery] = useState('')
  const [documentTitle, setDocumentTitle] = useState('Văn bản đọc')
  const [readingSource, setReadingSource] = useState<ReadingSource>({ kind: 'text', name: 'Văn bản mẫu' })
  const [lookupContext, setLookupContext] = useState<ContextCapture | null>(null)
  const [returnContext, setReturnContext] = useState<ReadingContext | null>(null)
  const lookupRequest = useRef(0)
  const savingRef = useRef(false)
  const handledLink = useRef('')

  // PDF & OCR state
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null)
  const currentPdfFileRef = useRef<File | null>(null)
  const currentLocalDocIdRef = useRef<string | null>(null)
  const [hasCurrentPdf, setHasCurrentPdf] = useState(false)
  const [cloudDocs, setCloudDocs] = useState<GitHubDocument[]>([])
  const [showCloudDocs, setShowCloudDocs] = useState(false)
  const [cloudBusy, setCloudBusy] = useState(false)
  const [cloudStatus, setCloudStatus] = useState('')
  const [cloudErr, setCloudErr] = useState('')
  const cloudAbortRef = useRef<AbortController | null>(null)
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
  const [selectedRange, setSelectedRange] = useState<[number, number] | null>(null)
  const pageWrapRef = useRef<HTMLDivElement | null>(null)
  const dragOrigin = useRef<{ xPct: number; yPct: number; pxX: number; pxY: number } | null>(null)
  const [dragRect, setDragRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const justDragged = useRef(false)

  // Lookup state
  const [lookup, setLookup] = useState<LookupResult | null>(null)
  const [lookupLoading, setLookupLoading] = useState(false)
  const [meaningDraft, setMeaningDraft] = useState('')
  const [sentenceDraft, setSentenceDraft] = useState('')
  const [sentenceVi, setSentenceVi] = useState('')
  const [translatingSentence, setTranslatingSentence] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [saveErr, setSaveErr] = useState<string | null>(null)

  const cardMap = useMemo(() => new Map(cards.map((c) => [c.wordId, c])), [cards])

  // Links contain IDs only; the local context stays in IndexedDB/backups, not the URL.
  useEffect(() => {
    const linkKey = searchParams.toString()
    if (!linkKey || handledLink.current === linkKey || !allWords.length) return
    handledLink.current = linkKey
    const wordId = searchParams.get('wordId')
    const contextId = searchParams.get('contextId')
    const addWord = searchParams.get('add')
    const sent = searchParams.get('sentence') ?? ''
    if (wordId && contextId) {
      void getReadingContexts(wordId).then(async (contexts) => {
        const context = contexts.find((c) => c.id === contextId)
        const word = allWords.find((w) => w.id === wordId) ?? await db.customWords.get(wordId)
        if (!context || !word) {
          setSaveErr('Không tìm thấy ngữ cảnh đã lưu trong trình duyệt này.')
          return
        }
        setReturnContext(context)
        if (context.source.kind === 'text' || context.source.kind === 'manual') {
          setText(context.sentence || context.originalSentence)
          setReadingSource(context.source)
          setDocumentTitle(context.source.name)
        }
        void openLookup(word.word, context.sentence, context)
      }).catch(() => setSaveErr('Không đọc được ngữ cảnh đã lưu. Hãy thử tải lại trang.'))
      setSearchParams({}, { replace: true })
    } else if (addWord) {
      void openLookup(addWord, sent, captureContext(addWord, sent, { kind: 'manual', name: 'Tra nhanh' }))
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, allWords.length])

  useEffect(() => () => { lookupRequest.current++ }, [])

  async function openLookup(rawWord: string, sentence = '', snapshot?: ContextCapture) {
    if (savingRef.current || pdfLoading || ocrProgress !== null) return
    const request = ++lookupRequest.current
    const captured = snapshot ?? captureContext(rawWord, sentence, readingSource)
    setLookupLoading(true)
    setLookup(null)
    setLookupContext(captured)
    setMeaningDraft('')
    setSentenceDraft('')
    setSentenceVi('')
    setSavedMsg(null)
    setSaveErr(null)
    try {
      const latestCustomWords = await db.customWords.toArray()
      if (request !== lookupRequest.current) return
      const res = await lookupWord(rawWord, [...allWords, ...latestCustomWords], sentence)
      const override = res.existingWord ? await db.overrides.get(res.existingWord.id) : undefined
      if (request !== lookupRequest.current) return
      setLookup(res)
      setMeaningDraft('meaningVi' in captured && typeof captured.meaningVi === 'string' ? captured.meaningVi : override?.meaning_vi ?? res.meaning_vi)
      setSentenceDraft(sentence || res.example_en)
    } catch {
      if (request === lookupRequest.current) setSaveErr('Không tra được từ. Hãy thử lại.')
    } finally {
      if (request === lookupRequest.current) setLookupLoading(false)
    }
  }

  async function runOcrOnImage(imageUrl: string, w: number, h: number) {
    setOcrProgress(0)
    try {
      const ocr = await recognizeImage(imageUrl, w, h, (pct) => setOcrProgress(pct))
      setText(ocr.text || '(Không nhận diện được chữ nào trên trang này.)')
      setWordBoxes(ocr.boxes)
      setSelectedBoxes(new Set())
    } catch {
      setWordBoxes([])
      setText('')
      setSaveErr('Không nhận diện được ảnh. Hãy thử quét lại OCR hoặc dán văn bản.')
    } finally {
      setOcrProgress(null)
    }
  }

  async function renderPdfPage(doc: pdfjsLib.PDFDocumentProxy, pageNum: number, forceOcr = false, sourceName = pdfName ?? 'PDF') {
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
      setReadingSource({ kind: 'pdf', name: sourceName, page: target })
      if (currentLocalDocIdRef.current) void updateLocalPdfPage(currentLocalDocIdRef.current, target)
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

  // The downloaded private PDF is passed in memory, not through a public URL.
  useEffect(() => {
    const file = takeCloudDocument()
    if (file) void openPdfFile(file)
    // One-shot route handoff; do not rerun when reader state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handlePdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) await openPdfFile(file)
  }

  async function openPdfFile(file: File, initialPage?: number, existingLocalId?: string | null) {
    setPdfLoading(true)
    setCloudErr('')
    try {
      const buf = await file.arrayBuffer()
      const doc = await pdfjsLib.getDocument({ data: buf }).promise
      pdfDocRef.current = doc
      currentPdfFileRef.current = file
      setHasCurrentPdf(true)
      setPdfName(file.name)
      setPdfPages(doc.numPages)
      const requestedPage = returnContext?.source.kind === 'pdf' && returnContext.source.name === file.name
        ? returnContext.source.page ?? 1
        : Math.max(1, Math.min(initialPage ?? 1, doc.numPages))
      const savedId = existingLocalId ?? await saveLocalPdf(file, doc.numPages, requestedPage)
      currentLocalDocIdRef.current = savedId
      await renderPdfPage(doc, requestedPage, false, file.name)
      if (returnContext?.source.kind === 'pdf' && returnContext.source.name !== file.name) {
        setSaveErr(`Bạn đã mở "${file.name}"; nguồn đã lưu là "${returnContext.source.name}". Không tự chuyển trang của tài liệu khác.`)
      } else if (requestedPage > doc.numPages) {
        setSaveErr('Trang đã lưu vượt số trang của PDF vừa chọn. Hãy kiểm tra đúng tài liệu.')
      }
    } catch {
      alert('Không đọc được file PDF này. Hãy thử chụp ảnh trang đề rồi bấm "Mở ảnh đề (OCR)".')
      setPdfLoading(false)
    }
  }

  async function handleReopenLocal(id: string) {
    if (pdfLoading || ocrProgress !== null) return
    const loaded = await openLocalPdf(id)
    if (!loaded) {
      setSaveErr('Không tìm thấy file PDF đã lưu cục bộ này.')
      return
    }
    await openPdfFile(loaded.file, loaded.lastPage, loaded.id)
  }

  async function runCloudPdf(action: (api: GitHubApi, signal: AbortSignal) => Promise<void>) {
    if (cloudBusy || !syncBinding || githubSession.status !== 'signed-in') return
    setCloudBusy(true)
    setCloudErr('')
    const op = new AbortController()
    cloudAbortRef.current = op
    const signal = AbortSignal.any([op.signal, getGithubSessionSignal()])
    try {
      const token = await getGithubAccessToken()
      signal.throwIfAborted()
      await action(new GitHubApi(token), signal)
    } catch (err) {
      setCloudStatus('')
      setCloudErr(signal.aborted ? 'Đã hủy thao tác PDF.' : err instanceof Error ? err.message : 'Không xử lý được PDF trên GitHub.')
    } finally {
      setCloudBusy(false)
      cloudAbortRef.current = null
    }
  }

  async function handleUploadCurrentPdf() {
    const file = currentPdfFileRef.current
    if (!file || !syncBinding) return
    await runCloudPdf(async (api, signal) => {
      setCloudStatus('Đang tải PDF lên GitHub…')
      await api.uploadDocument(syncBinding.repository, file, {
        signal,
        onProgress: (stage) => { if (!signal.aborted) setCloudStatus(stage) },
      })
      signal.throwIfAborted()
      setCloudStatus(`Đã lưu "${file.name}" lên GitHub!`)
      const docs = await api.listDocuments(syncBinding.repository, signal)
      if (!signal.aborted) setCloudDocs(docs)
    })
  }

  async function handleListCloudPdfs() {
    if (!syncBinding) return
    setShowCloudDocs(true)
    await runCloudPdf(async (api, signal) => {
      setCloudStatus('Đang lấy danh sách PDF trên GitHub…')
      const docs = await api.listDocuments(syncBinding.repository, signal)
      signal.throwIfAborted()
      setCloudDocs(docs)
      setCloudStatus(docs.length ? `Có ${docs.length} PDF trên GitHub.` : 'Chưa có PDF nào trên GitHub.')
    })
  }

  async function handleOpenCloudPdf(doc: GitHubDocument) {
    if (!syncBinding) return
    await runCloudPdf(async (api, signal) => {
      setCloudStatus(`Đang tải "${doc.name}" từ GitHub…`)
      const bytes = await api.downloadDocument(syncBinding.repository, doc, signal)
      signal.throwIfAborted()
      const file = new File([new Uint8Array(bytes)], doc.name, { type: 'application/pdf' })
      setCloudStatus('')
      setShowCloudDocs(false)
      await openPdfFile(file)
    })
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    pdfDocRef.current = null
    setPdfName(file.name)
    setReadingSource({ kind: 'image', name: file.name })
    setPdfPages(0)
    setPageImageUrl(url)
    setViewMode('page')
    setEditingText(false)
    setWordBoxes([])
    setOcrProgress(0)

    const img = new Image()
    img.onload = () => {
      setPageSize({ w: img.naturalWidth, h: img.naturalHeight })
      void runOcrOnImage(url, img.naturalWidth, img.naturalHeight)
    }
    img.onerror = () => {
      setOcrProgress(null)
      setSaveErr('Không đọc được ảnh. Hãy chọn ảnh khác.')
    }
    img.src = url
  }

  async function handleSaveToReview() {
    if (!lookup || lookupLoading || savingRef.current || !lookupContext) return
    savingRef.current = true
    setSaving(true)
    setSavedMsg(null)
    setSaveErr(null)
    try {
      const wordId = await saveToReview(lookup, meaningDraft, sentenceDraft, lookupContext)
      const card = await db.cards.get(wordId)
      const status = card?.status === 'known' ? 'đã biết' : card?.status === 'suspended' ? 'tạm dừng' : 'đang học'
      setSavedMsg(`Đã lưu ngữ cảnh cho "${lookup.word}" (${status}). Lịch và tiến độ ôn đã có được giữ nguyên; từ mới được thêm vào FSRS.`)
    } catch (err) {
      setSaveErr(`Không lưu được từ: ${err instanceof Error ? err.message : 'Lỗi không xác định'}. Hãy thử lại; thao tác lỗi không ghi dở dữ liệu.`)
    } finally {
      savingRef.current = false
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
      <p className="small muted">PDF/ảnh được đọc trên thiết bị. Chỉ từ/cụm từ tra cứu được gửi tới từ điển; file và câu ngữ cảnh không được tải lên. Bản sao lưu có chứa câu và tên tài liệu đã lưu.</p>
      {returnContext && (
        <div className="alert small">
          <strong>Quay lại nguồn: {readingSourceLabel(returnContext.source)}</strong>
          <p>{returnContext.sentence}</p>
          {returnContext.source.kind === 'pdf' || returnContext.source.kind === 'image' ? (
            <p>Hãy chọn lại file trên máy bằng nút mở PDF/ảnh. Ứng dụng không lưu file gốc và không thể tự mở file trên máy.
              {returnContext.source.kind === 'pdf' && ' PDF trùng tên sẽ mở ở trang đã lưu; hãy kiểm tra nội dung vì tên file không xác minh được tài liệu.'}
            </p>
          ) : <p>Chỉ câu đã lưu được khôi phục, không phải toàn bộ văn bản.</p>}
        </div>
      )}

      <div className="card stack">
        <div className="between">
          <div className="row">
            <label className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
              <FileText size={15} />
              <span>Mở file PDF đề thi</span>
              <input type="file" accept="application/pdf,.pdf" disabled={pdfLoading || ocrProgress !== null} style={{ display: 'none' }} onChange={handlePdfUpload} />
            </label>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <ImageIcon size={15} />
              <span>Mở ảnh đề (OCR)</span>
              <input type="file" accept="image/*" disabled={pdfLoading || ocrProgress !== null} style={{ display: 'none' }} onChange={handleImageUpload} />
            </label>
            <button
              type="button"
              className="btn btn-sm"
              disabled={pdfLoading || ocrProgress !== null}
              onClick={() => {
                setViewMode('text')
                if (!editingText) {
                  setReadingSource({ kind: 'text', name: documentTitle.trim() || 'Văn bản đọc' })
                  setPdfName(null)
                  setPdfPages(0)
                  setPageImageUrl(null)
                  pdfDocRef.current = null
                  currentPdfFileRef.current = null
                  currentLocalDocIdRef.current = null
                  setHasCurrentPdf(false)
                }
                setEditingText((v) => !v)
              }}
            >
              {editingText ? <Check size={15} /> : <Pencil size={15} />}
              <span>{editingText ? 'Xong (bấm để tra từ)' : 'Dán văn bản'}</span>
            </button>
            {githubSession.status === 'signed-in' && syncBinding ? (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={cloudBusy || pdfLoading || ocrProgress !== null}
                  onClick={() => void handleListCloudPdfs()}
                >
                  <Cloud size={15} />
                  <span>Mở PDF từ GitHub</span>
                </button>
                {hasCurrentPdf && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={cloudBusy}
                    onClick={() => void handleUploadCurrentPdf()}
                  >
                    <CloudUpload size={15} />
                    <span>Lưu PDF này lên GitHub</span>
                  </button>
                )}
                {cloudBusy && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => cloudAbortRef.current?.abort()}>
                    <X size={14} /> <span>Hủy</span>
                  </button>
                )}
              </>
            ) : (
              <Link to="/sync" className="btn btn-sm btn-ghost">
                <Cloud size={15} />
                <span>Đồng bộ PDF qua GitHub</span>
              </Link>
            )}
          </div>

          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              if (quickQuery.trim()) void openLookup(quickQuery.trim(), '', captureContext(quickQuery.trim(), '', { kind: 'manual', name: 'Tra nhanh' }))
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

        {(cloudStatus || cloudErr) && (
          <div className={`alert ${cloudErr ? 'alert-warn' : 'alert-info'} small`}>
            {cloudErr || cloudStatus}
          </div>
        )}

        {showCloudDocs && (
          <div className="ex-box stack" style={{ gap: 8 }}>
            <div className="between">
              <strong className="small">PDF trên GitHub ({syncBinding?.repository.owner}/{syncBinding?.repository.name})</strong>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowCloudDocs(false)}>
                <X size={14} />
              </button>
            </div>
            {cloudDocs.length === 0 ? (
              <div className="muted small">{cloudBusy ? 'Đang tải danh sách…' : 'Chưa có PDF nào trên GitHub.'}</div>
            ) : (
              <div className="row">
                {cloudDocs.map((doc) => (
                  <button
                    key={doc.path}
                    type="button"
                    className="btn btn-sm"
                    disabled={cloudBusy || pdfLoading}
                    onClick={() => void handleOpenCloudPdf(doc)}
                  >
                    <FileText size={14} />
                    <span>{doc.name} ({(doc.size / 1024 / 1024).toFixed(1)} MB)</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {localDocs.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            <div className="small muted">Tài liệu PDF đã mở gần đây trên máy này (bấm để mở tiếp đúng trang cũ):</div>
            <div className="row">
              {localDocs.map((doc) => (
                <div key={doc.id} className="row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className={`chip ${pdfName === doc.name ? 'active' : ''}`}
                    disabled={pdfLoading || ocrProgress !== null}
                    onClick={() => void handleReopenLocal(doc.id)}
                  >
                    <FileText size={13} />
                    <span>{doc.name} · Tr.{doc.lastPage}/{doc.numPages}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '4px 6px' }}
                    title="Xóa khỏi danh sách gần đây"
                    onClick={() => {
                      if (currentLocalDocIdRef.current === doc.id) currentLocalDocIdRef.current = null
                      void deleteLocalPdf(doc.id)
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {readingSource.kind === 'text' && (
          <label className="stack small" style={{ gap: 4 }}>
            Tên bài / nguồn văn bản (lưu cùng câu)
            <input className="input" value={readingSource.name} onChange={(e) => {
              setDocumentTitle(e.target.value)
              setReadingSource({ kind: 'text', name: e.target.value })
            }} placeholder="Ví dụ: ETS Test 1 · Part 7" />
          </label>
        )}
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
                    if (pdfDocRef.current && !pdfLoading && ocrProgress === null && n >= 1 && n <= pdfPages) {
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
                  const indices = hits.map((h) => h.idx)
                  setSelectedBoxes(new Set(indices))
                  setSelectedRange([Math.min(...indices), Math.max(...indices)])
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
                      setSelectedRange([i, i])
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
                const selection = window.getSelection()
                const sel = selection?.toString().trim() ?? ''
                const words = sel.split(/\s+/).filter(Boolean)
                if (words.length >= 2 && words.length <= 12 && sel.length <= 120 && /[a-zA-Z]/.test(sel)) {
                  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
                  const startElement = range?.startContainer.nodeType === Node.TEXT_NODE
                    ? range.startContainer.parentElement : range?.startContainer as Element | undefined
                  const tokenOffset = startElement?.closest('[data-reader-offset]')?.getAttribute('data-reader-offset')
                  // Using the selection's position avoids attaching the first occurrence of a repeated phrase.
                  const pos = tokenOffset != null ? Number(tokenOffset) + (range?.startOffset ?? 0) : text.indexOf(sel)
                  const ctx = pos >= 0 ? extractSentence(text, pos) : sel
                  void openLookup(sel, ctx)
                }
              }}
            >
              <div className="muted small" style={{ marginBottom: 10 }}>
                Chạm vào 1 từ hoặc bôi đen cả cụm từ để tra nghĩa, đồng nghĩa, word family và thêm vào Ôn tập (từ gạch chân là từ trong kho chưa học):
              </div>
              {tokens.map((tok, i) => {
                if (!tok.isWord) return <span key={i} data-reader-offset={tok.offset}>{tok.text}</span>
                const clean = normalizeToken(tok.text)
                const local = clean.length >= 3 ? findLocalWord(clean, allWords) : undefined
                const isUnlearned = local && !cardMap.has(local.id)
                const isActive = lookup?.word.toLowerCase() === (local?.word.toLowerCase() ?? clean)
                return (
                  <span
                    key={i}
                    data-reader-offset={tok.offset}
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

        <div className="card stack reader-panel">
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

              {viewMode === 'page' && selectedRange && wordBoxes.length > 0 && (
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={selectedRange[0] <= 0 || selectedRange[1] - selectedRange[0] + 1 >= 6}
                    onClick={() => {
                      const nextStart = selectedRange[0] - 1
                      const end = selectedRange[1]
                      const nextSet = new Set<number>()
                      const parts: string[] = []
                      for (let idx = nextStart; idx <= end; idx++) {
                        nextSet.add(idx)
                        const cleaned = wordBoxes[idx]?.text.replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
                        if (cleaned) parts.push(cleaned)
                      }
                      const phrase = parts.join(' ')
                      if (!phrase) return
                      setSelectedBoxes(nextSet)
                      setSelectedRange([nextStart, end])
                      void openLookup(phrase, wordBoxes[nextStart]?.context || sentenceDraft)
                    }}
                  >
                    ← Thêm từ trước
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={selectedRange[1] >= wordBoxes.length - 1 || selectedRange[1] - selectedRange[0] + 1 >= 6}
                    onClick={() => {
                      const start = selectedRange[0]
                      const nextEnd = selectedRange[1] + 1
                      const nextSet = new Set<number>()
                      const parts: string[] = []
                      for (let idx = start; idx <= nextEnd; idx++) {
                        nextSet.add(idx)
                        const cleaned = wordBoxes[idx]?.text.replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
                        if (cleaned) parts.push(cleaned)
                      }
                      const phrase = parts.join(' ')
                      if (!phrase) return
                      setSelectedBoxes(nextSet)
                      setSelectedRange([start, nextEnd])
                      void openLookup(phrase, wordBoxes[start]?.context || sentenceDraft)
                    }}
                  >
                    Thêm từ sau →
                  </button>
                </div>
              )}

              <label className="stack" style={{ gap: 4 }}>
                <span className="small muted">Nghĩa tiếng Việt (có thể sửa lại cho sát ngữ cảnh):</span>
                <input
                  className="input"
                  value={meaningDraft}
                  onChange={(e) => setMeaningDraft(e.target.value)}
                  placeholder="Nhập nghĩa tiếng Việt..."
                />
              </label>

              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleSaveToReview()}>
                {saving ? null : existingCard?.status === 'learning' ? <Check size={16} /> : <Plus size={16} />}
                <span>
                  {saving
                    ? 'Đang lưu...'
                    : existingCard
                      ? 'Lưu ngữ cảnh (giữ nguyên lịch ôn)'
                      : 'Lưu từ + ngữ cảnh vào FSRS'}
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

              {lookup.senses && lookup.senses.length > 1 && (
                <div className="stack" style={{ gap: 4 }}>
                  <span className="small muted">Chọn nghĩa sát câu đang đọc ({lookup.senses.length} nghĩa):</span>
                  <div className="row">
                    {lookup.senses.map((s, idx) => {
                      const active = lookup.pos === s.pos && lookup.definition_en === s.definition_en
                      return (
                        <button
                          key={`${s.pos}-${idx}`}
                          type="button"
                          className={`chip ${active ? 'active' : ''}`}
                          onClick={() => setLookup({ ...lookup, pos: s.pos, definition_en: s.definition_en })}
                        >
                          {s.pos} #{idx + 1}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {lookup.definition_en && (
                <div className="small">
                  <strong>Định nghĩa ({lookup.pos}):</strong> <span className="muted">{lookup.definition_en}</span>
                </div>
              )}

              {lookup.synonyms.length > 0 && (
                <div className="stack" style={{ gap: 4 }}>
                  <span className="small">
                    <strong>Từ đồng nghĩa (Free Dictionary):</strong>
                  </span>
                  <div className="row">
                    {lookup.synonyms.map((s) => (
                      <button key={s} type="button" className="chip" onClick={() => { setSelectedRange(null); void openLookup(s, sentenceDraft, lookupContext ? { ...lookupContext, selectedText: s } : undefined) }}>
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

              {lookupContext && (
                <div className="ex-box stack" style={{ gap: 6 }}>
                  <div className="between">
                    <strong className="small">{readingSourceLabel(lookupContext.source)}</strong>
                    {(sentenceDraft || lookupContext.originalSentence) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={translatingSentence}
                        onClick={async () => {
                          setTranslatingSentence(true)
                          const tr = await translateEnToVi(sentenceDraft || lookupContext.originalSentence)
                          setSentenceVi(tr || 'Chưa dịch được câu này.')
                          setTranslatingSentence(false)
                        }}
                      >
                        <Languages size={14} />
                        <span>{translatingSentence ? 'Đang dịch…' : 'Dịch câu này'}</span>
                      </button>
                    )}
                  </div>
                  {lookupContext.originalSentence && (
                    <div className="small">
                      <HighlightedSentence en={lookupContext.originalSentence} target={lookupContext.selectedText} />
                    </div>
                  )}
                  {sentenceVi && <div className="small muted"><em>{sentenceVi}</em></div>}
                </div>
              )}
              <label className="stack" style={{ gap: 4 }}>
                <span className="small muted">Câu ngữ cảnh lưu kèm (có thể sửa lỗi OCR, không thay câu gốc):</span>
                <textarea
                  className="input small"
                  rows={2}
                  value={sentenceDraft}
                  onChange={(e) => setSentenceDraft(e.target.value)}
                />
              </label>
            </div>
          )}
          {saveErr && <div className="alert alert-warn small" role="alert">{saveErr}</div>}
        </div>
      </div>
    </div>
  )
}
