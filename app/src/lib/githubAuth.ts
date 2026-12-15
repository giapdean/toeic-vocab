import { useSyncExternalStore } from 'react'

export type GithubSession = { status: 'signed-out' | 'loading' | 'signed-in'; error: string | null; installationUrl: string | null; revision: number }
type StoredCredentials = { access: string; refresh: string; expires: number; refreshExpires: number }
const STORAGE_KEY = 'az_github_session_v1'
let snapshot: GithubSession = { status: 'signed-out', error: null, installationUrl: null, revision: 0 }
const listeners = new Set<() => void>()
let credentials: StoredCredentials | null = null
let rememberDevice = false
let controller = new AbortController()
let cleanupLogin: (() => void) | null = null
let refreshing: Promise<string> | null = null
const emit = (patch: Partial<GithubSession>) => { snapshot = { ...snapshot, ...patch }; listeners.forEach(fn => fn()) }

function getStorage(persistent: boolean): Storage | null {
  try {
    const store = persistent ? globalThis.localStorage : globalThis.sessionStorage
    return store && typeof store.getItem === 'function' && typeof store.setItem === 'function' ? store : null
  } catch { return null }
}
function clearStoredSession() {
  for (const persistent of [false, true]) {
    try { getStorage(persistent)?.removeItem(STORAGE_KEY) } catch { /* ignore storage errors */ }
  }
}
function saveStoredSession(creds: StoredCredentials, installationUrl: string | null, persistent: boolean) {
  clearStoredSession()
  try {
    getStorage(persistent)?.setItem(STORAGE_KEY, JSON.stringify({ ...creds, installationUrl, remember: persistent }))
  } catch { /* ignore quota or private mode errors */ }
}
export function hydrateGithubSession(): boolean {
  for (const persistent of [false, true]) {
    try {
      const raw = getStorage(persistent)?.getItem(STORAGE_KEY)
      if (!raw) continue
      const d = JSON.parse(raw) as Record<string, unknown>
      if (typeof d.access === 'string' && d.access && typeof d.refresh === 'string' && d.refresh && typeof d.expires === 'number' && Number.isFinite(d.expires) && typeof d.refreshExpires === 'number' && Number.isFinite(d.refreshExpires) && d.refreshExpires > Date.now()) {
        credentials = { access: d.access, refresh: d.refresh, expires: d.expires, refreshExpires: d.refreshExpires }
        rememberDevice = persistent
        emit({ status: 'signed-in', error: null, installationUrl: typeof d.installationUrl === 'string' ? d.installationUrl : null, revision: snapshot.revision + 1 })
        return true
      }
      getStorage(persistent)?.removeItem(STORAGE_KEY)
    } catch { /* ignore corrupt storage */ }
  }
  return false
}
hydrateGithubSession()
export function subscribeGithubSession(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
export function getGithubSession() { return snapshot }
export function useGithubSession() { return useSyncExternalStore(subscribeGithubSession, getGithubSession) }
export function getGithubSessionSignal() { return controller.signal }
export function validateBrokerUrl(value: unknown): URL {
  if (typeof value !== 'string' || !value) throw new Error('Chưa cấu hình máy chủ đăng nhập GitHub. Quản trị viên cần đặt VITE_GITHUB_AUTH_URL.')
  let url: URL
  try { url = new URL(value) } catch { throw new Error('Địa chỉ máy chủ đăng nhập không hợp lệ.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('Máy chủ đăng nhập phải là HTTPS origin, không chứa đường dẫn, tài khoản, query hoặc fragment.')
  return url
}
export function getGithubBrokerUrl() { return validateBrokerUrl(import.meta.env.VITE_GITHUB_AUTH_URL) }
export function isValidOAuthMessage(event: Pick<MessageEvent, 'origin' | 'source' | 'data'>, popup: Window, origin: string, state: string): boolean {
  const data: unknown = event.data
  return event.origin === origin && event.source === popup && typeof data === 'object' && data !== null && 'type' in data && data.type === 'az-github-code' && 'state' in data && data.state === state
}
function base64url(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
export async function createPkce() {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  return { state, verifier, challenge }
}
export function parseTokenResponse(data: unknown, now = Date.now()) {
  if (!data || typeof data !== 'object') throw new Error('Phản hồi đăng nhập không hợp lệ.')
  const d = data as Record<string, unknown>
  if (typeof d.access_token !== 'string' || !d.access_token || typeof d.refresh_token !== 'string' || !d.refresh_token || typeof d.expires_in !== 'number' || !Number.isFinite(d.expires_in) || d.expires_in <= 0 || typeof d.refresh_token_expires_in !== 'number' || !Number.isFinite(d.refresh_token_expires_in) || d.refresh_token_expires_in <= 0) throw new Error('Phiên đăng nhập thiếu thông tin hoặc đã hết hạn.')
  return { access: d.access_token, refresh: d.refresh_token, expires: now + d.expires_in * 1000, refreshExpires: now + d.refresh_token_expires_in * 1000 }
}
export function githubLogout() {
  cleanupLogin?.(); cleanupLogin = null
  controller.abort(); controller = new AbortController()
  credentials = null; refreshing = null; rememberDevice = false
  clearStoredSession()
  emit({ status: 'signed-out', error: null, installationUrl: null, revision: snapshot.revision + 1 })
}
async function requestJson(url: URL, path: string, signal: AbortSignal, body?: object) {
  const response = await fetch(new URL(path, url), { method: body ? 'POST' : 'GET', signal, credentials: 'omit', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  if (!response.ok) throw new Error(`Máy chủ đăng nhập từ chối yêu cầu (${response.status}). Vui lòng thử đăng nhập lại.`)
  return response.json() as Promise<unknown>
}
export async function getGithubAccessToken(): Promise<string> {
  if (!credentials) throw new Error('Hãy đăng nhập GitHub trước.')
  if (credentials.expires > Date.now() + 30_000) return credentials.access
  if (refreshing) return refreshing
  const signal = controller.signal
  if (credentials.refreshExpires <= Date.now()) { githubLogout(); throw new Error('Phiên đã hết hạn. Hãy đăng nhập lại.') }
  const refresh = credentials.refresh
  refreshing = (async () => {
    try {
      const next = parseTokenResponse(await requestJson(getGithubBrokerUrl(), '/refresh', signal, { refresh_token: refresh }))
      signal.throwIfAborted(); credentials = next
      saveStoredSession(next, snapshot.installationUrl, rememberDevice)
      return next.access
    } catch (error) {
      if (!signal.aborted) { githubLogout(); emit({ error: 'Không thể gia hạn phiên. Hãy đăng nhập lại.' }) }
      throw error
    } finally { if (!signal.aborted) refreshing = null }
  })()
  return refreshing
}
// Call directly in a click handler: the blank popup is created before any await.
export async function githubLogin(options: { remember?: boolean } = {}): Promise<void> {
  githubLogout()
  rememberDevice = options.remember === true
  let broker: URL
  try { broker = getGithubBrokerUrl() } catch (error) { emit({ error: (error as Error).message }); return }
  const popup = window.open('about:blank', 'az-github-login', 'popup,width=620,height=760')
  if (!popup) { emit({ error: 'Trình duyệt chặn cửa sổ đăng nhập. Hãy cho phép popup cho trang này rồi bấm Đăng nhập lại (trên điện thoại, mở bằng trình duyệt đầy đủ).' }); return }
  const signal = controller.signal
  emit({ status: 'loading', error: null })
  try {
    const config = await requestJson(broker, '/config', signal) as { configured?: boolean; clientId?: string; installationUrl?: string }
    if (!config.configured || !config.clientId) throw new Error('Máy chủ chưa cấu hình GitHub App. Vui lòng liên hệ quản trị viên; dữ liệu trên máy vẫn sử dụng bình thường.')
    const installation = new URL(config.installationUrl ?? '')
    if (installation.origin !== 'https://github.com' || !installation.pathname.startsWith('/apps/') || !installation.pathname.endsWith('/installations/new') || installation.username || installation.password) throw new Error('Liên kết cấp quyền GitHub App không hợp lệ.')
    emit({ installationUrl: installation.href })
    const pkce = await createPkce()
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error) => { if (settled) return; settled = true; window.removeEventListener('message', onMessage); clearTimeout(timeout); clearInterval(closed); signal.removeEventListener('abort', onAbort); popup.close(); cleanupLogin = null; if (error) reject(error); else resolve() }
      const onAbort = () => finish(new Error('Đã hủy đăng nhập.'))
      const onMessage = async (event: MessageEvent) => {
        if (!isValidOAuthMessage(event, popup, broker.origin, pkce.state)) return
        window.removeEventListener('message', onMessage)
        clearInterval(closed)
        if (event.data.error || typeof event.data.code !== 'string' || !event.data.code) { finish(new Error('Bạn đã từ chối hoặc hủy cấp quyền GitHub.')); return }
        try {
          const next = parseTokenResponse(await requestJson(broker, '/exchange', signal, { code: event.data.code, code_verifier: pkce.verifier }))
          signal.throwIfAborted()
          if (settled) return
          credentials = next
          saveStoredSession(next, installation.href, rememberDevice)
          emit({ status: 'signed-in', error: null }); finish()
        } catch { finish(new Error('Không thể hoàn tất đăng nhập. Vui lòng thử lại.')) }
      }
      const timeout = setTimeout(() => finish(new Error('Đăng nhập quá thời gian. Hãy thử lại.')), 180_000)
      const closed = setInterval(() => { if (popup.closed) finish(new Error('Cửa sổ đăng nhập đã đóng. Hãy thử lại.')) }, 500)
      cleanupLogin = onAbort
      signal.addEventListener('abort', onAbort, { once: true })
      window.addEventListener('message', onMessage)
      const authorize = new URL('/authorize', broker)
      authorize.searchParams.set('state', pkce.state); authorize.searchParams.set('code_challenge', pkce.challenge)
      popup.location.href = authorize.href
    })
  } catch (error) {
    popup.close()
    if (!signal.aborted) emit({ status: 'signed-out', error: error instanceof Error ? error.message : 'Đăng nhập thất bại.' })
  }
}
