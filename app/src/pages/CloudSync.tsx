import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Cloud, Download, KeyRound, LogOut, RefreshCw, Upload, X } from 'lucide-react'
import { getGithubAccessToken, getGithubBrokerUrl, getGithubSessionSignal, githubLogin, githubLogout, useGithubSession } from '../lib/githubAuth'
import { GitHubApi, type GitHubDocument } from '../lib/githubApi'
import { connectRepository, disconnectRepository, getSyncBinding, inspectSync, syncProgress } from '../lib/githubSync'
import { queueCloudDocument } from '../lib/cloudDocument'

type Binding = NonNullable<Awaited<ReturnType<typeof getSyncBinding>>>
type Inspection = Awaited<ReturnType<typeof inspectSync>>
export default function CloudSync() {
  const session = useGithubSession()
  const navigate = useNavigate()
  const [binding, setBinding] = useState<Binding | null>(null)
  const [owner, setOwner] = useState('')
  const [repo, setRepo] = useState('')
  const [inspection, setInspection] = useState<Inspection | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pdfError, setPdfError] = useState('')
  const [pdfStage, setPdfStage] = useState('')
  const [documents, setDocuments] = useState<GitHubDocument[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const locked = useRef(false)
  const pdfLocked = useRef(false)
  let configurationError = ''
  try { getGithubBrokerUrl() } catch (err) { configurationError = (err as Error).message }

  useEffect(() => {
    setBinding(null); setInspection(null); setDocuments([]); setFile(null); setMessage(''); setError(''); setPdfError(''); setPdfStage('')
    return () => active.current?.abort()
  }, [session.revision])
  useEffect(() => {
    if (session.status !== 'signed-in') return
    let cancelled = false
    void Promise.resolve(getSyncBinding()).then(saved => { if (!cancelled) setBinding(saved) }).catch(() => { if (!cancelled) setError('Không đọc được liên kết kho. Hãy thử lại.') })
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
  async function connect() {
    await run(async (token, signal) => {
      const next = await connectRepository(token, owner.trim(), repo.trim(), signal)
      signal.throwIfAborted(); setBinding(next); setInspection(null); setDocuments([])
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
    await run(async (token, signal) => {
      const result = await syncProgress(token, { mode, expectedRemoteSha: inspection.remoteSha, expectedLocalFingerprint: inspection.localFingerprint, signal })
      signal.throwIfAborted()
      setInspection(null)
      if (result.status === 'conflict') { setError('Có thay đổi mới hoặc xung đột. Hãy kiểm tra lại và chọn rõ bản muốn giữ; chưa ghi đè dữ liệu.'); return }
      setMessage(result.status === 'uploaded' ? 'GitHub đã xác nhận lưu tiến độ.' : result.status === 'uploaded-pending' ? 'GitHub đã lưu bản vừa gửi, nhưng trạng thái trên máy đã thay đổi. Hãy kiểm tra lại trước khi đồng bộ tiếp.' : result.status === 'downloaded' ? 'Đã tải và áp dụng tiến độ từ GitHub.' : 'Hai bản không thay đổi; không có dữ liệu mới cần ghi.')
      const report = await inspectSync(token, signal); signal.throwIfAborted(); setInspection(report)
    })
  }
  async function disconnect() {
    if (!window.confirm('Ngắt liên kết kho này? Dữ liệu trên máy và file trên GitHub không bị xóa.')) return
    await run(async (_token, signal) => { await disconnectRepository(); signal.throwIfAborted(); setBinding(null); setInspection(null); setDocuments([]); setMessage('Đã ngắt liên kết kho. Chọn lại kho và chiều đồng bộ khi kết nối tài khoản khác.') })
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
      <p className="muted">Phiên đăng nhập chỉ ở bộ nhớ. Tải lại hoặc đóng trang cần đăng nhập lại. Không nhập Personal Access Token; không lưu khóa vào sao lưu.</p>
      {configurationError && <div className="alert alert-info" role="alert"><strong>Cần thiết lập đăng nhập:</strong> {configurationError} Bạn vẫn có thể học và sao lưu JSON trên máy.</div>}
      {session.error && <p role="alert">{session.error}</p>}
      {session.status !== 'signed-in' ? <button className="btn btn-primary" disabled={!!configurationError || session.status === 'loading'} onClick={() => void githubLogin()}><KeyRound size={18} /> {session.status === 'loading' ? 'Đang chờ GitHub…' : 'Đăng nhập bằng GitHub'}</button> : <button className="btn btn-ghost" onClick={() => { active.current?.abort(); githubLogout() }}><LogOut size={18} /> Đăng xuất & xóa phiên</button>}
      {session.status === 'loading' && <button className="btn" onClick={githubLogout}>Hủy đăng nhập</button>}
    </div>
    {session.status === 'signed-in' && <>
      <section className="card stack">
        <h2>1. Cấp quyền và chọn kho</h2>
        {session.installationUrl && <a href={session.installationUrl} target="_blank" rel="noopener noreferrer">Cài GitHub App / chọn các kho được cấp quyền ↗</a>}
        <p>Chỉ chọn kho riêng tư. Nếu chưa có, tạo một private repository trên GitHub rồi cấp quyền cho App. Khi đổi tài khoản, ngắt liên kết kho cũ trước.</p>
        <form className="stack" onSubmit={event => { event.preventDefault(); void connect() }}>
          <label>Chủ kho (owner)<input className="input" autoComplete="off" required value={owner} onChange={event => setOwner(event.target.value)} disabled={busy || pdfBusy} placeholder="ten-github" /></label>
          <label>Tên kho<input className="input" autoComplete="off" required value={repo} onChange={event => setRepo(event.target.value)} disabled={busy || pdfBusy} placeholder="toeic-private" /></label>
          <button className="btn btn-primary" disabled={busy || pdfBusy}>Kiểm tra & liên kết kho riêng tư</button>
        </form>
        {binding && <><p>Đang dùng: <strong>{binding.repository.owner}/{binding.repository.name}</strong> · {binding.repository.userLogin}</p><button className="btn" disabled={busy || pdfBusy} onClick={() => void disconnect()}>Ngắt liên kết kho</button></>}
      </section>
      <section className="card stack" aria-busy={busy}>
        <h2>2. Đồng bộ tiến độ</h2>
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
