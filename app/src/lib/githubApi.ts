export const PROGRESS_PATH = 'az-english/progress.json'
const API = 'https://api.github.com'
export interface VerifiedRepository { id: number; owner: string; name: string; defaultBranch: string; userId: number; userLogin: string }
export interface GitHubDocument { name: string; path: string; sha: string; size: number }
export class GitHubError extends Error {
  readonly status: number
  constructor(status: number, message?: string) {
    super(message ?? ({401:'Phiên GitHub đã hết hạn. Hãy đăng nhập lại.',403:'GitHub từ chối quyền truy cập hoặc đã giới hạn lượt gọi.',404:'Không tìm thấy tài nguyên hoặc ứng dụng chưa được cấp quyền.',409:'Dữ liệu GitHub đã thay đổi. Hãy kiểm tra lại trước khi đồng bộ.',422:'GitHub không chấp nhận thay đổi. Kiểm tra kích thước tệp và nhánh.',429:'GitHub đang giới hạn lượt gọi. Vui lòng thử lại sau.'}[status] ?? 'Không thể kết nối GitHub. Vui lòng thử lại.'))
    this.name = 'GitHubError'
    this.status = status
  }
}
const segment = (s: string) => encodeURIComponent(s)
const pathParts = (s: string) => s.split('/').map(segment).join('/')
export function encodeBytes(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}
export function decodeBytes(text: string): Uint8Array { return Uint8Array.from(atob(text.replace(/\s/g, '')), c => c.charCodeAt(0)) }
export class GitHubApi {
  private readonly token: string
  constructor(token: string) { this.token = token }
  private root(repo: VerifiedRepository) { return `/repos/${segment(repo.owner)}/${segment(repo.name)}` }
  async request<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal; raw?: boolean } = {}): Promise<T> {
    // Never send a bearer token to a download URL, redirect, or arbitrary origin.
    if (!path.startsWith('/') || path.startsWith('//') || new URL(path, API).origin !== API) throw new GitHubError(400, 'Đường dẫn GitHub không hợp lệ.')
    let response: Response
    try {
      response = await fetch(API + path, { method: options.method ?? 'GET', redirect: 'error', signal: options.signal,
        headers: { Authorization: `Bearer ${this.token}`, Accept: options.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(options.body === undefined ? {} : {'Content-Type':'application/json'}) },
        body: options.body === undefined ? undefined : JSON.stringify(options.body) })
    } catch (error) { if (options.signal?.aborted) throw new DOMException('Đã hủy thao tác.', 'AbortError'); throw new GitHubError(0) }
    if (!response.ok) throw new GitHubError(response.status)
    try { return (options.raw ? await response.text() : await response.json()) as T } catch { throw new GitHubError(0, 'Phản hồi GitHub không hợp lệ.') }
  }
  async validateRepository(owner: string, name: string, signal?: AbortSignal): Promise<VerifiedRepository> {
    if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name) || name === '.' || name === '..') throw new GitHubError(400, 'Tên chủ sở hữu hoặc repository không hợp lệ.')
    const user = await this.request<{id:number;login:string}>('/user', {signal})
    const repo = await this.request<{id:number;name:string;private:boolean;owner:{id:number;login:string};permissions?:{push?:boolean};default_branch:string}>(`/repos/${segment(owner)}/${segment(name)}`, {signal})
    if (repo.owner.id !== user.id || repo.private !== true || repo.permissions?.push !== true) throw new GitHubError(403, 'Chỉ dùng repository riêng tư do chính tài khoản của bạn sở hữu và có quyền ghi.')
    return {id:repo.id,owner:repo.owner.login,name:repo.name,defaultBranch:repo.default_branch,userId:user.id,userLogin:user.login}
  }
  async listAccessibleRepositories(signal?: AbortSignal): Promise<{ viewer: { id: number; login: string }; repositories: VerifiedRepository[] }> {
    const viewer = await this.request<{ id: number; login: string }>('/user', { signal })
    const found = new Map<number, VerifiedRepository>()
    let installations: { id: number }[] = []
    try {
      const res = await this.request<{ installations?: { id: number }[] }>('/user/installations?per_page=100', { signal })
      installations = Array.isArray(res.installations) ? res.installations : []
    } catch (err) {
      if (signal?.aborted) throw err
    }
    for (const inst of installations) {
      if (!Number.isSafeInteger(inst?.id) || inst.id <= 0) continue
      try {
        const res = await this.request<{ repositories?: { id: number; name: string; private: boolean; owner?: { id: number; login: string }; permissions?: { push?: boolean }; default_branch: string }[] }>(`/user/installations/${inst.id}/repositories?per_page=100`, { signal })
        for (const r of res.repositories ?? []) {
          if (r.private === true && r.owner?.id === viewer.id && r.permissions?.push === true && !found.has(r.id)) {
            found.set(r.id, { id: r.id, owner: r.owner.login, name: r.name, defaultBranch: r.default_branch, userId: viewer.id, userLogin: viewer.login })
          }
        }
      } catch (err) {
        if (signal?.aborted) throw err
      }
    }
    const repositories = [...found.values()].sort((a, b) => {
      if (a.name === 'az-english-data') return -1
      if (b.name === 'az-english-data') return 1
      return a.name.localeCompare(b.name)
    })
    return { viewer, repositories }
  }
  async assertRepository(repo: VerifiedRepository, signal?: AbortSignal) {
    const actual = await this.validateRepository(repo.owner, repo.name, signal)
    if (actual.id !== repo.id || actual.userId !== repo.userId) throw new GitHubError(403, 'Tài khoản/repository không khớp kết nối đã lưu. Xuất bản sao lưu, ngắt kết nối và xóa dữ liệu trước khi đổi tài khoản.')
    return actual
  }
  async readProgress(repo: VerifiedRepository, signal?: AbortSignal): Promise<{sha:string;content:unknown}|null> {
    const path = `${this.root(repo)}/contents/${PROGRESS_PATH}?ref=${segment(repo.defaultBranch)}`
    let metadata: {sha:string;content?:string;encoding?:string;type:string}
    try { metadata = await this.request(path, {signal}) } catch (e) { if (e instanceof GitHubError && e.status === 404) return null; throw e }
    if (metadata.type !== 'file') throw new GitHubError(409, 'Đường dẫn tiến độ không phải tệp.')
    // Pin raw reads to the immutable blob SHA, not a moving branch.
    const text = metadata.encoding === 'base64' && metadata.content ? new TextDecoder('utf-8', {fatal:true}).decode(decodeBytes(metadata.content)) : await this.request<string>(`${this.root(repo)}/git/blobs/${segment(metadata.sha)}`, {signal,raw:true})
    try { return {sha:metadata.sha,content:JSON.parse(text)} } catch { throw new GitHubError(422, 'Tệp tiến độ GitHub không phải JSON hợp lệ.') }
  }
  async writeProgress(repo: VerifiedRepository, content: unknown, sha: string|null, signal?: AbortSignal): Promise<string> {
    const result = await this.request<{content:{sha:string}}>(`${this.root(repo)}/contents/${PROGRESS_PATH}`, {method:'PUT',signal,body:{message:'Sync AZ English progress',branch:repo.defaultBranch,content:encodeBytes(new TextEncoder().encode(JSON.stringify(content))),...(sha ? {sha} : {})}})
    return result.content.sha
  }
  async listDocuments(repo: VerifiedRepository, signal?: AbortSignal): Promise<GitHubDocument[]> {
    await this.assertRepository(repo, signal)
    let entries: {type:string;name:string;path:string;sha:string;size:number}[]
    try { entries = await this.request(`${this.root(repo)}/contents/az-english/documents?ref=${segment(repo.defaultBranch)}`, {signal}) } catch (e) { if (e instanceof GitHubError && e.status === 404) return []; throw e }
    if (!Array.isArray(entries)) throw new GitHubError(422)
    return entries.filter(e => e.type === 'file' && e.name.toLowerCase().endsWith('.pdf')).map(({name,path,sha,size}) => ({name,path,sha,size}))
  }
  async uploadDocument(repo: VerifiedRepository, file: File, options: {signal?:AbortSignal;onProgress?:(stage:string)=>void} = {}): Promise<GitHubDocument> {
    const {signal,onProgress} = options
    const check = () => { if (signal?.aborted) throw new DOMException('Đã hủy thao tác.', 'AbortError') }
    check(); onProgress?.('Kiểm tra quyền repository'); await this.assertRepository(repo,signal)
    if (!file.name.toLowerCase().endsWith('.pdf')) throw new GitHubError(422, 'Chỉ tải lên tệp PDF.')
    // GitHub's documented Git blob limit; never split to evade it or activate LFS.
    if (file.size > 100 * 1024 * 1024) throw new GitHubError(422, 'GitHub giới hạn mỗi tệp ở 100 MiB. Không tự động dùng LFS hoặc chia tệp.')
    onProgress?.('Đọc PDF'); let bytes: Uint8Array
    try { bytes = new Uint8Array(await file.arrayBuffer()) } catch { throw new GitHubError(0, 'Không đủ bộ nhớ hoặc không thể đọc PDF. Hãy thử trên thiết bị khác.') }
    check()
    if (new TextDecoder().decode(bytes.subarray(0,5)) !== '%PDF-') throw new GitHubError(422,'Nội dung tệp không phải PDF.')
    const safeName = file.name.replace(/[\\/\x00-\x1f\x7f]/g, '_').replace(/^\.+/, '_').slice(-180)
    const path = `az-english/documents/${crypto.randomUUID()}-${safeName}`
    const root = this.root(repo)
    const ref = await this.request<{object:{sha:string}}>(`${root}/git/ref/heads/${pathParts(repo.defaultBranch)}`,{signal})
    const base = await this.request<{tree:{sha:string}}>(`${root}/git/commits/${ref.object.sha}`,{signal})
    onProgress?.('Tải PDF lên GitHub'); check()
    let encoded: string
    try { encoded = encodeBytes(bytes) } catch { throw new GitHubError(0,'Không đủ bộ nhớ để mã hóa PDF. Không có thay đổi nào được công bố.') }
    const blob = await this.request<{sha:string}>(`${root}/git/blobs`,{method:'POST',signal,body:{content:encoded,encoding:'base64'}})
    const tree = await this.request<{sha:string}>(`${root}/git/trees`,{method:'POST',signal,body:{base_tree:base.tree.sha,tree:[{path,mode:'100644',type:'blob',sha:blob.sha}]}})
    check(); onProgress?.('Lưu phiên bản PDF')
    const commit = await this.request<{sha:string}>(`${root}/git/commits`,{method:'POST',signal,body:{message:'Add AZ English PDF',tree:tree.sha,parents:[ref.object.sha]}})
    check()
    await this.request(`${root}/git/refs/heads/${pathParts(repo.defaultBranch)}`,{method:'PATCH',signal,body:{sha:commit.sha,force:false}})
    onProgress?.('Hoàn tất')
    return {name:path.split('/').pop()!,path,sha:blob.sha,size:bytes.length}
  }
  async downloadDocument(repo: VerifiedRepository, doc: GitHubDocument, signal?: AbortSignal): Promise<Uint8Array> {
    await this.assertRepository(repo,signal)
    if (!doc.path.startsWith('az-english/documents/') || !/^[a-f0-9]{40}$/i.test(doc.sha)) throw new GitHubError(422)
    const blob = await this.request<{encoding:string;content:string;size:number;sha:string}>(`${this.root(repo)}/git/blobs/${doc.sha}`,{signal})
    if (blob.encoding !== 'base64' || blob.sha !== doc.sha) throw new GitHubError(422)
    const bytes = decodeBytes(blob.content)
    const header = new TextEncoder().encode(`blob ${bytes.length}\0`)
    const input = new Uint8Array(header.length + bytes.length); input.set(header); input.set(bytes,header.length)
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',input))).map(b=>b.toString(16).padStart(2,'0')).join('')
    if (bytes.length !== blob.size || bytes.length !== doc.size || digest !== doc.sha || new TextDecoder().decode(bytes.subarray(0,5)) !== '%PDF-') throw new GitHubError(422,'PDF không vượt qua kiểm tra toàn vẹn.')
    return bytes
  }
}
