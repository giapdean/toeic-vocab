import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { PLACEMENT_POOL } from '../lib/data'
import { db, getPlacement, setPlacement } from '../lib/db'
import { BAND_LABELS, toeicRange } from '../lib/mapping'
import {
  BANDS,
  buildPlacementTest,
  scorePlacement,
  shouldUnlockAdvanced,
  type PlacementAnswer,
  type PlacementQuestion,
} from '../lib/placement'
import type { PlacementResult } from '../lib/types'
import { AudioBtn } from '../components/WordHelpers'
import { WORD_BY_ID } from '../lib/data'

export default function Placement() {
  const saved = useLiveQuery(() => getPlacement(), [])
  const [questions, setQuestions] = useState<PlacementQuestion[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [answers, setAnswers] = useState<PlacementAnswer[]>([])
  const [justFinished, setJustFinished] = useState<PlacementResult | null>(null)

  function startTest() {
    const qs = buildPlacementTest(PLACEMENT_POOL)
    setQuestions(qs)
    setIdx(0)
    setAnswers([])
    setJustFinished(null)
  }

  async function pick(ans: PlacementAnswer) {
    if (!questions) return
    const next = [...answers, ans]
    const atStage1End = next.length === 36 && questions.length > 36
    const stopEarly = atStage1End && !shouldUnlockAdvanced(questions.slice(0, 36), next)
    if (!stopEarly && idx + 1 < questions.length) {
      setAnswers(next)
      setIdx(idx + 1)
      return
    }
    const answeredQs = stopEarly ? questions.slice(0, 36) : questions
    const result = scorePlacement(answeredQs, next)
    await setPlacement(result)
    const now = Date.now()
    for (const wid of result.knownWordIds) {
      const existing = await db.cards.get(wid)
      if (!existing) {
        await db.cards.put({
          wordId: wid,
          status: 'known',
          fsrs: null,
          due: Number.MAX_SAFE_INTEGER,
          firstLearnedAt: now,
          lastReviewedAt: now,
          correct: 1,
          wrong: 0,
          source: 'placement',
        })
      }
    }
    setQuestions(null)
    setJustFinished(result)
  }

  const shown = justFinished ?? saved
  const foundationalGap = useMemo(() => {
    if (!shown) return false
    const avg = (shown.bandRates.B1 + shown.bandRates.B2 + shown.bandRates.B3) / 3
    return avg < 0.7
  }, [shown])

  if (questions) {
    const q = questions[idx]
    const wObj = q.word.id ? WORD_BY_ID.get(q.word.id) : undefined
    const pct = Math.round(((idx + 1) / questions.length) * 100)
    return (
      <div className="stack">
        <div className="between">
          <h1>Test đánh giá Vocab đầu vào</h1>
          <div className="row">
            {idx >= 36 && <span className="chip active">Chặng nâng cao B7–B9</span>}
            <span className="chip">
              Câu {idx + 1} / {questions.length} · {q.word.band}
            </span>
          </div>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <div className="card stack">
          <div className="between">
            <div>
              <div className="big-num">{q.word.word}</div>
              <span className="muted small">({q.word.pos})</span>
            </div>
            {wObj?.audio?.word_f && <AudioBtn src={wObj.audio.word_f} label="Nghe phát âm" />}
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Chọn nghĩa tiếng Việt đúng nhất (nếu chưa chắc, hãy chọn &quot;Tôi không biết&quot; để kết quả chính xác hơn):
          </p>
          <div className="options-grid">
            {q.options.map((opt, i) => (
              <button
                key={i}
                type="button"
                className="opt-btn"
                onClick={() => void pick(i === q.answer ? 'correct' : 'wrong')}
              >
                {opt}
              </button>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button type="button" className="btn" onClick={() => void pick('unknown')}>
              Tôi không biết
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQuestions(null)}>
              Hủy bài test
            </button>
          </div>
        </div>
      </div>
    )
  }

  const range = shown ? toeicRange(shown.vocabEstimate) : null

  return (
    <div className="stack">
      <div className="between">
        <h1>Test đầu vào Vocab TOEIC</h1>
        <button type="button" className="btn btn-primary" onClick={startTest}>
          {shown ? 'Làm lại bài test' : 'Bắt đầu test (36–54 câu)'}
        </button>
      </div>

      {!shown ? (
        <div className="card stack">
          <h2>Đo band điểm từ vựng hiện tại của bạn</h2>
          <p className="muted" style={{ margin: 0 }}>
            Bài test thích ứng kiểm tra tới 9 band tần suất (từ 2.800 từ thông dụng đến từ học thuật Part 7 &amp; C1/Phrasal
            900–990), có hiệu chỉnh đoán mò để ước lượng chính xác vốn từ lên tới 7.500 từ.
          </p>
        </div>
      ) : (
        <div className="stack">
          <div className="card stack">
            <div className="between">
              <div>
                <span className="muted small">Kết quả đánh giá gần nhất</span>
                <div className="big-num">{shown.vocabEstimate.toLocaleString('vi-VN')} từ</div>
              </div>
              {range && (
                <span className="chip active" style={{ fontSize: '1rem', padding: '8px 14px' }}>
                  TOEIC có khả năng đạt: {range.min} – {range.max} điểm
                </span>
              )}
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              Lưu ý: Điểm TOEIC thực tế còn phụ thuộc ngữ pháp, kỹ năng nghe và chiến thuật làm bài. Từ bạn trả lời đúng
              trong phần TOEIC đã được đánh dấu &quot;Đã biết&quot; để không phải học lại.
            </p>
          </div>

          {foundationalGap && (
            <div className="alert alert-warn">
              <strong>Phát hiện hổng từ cơ bản (B1–B3 dưới 70%):</strong> Bạn nên củng cố thêm nhóm từ vựng phổ thông
              Song song với lộ trình TOEIC để đọc hiểu trôi chảy hơn.
            </div>
          )}

          {(shown.bandCounts?.B7?.total ?? 0) === 0 && (
            <div className="alert alert-info">
              Bài test trước đây chỉ đo đến band B6. Hãy <strong>Làm lại bài test</strong> để đo cả 3 band nâng cao B7–B9
              (tới mức 990 TOEIC) và kích hoạt tự động nhảy band chính xác hơn.
            </div>
          )}

          <div className="card stack">
            <h2>Chi tiết theo 9 band tần suất</h2>
            {BANDS.map((b) => {
              const rate = Math.round((shown.bandRates?.[b] ?? 0) * 100)
              const c = shown.bandCounts?.[b] ?? { correct: 0, wrong: 0, unknown: 0, total: 0 }
              return (
                <div key={b} className="stack" style={{ gap: 4 }}>
                  <div className="between small">
                    <strong>
                      {b} — {BAND_LABELS[b]}
                    </strong>
                    <span className="muted">
                      {c.total > 0 ? `${rate}% (đúng ${c.correct}/${c.total})` : 'Chưa đo'}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${rate}%` }} />
                  </div>
                </div>
              )
            })}
          </div>

          <div className="row">
            <Link to="/goal" className="btn btn-primary">
              Thiết lập mục tiêu & lộ trình →
            </Link>
            <Link to="/learn" className="btn">
              Vào học ngay
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
