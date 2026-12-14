import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  BookOpen,
  CalendarClock,
  FileSearch,
  Flame,
  Repeat,
  ShieldCheck,
  Target,
} from 'lucide-react'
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
        <span className="chip warn">
          <Flame size={15} />
          <span>Chuỗi: {streak ?? 0} ngày</span>
        </span>
      </div>

      {!placement && (
        <div className="alert alert-info between">
          <div>
            <strong>Chưa có bài test đầu vào.</strong> Làm bài test thích ứng (36–54 câu) để đo vốn từ và mở đúng band.
          </div>
          <Link to="/placement" className="btn btn-primary btn-sm">
            <span>Làm test ngay</span>
            <ArrowRight size={15} />
          </Link>
        </div>
      )}

      {!goal && placement && (
        <div className="alert alert-info between">
          <div>
            <strong>Chưa đặt mục tiêu TOEIC.</strong> Thiết lập điểm mục tiêu để hệ thống tính số từ cần học mỗi ngày.
          </div>
          <Link to="/goal" className="btn btn-primary btn-sm">
            <span>Đặt mục tiêu</span>
            <ArrowRight size={15} />
          </Link>
        </div>
      )}

      <div className="grid-2">
        <div className="card hero-card stack">
          <span className="muted small">Vốn từ ước tính (NGSL + TOEIC + BSL)</span>
          <div className="big-num">{currentVocab.toLocaleString('vi-VN')} từ</div>
          <div className="row">
            <span className="chip">
              TOEIC có khả năng đạt: {range.min} – {range.max}
            </span>
          </div>
          <div className="muted small">
            Đang trong lịch ôn: <strong>{learningCount ?? 0}</strong> · Đã biết sẵn: {knownCount ?? 0} / {allWords.length} từ
          </div>
        </div>

        <div className="card stack">
          <span className="muted small">Hoạt động hôm nay</span>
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
              <BookOpen size={16} />
              <span>Học mới {newQuota > 0 ? `(${newQuota})` : ''}</span>
            </Link>
            <Link to="/review" className="btn" style={{ flex: 1 }}>
              <Repeat size={16} />
              <span>Ôn tập ({dueCards?.length ?? 0})</span>
            </Link>
          </div>
        </div>
      </div>

      {roadmap && goal && (
        <div className="card stack">
          <div className="between">
            <h2 style={{ margin: 0 }}>Lộ trình tới mục tiêu TOEIC {goal.targetToeic}</h2>
            <Link to="/goal" className="small icon-inline">
              <span>Điều chỉnh mục tiêu</span>
              <ArrowRight size={14} />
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
          <div className="muted small icon-inline">
            <span>
              Dự kiến hoàn thành kho từ mục tiêu: <strong>{roadmap.finishDate}</strong>
            </span>
            {!roadmap.feasible && roadmap.suggestion ? (
              <span className="icon-inline" style={{ color: 'var(--warn)' }}>
                <AlertTriangle size={14} />
                {roadmap.suggestion}
              </span>
            ) : null}
          </div>
        </div>
      )}

      <div className="grid-3">
        <Link to="/reader" className="card card-hover stack" style={{ color: 'inherit' }}>
          <h3 className="icon-inline">
            <FileSearch size={18} color="var(--primary)" />
            <span>Đọc &amp; Tra đề PDF</span>
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            Mở file PDF/ảnh đề TOEIC, bôi đen tra từ &amp; cụm từ rồi thêm vào Ôn tập.
          </p>
        </Link>
        <Link to="/review?tab=range" className="card card-hover stack" style={{ color: 'inherit' }}>
          <h3 className="icon-inline">
            <CalendarClock size={18} color="var(--primary)" />
            <span>Ôn theo khoảng ngày</span>
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            Lọc lại từ đã học 1 tuần, 2 tuần, 1 tháng, 2 tháng trước hoặc tùy chỉnh.
          </p>
        </Link>
        <Link to="/placement" className="card card-hover stack" style={{ color: 'inherit' }}>
          <h3 className="icon-inline">
            <Target size={18} color="var(--primary)" />
            <span>Test đầu vào</span>
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            Kiểm tra lại band điểm vocab hiện tại qua 9 cấp độ (tới 990 TOEIC).
          </p>
        </Link>
      </div>

      <Link to="/sync" className="card card-hover between" style={{ color: 'inherit' }}>
        <div>
          <strong>Đồng bộ GitHub & tài liệu riêng</strong>
          <div className="muted small">Kết nối repo riêng tư để chuyển tiến độ và PDF giữa các thiết bị. Chỉ đồng bộ sau khi bạn thiết lập.</div>
        </div>
        <ArrowRight size={18} color="var(--muted)" />
      </Link>

      <Link to="/settings" className="card card-hover between" style={{ color: 'inherit' }}>
        <div className="row">
          <ShieldCheck size={20} color="var(--primary)" />
          <div>
            <strong>Bảo vệ tiến độ học</strong>
            <div className="muted small">
              Tiến độ luôn có bản trên trình duyệt. Xuất file dự phòng trước khi đổi máy, khôi phục hoặc xóa dữ liệu.
            </div>
          </div>
        </div>
        <ArrowRight size={18} color="var(--muted)" />
      </Link>

      <Link to="/library" className="card card-hover between" style={{ color: 'inherit' }}>
        <div className="row">
          <BookMarked size={20} color="var(--primary)" />
          <div>
            <strong>Thư viện {allWords.length.toLocaleString('vi-VN')} từ vựng</strong>
            <div className="muted small">Tra cứu nghĩa, ví dụ, nghe giọng Mỹ và đổi ảnh minh hoạ</div>
          </div>
        </div>
        <ArrowRight size={18} color="var(--muted)" />
      </Link>
    </div>
  )
}
