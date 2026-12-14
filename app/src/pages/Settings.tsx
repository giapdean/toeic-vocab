import { useRef, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { Download, Trash2, Upload } from 'lucide-react'
import {
  DEFAULT_SETTINGS, exportBackup, getRecoveryInfo, getSettings, importBackup,
  resetAllData, restorePreviousBackup, setSettings, validateBackup, type BackupPayload,
} from '../lib/db'
import type { Settings as SettingsType } from '../lib/types'

export default function Settings() {
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS
  const recovery = useLiveQuery(() => getRecoveryInfo(), [])
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ name: string; data: BackupPayload } | null>(null)
  const locked = useRef(false)

  async function run(action: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError(null)
    setMsg(null)
    try { await action() }
    catch (err) { setError(err instanceof Error ? err.message : 'Không thể xử lý dữ liệu. Vui lòng thử lại.') }
    finally { locked.current = false; setBusy(false) }
  }

  async function update(patch: Partial<SettingsType>) {
    await run(async () => {
      await setSettings({ ...settings, ...patch })
      setMsg('Đã lưu cài đặt.')
    })
  }

  async function doExport() {
    await run(async () => {
      const data = await exportBackup()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      try {
        const a = document.createElement('a')
        a.href = url
        a.download = `toeic-vocab-backup-${new Date().toISOString().slice(0, 10)}.json`
        a.click()
        setMsg('Đã tạo file sao lưu (không chứa khóa API Pexels).')
      } finally { URL.revokeObjectURL(url) }
    })
  }

  async function doImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await run(async () => {
      setPreview(null)
      const data = validateBackup(JSON.parse(await file.text()))
      setPreview({ name: file.name, data })
      setMsg('File hợp lệ. Chưa thay đổi dữ liệu; hãy kiểm tra bản xem trước bên dưới.')
    })
  }

  async function confirmImport() {
    if (!preview || !window.confirm('Thay thế toàn bộ dữ liệu hiện tại bằng file này? Đây không phải thao tác gộp dữ liệu.')) return
    await run(async () => {
      await importBackup(preview.data)
      setPreview(null)
      setMsg('Đã thay thế dữ liệu thành công. Bản dữ liệu trước lần nhập này đã được giữ để hoàn tác.')
    })
  }

  async function restore() {
    if (!window.confirm('Khôi phục dữ liệu trước lần nhập gần nhất? Các thay đổi sau lần nhập đó sẽ bị thay thế.')) return
    await run(async () => {
      await restorePreviousBackup()
      setPreview(null)
      setMsg('Đã khôi phục dữ liệu trước lần nhập gần nhất.')
    })
  }

  async function resetAll() {
    if (!window.confirm('Xóa toàn bộ tiến độ, từ tự thêm, ngữ cảnh đọc và cài đặt trên máy này? Bản phục hồi trước lần nhập gần nhất (nếu có) vẫn được giữ.')) return
    await run(async () => {
      await resetAllData()
      setPreview(null)
      setMsg('Đã đặt lại toàn bộ dữ liệu hiện tại. Bản phục hồi trước lần nhập gần nhất vẫn được giữ.')
    })
  }

  return (
    <div className="stack" aria-busy={busy}>
      <h1>Cài đặt & Sao lưu</h1>
      <Link to="/sync" className="btn">Kết nối GitHub & quản lý PDF riêng</Link>
      <div role="status" aria-live="polite">{busy ? 'Đang xử lý dữ liệu, vui lòng đợi…' : msg}</div>
      {error && <div role="alert" className="alert alert-info">Lỗi: {error} Dữ liệu chỉ được thay thế khi thao tác hoàn tất thành công.</div>}

      <div className="card stack">
        <h2>Giọng đọc Anh-Mỹ (Kokoro-82M)</h2>
        <div className="row">
          {([
            ['both', 'Xen kẽ Nữ & Nam'], ['f', 'Giọng nữ (af_heart)'], ['m', 'Giọng nam (am_michael)'],
          ] as const).map(([val, label]) => (
            <button key={val} type="button" disabled={busy} aria-pressed={settings.voice === val}
              className={`chip ${settings.voice === val ? 'active' : ''}`} onClick={() => void update({ voice: val })}>
              {label}
            </button>
          ))}
        </div>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" disabled={busy} checked={settings.autoplay}
            onChange={(e) => void update({ autoplay: e.target.checked })} />
          <span>Tự động phát âm thanh khi mở thẻ từ hoặc bài tập nghe</span>
        </label>
      </div>

      <div className="card stack">
        <h2>Sao lưu & Khôi phục dữ liệu</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Dữ liệu có bản cục bộ trên trình duyệt này (IndexedDB). Hãy xuất file dự phòng định kỳ, kể cả khi đã kết nối GitHub.
          File sao lưu gồm tiến độ, từ tự thêm và ngữ cảnh đọc; không chứa khóa API Pexels.
        </p>
        <div className="row">
          <button type="button" disabled={busy} className="btn btn-primary" onClick={() => void doExport()}>
            <Download size={16} /><span>Xuất file sao lưu (.json)</span>
          </button>
          <label className="stack">
            <span><Upload size={16} /> Chọn file sao lưu để xem trước</span>
            <input type="file" disabled={busy} accept=".json,application/json" onChange={(e) => void doImport(e)} />
          </label>
        </div>
        {preview && (
          <section className="card stack" aria-labelledby="backup-preview-title">
            <h3 id="backup-preview-title">Xem trước: {preview.name}</h3>
            <p>Ngày xuất: {new Date(preview.data.exportedAt).toLocaleString('vi-VN')}</p>
            <ul>
              <li>Thẻ học: {preview.data.cards.length}</li>
              <li>Lượt học: {preview.data.logs.length}</li>
              <li>Mục cài đặt và dữ liệu bổ sung: {preview.data.kv.length}</li>
              <li>Tùy chỉnh từ: {preview.data.overrides.length}</li>
              <li>Từ tự thêm: {preview.data.customWords?.length ?? 0}</li>
            </ul>
            <p><strong>Thay thế toàn bộ, không gộp:</strong> dữ liệu hiện tại sẽ được giữ thành một bản phục hồi cục bộ trước khi thay thế.
              Mỗi lần nhập thành công sẽ thay bản phục hồi cũ. Khóa API không có trong file sẽ không được tự giữ lại.</p>
            <div className="row">
              <button type="button" disabled={busy} className="btn btn-danger" onClick={() => void confirmImport()}>Xác nhận thay thế dữ liệu</button>
              <button type="button" disabled={busy} className="btn" onClick={() => setPreview(null)}>Hủy nhập</button>
            </div>
          </section>
        )}
        {recovery && (
          <section className="stack" aria-label="Bản phục hồi cục bộ">
            <p>Bản trước lần nhập gần nhất: {new Date(recovery.savedAt).toLocaleString('vi-VN')}.
              Bản này chỉ nằm trên trình duyệt, không có trong file xuất; xóa dữ liệu trình duyệt sẽ làm mất cả bản phục hồi.</p>
            <button type="button" disabled={busy} className="btn" onClick={() => void restore()}>Khôi phục dữ liệu trước lần nhập gần nhất</button>
          </section>
        )}
      </div>

      <div className="card stack">
        <h2>Vùng nguy hiểm</h2>
        <p className="muted small">Xóa dữ liệu hiện tại không tạo bản phục hồi mới. Hãy xuất file trước khi xóa. Bản phục hồi có sẵn không bị xóa.</p>
        <div className="row">
          <button type="button" disabled={busy} className="btn btn-danger" onClick={() => void resetAll()}>
            <Trash2 size={16} /><span>Xóa toàn bộ tiến độ</span>
          </button>
        </div>
      </div>
    </div>
  )
}
