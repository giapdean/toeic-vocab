import { useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Download, Trash2, Upload } from 'lucide-react'
import { db, DEFAULT_SETTINGS, exportBackup, getSettings, importBackup, setSettings, type BackupPayload } from '../lib/db'
import type { Settings as SettingsType } from '../lib/types'

export default function Settings() {
  const settings = useLiveQuery(() => getSettings(), []) ?? DEFAULT_SETTINGS
  const [msg, setMsg] = useState<string | null>(null)

  async function update(patch: Partial<SettingsType>) {
    await setSettings({ ...settings, ...patch })
    setMsg('Đã lưu cài đặt.')
    setTimeout(() => setMsg(null), 2000)
  }

  async function doExport() {
    const data = await exportBackup()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `toeic-vocab-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  function doImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async () => {
      try {
        const payload = JSON.parse(String(reader.result)) as BackupPayload
        await importBackup(payload)
        setMsg('Khôi phục dữ liệu thành công!')
      } catch (err) {
        setMsg(`Lỗi khôi phục: ${err instanceof Error ? err.message : 'file không hợp lệ'}`)
      }
    }
    reader.readAsText(file)
  }

  async function resetAll() {
    if (!window.confirm('Xóa toàn bộ tiến độ học, lịch ôn và cài đặt trên máy này?')) return
    await Promise.all([db.cards.clear(), db.logs.clear(), db.kv.clear(), db.overrides.clear()])
    setMsg('Đã đặt lại toàn bộ dữ liệu.')
  }

  return (
    <div className="stack">
      <h1>Cài đặt & Sao lưu</h1>
      {msg && <div className="alert alert-info">{msg}</div>}

      <div className="card stack">
        <h2>Giọng đọc Anh-Mỹ (Kokoro-82M)</h2>
        <div className="row">
          {(
            [
              ['both', 'Xen kẽ Nữ & Nam'],
              ['f', 'Giọng nữ (af_heart)'],
              ['m', 'Giọng nam (am_michael)'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`chip ${settings.voice === val ? 'active' : ''}`}
              onClick={() => void update({ voice: val })}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="row" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={settings.autoplay}
            onChange={(e) => void update({ autoplay: e.target.checked })}
          />
          <span>Tự động phát âm thanh khi mở thẻ từ hoặc bài tập nghe</span>
        </label>
      </div>

      <div className="card stack">
        <h2>Sao lưu & Khôi phục dữ liệu</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Dữ liệu được lưu cục bộ trên trình duyệt (IndexedDB). Bạn nên xuất file sao lưu định kỳ để tránh mất tiến độ
          khi đổi máy hoặc xóa dữ liệu trình duyệt.
        </p>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => void doExport()}>
            <Download size={16} />
            <span>Xuất file sao lưu (.json)</span>
          </button>
          <label className="btn" style={{ cursor: 'pointer' }}>
            <Upload size={16} />
            <span>Nhập file sao lưu</span>
            <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={doImport} />
          </label>
        </div>
      </div>

      <div className="card stack">
        <h2>Vùng nguy hiểm</h2>
        <div className="row">
          <button type="button" className="btn btn-danger" onClick={() => void resetAll()}>
            <Trash2 size={16} />
            <span>Xóa toàn bộ tiến độ</span>
          </button>
        </div>
      </div>
    </div>
  )
}
