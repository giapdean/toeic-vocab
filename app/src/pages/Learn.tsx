import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { ArrowRight, Check, CheckCircle2, Flame, Sparkles, Target } from 'lucide-react'
import { ORDERED_DECK, WORDS } from '../lib/data'
import { db, DEFAULT_SETTINGS, getGoal, getPlacement, getSettings, getTodayNewCount, type OverrideRow } from '../lib/db'
import { learnSet, type Exercise } from '../lib/exercises'
import { createMediaCtx, playAudio } from '../lib/media'
import { computeRoadmap } from '../lib/roadmap'
import { recommendedBand, selectUnseen, type LearnMode } from '../lib/deckOrder'
import { BAND_LABELS } from '../lib/mapping'
import type { Band } from '../lib/types'
import { gradeFromLearn, newCard, schedule } from '../lib/srs'
import { ExerciseRunner } from '../components/ExerciseRunner'
import { WordDetailCard } from '../components/WordHelpers'

type Phase = 'idle' | 'intro' | 'quiz' | 'done'

export default function Learn() {
  const cards = useLiveQuery(() => db.cards.toArray(), [])
  const overridesList = useLiveQuery(() => db.overrides.toArray(), [])
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS
  const goal = useLiveQuery(() => getGoal(), [])
  const placement = useLiveQuery(() => getPlacement(), [])
  const todayNew = useLiveQuery(() => getTodayNewCount(), []) ?? 0

  const [phase, setPhase] = useState<Phase>('idle')
  const [learnMode, setLearnMode] = useState<LearnMode>('auto')
  const [queue, setQueue] = useState<typeof ORDERED_DECK>([])
  const [qIdx, setQIdx] = useState(0)
  const [exs, setExs] = useState<Exercise[]>([])
  const [exIdx, setExIdx] = useState(0)
  const [wrongCount, setWrongCount] = useState(0)
  const [learnedSession, setLearnedSession] = useState(0)
  const [dbErr, setDbErr] = useState<string | null>(null)

  const overrides = useMemo(
    () => new Map<string, OverrideRow>((overridesList ?? []).map((o) => [o.wordId, o])),
    [overridesList],
  )
  const media = useMemo(() => createMediaCtx(overrides, settings), [overrides, settings])

  const cardSet = useMemo(() => new Set((cards ?? []).map((c) => c.wordId)), [cards])
  const allUnseen = useMemo(() => ORDERED_DECK.filter((w) => !cardSet.has(w.id)), [cardSet])
  const unseen = useMemo(
    () => selectUnseen(ORDERED_DECK, cardSet, learnMode, placement),
    [cardSet, learnMode, placement],
  )
  const autoBand = useMemo(
    () => recommendedBand(placement, new Set(allUnseen.map((w) => w.band))),
    [placement, allUnseen],
  )

  const dailyTarget = useMemo(() => {
    if (!goal) return 10
    const learningCount = (cards ?? []).filter((c) => c.status === 'learning').length
    const r = computeRoadmap({
      currentVocab: (placement?.vocabEstimate ?? 0) + learningCount,
      targetToeic: goal.targetToeic,
      minutesPerDay: goal.minutesPerDay,
      examDate: goal.examDate,
      availableWords: unseen.length,
    })
    return Math.max(1, r.newPerDay)
  }, [goal, placement, cards, unseen.length])

  function startSession(count: number) {
    const batch = unseen.slice(0, count)
    if (batch.length === 0) return
    setQueue(batch)
    setQIdx(0)
    setLearnedSession(0)
    setPhase('intro')
    const firstAudio = media.audioOf(batch[0], 'word')
    if (settings.autoplay && firstAudio) void playAudio(firstAudio)
  }

  const currentWord = queue[qIdx]

  async function markKnown() {
    if (!currentWord) return
    const now = Date.now()
    await db.cards.put({
      wordId: currentWord.id,
      status: 'known',
      fsrs: null,
      due: Number.MAX_SAFE_INTEGER,
      firstLearnedAt: now,
      lastReviewedAt: now,
      correct: 0,
      wrong: 0,
      source: 'skip',
    })
    advanceWord(false)
  }

  function startExercises() {
    if (!currentWord) return
    const set = learnSet(currentWord, WORDS, media)
    setExs(set)
    setExIdx(0)
    setWrongCount(0)
    setPhase('quiz')
  }

  async function onExerciseDone(res: { correct: boolean; ms: number }) {
    if (!currentWord) return
    const ex = exs[exIdx]
    const now = Date.now()
    setDbErr(null)
    try {
      await db.logs.add({
        wordId: currentWord.id,
        ts: now,
        mode: 'learn',
        exercise: ex.type,
        correct: res.correct,
        ms: res.ms,
      })
      const nextWrong = wrongCount + (res.correct ? 0 : 1)
      if (exIdx + 1 < exs.length) {
        setWrongCount(nextWrong)
        setExIdx(exIdx + 1)
        return
      }
      const nowDate = new Date(now)
      const grade = gradeFromLearn(nextWrong)
      const card = schedule(newCard(nowDate), grade, nowDate)
      await db.cards.put({
        wordId: currentWord.id,
        status: 'learning',
        fsrs: card,
        due: card.due.getTime(),
        firstLearnedAt: now,
        lastReviewedAt: now,
        correct: exs.length - nextWrong,
        wrong: nextWrong,
        source: 'learn',
      })
      advanceWord(true)
    } catch (err) {
      setDbErr(
        `Không lưu được tiến độ học (${err instanceof Error ? err.message : 'DB bị khóa'}). Hãy đóng các tab TOEIC Vocab cũ rồi tải lại trang.`,
      )
    }
  }

  function advanceWord(counted: boolean) {
    if (counted) setLearnedSession((s) => s + 1)
    if (qIdx + 1 < queue.length) {
      const nextW = queue[qIdx + 1]
      setQIdx(qIdx + 1)
      setPhase('intro')
      const a = media.audioOf(nextW, 'word')
      if (settings.autoplay && a) void playAudio(a)
    } else {
      setPhase('done')
    }
  }

  if (phase === 'intro' && currentWord) {
    return (
      <div className="stack">
        <div className="between">
          <h2>
            Học từ mới ({qIdx + 1} / {queue.length})
          </h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPhase('idle')}>
            Thoát
          </button>
        </div>
        <WordDetailCard
          word={currentWord}
          override={overrides.get(currentWord.id)}
          actions={
            <div className="between" style={{ paddingTop: 6 }}>
              <button type="button" className="btn" onClick={() => void markKnown()}>
                Tôi đã biết từ này (bỏ qua)
              </button>
              <button type="button" className="btn btn-primary" onClick={startExercises}>
                Làm 3 bài tập nhớ từ →
              </button>
            </div>
          }
        />
      </div>
    )
  }

  if (phase === 'quiz' && currentWord && exs[exIdx]) {
    return (
      <div className="stack">
        <div className="between">
          <h2>
            Thực hành: từ {qIdx + 1}/{queue.length} · Bài {exIdx + 1}/{exs.length}
          </h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPhase('idle')}>
            Thoát
          </button>
        </div>
        {dbErr && <div className="alert alert-warn small">{dbErr}</div>}
        <ExerciseRunner exercise={exs[exIdx]} autoplay={settings.autoplay} onDone={(r) => void onExerciseDone(r)} />
      </div>
    )
  }

  if (phase === 'done') {
    return (
      <div className="card stack">
        <h1>Hoàn thành phiên học!</h1>
        <p className="muted">
          Bạn vừa học xong <strong>{learnedSession}</strong> từ mới. Các từ này đã được đưa vào lịch ôn lặp lại FSRS.
        </p>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => setPhase('idle')}>
            Học thêm
          </button>
          <Link to="/" className="btn">
            Về tổng quan
          </Link>
        </div>
      </div>
    )
  }

  const remainingToday = Math.max(1, dailyTarget - todayNew)
  const activeBand: Band | null =
    learnMode === 'B4' || learnMode === 'B5' || learnMode === 'B6' || learnMode === 'B7' || learnMode === 'B8' || learnMode === 'B9'
      ? learnMode
      : null

  async function markBandKnown(b: Band) {
    const targets = allUnseen.filter((w) => w.band === b)
    if (targets.length === 0) return
    if (!window.confirm(`Đánh dấu toàn bộ ${targets.length} từ chưa học trong band ${b} là "Đã biết"?`)) return
    const now = Date.now()
    await db.cards.bulkPut(
      targets.map((w) => ({
        wordId: w.id,
        status: 'known' as const,
        fsrs: null,
        due: Number.MAX_SAFE_INTEGER,
        firstLearnedAt: now,
        lastReviewedAt: now,
        correct: 0,
        wrong: 0,
        source: 'skip' as const,
      })),
    )
  }

  return (
    <div className="stack">
      <h1>Học từ vựng mới</h1>
      <div className="card stack">
        <div className="between">
          <div>
            <span className="muted small">
              {activeBand ? `Chưa học trong band ${activeBand}` : 'Còn lại trong kho TOEIC'}
            </span>
            <div className="big-num">{unseen.length} từ</div>
          </div>
          <span className="chip active">
            Hôm nay đã học: {todayNew} / {dailyTarget} từ
          </span>
        </div>

        <div>
          <div className="small muted" style={{ marginBottom: 6 }}>
            Chọn trình độ / thứ tự học:
          </div>
          <div className="row">
            {(
              [
                ['auto', 'Tự động theo test', Target],
                ['B4', 'B4 Cốt lõi', null],
                ['B5', 'B5 Trung cấp', null],
                ['B6', 'B6 Nâng cao', null],
                ['B7', 'B7 Kinh doanh 800+', null],
                ['B8', 'B8 Học thuật Part 7', null],
                ['B9', 'B9 C1 & Phrasal 900+', null],
                ['hardest', 'Khó → dễ', Flame],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                className={`chip ${learnMode === m ? 'active' : ''}`}
                onClick={() => setLearnMode(m)}
              >
                {Icon && <Icon size={14} />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {learnMode === 'auto' && placement && (
          <div className="alert alert-info small">
            <Sparkles size={16} />
            <span>
              Dựa trên bài test đầu vào, hệ thống ưu tiên bắt đầu từ band{' '}
              <strong>
                {autoBand} ({BAND_LABELS[autoBand]})
              </strong>
              {unseen[0] ? ` — từ tiếp theo: "${unseen[0].word}"` : ''}.
            </span>
          </div>
        )}

        {unseen.length === 0 ? (
          <div className="alert alert-success">
            <CheckCircle2 size={16} />
            <span>
              {activeBand
                ? `Bạn đã học hoặc biết toàn bộ từ trong band ${activeBand}! Hãy chọn band khác hoặc chế độ Tự động.`
                : `Bạn đã học hoặc biết toàn bộ ${ORDERED_DECK.length} từ hiện có!`}
            </span>
          </div>
        ) : (
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => startSession(Math.min(remainingToday, unseen.length, 10))}
            >
              <span>Học phiên {Math.min(remainingToday, unseen.length, 10)} từ</span>
              <ArrowRight size={16} />
            </button>
            <button type="button" className="btn" onClick={() => startSession(Math.min(5, unseen.length))}>
              Học nhanh 5 từ
            </button>
            {activeBand && (
              <button type="button" className="btn" onClick={() => void markBandKnown(activeBand)}>
                <Check size={15} />
                <span>Đánh dấu đã biết cả band {activeBand}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
