import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarClock, Repeat, Zap } from 'lucide-react'
import { useAllWords } from '../lib/useAllWords'
import { db, DEFAULT_SETTINGS, getDueCards, getSettings, type OverrideRow } from '../lib/db'
import { reviewExercise, type Exercise } from '../lib/exercises'
import { createMediaCtx } from '../lib/media'
import { gradeFromReview, reviveCard, schedule } from '../lib/srs'
import { ExerciseRunner } from '../components/ExerciseRunner'

export default function Review() {
  const { allWords, wordById } = useAllWords()
  const dueCards = useLiveQuery(() => getDueCards(), []) ?? []
  const allLearning = useLiveQuery(() => db.cards.where('status').equals('learning').sortBy('due'), []) ?? []
  const overridesList = useLiveQuery(() => db.overrides.toArray(), [])
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS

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

  function startWith(ids: string[]) {
    const valid = ids.filter((id) => wordById.has(id))
    if (valid.length === 0) return
    setQueue(valid)
    setIdx(0)
    setStats({ correct: 0, wrong: 0 })
    setDone(false)
    setExercise(reviewExercise(wordById.get(valid[0])!, allWords, media))
  }

  function start() {
    startWith(dueCards.map((c) => c.wordId))
  }

  function startEarly() {
    startWith(allLearning.slice(0, 20).map((c) => c.wordId))
  }

  async function handleDone(res: { correct: boolean; ms: number }) {
    if (!queue || !exercise) return
    const wid = queue[idx]
    const now = Date.now()
    const row = await db.cards.get(wid)
    const isTyping = exercise.type === 'dictation'
    const grade = gradeFromReview(res.correct, res.ms, isTyping)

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
      mode: 'srs',
      exercise: exercise.type,
      correct: res.correct,
      rating: grade,
      ms: res.ms,
    })

    setStats((s) => ({
      correct: s.correct + (res.correct ? 1 : 0),
      wrong: s.wrong + (res.correct ? 0 : 1),
    }))

    // Wrong answers are re-queued once at the end of the session
    const nextQueue = res.correct ? queue : [...queue, wid]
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
            Ôn tập theo lịch ({idx + 1} / {queue.length})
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
        <h1>Đã ôn xong phiên hôm nay!</h1>
        <p className="muted">
          Đúng: <strong>{stats.correct}</strong> · Sai (đã lặp lại): <strong>{stats.wrong}</strong>
        </p>
        <div className="row">
          <Link to="/" className="btn btn-primary">
            Về tổng quan
          </Link>
          <Link to="/review-range" className="btn">
            Ôn theo khoảng ngày
          </Link>
        </div>
      </div>
    )
  }

  const nextDue = allLearning.find((c) => c.due > Date.now())

  return (
    <div className="stack">
      <h1>Ôn tập theo lịch (FSRS)</h1>
      <div className="card stack">
        <div className="between">
          <div>
            <div className="big-num">{dueCards.length} từ đến hạn ôn</div>
            <div className="muted small">
              Đang trong lịch ôn FSRS: <strong>{allLearning.length}</strong> từ
              {dueCards.length === 0 && nextDue
                ? ` · Lượt ôn tiếp theo lúc ${new Date(nextDue.due).toLocaleString('vi-VN')}`
                : ''}
            </div>
          </div>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Hệ thống tự động chọn dạng bài tập (hình ảnh, âm thanh, ngữ cảnh) và lên lịch ôn tiếp theo trí nhớ của bạn.
          Từ mới học xong thường được hẹn ôn sau 1–3 ngày; nếu muốn ôn ngay, hãy bấm &quot;Ôn sớm&quot;.
        </p>
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={dueCards.length === 0} onClick={start}>
            <Repeat size={16} />
            <span>Bắt đầu ôn đến hạn ({dueCards.length})</span>
          </button>
          {allLearning.length > 0 && (
            <button type="button" className="btn" onClick={startEarly}>
              <Zap size={16} />
              <span>Ôn sớm các từ đang học ({Math.min(20, allLearning.length)})</span>
            </button>
          )}
          <Link to="/review-range" className="btn">
            <CalendarClock size={16} />
            <span>Lọc ôn theo khoảng ngày</span>
            <ArrowRight size={15} />
          </Link>
        </div>
      </div>
    </div>
  )
}
