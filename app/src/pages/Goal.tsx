import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Check, Info } from 'lucide-react'
import { db, getGoal, getPlacement, setGoal } from '../lib/db'
import { ORDERED_DECK } from '../lib/data'
import { BRACKETS, toeicToVocab } from '../lib/mapping'
import { addDays, computeRoadmap, toYmd } from '../lib/roadmap'

export default function Goal() {
  const savedGoal = useLiveQuery(() => getGoal(), [])
  const placement = useLiveQuery(() => getPlacement(), [])
  const learningCount = useLiveQuery(() => db.cards.where('status').equals('learning').count(), [])
  const knownCount = useLiveQuery(() => db.cards.where('status').equals('known').count(), [])

  const [targetToeic, setTargetToeic] = useState(750)
  const [examDate, setExamDate] = useState(() => toYmd(addDays(new Date(), 90)))
  const [minutesPerDay, setMinutesPerDay] = useState(30)
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    if (savedGoal) {
      setTargetToeic(savedGoal.targetToeic)
      if (savedGoal.examDate) setExamDate(savedGoal.examDate)
      setMinutesPerDay(savedGoal.minutesPerDay)
    }
  }, [savedGoal])

  const currentVocab = (placement?.vocabEstimate ?? 0) + (learningCount ?? 0)
  const availableWords = Math.max(0, ORDERED_DECK.length - ((learningCount ?? 0) + (knownCount ?? 0)))

  const roadmap = computeRoadmap({
    currentVocab,
    targetToeic,
    minutesPerDay,
    examDate: examDate || undefined,
    availableWords,
  })

  async function save() {
    await setGoal({
      targetToeic,
      examDate: examDate || undefined,
      minutesPerDay,
      createdAt: Date.now(),
    })
    setSavedNotice(true)
    setTimeout(() => setSavedNotice(false), 2500)
  }

  return (
    <div className="stack">
      <h1>Mục tiêu & Lộ trình TOEIC</h1>

      <div className="card stack">
        <div className="between">
          <div>
            <span className="muted small">So sánh mục tiêu Vocab và điểm TOEIC thực tế</span>
            <div className="big-num" style={{ color: 'var(--primary)' }}>
              Aim Vocab: {toeicToVocab(targetToeic).toLocaleString('vi-VN')} từ ⇄ TOEIC có khả năng:{' '}
              {roadmap.targetRange.min} – {roadmap.targetRange.max}
            </div>
          </div>
        </div>

        <label className="stack" style={{ gap: 6 }}>
          <div className="between">
            <strong>Điểm TOEIC mục tiêu: {targetToeic}</strong>
            <span className="muted small">Kéo để thử các mức (300 – 990)</span>
          </div>
          <input
            type="range"
            min={300}
            max={990}
            step={10}
            value={targetToeic}
            onChange={(e) => setTargetToeic(Number(e.target.value))}
          />
        </label>

        <div className="grid-2">
          <label className="stack" style={{ gap: 6 }}>
            <strong>Ngày thi / Deadline</strong>
            <input
              type="date"
              className="input"
              value={examDate}
              onChange={(e) => setExamDate(e.target.value)}
            />
          </label>
          <label className="stack" style={{ gap: 6 }}>
            <strong>Thời gian học mỗi ngày: {minutesPerDay} phút</strong>
            <input
              type="range"
              min={10}
              max={90}
              step={5}
              value={minutesPerDay}
              onChange={(e) => setMinutesPerDay(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => void save()}>
            Lưu mục tiêu &amp; Lộ trình
          </button>
          {savedNotice && (
            <span className="chip success">
              <Check size={14} />
              <span>Đã lưu lộ trình</span>
            </span>
          )}
          <Link to="/learn" className="btn">
            <span>Bắt đầu học</span>
            <ArrowRight size={15} />
          </Link>
        </div>
      </div>

      <div className="card stack">
        <h2>Chi tiết lộ trình dự kiến</h2>
        <div className="grid-3">
          <div>
            <span className="muted small">Vocab hiện tại</span>
            <div className="big-num">{currentVocab.toLocaleString('vi-VN')}</div>
          </div>
          <div>
            <span className="muted small">Cần bổ sung</span>
            <div className="big-num">{roadmap.gap.toLocaleString('vi-VN')} từ</div>
          </div>
          <div>
            <span className="muted small">Nhịp độ mỗi ngày</span>
            <div className="big-num">{roadmap.newPerDay} từ mới</div>
            <span className="muted small">~{roadmap.estMinutesPerDay} phút/ngày (gồm ôn FSRS)</span>
          </div>
        </div>

        {!roadmap.feasible && roadmap.suggestion && (
          <div className="alert alert-warn">
            <AlertTriangle size={17} />
            <span>
              <strong>Cảnh báo quá tải:</strong> {roadmap.suggestion}
            </span>
          </div>
        )}

        {roadmap.deckShortfall > 0 && (
          <div className="alert alert-info">
            <Info size={17} />
            <span>
              Kho TOEIC hiện có {ORDERED_DECK.length} từ ({availableWords} từ chưa học). Phần chênh lệch{' '}
              {roadmap.deckShortfall} từ là nhóm từ vựng cơ bản (NGSL) sẽ mở rộng ở giai đoạn sau.
            </span>
          </div>
        )}
      </div>

      <div className="card stack">
        <h3>Bảng tham chiếu Vocab ⇄ Điểm TOEIC có khả năng đạt</h3>
        <div className="grid-3">
          {BRACKETS.map((b, i) => (
            <div key={i} className="card" style={{ padding: 10, background: '#f8fafc' }}>
              <strong>
                {b.vocabMin.toLocaleString('vi-VN')} – {b.vocabMax.toLocaleString('vi-VN')} từ
              </strong>
              <div className="muted small">
                TOEIC {b.toeicMin} – {b.toeicMax}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
