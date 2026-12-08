import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ORDERED_DECK } from '../lib/data'
import { useAllWords } from '../lib/useAllWords'
import { db } from '../lib/db'
import { isWeak } from '../lib/reviewFilter'
import { addDays, startOfDay, toYmd } from '../lib/roadmap'

export default function Stats() {
  const { wordById } = useAllWords()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const logs = useLiveQuery(() => db.logs.toArray(), []) ?? []

  const cardMap = useMemo(() => new Map(cards.map((c) => [c.wordId, c])), [cards])

  const bandStats = useMemo(() => {
    return (['B4', 'B5', 'B6', 'B7', 'B8', 'B9'] as const).map((b) => {
      const words = ORDERED_DECK.filter((w) => w.band === b)
      const done = words.filter((w) => cardMap.has(w.id)).length
      return { band: b, total: words.length, done, pct: words.length ? Math.round((done / words.length) * 100) : 0 }
    })
  }, [cardMap])

  const last14 = useMemo(() => {
    const today = startOfDay(new Date())
    const counts = new Map<string, number>()
    for (const l of logs) {
      if (l.mode === 'placement') continue
      const k = toYmd(new Date(l.ts))
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    const days = []
    for (let i = 13; i >= 0; i--) {
      const d = addDays(today, -i)
      const k = toYmd(d)
      days.push({ day: k.slice(5), count: counts.get(k) ?? 0 })
    }
    return days
  }, [logs])

  const weakWords = useMemo(
    () => cards.filter((c) => c.status === 'learning' && isWeak(c) && wordById.has(c.wordId)),
    [cards, wordById],
  )

  const nonPlacement = logs.filter((l) => l.mode !== 'placement')
  const correctTotal = nonPlacement.filter((l) => l.correct).length
  const acc = nonPlacement.length ? Math.round((correctTotal / nonPlacement.length) * 100) : 0
  const maxDay = Math.max(1, ...last14.map((d) => d.count))

  return (
    <div className="stack">
      <h1>Thống kê học tập</h1>

      <div className="grid-3">
        <div className="card">
          <span className="muted small">Tổng lượt luyện tập</span>
          <div className="big-num">{nonPlacement.length}</div>
        </div>
        <div className="card">
          <span className="muted small">Độ chính xác</span>
          <div className="big-num">{acc}%</div>
        </div>
        <div className="card">
          <span className="muted small">Từ đang yếu</span>
          <div className="big-num" style={{ color: 'var(--warn)' }}>
            {weakWords.length}
          </div>
        </div>
      </div>

      <div className="card stack">
        <h2>Tiến độ theo band TOEIC</h2>
        {bandStats.map((s) => (
          <div key={s.band} className="stack" style={{ gap: 4 }}>
            <div className="between small">
              <strong>{s.band}</strong>
              <span className="muted">
                {s.done} / {s.total} ({s.pct}%)
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${s.pct}%` }} />
            </div>
          </div>
        ))}
      </div>

      <div className="card stack">
        <h2>Hoạt động 14 ngày gần nhất</h2>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 120, paddingTop: 10 }}>
          {last14.map((d) => (
            <div
              key={d.day}
              style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}
            >
              <div
                title={`${d.day}: ${d.count} lượt`}
                style={{
                  width: '100%',
                  height: `${Math.max(4, Math.round((d.count / maxDay) * 84))}%`,
                  background: d.count > 0 ? 'var(--primary)' : '#e2e8f0',
                  borderRadius: 4,
                }}
              />
              <span style={{ fontSize: '0.65rem', color: 'var(--muted)' }}>{d.day.slice(3)}</span>
            </div>
          ))}
        </div>
      </div>

      {weakWords.length > 0 && (
        <div className="card stack">
          <h2>Danh sách từ hay sai / cần chú ý</h2>
          <div className="row">
            {weakWords.slice(0, 30).map((c) => {
              const w = wordById.get(c.wordId)!
              return (
                <span key={c.wordId} className="chip warn">
                  {w.word} ({c.correct}/{c.correct + c.wrong})
                </span>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
