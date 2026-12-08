import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import { isDbReady, requestPersistence } from './lib/db'
import Dashboard from './pages/Dashboard'
import Placement from './pages/Placement'
import Goal from './pages/Goal'
import Learn from './pages/Learn'
import Review from './pages/Review'
import ReviewRange from './pages/ReviewRange'
import Library from './pages/Library'
import Reader from './pages/Reader'
import Stats from './pages/Stats'
import Settings from './pages/Settings'

const NAV_ITEMS = [
  { to: '/', label: 'Tổng quan', icon: '🏠' },
  { to: '/learn', label: 'Học mới', icon: '📖' },
  { to: '/review', label: 'Ôn lịch', icon: '🔁' },
  { to: '/review-range', label: 'Ôn theo ngày', icon: '📅' },
  { to: '/reader', label: 'Đọc & Tra đề', icon: '📰' },
  { to: '/placement', label: 'Test đầu vào', icon: '🎯' },
  { to: '/goal', label: 'Mục tiêu', icon: '🚀' },
  { to: '/library', label: 'Thư viện', icon: '📚' },
  { to: '/stats', label: 'Thống kê', icon: '📊' },
  { to: '/settings', label: 'Cài đặt', icon: '⚙️' },
]

export default function App() {
  const [dbBlocked, setDbBlocked] = useState(false)

  useEffect(() => {
    void requestPersistence()
    void isDbReady(3000).then((ok) => {
      if (!ok) setDbBlocked(true)
    })
  }, [])

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">📘 TOEIC Vocab</div>
        {NAV_ITEMS.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
          >
            <span>{n.icon}</span>
            <span>{n.label}</span>
          </NavLink>
        ))}
      </aside>

      <main className="main">
        {dbBlocked && (
          <div className="alert alert-warn" style={{ marginBottom: 14 }}>
            <strong>Cơ sở dữ liệu đang bị khóa:</strong> Có một tab TOEIC Vocab cũ khác đang mở nên dữ liệu mới chưa thể
            lưu/hiển thị. Hãy <strong>đóng tất cả các tab TOEIC Vocab khác</strong> rồi bấm tải lại trang (F5).
          </div>
        )}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/learn" element={<Learn />} />
          <Route path="/review" element={<Review />} />
          <Route path="/review-range" element={<ReviewRange />} />
          <Route path="/placement" element={<Placement />} />
          <Route path="/goal" element={<Goal />} />
          <Route path="/library" element={<Library />} />
          <Route path="/reader" element={<Reader />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>

      <nav className="bottom-nav">
        {NAV_ITEMS.slice(0, 5).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
          >
            <span>{n.icon}</span>
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
