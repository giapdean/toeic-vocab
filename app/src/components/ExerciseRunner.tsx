import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, XCircle } from 'lucide-react'
import { checkAnswer, EXERCISE_LABEL, type Exercise } from '../lib/exercises'
import { playAudio } from '../lib/media'
import { AudioBtn } from './WordHelpers'

export function ExerciseRunner({
  exercise,
  autoplay = true,
  onDone,
}: {
  exercise: Exercise
  autoplay?: boolean
  onDone: (result: { correct: boolean; ms: number }) => void
}) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null)
  const startedAt = useRef(Date.now())

  useEffect(() => {
    setChosen(null)
    setTyped('')
    setIsCorrect(null)
    startedAt.current = Date.now()
    if (autoplay && exercise.audio) {
      void playAudio(exercise.audio)
    }
  }, [exercise, autoplay])

  function submit(answer: string) {
    if (isCorrect !== null) return
    const ok = checkAnswer(exercise, answer)
    setChosen(answer)
    setIsCorrect(ok)
    const wAudio = exercise.word.audio?.word_f ?? exercise.word.audio?.word_m
    if (wAudio) void playAudio(wAudio)
  }

  const isImgGrid = exercise.type === 'audio-to-image' || exercise.type === 'word-to-image'
  const elapsed = () => Date.now() - startedAt.current

  return (
    <div className="card stack">
      <div className="between">
        <span className="chip active">{EXERCISE_LABEL[exercise.type]}</span>
        <span className="muted small">{exercise.word.topic}</span>
      </div>

      <h2 style={{ margin: 0 }}>{exercise.prompt}</h2>

      {exercise.image && (
        <div className="word-photo-wrap">
          <img className="word-photo" src={exercise.image} alt="minh họa" />
        </div>
      )}

      {exercise.audio && (
        <div className="row">
          <AudioBtn src={exercise.audio} label="Nghe lại" className="btn-primary" />
        </div>
      )}

      {exercise.text && (
        <div
          style={{
            fontSize: exercise.type === 'cloze' ? '1.12rem' : '1.4rem',
            fontWeight: 700,
            padding: '12px 16px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: 12,
          }}
        >
          {exercise.text}
        </div>
      )}

      {exercise.type === 'dictation' ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            if (typed.trim()) submit(typed)
          }}
        >
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Gõ từ tiếng Anh..."
            autoFocus
            disabled={isCorrect !== null}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={isCorrect !== null || !typed.trim()}>
            Kiểm tra
          </button>
        </form>
      ) : (
        <div className={isImgGrid ? 'options-img-grid' : 'options-grid'}>
          {exercise.options?.map((opt) => {
            let cls = 'opt-btn'
            if (isImgGrid) cls += ' opt-img-btn'
            if (isCorrect !== null) {
              if (opt.key === exercise.answerKey) cls += ' correct'
              else if (opt.key === chosen) cls += ' wrong'
            }
            return (
              <button
                key={opt.key}
                type="button"
                className={cls}
                disabled={isCorrect !== null}
                onClick={() => submit(opt.key)}
              >
                {opt.image ? <img src={opt.image} alt="" /> : opt.label}
              </button>
            )
          })}
        </div>
      )}

      {isCorrect !== null && (
        <div className={`alert ${isCorrect ? 'alert-success' : 'alert-warn'} stack`} style={{ alignItems: 'stretch' }}>
          <div className="between">
            <span className="icon-inline">
              {isCorrect ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
              <strong>{isCorrect ? 'Chính xác!' : `Chưa đúng — Đáp án: ${exercise.word.word}`}</strong>
            </span>
            <span className="muted small">
              {exercise.word.word} ({exercise.word.ipa}) — {exercise.word.meaning_vi}
            </span>
          </div>
          {exercise.word.examples[0] && (
            <div className="small">
              {exercise.word.examples[0].en} <em>({exercise.word.examples[0].vi})</em>
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onDone({ correct: isCorrect, ms: elapsed() })}
            >
              <span>Tiếp tục</span>
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
