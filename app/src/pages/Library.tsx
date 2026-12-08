import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { TOPICS } from '../lib/data'
import { useAllWords } from '../lib/useAllWords'
import { db, type OverrideRow } from '../lib/db'
import type { Word } from '../lib/types'
import { AudioBtn, WordDetailCard } from '../components/WordHelpers'

export default function Library() {
  const { allWords } = useAllWords()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const overridesList = useLiveQuery(() => db.overrides.toArray(), []) ?? []

  const [q, setQ] = useState('')
  const [band, setBand] = useState<string>('ALL')
  const [topic, setTopic] = useState<string>('ALL')
  const [status, setStatus] = useState<string>('ALL')
  const [selected, setSelected] = useState<Word | null>(null)
  const [limit, setLimit] = useState(60)

  const cardMap = useMemo(() => new Map(cards.map((c) => [c.wordId, c])), [cards])
  const overrides = useMemo(
    () => new Map<string, OverrideRow>(overridesList.map((o) => [o.wordId, o])),
    [overridesList],
  )

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase()
    return allWords.filter((w) => {
      if (band !== 'ALL' && w.band !== band) return false
      if (topic !== 'ALL' && w.topic !== topic) return false
      const st = cardMap.get(w.id)?.status ?? 'new'
      if (status !== 'ALL' && st !== status) return false
      if (query) {
        const m = (overrides.get(w.id)?.meaning_vi ?? w.meaning_vi).toLowerCase()
        if (!w.word.toLowerCase().includes(query) && !m.includes(query)) return false
      }
      return true
    })
  }, [allWords, q, band, topic, status, cardMap, overrides])

  return (
    <div className="stack">
      <h1>Thư viện từ vựng ({allWords.length} từ)</h1>

      <div className="card stack">
        <input
          className="input"
          placeholder="Tìm từ tiếng Anh hoặc nghĩa tiếng Việt..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="grid-3">
          <select className="input" value={band} onChange={(e) => setBand(e.target.value)}>
            <option value="ALL">Tất cả band</option>
            <option value="B4">B4 — TOEIC cốt lõi</option>
            <option value="B5">B5 — TOEIC trung cấp</option>
            <option value="B6">B6 — TOEIC nâng cao</option>
            <option value="B7">B7 — TOEIC 800+ Kinh doanh</option>
            <option value="B8">B8 — Học thuật Part 7</option>
            <option value="B9">B9 — C1 & Phrasal 900+</option>
          </select>
          <select className="input" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="ALL">Tất cả chủ đề</option>
            <option value="Từ tự thêm">Từ tự thêm (PDF/Web)</option>
            {TOPICS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ALL">Tất cả trạng thái</option>
            <option value="new">Chưa học</option>
            <option value="learning">Đang ôn</option>
            <option value="known">Đã biết</option>
          </select>
        </div>
        <div className="muted small">Hiển thị {Math.min(limit, filtered.length)} / {filtered.length} từ</div>
      </div>

      <div className="stack" style={{ gap: 8 }}>
        {filtered.slice(0, limit).map((w) => {
          const c = cardMap.get(w.id)
          const ov = overrides.get(w.id)
          return (
            <div
              key={w.id}
              className="card between"
              style={{ padding: '12px 14px', cursor: 'pointer' }}
              onClick={() => setSelected(w)}
            >
              <div>
                <div className="row">
                  <strong>{w.word}</strong>
                  <span className="muted small">{w.ipa}</span>
                  <span className="chip">{w.band}</span>
                  {c?.status === 'learning' && <span className="chip active">Đang ôn</span>}
                  {c?.status === 'known' && <span className="chip success">Đã biết</span>}
                </div>
                <div className="muted small">
                  {ov?.meaning_vi ?? w.meaning_vi} · {w.topic}
                </div>
              </div>
              <div onClick={(e) => e.stopPropagation()}>
                <AudioBtn src={w.audio?.word_f ?? w.audio?.word_m} label="Nghe" />
              </div>
            </div>
          )
        })}
      </div>

      {filtered.length > limit && (
        <button type="button" className="btn" onClick={() => setLimit((l) => l + 60)}>
          Xem thêm 60 từ
        </button>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal stack" onClick={(e) => e.stopPropagation()}>
            <div className="between">
              <strong>Chi tiết từ vựng</strong>
              <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>
                Đóng
              </button>
            </div>
            <WordDetailCard word={selected} override={overrides.get(selected.id)} />
          </div>
        </div>
      )}
    </div>
  )
}
