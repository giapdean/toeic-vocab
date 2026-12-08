import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db, getDueCards, getGoal, getPlacement, getStreak, getTodayNewCount } from '../lib/db'
import { ORDERED_DECK } from '../lib/data'
import { useAllWords } from '../lib/useAllWords'
import { toeicRange } from '../lib/mapping'
import { computeRoadmap } from '../lib/roadmap'

export default function Dashboard() {
  const { allWords } = useAllWords()
  const placement = useLiveQuery(() => getPlacement(), [])
  const goal = useLiveQuery(() => getGoal(), [])
  const dueCards = useLiveQuery(() => getDueCards(), [])
  const todayNew = useLiveQuery(() => getTodayNewCount(), [])
  const streak = useLiveQuery(() => getStreak(), [])
  const learningCount = useLiveQuery(() => db.cards.where('status').equals('learning').count(), [])
  const knownCount = useLiveQuery(() => db.cards.where('status').equals('known').count(), [])

  const currentVocab = (placement?.vocabEstimate ?? 0) + (learningCount ?? 0)
  const range = toeicRange(currentVocab)
  const learnedOrKnown = (learningCount ?? 0) + (knownCount ?? 0)
  const availableWords = Math.max(0, ORDERED_DECK.length - learnedOrKnown)

  const roadmap = goal
    ? computeRoadmap({
        currentVocab,
        targetToeic: goal.targetToeic,
        minutesPerDay: goal.minutesPerDay,
        examDate: goal.examDate,
        availableWords,
      })
    : null

  const newQuota = roadmap ? Math.max(0, roadmap.newPerDay - (todayNew ?? 0)) : 10

  return (
    <div className="stack">
      <div className="between">
        <div>
          <h1>Tổng quan học tập</h1>
          <p className="muted" style={{ margin: 0 }}>
            Ôn lặp lại FSRS · Ngữ cảnh TOEIC · Hình ảnh · Giọng Anh-Mỹ
          </p>
        </div>
        <span className="chip warn">🔥 Chuỗi: {streak ?? 0} ngày</span>
      </div>

      {!placement && (
        <div className="alert alert-info between">
          <div>
            <strong>Chưa có bài test đầu vào.</strong> Làm bài test ~50 câu (~8 phút) để hệ thống đo vốn từ và gợi ý lộ trình.
          </div>
          <Link to="/placement" className="btn btn-primary btn-sm">
            Làm test ngay
          </Link>
        </div>
      )}

      {!goal && placement && (
        <div className="alert alert-info between">
          <div>
            <strong>Chưa đặt mục tiêu TOEIC.</strong> Thiết lập điểm mục tiêu để hệ thống tính số từ cần học mỗi ngày.
          </div>
          <Link to="/goal" className="btn btn-primary btn-sm">
            Đặt mục tiêu
          </Link>
        </div>
      )}

      <div className="grid-2">
        <div className="card stack">
          <span className="muted small">Vốn từ ước tính (NGSL + TSL)</span>
          <div className="big-num">{currentVocab.toLocaleString('vi-VN')} từ</div>
          <div className="row">
            <span className="chip active">
              TOEIC có khả năng đạt: {range.min} – {range.max}
            </span>
          </div>
          <div className="muted small">
            Đang trong lịch ôn: <strong>{learningCount ?? 0}</strong> · Đã biết sẵn: {knownCount ?? 0} / {allWords.length} từ
          </div>
        </div>

        <div className="card stack">
          <span className="muted small">Hôm nay</span>
          <div className="grid-2" style={{ gap: 10 }}>
            <div>
              <div className="big-num" style={{ color: 'var(--primary)' }}>
                {dueCards?.length ?? 0}
              </div>
              <div className="muted small">Từ đến hạn ôn</div>
            </div>
            <div>
              <div className="big-num" style={{ color: 'var(--success)' }}>
                {todayNew ?? 0}
                {roadmap ? ` / ${roadmap.newPerDay}` : ''}
              </div>
              <div className="muted small">Từ mới đã học</div>
            </div>
          </div>
          <div className="row">
            <Link to="/learn" className="btn btn-primary" style={{ flex: 1 }}>
              Học từ mới {newQuota > 0 ? `(${newQuota})` : ''}
            </Link>
            <Link to="/review" className="btn" style={{ flex: 1 }}>
              Ôn theo lịch ({dueCards?.length ?? 0})
            </Link>
          </div>
        </div>
      </div>

      {roadmap && goal && (
        <div className="card stack">
          <div className="between">
            <h2 style={{ margin: 0 }}>Lộ trình tới mục tiêu TOEIC {goal.targetToeic}</h2>
            <Link to="/goal" className="small">
              Điều chỉnh mục tiêu →
            </Link>
          </div>
          <div className="row">
            <span className="chip">Aim Vocab: {roadmap.targetVocab.toLocaleString('vi-VN')} từ</span>
            <span className="chip active">
              TOEIC có khả năng: {roadmap.targetRange.min} – {roadmap.targetRange.max}
            </span>
            <span className="chip">
              Còn thiếu: {roadmap.gap.toLocaleString('vi-VN')} từ · {roadmap.newPerDay} từ mới/ngày (~{roadmap.estMinutesPerDay} phút)
            </span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${Math.min(100, Math.round((currentVocab / Math.max(1, roadmap.targetVocab)) * 100))}%`,
              }}
            />
          </div>
          <div className="muted small">
            Dự kiến hoàn thành kho từ mục tiêu: <strong>{roadmap.finishDate}</strong>
            {!roadmap.feasible && roadmap.suggestion ? ` · ⚠️ ${roadmap.suggestion}` : ''}
          </div>
        </div>
      )}

      <div className="grid-3">
        <Link to="/review-range" className="card stack" style={{ color: 'inherit' }}>
          <h3>📅 Ôn theo khoảng ngày</h3>
          <p className="muted small" style={{ margin: 0 }}>
            Lọc lại từ đã học 1 tuần, 2 tuần, 1 tháng, 2 tháng trước hoặc ngày tùy chỉnh.
          </p>
        </Link>
        <Link to="/placement" className="card stack" style={{ color: 'inherit' }}>
          <h3>🎯 Test đầu vào</h3>
          <p className="muted small" style={{ margin: 0 }}>
            Kiểm tra lại band điểm vocab hiện tại qua 6 cấp độ tần suất.
          </p>
        </Link>
        <Link to="/library" className="card stack" style={{ color: 'inherit' }}>
          <h3>📚 Thư viện {ORDERED_DECK.length} từ</h3>
          <p className="muted small" style={{ margin: 0 }}>
            Tra cứu nghĩa, ví dụ, nghe giọng Mỹ và đổi ảnh minh hoạ.
          </p>
        </Link>
      </div>
    </div>
  )
}
