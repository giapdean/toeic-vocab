import { useState, type ChangeEvent } from 'react'
import { Check, Image as ImageIcon, Pencil, Volume2, X } from 'lucide-react'
import type { Word } from '../lib/types'
import { db, type OverrideRow } from '../lib/db'
import { hiResImage, playAudio } from '../lib/media'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { getReadingContexts, readerContextLink, readingSourceLabel } from '../lib/readerContexts'

export function AudioBtn({
  src,
  label = 'Nghe',
  className = '',
}: {
  src?: string
  label?: string
  className?: string
}) {
  if (!src) return null
  return (
    <button
      type="button"
      className={`btn btn-sm ${className}`}
      onClick={() => void playAudio(src)}
    >
      <Volume2 size={15} />
      <span>{label}</span>
    </button>
  )
}

export function HighlightedSentence({ en, target }: { en: string; target?: string }) {
  if (!target || !en.includes(target)) return <>{en}</>
  const idx = en.indexOf(target)
  return (
    <>
      {en.slice(0, idx)}
      <span className="target-hl">{target}</span>
      {en.slice(idx + target.length)}
    </>
  )
}

export function ImagePickerModal({
  word,
  currentUrl,
  onClose,
}: {
  word: Word
  currentUrl?: string
  onClose: () => void
}) {
  const [urlInput, setUrlInput] = useState('')

  async function saveImage(url?: string) {
    const existing = await db.overrides.get(word.id)
    await db.overrides.put({ ...existing, wordId: word.id, imageUrl: url })
    onClose()
  }

  function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') void saveImage(reader.result)
    }
    reader.readAsDataURL(file)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal stack" onClick={(e) => e.stopPropagation()}>
        <div className="between">
          <h3>Đổi ảnh minh hoạ: {word.word}</h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={15} />
            <span>Đóng</span>
          </button>
        </div>

        {word.images.length > 0 ? (
          <div className="options-img-grid">
            {word.images.map((im, idx) => (
              <button
                key={idx}
                type="button"
                className={`opt-btn opt-img-btn ${currentUrl === im.url ? 'correct' : ''}`}
                onClick={() => void saveImage(im.url)}
              >
                <img src={hiResImage(im.thumb || im.url, 400)} alt={word.word} loading="lazy" />
                <span className="small muted" style={{ padding: '4px 6px' }}>
                  {im.credit}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">Chưa có ảnh gợi ý cho từ này. Bạn có thể dán URL hoặc tải ảnh lên bên dưới.</p>
        )}

        <div className="stack" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <label className="small muted">Hoặc dán link ảnh (từ Google Images, web...):</label>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="https://..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!urlInput.trim()}
              onClick={() => void saveImage(urlInput.trim())}
            >
              Lưu URL
            </button>
          </div>
          <label className="small muted">Hoặc tải ảnh từ máy:</label>
          <input type="file" accept="image/*" onChange={handleFile} />
        </div>
      </div>
    </div>
  )
}

export function WordDetailCard({
  word,
  override,
  actions,
}: {
  word: Word
  override?: OverrideRow
  actions?: React.ReactNode
}) {
  const [pickImg, setPickImg] = useState(false)
  const contexts = useLiveQuery(() => getReadingContexts(word.id), [word.id]) ?? []
  const [editingMeaning, setEditingMeaning] = useState(false)
  const [meaningDraft, setMeaningDraft] = useState(override?.meaning_vi ?? word.meaning_vi)

  const imgUrl = hiResImage(override?.imageUrl || word.images[0]?.url)
  const meaning = override?.meaning_vi || word.meaning_vi

  async function saveMeaning() {
    const existing = await db.overrides.get(word.id)
    await db.overrides.put({
      ...existing,
      wordId: word.id,
      meaning_vi: meaningDraft.trim() || undefined,
    })
    setEditingMeaning(false)
  }

  return (
    <div className="card stack">
      {imgUrl ? (
        <div className="word-photo-wrap">
          <img className="word-photo" src={imgUrl} alt={word.word} />
          <button
            type="button"
            className="btn btn-sm"
            style={{ position: 'absolute', right: 10, bottom: 10, background: 'rgba(255,255,255,0.92)' }}
            onClick={() => setPickImg(true)}
          >
            <ImageIcon size={15} />
            <span>Đổi ảnh</span>
          </button>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn btn-sm" onClick={() => setPickImg(true)}>
            <ImageIcon size={15} />
            <span>Thêm ảnh minh hoạ</span>
          </button>
        </div>
      )}

      <div className="between">
        <div>
          <div className="row">
            <h1 style={{ margin: 0, fontSize: '1.7rem' }}>{word.word}</h1>
            <span className="chip active">{word.pos}</span>
            <span className="chip">{word.band}</span>
            <span className="muted">{word.ipa}</span>
          </div>
          <div className="muted small" style={{ marginTop: 2 }}>{word.topic}</div>
        </div>
        <div className="row">
          <AudioBtn src={word.audio?.word_f} label="Giọng nữ (US)" />
          <AudioBtn src={word.audio?.word_m} label="Giọng nam (US)" />
        </div>
      </div>

      <div>
        {editingMeaning ? (
          <div className="row">
            <input
              className="input"
              style={{ flex: 1 }}
              value={meaningDraft}
              onChange={(e) => setMeaningDraft(e.target.value)}
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveMeaning()}>
              <Check size={15} />
              <span>Lưu</span>
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setEditingMeaning(false)}>
              Hủy
            </button>
          </div>
        ) : (
          <div className="row">
            <strong style={{ fontSize: '1.2rem', color: 'var(--primary-dark)' }}>{meaning}</strong>
            {word.meaning_vi_extra && <span className="muted">({word.meaning_vi_extra})</span>}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setMeaningDraft(meaning)
                setEditingMeaning(true)
              }}
            >
              <Pencil size={14} />
              <span>Sửa nghĩa</span>
            </button>
          </div>
        )}
        <div className="muted small" style={{ marginTop: 4 }}>
          {word.definition_en}
        </div>
      </div>

      {contexts.length > 0 && (
        <section className="stack" aria-label="Ngữ cảnh đã lưu" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Câu bạn đã gặp ({contexts.length})</h3>
          {contexts.map((context) => (
            <div key={context.id} className="ex-box stack" style={{ gap: 6 }}>
              <strong className="small">{readingSourceLabel(context.source)}</strong>
              <div><HighlightedSentence en={context.sentence || context.originalSentence} target={context.selectedText} /></div>
              {context.meaningVi && <div className="muted small">Nghĩa trong ngữ cảnh: {context.meaningVi}</div>}
              {context.originalSentence && context.originalSentence !== context.sentence && (
                <details className="small muted"><summary>Câu gốc trước khi sửa</summary><p>{context.originalSentence}</p></details>
              )}
              <Link to={readerContextLink(word.id, context.id)} className="small">Quay lại nguồn{context.source.kind === 'pdf' || context.source.kind === 'image' ? ' (chọn lại file)' : ''} →</Link>
            </div>
          ))}
        </section>
      )}

      <div className="stack" style={{ gap: 8 }}>
        {word.examples.map((ex, i) => (
          <div key={i} className="ex-box">
            <div className="between" style={{ alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 500 }}>
                  <HighlightedSentence en={ex.en} target={ex.target} />
                </div>
                <div className="muted small" style={{ marginTop: 2 }}>{ex.vi}</div>
              </div>
              <AudioBtn src={i === 0 ? word.audio?.ex1 : word.audio?.ex2} label="Nghe câu" />
            </div>
          </div>
        ))}
      </div>

      {(word.collocations.length > 0 || word.word_family.length > 0) && (
        <div className="row small muted">
          {word.collocations.length > 0 && <span>Cụm từ: {word.collocations.join(' · ')}</span>}
          {word.word_family.length > 0 && <span>| Gia đình từ: {word.word_family.join(', ')}</span>}
        </div>
      )}

      {actions}

      {pickImg && <ImagePickerModal word={word} currentUrl={imgUrl} onClose={() => setPickImg(false)} />}
    </div>
  )
}
