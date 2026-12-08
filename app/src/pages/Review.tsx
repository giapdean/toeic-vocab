import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useSearchParams } from 'react-router-dom'
import { CalendarClock, Repeat, Zap } from 'lucide-react'
import { db, DEFAULT_SETTINGS, getDueCards, getSettings, type OverrideRow } from '../lib/db'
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
import { useAllWords } from '../lib/useAllWords'
import { ExerciseRunner } from '../components/ExerciseRunner'

export default function Review({ defaultTab }: { defaultTab?: 'srs' | 'range' }) {
  const { allWords, wordById } = useAllWords()
  const [searchParams, setSearchParams] = useSearchParams()
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? []
  const logs = useLiveQuery(() => db.logs.toArray(), []) ?? []
  const dueCards = useLiveQuery(() => getDueCards(), []) ?? []
  const allLearning = useLiveQuery(() => db.cards.where('status').equals('learning').sortBy('due'), []) ?? []
  const overridesList = useLiveQuery(() => db.overrides.toArray(), [])
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS

  const initialTab = defaultTab ?? (searchParams.get('tab') === 'range' ? 'range' : 'srs')
  const [tab, setTab] = useState<'srs' | 'range'>(initialTab)

  useEffect(() => {
    const t = searchParams.get('tab')
    if (t === 'range' || t === 'srs') setTab(t)
  }, [searchParams])

  // Range filter state
  const [preset, setPreset] = useState<RangePreset>('7d')
  const [fromDate, setFromDate] = useState(() => toYmd(addDays(new Date(), -7)))
  const [toDate, setToDate] = useState(() => toYmd(new Date()))
  const [basis, setBasis] = useState<RangeBasis>('learned')
  const [subset, setSubset] = useState<RangeSubset>('all')

  // Active quiz session state
  const [queue, setQueue] = useState<string[] | null>(null)
  const [sessionMode, setSessionMode] = useState<'srs' | 'range'>('srs')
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

  function switchTab(next: 'srs' | 'range') {
    setTab(next)
    setDone(false)
    if (searchParams.has('tab')) setSearchParams({ tab: next }, { replace: true })
  }

  function startSession(ids: string[], mode: 'srs' | 'range') {
    const valid = ids.filter((id) => wordById.has(id))
    if (valid.length === 0) return
    setSessionMode(mode)
    setQueue(valid)
    setIdx(0)
    setStats({ correct: 0, wrong: 0 })
    setDone(false)
    setExercise(reviewExercise(wordById.get(valid[0])!, allWords, media))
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
      mode: sessionMode,
      exercise: exercise.type,
      correct: res.correct,
      rating: grade,
      ms: res.ms,
    })

    setStats((s) => ({
      correct: s.correct + (res.correct ? 1 : 0),
      wrong: s.wrong + (res.correct ? 0 : 1),
    }))

    const nextQueue = sessionMode === 'srs' && !res.correct ? [...queue, wid] : queue
    if (idx + 1 < nextQueue.length) {
      setQueue(nextQueue)
      const nextIdx = idx + 1
      setIdx(nextIdx)
      setExercise(reviewExercise(wordById.get(nextQueue[nextIdx])!, allWords, media))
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
            {sessionMode === 'srs' ? 'Ôn theo lịch' : 'Ôn theo khoảng ngày'} ({idx + 1} / {queue.length})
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
        <h1>Đã ôn xong phiên tập!</h1>
        <p className="muted">
          Đúng: <strong>{stats.correct}</strong> · Sai: <strong>{stats.wrong}</strong>
        </p>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => setDone(false)}>
            Tiếp tục ôn tập
          </button>
          <Link to="/" className="btn">
            Về tổng quan
          </Link>
        </div>
      </div>
    )
  }

  const nextDue = allLearning.find((c) => c.due > Date.now())

  return (
    <div className="stack">
      <div className="between">
        <h1>Ôn tập từ vựng</h1>
        <div className="row">
          <button
            type="button"
            className={`chip ${tab === 'srs' ? 'active' : ''}`}
            onClick={() => switchTab('srs')}
          >
            <Repeat size={14} />
            <span>Theo lịch thông minh ({dueCards.length})</span>
          </button>
          <button
            type="button"
            className={`chip ${tab === 'range' ? 'active' : ''}`}
            onClick={() => switchTab('range')}
          >
            <CalendarClock size={14} />
            <span>Lọc theo khoảng ngày</span>
          </button>
        </div>
      </div>

      {tab === 'srs' ? (
        <div className="card stack">
          <div>
            <div className="big-num">{dueCards.length} từ đến hạn ôn</div>
            <div className="muted small" style={{ marginTop: 4 }}>
              Đang trong lịch ôn FSRS: <strong>{allLearning.length}</strong> từ
              {dueCards.length === 0 && nextDue
                ? ` · Lượt ôn tiếp theo lúc ${new Date(nextDue.due).toLocaleString('vi-VN')}`
                : ''}
            </div>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Hệ thống tự động chọn các từ sắp quên theo thuật toán FSRS. Từ mới học thường được hẹn sau 1–3 ngày; nếu
            muốn ôn ngay, hãy bấm &quot;Ôn sớm&quot;.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={dueCards.length === 0}
              onClick={() => startSession(dueCards.map((c) => c.wordId), 'srs')}
            >
              <Repeat size={16} />
              <span>Bắt đầu ôn đến hạn ({dueCards.length})</span>
            </button>
            {allLearning.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => startSession(allLearning.slice(0, 20).map((c) => c.wordId), 'srs')}
              >
                <Zap size={16} />
                <span>Ôn sớm các từ đang học ({Math.min(20, allLearning.length)})</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="stack">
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
              <button
                type="button"
                className="btn btn-primary"
                disabled={matchedIds.length === 0}
                onClick={() => startSession(matchedIds, 'range')}
              >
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
                {matchedIds.length > 40 && (
                  <span className="muted small">... và {matchedIds.length - 40} từ nữa</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
