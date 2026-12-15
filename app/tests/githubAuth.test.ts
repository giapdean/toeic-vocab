import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPkce, getGithubAccessToken, getGithubSessionSignal, githubLogin, githubLogout, hydrateGithubSession, isValidOAuthMessage, parseTokenResponse, validateBrokerUrl } from '../src/lib/githubAuth'

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => { map.delete(k) },
    setItem: (k: string, v: string) => { map.set(k, v) },
  }
}

afterEach(() => { githubLogout(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })
describe('GitHub auth boundary', () => {
  it('requires a configured HTTPS origin without credentials or parameters', () => {
    for (const value of [undefined, '', 'http://localhost:8787', 'https://user:secret@auth.example', 'https://auth.example?x=1', 'https://auth.example#x', 'https://auth.example/path', 'javascript:alert(1)', 'broken']) expect(() => validateBrokerUrl(value)).toThrow()
    expect(validateBrokerUrl('https://auth.example').origin).toBe('https://auth.example')
  })
  it('accepts callback only when origin, exact popup source, state and type all match', () => {
    const popup = {} as Window
    const valid = { origin: 'https://auth.example', source: popup, data: { type: 'az-github-code', code: 'test-code', state: 'state' } }
    expect(isValidOAuthMessage(valid, popup, valid.origin, 'state')).toBe(true)
    for (const patch of [{ origin: 'https://evil.example' }, { source: {} as Window }, { source: null }, { data: { ...valid.data, state: 'other' } }, { data: { ...valid.data, type: 'other' } }, { data: null }, { data: 'string' }]) expect(isValidOAuthMessage({ ...valid, ...patch }, popup, valid.origin, 'state')).toBe(false)
  })
  it('generates independent state and S256 PKCE values of valid lengths', async () => {
    const pkce = await createPkce()
    expect(pkce.state).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pkce.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pkce.state).not.toBe(pkce.verifier)
    expect(pkce.challenge).not.toBe(pkce.verifier)
  })
  it('fails closed on incomplete or expired token payloads', () => {
    const valid = { access_token: 'memory-access', refresh_token: 'memory-refresh', expires_in: 3600, refresh_token_expires_in: 7200 }
    expect(parseTokenResponse(valid, 100).expires).toBe(3600100)
    for (const patch of [{ access_token: '' }, { refresh_token: '' }, { expires_in: 0 }, { expires_in: -1 }, { expires_in: Infinity }, { expires_in: '3600' }, { refresh_token_expires_in: NaN }, { refresh_token_expires_in: 0 }]) expect(() => parseTokenResponse({ ...valid, ...patch })).toThrow()
  })
  it('logout aborts pending operations and never persists credentials', async () => {
    const setItem = vi.fn(() => { throw new Error('Storage forbidden') })
    vi.stubGlobal('localStorage', { setItem }); vi.stubGlobal('sessionStorage', { setItem })
    const signal = getGithubSessionSignal(); githubLogout()
    expect(signal.aborted).toBe(true)
    expect(getGithubSessionSignal().aborted).toBe(false)
    await expect(getGithubAccessToken()).rejects.toThrow('đăng nhập')
    expect(setItem).not.toHaveBeenCalled()
  })
  it('missing config never opens a fake login popup', async () => {
    vi.stubEnv('VITE_GITHUB_AUTH_URL', '')
    const open = vi.fn(); vi.stubGlobal('window', { open })
    await githubLogin()
    expect(open).not.toHaveBeenCalled()
    await expect(getGithubAccessToken()).rejects.toThrow()
  })
  it('opens popup synchronously and handles blocked popups without fetching', async () => {
    vi.stubEnv('VITE_GITHUB_AUTH_URL', 'https://auth.example')
    const open = vi.fn(() => null); const fetchMock = vi.fn()
    vi.stubGlobal('window', { open }); vi.stubGlobal('fetch', fetchMock)
    const pending = githubLogin()
    expect(open).toHaveBeenCalledOnce()
    await pending
    expect(fetchMock).not.toHaveBeenCalled()
    await expect(getGithubAccessToken()).rejects.toThrow()
  })
  it('completes mocked OAuth only after verified callback, survives reload via sessionStorage, and clears secrets on logout', async () => {
    vi.stubEnv('VITE_GITHUB_AUTH_URL', 'https://auth.example')
    let listener: ((event: MessageEvent) => void) | undefined
    const popup = { closed: false, close: vi.fn(), location: { href: '' } }
    vi.stubGlobal('window', { open: vi.fn(() => popup), addEventListener: vi.fn((_name, fn) => { listener = fn }), removeEventListener: vi.fn() })
    const sessionStore = makeMemoryStorage()
    const localStore = makeMemoryStorage()
    const idbOpen = vi.fn(() => { throw new Error('Never persist to IndexedDB') })
    vi.stubGlobal('localStorage', localStore); vi.stubGlobal('sessionStorage', sessionStore); vi.stubGlobal('indexedDB', { open: idbOpen })
    const fetchMock = vi.fn(async (url: URL) => ({ ok: true, json: async () => url.pathname === '/config' ? { configured: true, clientId: 'app', installationUrl: 'https://github.com/apps/test/installations/new' } : { access_token: 'secret-session-token', refresh_token: 'secret-refresh', expires_in: 3600, refresh_token_expires_in: 7200 } }))
    vi.stubGlobal('fetch', fetchMock)
    const login = githubLogin()
    await vi.waitFor(() => expect(popup.location.href).toContain('/authorize?'))
    const state = new URL(popup.location.href).searchParams.get('state')
    const callback = { origin: 'https://auth.example', source: popup, data: { type: 'az-github-code', code: 'code', state } } as unknown as MessageEvent
    listener?.({ ...callback, origin: 'https://evil.example' } as MessageEvent)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    listener?.(callback)
    await login
    expect(await getGithubAccessToken()).toBe('secret-session-token')
    expect(sessionStore.length).toBe(1)
    expect(localStore.length).toBe(0)
    expect(idbOpen).not.toHaveBeenCalled()

    // Simulate reload hydration from sessionStorage
    expect(hydrateGithubSession()).toBe(true)
    expect(await getGithubAccessToken()).toBe('secret-session-token')

    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 3_600_000)
    fetchMock.mockRejectedValueOnce(new Error('refresh failed'))
    const signal = getGithubSessionSignal()
    await expect(getGithubAccessToken()).rejects.toThrow('refresh failed')
    expect(signal.aborted).toBe(true)
    await expect(getGithubAccessToken()).rejects.toThrow('đăng nhập')
    expect(sessionStore.length).toBe(0)
    expect(localStore.length).toBe(0)
    githubLogout()
    await expect(getGithubAccessToken()).rejects.toThrow()
  })
  it('stores session in localStorage when remember=true and clears it on logout', async () => {
    vi.stubEnv('VITE_GITHUB_AUTH_URL', 'https://auth.example')
    let listener: ((event: MessageEvent) => void) | undefined
    const popup = { closed: false, close: vi.fn(), location: { href: '' } }
    vi.stubGlobal('window', { open: vi.fn(() => popup), addEventListener: vi.fn((_name, fn) => { listener = fn }), removeEventListener: vi.fn() })
    const sessionStore = makeMemoryStorage()
    const localStore = makeMemoryStorage()
    vi.stubGlobal('localStorage', localStore); vi.stubGlobal('sessionStorage', sessionStore)
    const fetchMock = vi.fn(async (url: URL) => ({ ok: true, json: async () => url.pathname === '/config' ? { configured: true, clientId: 'app', installationUrl: 'https://github.com/apps/test/installations/new' } : { access_token: 'remembered-token', refresh_token: 'remembered-refresh', expires_in: 3600, refresh_token_expires_in: 7200 } }))
    vi.stubGlobal('fetch', fetchMock)
    const login = githubLogin({ remember: true })
    await vi.waitFor(() => expect(popup.location.href).toContain('/authorize?'))
    const state = new URL(popup.location.href).searchParams.get('state')
    listener?.({ origin: 'https://auth.example', source: popup, data: { type: 'az-github-code', code: 'code', state } } as unknown as MessageEvent)
    await login
    expect(localStore.length).toBe(1)
    expect(sessionStore.length).toBe(0)
    githubLogout()
    expect(localStore.length).toBe(0)
  })
})
