import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, Flame, Sparkles, Target, Undo2 } from 'lucide-react'
import { ORDERED_DECK, WORDS } from '../lib/data'
import { db, DEFAULT_SETTINGS, getGoal, getPlacement, getSettings, getTodayNewCount, type OverrideRow } from '../lib/db'
import { learnSet, type Exercise } from '../lib/exercises'
import { createMediaCtx, playAudio } from '../lib/media'
import { computeRoadmap } from '../lib/roadmap'
import { selectUnseen, type LearnMode } from '../lib/deckOrder'
import { learningRecommendation } from '../lib/learningRecommendation'
import { createLearningGuard, KNOWN_UNDO_KEY, markVerifiedKnown, parseKnownUndo, undoVerifiedKnown } from '../lib/learningActions'
import { knownMeaningOptions } from '../lib/learningVerification'
import { BAND_LABELS } from '../lib/mapping'
import type { Band } from '../lib/types'
import { gradeFromLearn, newCard, schedule } from '../lib/srs'
import { ExerciseRunner } from '../components/ExerciseRunner'
import { WordDetailCard } from '../components/WordHelpers'

type Phase = 'idle' | 'precheck' | 'verify' | 'intro' | 'quiz' | 'done'

export default function Learn() {
  const cards = useLiveQuery(() => db.cards.toArray(), [])
  const logs = useLiveQuery(() => db.logs.where('ts').aboveOrEqual(Date.now() - 30 * 86400000).toArray(), [])
  const overridesList = useLiveQuery(() => db.overrides.toArray(), [])
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS
  const goal = useLiveQuery(() => getGoal(), [])
  const placement = useLiveQuery(() => getPlacement(), [])
  const todayNew = useLiveQuery(() => getTodayNewCount(), []) ?? 0
  const undo = useLiveQuery(async () => parseKnownUndo((await db.kv.get(KNOWN_UNDO_KEY))?.value), [])

  const [phase, setPhase] = useState<Phase>('idle')
  const [learnMode, setLearnMode] = useState<LearnMode>('auto')
  const [queue, setQueue] = useState<typeof ORDERED_DECK>([])
  const [qIdx, setQIdx] = useState(0)
  const [exs, setExs] = useState<Exercise[]>([])
  const [exIdx, setExIdx] = useState(0)
  const [wrongCount, setWrongCount] = useState(0)
  const [learnedSession, setLearnedSession] = useState(0)
  const [dbErr, setDbErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const guard = useRef(createLearningGuard())
  const [session, setSession] = useState(0)
  const activePhase = useRef<Phase>('idle')
  function changePhase(next: Phase) {
    activePhase.current = next
    setPhase(next)
  }

  const overrides = useMemo(() => new Map<string, OverrideRow>((overridesList ?? []).map((o) => [o.wordId, o])), [overridesList])
  const media = useMemo(() => createMediaCtx(overrides, settings), [overrides, settings])
  const cardSet = useMemo(() => new Set((cards ?? []).map((c) => c.wordId)), [cards])
  const allUnseen = useMemo(() => ORDERED_DECK.filter((w) => !cardSet.has(w.id)), [cardSet])
  const recommendation = useMemo(
    () => learningRecommendation(placement, new Set(allUnseen.map((w) => w.band)), ORDERED_DECK, logs ?? []),
    [placement, allUnseen, logs],
  )
  const unseen = useMemo(() => selectUnseen(ORDERED_DECK, cardSet, learnMode, placement, recommendation.band), [cardSet, learnMode, placement, recommendation.band])
  const dailyTarget = useMemo(() => {
    if (!goal) return 10
    const learningCount = (cards ?? []).filter((c) => c.status === 'learning').length
    const r = computeRoadmap({ currentVocab: (placement?.vocabEstimate ?? 0) + learningCount, targetToeic: goal.targetToeic, minutesPerDay: goal.minutesPerDay, examDate: goal.examDate, availableWords: unseen.length })
    return Math.max(1, r.newPerDay)
  }, [goal, placement, cards, unseen.length])

  const currentWord = queue[qIdx]
  const choices = useMemo(() => currentWord ? knownMeaningOptions(currentWord, WORDS) : [], [currentWord])
  const stepKey = `${session}:${qIdx}`

  function startSession(count: number) {
    if (guard.current.isBusy() || activePhase.current !== 'idle' || !cards) return
    const batch = unseen.slice(0, count)
    if (!batch.length) return
    setSession((value) => value + 1)
    setQueue(batch)
    setQIdx(0)
    setLearnedSession(0)
    setDbErr(null)
    setNotice(null)
    changePhase('precheck')
  }

  function showIntro(message?: string) {
    if (guard.current.isBusy()) return
    setNotice(message ?? null)
    changePhase('intro')
    const audio = currentWord && media.audioOf(currentWord, 'word')
    if (settings.autoplay && audio) void playAudio(audio)
  }

  function advanceWord(counted: boolean) {
    if (counted) setLearnedSession((s) => s + 1)
    if (qIdx + 1 < queue.length) {
      setQIdx(qIdx + 1)
      changePhase('precheck')
    } else changePhase('done')
  }

  async function verifyKnown(answerId: string) {
    if (!currentWord || activePhase.current !== 'verify' || guard.current.isBusy()) return
    if (answerId !== currentWord.id) {
      showIntro('Chưa đúng — mình học từ này như bình thường nhé.')
      return
    }
    const key = `${stepKey}:known`
    if (!guard.current.claim(key)) return
    setBusy(true)
    setDbErr(null)
    let success = false
    try {
      await markVerifiedKnown(db, currentWord.id)
      success = true
      setNotice(`Đã xác nhận “${currentWord.word}”. Bạn có thể hoàn tác bên dưới.`)
      advanceWord(false)
    } catch (err) {
      setDbErr(`Chưa lưu đánh dấu: ${err instanceof Error ? err.message : 'Lỗi dữ liệu'}. Bạn có thể thử lại; từ chưa bị bỏ qua.`)
    } finally {
      guard.current.finish(key, success)
      setBusy(false)
    }
  }

  async function undoKnown() {
    if (!undo) return
    const key = `undo:${undo.wordId}:${undo.card.firstLearnedAt}`
    if (!guard.current.claim(key)) return
    setBusy(true)
    setDbErr(null)
    let success = false
    try {
      await undoVerifiedKnown(db, undo)
      success = true
      setNotice('Đã hoàn tác. Từ được đưa lại vào kho từ chưa học cho phiên tiếp theo.')
    } catch (err) {
      setDbErr(`Không thể hoàn tác: ${err instanceof Error ? err.message : 'Lỗi dữ liệu'}`)
    } finally {
      guard.current.finish(key, success)
      setBusy(false)
    }
  }

  function startExercises() {
    if (!currentWord || activePhase.current !== 'intro' || guard.current.isBusy()) return
    setExs(learnSet(currentWord, WORDS, media))
    setExIdx(0)
    setWrongCount(0)
    setNotice(null)
    changePhase('quiz')
  }

  async function onExerciseDone(res: { correct: boolean; ms: number }) {
    if (!currentWord || activePhase.current !== 'quiz') return
    const key = `${stepKey}:exercise:${exIdx}`
    const ex = exs[exIdx]
    if (!ex || !guard.current.claim(key)) return
    setBusy(true)
    setDbErr(null)
    let success = false
    const now = Date.now()
    const nextWrong = wrongCount + (res.correct ? 0 : 1)
    const last = exIdx + 1 === exs.length
    try {
      // Log + final card are atomic: retry never leaves a duplicated log after a failed card write.
      await db.transaction('rw', db.cards, db.logs, async () => {
        if (await db.cards.get(currentWord.id)) throw new Error('Từ đã có tiến độ ở nơi khác; không ghi đè lịch ôn.')
        await db.logs.add({ wordId: currentWord.id, ts: now, mode: 'learn', exercise: ex.type, correct: res.correct, ms: res.ms })
        if (last) {
          const nowDate = new Date(now)
          const card = schedule(newCard(nowDate), gradeFromLearn(nextWrong), nowDate)
          await db.cards.add({ wordId: currentWord.id, status: 'learning', fsrs: card, due: card.due.getTime(), firstLearnedAt: now, lastReviewedAt: now, correct: exs.length - nextWrong, wrong: nextWrong, source: 'learn' })
        }
      })
      success = true
      if (last) advanceWord(true)
      else {
        setWrongCount(nextWrong)
        setExIdx(exIdx + 1)
      }
    } catch (err) {
      setDbErr(`Chưa lưu tiến độ (${err instanceof Error ? err.message : 'DB bị khóa'}). Hãy thử lại; bạn vẫn ở bài hiện tại.`)
    } finally {
      guard.current.finish(key, success)
      setBusy(false)
    }
  }

  const feedback = <>
    {dbErr && <div role="alert" className="alert alert-warn small">{dbErr}</div>}
    {notice && <div role="status" className="alert alert-info small">{notice}</div>}
    {undo && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void undoKnown()}><Undo2 size={15} /> Hoàn tác đã biết: {WORDS.find((w) => w.id === undo.wordId)?.word ?? undo.wordId}</button>}
  </>
  const exit = <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (!guard.current.isBusy()) changePhase('idle') }}>Thoát</button>

  if ((phase === 'precheck' || phase === 'verify') && currentWord) return (
    <div className="stack">
      <div className="between"><h2>Học từ mới ({qIdx + 1}/{queue.length})</h2>{exit}</div>
      {feedback}
      <div className="card stack">
        <span className="muted small">Chưa mở nghĩa · {currentWord.band}</span>
        <h1>{currentWord.word}</h1>
        {phase === 'precheck' ? <>
          <p className="muted">Bạn có nhớ nghĩa từ này mà không xem gợi ý?</p>
          <div className="row">
            <button className="btn btn-primary" disabled={busy} onClick={() => showIntro()}>Chưa chắc — học từ này <ArrowRight size={16} /></button>
            <button className="btn" disabled={busy || choices.length < 4} onClick={() => { if (!guard.current.isBusy() && activePhase.current === 'precheck') changePhase('verify') }}>Tôi đã biết — kiểm tra nhanh</button>
          </div>
        </> : <>
          <p>Chọn nghĩa đúng, không tra cứu. Đúng sẽ bỏ qua; sai sẽ học bình thường.</p>
          <div className="options-grid">{choices.map((choice) => <button key={choice.id} className="opt-btn" disabled={busy} onClick={() => void verifyKnown(choice.id)}>{choice.meaning}</button>)}</div>
          <button className="btn btn-ghost" disabled={busy} onClick={() => showIntro()}>Không nhớ — học từ này</button>
          <p className="muted small">Xác nhận này không làm tăng trình độ gợi ý và không thay đổi điểm test.</p>
        </>}
      </div>
    </div>
  )

  if (phase === 'intro' && currentWord) return (
    <div className="stack">
      <div className="between"><h2>Học từ mới ({qIdx + 1}/{queue.length})</h2>{exit}</div>
      {feedback}
      <WordDetailCard word={currentWord} override={overrides.get(currentWord.id)} actions={<button className="btn btn-primary" disabled={busy} onClick={startExercises}>Làm 3 bài tập nhớ từ <ArrowRight size={16} /></button>} />
    </div>
  )

  if (phase === 'quiz' && currentWord && exs[exIdx]) return (
    <div className="stack">
      <div className="between"><h2>Thực hành: từ {qIdx + 1}/{queue.length} · Bài {exIdx + 1}/{exs.length}</h2>{exit}</div>
      {feedback}
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <ExerciseRunner key={`${stepKey}:${exIdx}`} exercise={exs[exIdx]} autoplay={settings.autoplay} onDone={(r) => void onExerciseDone(r)} />
      </fieldset>
      {busy && <p role="status" className="muted small">Đang lưu tiến độ…</p>}
    </div>
  )

  if (phase === 'done') return (
    <div className="card stack">
      <h1>Hoàn thành phiên học!</h1>
      {feedback}
      <p className="muted">Bạn vừa học xong <strong>{learnedSession}</strong> từ mới. Các từ này đã được đưa vào lịch ôn lặp lại FSRS.</p>
      <div className="row"><button className="btn btn-primary" disabled={busy} onClick={() => changePhase('idle')}>Học thêm</button><Link to="/" className="btn">Về tổng quan</Link></div>
    </div>
  )

  const remainingToday = Math.max(1, dailyTarget - todayNew)
  const activeBand: Band | null = learnMode !== 'auto' && learnMode !== 'hardest' ? learnMode : null
  return (
    <div className="stack">
      <h1>Học từ vựng mới</h1>
      {feedback}
      <div className="card stack">
        <div className="between">
          <div><span className="muted small">{activeBand ? `Chưa học trong band ${activeBand}` : 'Còn lại trong kho TOEIC'}</span><div className="big-num">{unseen.length} từ</div></div>
          <span className="chip active">Hôm nay đã học: {todayNew} / {dailyTarget} từ</span>
        </div>
        <div>
          <div className="small muted" style={{ marginBottom: 6 }}>Chọn trình độ / thứ tự học:</div>
          <div className="row">
            {([
              ['auto', 'Tự động theo tiến độ', Target], ['B4', 'B4 Cốt lõi', null], ['B5', 'B5 Trung cấp', null], ['B6', 'B6 Nâng cao', null], ['B7', 'B7 Kinh doanh 800+', null], ['B8', 'B8 Học thuật Part 7', null], ['B9', 'B9 C1 & Phrasal 900+', null], ['hardest', 'Khó → dễ', Flame],
            ] as const).map(([m, label, Icon]) => <button key={m} type="button" disabled={busy} className={`chip ${learnMode === m ? 'active' : ''}`} onClick={() => setLearnMode(m)}>{Icon && <Icon size={14} />}<span>{label}</span></button>)}
          </div>
        </div>
        {learnMode === 'auto' && <div className="alert alert-info small"><Sparkles size={16} /><span>{recommendation.band && <><strong>Ưu tiên {recommendation.band} ({BAND_LABELS[recommendation.band]}).</strong> </>}{recommendation.explanation} Ngưỡng tăng ≥85%, giảm &lt;60%; tối thiểu 8 từ khác nhau mỗi quyết định.</span></div>}
        {activeBand && <p className="muted small">Bạn tự chọn band này. Kiểm tra từng từ trước khi đánh dấu đã biết; không bỏ qua hàng loạt.</p>}
        {unseen.length === 0 ? <div className="alert alert-success"><CheckCircle2 size={16} /><span>{activeBand ? `Bạn đã học hoặc biết toàn bộ từ trong band ${activeBand}! Hãy chọn band khác hoặc chế độ Tự động.` : `Bạn đã học hoặc biết toàn bộ ${ORDERED_DECK.length} từ hiện có!`}</span></div> : <div className="row">
          <button className="btn btn-primary" disabled={busy || !cards || !logs} onClick={() => startSession(Math.min(remainingToday, unseen.length, 10))}><span>Học phiên {Math.min(remainingToday, unseen.length, 10)} từ</span><ArrowRight size={16} /></button>
          <button className="btn" disabled={busy || !cards || !logs} onClick={() => startSession(Math.min(5, unseen.length))}>Học nhanh 5 từ</button>
        </div>}
      </div>
    </div>
  )
}
