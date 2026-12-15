import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Cloud, Download, ExternalLink, FolderGit2, KeyRound, LogOut, Plus, RefreshCw, Upload, X } from 'lucide-react'
import { getGithubAccessToken, getGithubBrokerUrl, getGithubSessionSignal, githubLogin, githubLogout, useGithubSession } from '../lib/githubAuth'
import { GitHubApi, type GitHubDocument, type VerifiedRepository } from '../lib/githubApi'
import { connectRepository, disconnectRepository, getSyncBinding, inspectSync, syncProgress } from '../lib/githubSync'
import { cancelScheduledAutoSync, notifyManualSyncComplete, resetAutoSyncState, useAutoSyncState } from '../lib/autoSync'
import { queueCloudDocument } from '../lib/cloudDocument'

const CREATE_PRIVATE_REPO_URL = 'https://github.com/new?name=az-english-data&visibility=private'

type Binding = NonNullable<Awaited<ReturnType<typeof getSyncBinding>>>
type Inspection = Awaited<ReturnType<typeof inspectSync>>
export default function CloudSync() {
  const session = useGithubSession()
  const autoSync = useAutoSyncState()
  const navigate = useNavigate()
  const [binding, setBinding] = useState<Binding | null>(null)
  const [owner, setOwner] = useState('')
  const [repo, setRepo] = useState('')
  const [viewerLogin, setViewerLogin] = useState('')
  const [accessibleRepos, setAccessibleRepos] = useState<VerifiedRepository[]>([])
  const [loadingRepos, setLoadingRepos] = useState(false)
  const [inspection, setInspection] = useState<Inspection | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pdfError, setPdfError] = useState('')
  const [pdfStage, setPdfStage] = useState('')
  const [documents, setDocuments] = useState<GitHubDocument[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const locked = useRef(false)
  const pdfLocked = useRef(false)
  let configurationError = ''
  try { getGithubBrokerUrl() } catch (err) { configurationError = (err as Error).message }

  useEffect(() => {
    setBinding(null); setViewerLogin(''); setAccessibleRepos([]); setLoadingRepos(false); setOwner(''); setRepo(''); setInspection(null); setDocuments([]); setFile(null); setMessage(''); setError(''); setPdfError(''); setPdfStage('')
    return () => active.current?.abort()
  }, [session.revision])
  useEffect(() => {
    if (session.status !== 'signed-in') return
    let cancelled = false
    const signal = getGithubSessionSignal()
    void Promise.resolve(getSyncBinding()).then(saved => {
      if (cancelled) return
      setBinding(saved)
      if (saved) {
        void getGithubAccessToken()
          .then(token => inspectSync(token, signal))
          .then(report => { if (!cancelled && !signal.aborted) setInspection(report) })
          .catch(() => { /* User can still click Kiểm tra thay đổi manually. */ })
      }
    }).catch(() => { if (!cancelled) setError('Không đọc được liên kết kho. Hãy thử lại.') })
    setLoadingRepos(true)
    void getGithubAccessToken()
      .then(token => new GitHubApi(token).listAccessibleRepositories(signal))
      .then(({ viewer, repositories }) => {
        if (cancelled || signal.aborted) return
        setViewerLogin(viewer.login)
        setOwner(prev => prev || viewer.login)
        setAccessibleRepos(repositories)
      })
      .catch(() => { /* Keep manual owner/repo form usable even if repository listing fails. */ })
      .finally(() => { if (!cancelled) setLoadingRepos(false) })
    return () => { cancelled = true }
  }, [session.status, session.revision])
  useEffect(() => () => active.current?.abort(), [])

  async function run(action: (token: string, signal: AbortSignal) => Promise<void>) {
    if (locked.current) return
    locked.current = true; setBusy(true); setError(''); setMessage('')
    const signal = getGithubSessionSignal()
    try { const token = await getGithubAccessToken(); signal.throwIfAborted(); await action(token, signal) }
    catch (err) { if (!signal.aborted) setError(err instanceof Error ? err.message : 'Không thể đồng bộ. Hãy thử lại.') }
    finally { locked.current = false; setBusy(false) }
  }
  async function refreshRepos() {
    if (loadingRepos) return
    setLoadingRepos(true)
    const signal = getGithubSessionSignal()
    try {
      const token = await getGithubAccessToken()
      signal.throwIfAborted()
      const { viewer, repositories } = await new GitHubApi(token).listAccessibleRepositories(signal)
      signal.throwIfAborted()
      setViewerLogin(viewer.login)
      setOwner(prev => prev || viewer.login)
      setAccessibleRepos(repositories)
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : 'Không tải được danh sách kho.')
    } finally {
      if (!signal.aborted) setLoadingRepos(false)
    }
  }
  async function connect(targetOwner = owner.trim(), targetRepo = repo.trim()) {
    await run(async (token, signal) => {
      const next = await connectRepository(token, targetOwner, targetRepo, signal)
      signal.throwIfAborted(); setOwner(next.repository.owner); setRepo(next.repository.name); setBinding(next); setInspection(null); setDocuments([])
      const report = await inspectSync(token, signal)
      signal.throwIfAborted(); setInspection(report)
      setMessage('Đã kiểm tra kho riêng tư. Chưa tự động thay đổi dữ liệu; hãy chọn chiều đồng bộ.')
    })
  }
  async function inspect() {
    await run(async (token, signal) => { const report = await inspectSync(token, signal); signal.throwIfAborted(); setInspection(report); setMessage('Đã kiểm tra bản trên máy và GitHub. Chưa thay đổi dữ liệu.') })
  }
  async function sync(mode: 'auto' | 'upload' | 'download') {
    if (!inspection) return
    if (mode === 'download' && !window.confirm('Thay thế tiến độ trên máy bằng bản GitHub? Không gộp dữ liệu. Bản hiện tại được giữ để khôi phục trong Cài đặt.')) return
    if (mode === 'upload' && !window.confirm('Dùng dữ liệu của trình duyệt này để cập nhật bản GitHub? Hãy chắc rằng đây là hồ sơ bạn muốn tải lên, đặc biệt nếu vừa đổi tài khoản.')) return
    cancelScheduledAutoSync()
    await run(async (token, signal) => {
      const result = await syncProgress(token, { mode, expectedRemoteSha: inspection.remoteSha, expectedLocalFingerprint: inspection.localFingerprint, signal })
      signal.throwIfAborted()
      setInspection(null)
      notifyManualSyncComplete(result.status)
      if (result.status === 'conflict') { setError('Có thay đổi mới hoặc xung đột. Hãy kiểm tra lại và chọn rõ bản muốn giữ; chưa ghi đè dữ liệu.'); return }
      setMessage(result.status === 'uploaded' ? 'GitHub đã xác nhận lưu tiến độ.' : result.status === 'uploaded-pending' ? 'GitHub đã lưu bản vừa gửi, nhưng trạng thái trên máy đã thay đổi. Hãy kiểm tra lại trước khi đồng bộ tiếp.' : result.status === 'downloaded' ? 'Đã tải và áp dụng tiến độ từ GitHub.' : 'Hai bản không thay đổi; không có dữ liệu mới cần ghi.')
      const report = await inspectSync(token, signal); signal.throwIfAborted(); setInspection(report)
    })
  }
  async function disconnect() {
    if (!window.confirm('Ngắt liên kết kho này? Dữ liệu trên máy và file trên GitHub không bị xóa.')) return
    await run(async (_token, signal) => { await disconnectRepository(); signal.throwIfAborted(); resetAutoSyncState(); setBinding(null); setInspection(null); setDocuments([]); setMessage('Đã ngắt liên kết kho. Chọn lại kho và chiều đồng bộ khi kết nối tài khoản khác.') })
  }
  async function pdfAction(action: (api: GitHubApi, signal: AbortSignal) => Promise<void>) {
    if (pdfLocked.current || !binding) return
    pdfLocked.current = true; setPdfBusy(true); setPdfError('')
    const operation = new AbortController(); active.current = operation
    const signal = AbortSignal.any([operation.signal, getGithubSessionSignal()])
    try { const token = await getGithubAccessToken(); signal.throwIfAborted(); await action(new GitHubApi(token), signal) }
    catch (err) { setPdfStage(''); setPdfError(signal.aborted ? 'Đã hủy. Bạn có thể thử lại; tiến độ học không bị ảnh hưởng.' : err instanceof Error ? err.message : 'Không thể xử lý PDF. Hãy thử lại.') }
    finally { pdfLocked.current = false; setPdfBusy(false); active.current = null }
  }
  async function list() { if (binding) await pdfAction(async (api, signal) => { setPdfStage('Đang lấy danh sách…'); const docs = await api.listDocuments(binding.repository, signal); signal.throwIfAborted(); setDocuments(docs); setPdfStage(`Có ${docs.length} tài liệu trên GitHub.`) }) }
  async function upload() {
    if (!binding || !file) return
    await pdfAction(async (api, signal) => {
      setPdfStage('Chuẩn bị tải PDF…')
      await api.uploadDocument(binding.repository, file, { signal, onProgress: stage => { if (!signal.aborted) setPdfStage(stage) } })
      signal.throwIfAborted(); setPdfStage('GitHub đã xác nhận lưu PDF.'); setDocuments(await api.listDocuments(binding.repository, signal))
    })
  }
  async function download(doc: GitHubDocument, open: boolean) {
    if (!binding) return
    await pdfAction(async (api, signal) => {
      setPdfStage('Đang tải PDF…')
      const bytes = await api.downloadDocument(binding.repository, doc, signal)
      signal.throwIfAborted()
      const downloaded = new File([new Uint8Array(bytes)], doc.name, { type: 'application/pdf' })
      if (open) { queueCloudDocument(downloaded); navigate('/reader'); return }
      const url = URL.createObjectURL(downloaded)
      const link = document.createElement('a'); link.href = url; link.download = doc.name; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setPdfStage('Đã chuẩn bị bản tải xuống.')
    })
  }

  return <div className="stack">
    <h1><Cloud size={28} /> Đồng bộ GitHub</h1>
    <div className="card stack">
      <p>Tiến độ học và PDF được lưu vào kho GitHub <strong>riêng tư</strong> do bạn chọn. PDF truyền trực tiếp giữa trình duyệt và GitHub, không đi qua máy chủ đăng nhập.</p>
      <p className="muted small">Tải lại trang (F5) không bị mất đăng nhập. Không nhập Personal Access Token; phiên đăng nhập không bao giờ bị xuất vào file sao lưu.</p>
      {configurationError && <div className="alert alert-info" role="alert"><strong>Cần thiết lập đăng nhập:</strong> {configurationError} Bạn vẫn có thể học và sao lưu JSON trên máy.</div>}
      {session.error && <p role="alert">{session.error}</p>}
      {session.status !== 'signed-in' ? <>
        <label className="row small" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} disabled={session.status === 'loading'} />
          <span>Ghi nhớ đăng nhập trên thiết bị này (kể cả khi đóng trình duyệt — không chọn nếu dùng máy công cộng)</span>
        </label>
        <button className="btn btn-primary" disabled={!!configurationError || session.status === 'loading'} onClick={() => void githubLogin({ remember })}><KeyRound size={18} /> {session.status === 'loading' ? 'Đang chờ GitHub…' : 'Đăng nhập bằng GitHub'}</button>
      </> : <button className="btn btn-ghost" onClick={() => { active.current?.abort(); githubLogout() }}><LogOut size={18} /> Đăng xuất & xóa phiên</button>}
      {session.status === 'loading' && <button className="btn" onClick={githubLogout}>Hủy đăng nhập</button>}
    </div>
    {session.status === 'signed-in' && <>
      <section className="card stack">
        <div className="between">
          <h2>1. Cấp quyền và chọn kho</h2>
          {viewerLogin && <span className="chip">GitHub: @{viewerLogin}</span>}
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Chỉ chọn kho <strong>riêng tư (Private)</strong>. Nếu chưa có kho, bấm tạo kho <code>az-english-data</code> (nhớ tick <em>Add a README file</em>), sau đó cấp quyền cho App rồi bấm <strong>Làm mới danh sách kho</strong>.
        </p>
        <div className="row">
          <a className="btn" href={CREATE_PRIVATE_REPO_URL} target="_blank" rel="noopener noreferrer">
            <Plus size={16} /> <span>Tạo kho riêng tư az-english-data</span> <ExternalLink size={14} />
          </a>
          {session.installationUrl && (
            <a className="btn" href={session.installationUrl} target="_blank" rel="noopener noreferrer">
              <FolderGit2 size={16} /> <span>Cài GitHub App / cấp quyền kho</span> <ExternalLink size={14} />
            </a>
          )}
          <button type="button" className="btn btn-ghost" disabled={loadingRepos || busy || pdfBusy} onClick={() => void refreshRepos()}>
            <RefreshCw size={16} /> <span>{loadingRepos ? 'Đang tìm kho…' : 'Làm mới danh sách kho'}</span>
          </button>
        </div>

        {!binding && accessibleRepos.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="small muted">Kho riêng tư đã cấp quyền (bấm để liên kết ngay):</div>
            <div className="row">
              {accessibleRepos.map(r => (
                <button
                  key={r.id}
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || pdfBusy}
                  onClick={() => void connect(r.owner, r.name)}
                >
                  <FolderGit2 size={16} /> <span>{r.owner}/{r.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {!binding && !loadingRepos && accessibleRepos.length === 0 && (
          <div className="alert alert-info small">
            Chưa thấy kho riêng tư nào được cấp quyền cho App. Hãy tạo kho (tick thêm README) → bấm <strong>Cài GitHub App</strong> chọn kho đó → bấm <strong>Làm mới danh sách kho</strong>, hoặc nhập tên kho bên dưới.
          </div>
        )}

        <form className="stack" onSubmit={event => { event.preventDefault(); void connect() }}>
          <label>Chủ kho (owner)<input className="input" autoComplete="off" required value={owner} onChange={event => setOwner(event.target.value)} disabled={busy || pdfBusy} placeholder="ten-github" /></label>
          <label>Tên kho<input className="input" autoComplete="off" required value={repo} onChange={event => setRepo(event.target.value)} disabled={busy || pdfBusy} placeholder="az-english-data" /></label>
          <button className="btn btn-primary" disabled={busy || pdfBusy}>Kiểm tra & liên kết kho riêng tư</button>
        </form>
        {binding && <><p>Đang dùng: <strong>{binding.repository.owner}/{binding.repository.name}</strong> · {binding.repository.userLogin}</p><button className="btn" disabled={busy || pdfBusy} onClick={() => void disconnect()}>Ngắt liên kết kho</button></>}
      </section>
      <section className="card stack" aria-busy={busy}>
        <h2>2. Đồng bộ tiến độ</h2>
        {binding?.checkpoint && (
          <div className={autoSync.status === 'conflict' || autoSync.status === 'error' ? 'alert alert-warn small' : 'ex-box small muted'}>
            Tự động đồng bộ ngầm đang bật trong phiên này (tự đẩy sau vài giây khi bạn học, ôn hoặc lưu từ mới).
            {autoSync.status === 'synced' && autoSync.lastSyncedAt ? ` Lần đồng bộ gần nhất: ${new Date(autoSync.lastSyncedAt).toLocaleTimeString('vi-VN')}.` : ''}
            {autoSync.status === 'syncing' ? ' Đang đồng bộ…' : ''}
            {autoSync.status === 'pending' ? ' Có thay đổi mới chờ đẩy…' : ''}
            {(autoSync.status === 'conflict' || autoSync.status === 'error') && autoSync.message ? ` ${autoSync.message}` : ''}
          </div>
        )}
        <div role="status" aria-live="polite">{busy ? 'Đang kiểm tra / đồng bộ…' : message}</div>
        {error && <p role="alert">{error}</p>}
        {binding ? <>
          <button className="btn" disabled={busy} onClick={() => void inspect()}><RefreshCw size={18} /> Kiểm tra thay đổi</button>
          {inspection && <>
            <p>Trạng thái: <strong>{{ initial: 'Chưa chọn chiều đồng bộ ban đầu', conflict: 'Hai bản có thay đổi — cần bạn chọn', 'local-only': 'Có thay đổi trên máy', 'remote-only': 'Có thay đổi trên GitHub', unchanged: 'Không có thay đổi' }[inspection.status]}</strong></p>
            <p>Không tự gộp hoặc âm thầm ghi đè khi có xung đột. “Tải về” thay thế dữ liệu trên máy; có thể phục hồi bản trước đó trong Cài đặt.</p>
            {inspection.status !== 'initial' && inspection.status !== 'conflict' && <button className="btn" disabled={busy} onClick={() => void sync('auto')}><RefreshCw size={18} /> Đồng bộ an toàn</button>}
            <div className="actions"><button className="btn btn-primary" disabled={busy} onClick={() => void sync('upload')}><Upload size={18} /> Dùng bản trên máy → GitHub</button><button className="btn" disabled={busy || !inspection.remoteSha} onClick={() => void sync('download')}><Download size={18} /> Dùng bản GitHub → máy này</button></div>
          </>}
        </> : <p>Chọn và kiểm tra kho trước. Đăng nhập không tự tải hồ sơ trên máy lên tài khoản.</p>}
      </section>
      <section className="card stack" aria-busy={pdfBusy}>
        <h2>3. Tài liệu PDF</h2>
        <p>Chọn PDF ở bất kỳ kích thước nào. GitHub và bộ nhớ thiết bị có giới hạn thực tế; lỗi PDF không ngăn đồng bộ tiến độ. Tài liệu được quản lý riêng, không nằm trong bản tiến độ.</p>
        <input type="file" accept=".pdf,application/pdf" disabled={!binding || pdfBusy} onChange={event => { setFile(event.target.files?.[0] ?? null); setPdfError(''); setPdfStage('') }} aria-label="Chọn PDF để tải lên GitHub" />
        {file && <p>{file.name} ({(file.size / 1024 / 1024).toFixed(1)} MB)</p>}
        <div className="actions"><button className="btn btn-primary" disabled={!binding || !file || pdfBusy} onClick={() => void upload()}><Upload size={18} /> {pdfError && file ? 'Thử tải lại PDF' : 'Tải PDF lên'}</button><button className="btn" disabled={!binding || pdfBusy} onClick={() => void list()}>Lấy danh sách PDF</button>{pdfBusy && <button className="btn" onClick={() => active.current?.abort()}><X size={18} /> Hủy</button>}</div>
        <div role="status" aria-live="polite">{pdfStage}</div>
        {pdfError && <p role="alert">{pdfError}</p>}
        {documents.map(doc => <div className="card" key={doc.path}><strong>{doc.name}</strong><p>{(doc.size / 1024 / 1024).toFixed(1)} MB</p><div className="actions"><button className="btn" disabled={pdfBusy} onClick={() => void download(doc, true)}>Mở trong phòng đọc</button><button className="btn" disabled={pdfBusy} onClick={() => void download(doc, false)}>Tải xuống</button></div></div>)}
      </section>
    </>}
  </div>
}
