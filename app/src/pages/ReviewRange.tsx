import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { useAllWords } from '../lib/useAllWords'
import { db, DEFAULT_SETTINGS, getSettings, type OverrideRow } from '../lib/db'
import { reviewExercise, type Exercise } from '../lib/exercises'
import { createMediaCtx } from '../lib/media'
import {
  filterByRange,
  PRESETS,
  presetRange,
  type RangeBasis,
  type RangePreset,
  type RangeSubset,
} from '../lib/reviewFilter'
import { addDays, toYmd } from '../lib/roadmap'
import { gradeFromReview, reviveCard, schedule } from '../lib/srs'
import { ExerciseRunner } from '../components/ExerciseRunner'

export default function ReviewRange() {
  const { allWords, wordById } = useAllWords()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const logs = useLiveQuery(() => db.logs.toArray(), []) ?? []
  const overridesList = useLiveQuery(() => db.overrides.toArray(), [])
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS

  const [preset, setPreset] = useState<RangePreset>('7d')
  const [fromDate, setFromDate] = useState(() => toYmd(addDays(new Date(), -7)))
  const [toDate, setToDate] = useState(() => toYmd(new Date()))
  const [basis, setBasis] = useState<RangeBasis>('learned')
  const [subset, setSubset] = useState<RangeSubset>('all')

  const [queue, setQueue] = useState<string[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [exercise, setExercise] = useState<Exercise | null>(null)
  const [stats, setStats] = useState({ correct: 0, wrong: 0 })
  const [done, setDone] = useState(false)

  const overrides = useMemo(
    () => new Map<string, OverrideRow>((overridesList ?? []).map((o) => [o.wordId, o])),
    [overridesList],
  )
  const media = useMemo(() => createMediaCtx(overrides, settings), [overrides, settings])

  const matchedIds = useMemo(() => {
    try {
      const range = presetRange(preset, new Date(), { from: fromDate, to: toDate })
      return filterByRange(cards, logs, range, basis, subset).filter((id) => wordById.has(id))
    } catch {
      return []
    }
  }, [cards, logs, preset, fromDate, toDate, basis, subset, wordById])

  function start() {
    if (matchedIds.length === 0) return
    setQueue(matchedIds)
    setIdx(0)
    setStats({ correct: 0, wrong: 0 })
    setDone(false)
    setExercise(reviewExercise(wordById.get(matchedIds[0])!, allWords, media))
  }

  async function handleDone(res: { correct: boolean; ms: number }) {
    if (!queue || !exercise) return
    const wid = queue[idx]
    const now = Date.now()
    const row = await db.cards.get(wid)
    const grade = gradeFromReview(res.correct, res.ms, exercise.type === 'dictation')

    if (row) {
      const nextFsrs = schedule(reviveCard(row.fsrs), grade, new Date(now))
      await db.cards.put({
        ...row,
        fsrs: nextFsrs,
        due: nextFsrs.due.getTime(),
        lastReviewedAt: now,
        correct: row.correct + (res.correct ? 1 : 0),
        wrong: row.wrong + (res.correct ? 0 : 1),
      })
    }
    await db.logs.add({
      wordId: wid,
      ts: now,
      mode: 'range',
      exercise: exercise.type,
      correct: res.correct,
      rating: grade,
      ms: res.ms,
    })

    setStats((s) => ({
      correct: s.correct + (res.correct ? 1 : 0),
      wrong: s.wrong + (res.correct ? 0 : 1),
    }))

    if (idx + 1 < queue.length) {
      const nextIdx = idx + 1
      setIdx(nextIdx)
      setExercise(reviewExercise(wordById.get(queue[nextIdx])!, allWords, media))
    } else {
      setQueue(null)
      setExercise(null)
      setDone(true)
    }
  }

  if (queue && exercise) {
    return (
      <div className="stack">
        <div className="between">
          <h2>
            Ôn theo khoảng ngày ({idx + 1} / {queue.length})
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setQueue(null)
              setExercise(null)
            }}
          >
            Thoát
          </button>
        </div>
        <ExerciseRunner exercise={exercise} autoplay={settings.autoplay} onDone={(r) => void handleDone(r)} />
      </div>
    )
  }

  if (done) {
    return (
      <div className="card stack">
        <h1>Hoàn thành ôn tập!</h1>
        <p className="muted">
          Đúng: <strong>{stats.correct}</strong> · Sai: <strong>{stats.wrong}</strong>
        </p>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => setDone(false)}>
            Chọn khoảng ngày khác
          </button>
          <Link to="/" className="btn">
            Về tổng quan
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="stack">
      <h1>Ôn lại theo khoảng ngày</h1>

      <div className="card stack">
        <div>
          <div className="small muted" style={{ marginBottom: 6 }}>
            Chọn mốc thời gian:
          </div>
          <div className="row">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`chip ${preset === p.id ? 'active' : ''}`}
                onClick={() => setPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {preset === 'custom' && (
          <div className="grid-2">
            <label className="stack" style={{ gap: 4 }}>
              <span className="small muted">Từ ngày</span>
              <input type="date" className="input" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="small muted">Đến ngày</span>
              <input type="date" className="input" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </label>
          </div>
        )}

        <div className="grid-2">
          <div>
            <div className="small muted" style={{ marginBottom: 6 }}>
              Lọc theo:
            </div>
            <div className="row">
              <button
                type="button"
                className={`chip ${basis === 'learned' ? 'active' : ''}`}
                onClick={() => setBasis('learned')}
              >
                Ngày học lần đầu
              </button>
              <button
                type="button"
                className={`chip ${basis === 'reviewed' ? 'active' : ''}`}
                onClick={() => setBasis('reviewed')}
              >
                Ngày ôn gần nhất
              </button>
            </div>
          </div>

          <div>
            <div className="small muted" style={{ marginBottom: 6 }}>
              Nhóm từ:
            </div>
            <div className="row">
              {(
                [
                  ['all', 'Tất cả'],
                  ['wrong', 'Từng làm sai'],
                  ['weak', 'Từ yếu'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`chip ${subset === id ? 'active' : ''}`}
                  onClick={() => setSubset(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="between" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <div>
            Tìm thấy <strong>{matchedIds.length}</strong> từ phù hợp
          </div>
          <button type="button" className="btn btn-primary" disabled={matchedIds.length === 0} onClick={start}>
            Bắt đầu ôn ({matchedIds.length} từ)
          </button>
        </div>
      </div>

      {matchedIds.length > 0 && (
        <div className="card stack">
          <h3>Xem trước danh sách ({matchedIds.length} từ)</h3>
          <div className="row">
            {matchedIds.slice(0, 40).map((id) => {
              const w = wordById.get(id)!
              return (
                <span key={id} className="chip">
                  {w.word} — <span className="muted">{w.meaning_vi}</span>
                </span>
              )
            })}
            {matchedIds.length > 40 && <span className="muted small">... và {matchedIds.length - 40} từ nữa</span>}
          </div>
        </div>
      )}
    </div>
  )
}
