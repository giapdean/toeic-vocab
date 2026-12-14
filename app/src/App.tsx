import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import {
  AlertTriangle,
  BarChart3,
  BookMarked,
  BookOpen,
  CloudUpload,
  FileSearch,
  Home,
  Repeat,
  Rocket,
  Settings as SettingsIcon,
  Target,
} from 'lucide-react'
import { isDbReady, requestPersistence } from './lib/db'
import Dashboard from './pages/Dashboard'
import Placement from './pages/Placement'
import Goal from './pages/Goal'
import Learn from './pages/Learn'
import Review from './pages/Review'
import Library from './pages/Library'
import Reader from './pages/Reader'
import Stats from './pages/Stats'
import Settings from './pages/Settings'
import CloudSync from './pages/CloudSync'

const NAV_ITEMS = [
  { to: '/', label: 'Tổng quan', Icon: Home },
  { to: '/learn', label: 'Học mới', Icon: BookOpen },
  { to: '/review', label: 'Ôn tập', Icon: Repeat },
  { to: '/reader', label: 'Đọc & Tra đề', Icon: FileSearch },
  { to: '/placement', label: 'Test đầu vào', Icon: Target },
  { to: '/goal', label: 'Mục tiêu', Icon: Rocket },
  { to: '/library', label: 'Thư viện', Icon: BookMarked },
  { to: '/stats', label: 'Thống kê', Icon: BarChart3 },
  { to: '/sync', label: 'Đồng bộ GitHub', Icon: CloudUpload },
  { to: '/settings', label: 'Cài đặt', Icon: SettingsIcon },
]

export default function App() {
  const [dbBlocked, setDbBlocked] = useState(false)

  useEffect(() => {
    void requestPersistence()
    void isDbReady(3000).then((ok) => {
      if (!ok) setDbBlocked(true)
    })
  }, [])

  const logoUrl = `${import.meta.env.BASE_URL}logo.png`

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <img src={logoUrl} alt="AZ English" className="brand-logo" />
        </div>
        {NAV_ITEMS.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
          >
            <Icon size={18} strokeWidth={2} />
            <span>{label}</span>
          </NavLink>
        ))}
      </aside>

      <main className="main">
        <div className="mobile-brand">
          <img src={logoUrl} alt="AZ English" className="brand-logo" style={{ height: 34 }} />
        </div>
        {dbBlocked && (
          <div className="alert alert-warn" style={{ marginBottom: 14 }}>
            <AlertTriangle size={18} />
            <span>
              <strong>Cơ sở dữ liệu đang bị khóa:</strong> Có một tab TOEIC Vocab cũ khác đang mở nên dữ liệu mới chưa
              thể lưu/hiển thị. Hãy <strong>đóng tất cả các tab TOEIC Vocab khác</strong> rồi bấm tải lại trang (F5).
            </span>
          </div>
        )}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/learn" element={<Learn />} />
          <Route path="/review" element={<Review />} />
          <Route path="/review-range" element={<Review defaultTab="range" />} />
          <Route path="/placement" element={<Placement />} />
          <Route path="/goal" element={<Goal />} />
          <Route path="/library" element={<Library />} />
          <Route path="/reader" element={<Reader />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/sync" element={<CloudSync />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>

      <nav className="bottom-nav">
        {NAV_ITEMS.slice(0, 5).map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
          >
            <Icon size={19} strokeWidth={2} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
