import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, setKv } from '../src/lib/db'
import { getAutoSyncState, resetAutoSyncState, startAutoSync } from '../src/lib/autoSync'
import type { GithubSession } from '../src/lib/githubAuth'
import type { SyncBinding } from '../src/lib/githubSync'

const bindingWithCheckpoint: SyncBinding = {
  bindingId: 'b1',
  repository: { id: 1, owner: 'alice', name: 'az-english-data', defaultBranch: 'main', userId: 10, userLogin: 'alice' },
  checkpoint: { localFingerprint: 'fp-1', remoteSha: 'sha-1' },
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('background autoSync', () => {
  let session: GithubSession
  let sessionListeners: Set<() => void>
  let abortController: AbortController
  let runSync: ReturnType<typeof vi.fn>
  let stop: (() => void) | null = null

  beforeEach(async () => {
    await Promise.all([db.cards.clear(), db.logs.clear(), db.kv.clear(), db.overrides.clear(), db.customWords.clear(), db.syncMeta.clear()])
    resetAutoSyncState()
    session = { status: 'signed-out', error: null, installationUrl: null, revision: 0 }
    sessionListeners = new Set()
    abortController = new AbortController()
    runSync = vi.fn().mockResolvedValue({ status: 'uploaded' })
  })

  afterEach(() => {
    stop?.()
    stop = null
    resetAutoSyncState()
  })

  function mount(debounceMs = 30) {
    stop = startAutoSync({
      debounceMs,
      getSession: () => session,
      subscribeSession: (fn) => {
        sessionListeners.add(fn)
        return () => sessionListeners.delete(fn)
      },
      getAccessToken: async () => 'mock-token',
      getSessionSignal: () => abortController.signal,
      runSync: runSync as never,
      checkBusy: () => false,
    })
  }

  function setSession(next: GithubSession) {
    session = next
    sessionListeners.forEach((fn) => fn())
  }

  it('debounces rapid local edits into a single auto sync call while signed in', async () => {
    await db.syncMeta.put({ key: 'binding', value: bindingWithCheckpoint })
    mount(35)
    setSession({ status: 'signed-in', error: null, installationUrl: null, revision: 1 })
    await wait(30)
    expect(runSync).toHaveBeenCalledTimes(1)
    runSync.mockClear()

    await setKv('a', 1)
    await setKv('b', 2)
    await setKv('c', 3)
    expect(getAutoSyncState().status).toBe('pending')
    expect(runSync).not.toHaveBeenCalled()

    await wait(80)
    expect(runSync).toHaveBeenCalledTimes(1)
    expect(runSync).toHaveBeenCalledWith('mock-token', { mode: 'auto', signal: abortController.signal })
    expect(getAutoSyncState().status).toBe('synced')
  })

  it('does not auto-sync when signed out or before initial checkpoint', async () => {
    mount(25)
    await setKv('offline', 1)
    await wait(60)
    expect(runSync).not.toHaveBeenCalled()

    await db.syncMeta.put({ key: 'binding', value: { ...bindingWithCheckpoint, checkpoint: undefined } })
    setSession({ status: 'signed-in', error: null, installationUrl: null, revision: 1 })
    await setKv('no-checkpoint', 2)
    await wait(60)
    expect(runSync).not.toHaveBeenCalled()
    expect(getAutoSyncState().status).toBe('idle')
  })

  it('respects manualSyncRequired gate and surfaces conflict without calling remote sync', async () => {
    await db.syncMeta.put({ key: 'binding', value: bindingWithCheckpoint })
    await db.syncMeta.put({ key: 'manualSyncRequired', value: 'gate-1' })
    mount(25)
    setSession({ status: 'signed-in', error: null, installationUrl: null, revision: 1 })
    await wait(60)
    expect(runSync).not.toHaveBeenCalled()
    expect(getAutoSyncState().status).toBe('conflict')
  })

  it('cancels pending sync and resets state on logout', async () => {
    await db.syncMeta.put({ key: 'binding', value: bindingWithCheckpoint })
    mount(60)
    setSession({ status: 'signed-in', error: null, installationUrl: null, revision: 1 })
    await wait(30)
    runSync.mockClear()

    await setKv('edit', 1)
    expect(getAutoSyncState().status).toBe('pending')
    abortController.abort()
    setSession({ status: 'signed-out', error: null, installationUrl: null, revision: 2 })
    await wait(100)
    expect(runSync).not.toHaveBeenCalled()
    expect(getAutoSyncState().status).toBe('idle')
  })

  it('schedules one follow-up sync when upload returns uploaded-pending', async () => {
    await db.syncMeta.put({ key: 'binding', value: bindingWithCheckpoint })
    runSync.mockResolvedValueOnce({ status: 'uploaded-pending' }).mockResolvedValueOnce({ status: 'uploaded' })
    mount(25)
    setSession({ status: 'signed-in', error: null, installationUrl: null, revision: 1 })
    await wait(90)
    expect(runSync).toHaveBeenCalledTimes(2)
    expect(getAutoSyncState().status).toBe('synced')
  })
})
