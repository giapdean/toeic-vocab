import { db } from './db'

export const READER_CONTEXTS_KEY = 'readerContexts'
export interface ReadingSource {
  kind: 'pdf' | 'image' | 'text' | 'manual'
  name: string
  page?: number
}
export interface ContextCapture {
  selectedText: string
  originalSentence: string
  source: ReadingSource
  capturedAt: number
}
export interface ReadingContext extends ContextCapture {
  id: string
  sentence: string
  meaningVi?: string
}
export interface ReaderContexts {
  version: 1
  byWordId: Record<string, ReadingContext[]>
}

/** Snapshot before starting a lookup; never keep a reference to mutable page state. */
export function captureContext(selectedText: string, sentence: string, source: ReadingSource): ContextCapture {
  return { selectedText, originalSentence: sentence, source: { ...source }, capturedAt: Date.now() }
}

function isContext(value: unknown): value is ReadingContext {
  if (!value || typeof value !== 'object') return false
  const c = value as ReadingContext
  return typeof c.id === 'string' && typeof c.sentence === 'string'
    && typeof c.originalSentence === 'string' && typeof c.selectedText === 'string'
    && Number.isFinite(c.capturedAt) && !!c.source && typeof c.source.name === 'string'
    && ['pdf', 'image', 'text', 'manual'].includes(c.source.kind)
    && (c.source.page === undefined || (Number.isSafeInteger(c.source.page) && c.source.page > 0))
    && (c.meaningVi === undefined || typeof c.meaningVi === 'string')
}

export function decodeReaderContexts(value: unknown): ReaderContexts {
  const empty: ReaderContexts = { version: 1, byWordId: Object.create(null) }
  if (!value || typeof value !== 'object') return empty
  const data = value as ReaderContexts
  if (data.version !== 1 || !data.byWordId || typeof data.byWordId !== 'object') return empty
  for (const [id, contexts] of Object.entries(data.byWordId)) {
    if (Array.isArray(contexts)) empty.byWordId[id] = contexts.filter(isContext)
  }
  return empty
}

export async function getReadingContexts(wordId: string): Promise<ReadingContext[]> {
  const row = await db.kv.get(READER_CONTEXTS_KEY)
  return decodeReaderContexts(row?.value).byWordId[wordId] ?? []
}

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
export function appendReadingContext(data: ReaderContexts, wordId: string, capture: ContextCapture, sentence: string, meaningVi: string): ReaderContexts {
  const existing = data.byWordId[wordId] ?? []
  const same = existing.find((c) => c.source.kind === capture.source.kind
    && c.source.name === capture.source.name && c.source.page === capture.source.page
    && normalized(c.originalSentence) === normalized(capture.originalSentence)
    && normalized(c.selectedText) === normalized(capture.selectedText))
  const context: ReadingContext = {
    ...capture, source: { ...capture.source },
    id: same?.id ?? crypto.randomUUID(),
    capturedAt: same?.capturedAt ?? capture.capturedAt,
    sentence: sentence.trim(), meaningVi: meaningVi.trim(),
  }
  return { version: 1, byWordId: { ...data.byWordId, [wordId]: same
    ? existing.map((c) => c.id === same.id ? context : c)
    : [...existing, context] } }
}

export function readingSourceLabel(source: ReadingSource): string {
  const kind = { pdf: 'PDF', image: 'Ảnh OCR', text: 'Văn bản', manual: 'Tra nhanh' }[source.kind]
  return `${kind}: ${source.name}${source.kind === 'pdf' && source.page ? ` · trang ${source.page}` : ''}`
}

export function readerContextLink(wordId: string, contextId: string): string {
  return `/reader?${new URLSearchParams({ wordId, contextId })}`
}
