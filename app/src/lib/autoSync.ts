import { useSyncExternalStore } from 'react'
import { db } from './db'
import { getGithubAccessToken, getGithubSession, getGithubSessionSignal, subscribeGithubSession } from './githubAuth'
import { getSyncBinding, isSyncBusy, syncProgress, type SyncResult } from './githubSync'

export type AutoSyncStatus = 'idle' | 'pending' | 'syncing' | 'synced' | 'conflict' | 'error'
export interface AutoSyncState {
  status: AutoSyncStatus
  lastSyncedAt: number | null
  message: string | null
}

export interface AutoSyncDeps {
  debounceMs?: number
  getSession?: typeof getGithubSession
  subscribeSession?: typeof subscribeGithubSession
  getAccessToken?: typeof getGithubAccessToken
  getSessionSignal?: typeof getGithubSessionSignal
  runSync?: typeof syncProgress
  checkBusy?: typeof isSyncBusy
}

const DEFAULT_DEBOUNCE_MS = 4000
const INITIAL_STATE: AutoSyncState = { status: 'idle', lastSyncedAt: null, message: null }

let state: AutoSyncState = INITIAL_STATE
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null
let running = false
let suppressHooks = false
let activeDeps: Required<AutoSyncDeps> = {
  debounceMs: DEFAULT_DEBOUNCE_MS,
  getSession: getGithubSession,
  subscribeSession: subscribeGithubSession,
  getAccessToken: getGithubAccessToken,
  getSessionSignal: getGithubSessionSignal,
  runSync: syncProgress,
  checkBusy: isSyncBusy,
}

function emit(patch: Partial<AutoSyncState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export function getAutoSyncState(): AutoSyncState {
  return state
}

export function useAutoSyncState(): AutoSyncState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    getAutoSyncState,
  )
}

export function cancelScheduledAutoSync(): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

export function notifyManualSyncComplete(resultStatus: SyncResult['status']): void {
  cancelScheduledAutoSync()
  if (resultStatus === 'uploaded' || resultStatus === 'downloaded' || resultStatus === 'unchanged') {
    emit({ status: 'synced', lastSyncedAt: Date.now(), message: null })
  } else if (resultStatus === 'uploaded-pending') {
    emit({ status: 'pending', message: 'Còn thay đổi mới chờ đồng bộ…' })
    scheduleAutoSync()
  } else {
    emit({ status: 'conflict', message: 'Cần xác nhận chiều đồng bộ trong mục Đồng bộ GitHub.' })
  }
}

export function resetAutoSyncState(): void {
  cancelScheduledAutoSync()
  running = false
  suppressHooks = false
  state = INITIAL_STATE
  listeners.forEach((fn) => fn())
}

export function scheduleAutoSync(delayMs = activeDeps.debounceMs): void {
  if (activeDeps.getSession().status !== 'signed-in') return
  cancelScheduledAutoSync()
  if (state.status !== 'syncing') {
    emit({ status: 'pending', message: 'Chờ đồng bộ lên GitHub…' })
  }
  timer = setTimeout(() => {
    timer = null
    void runAutoSyncOnce()
  }, delayMs)
}

export async function runAutoSyncOnce(): Promise<void> {
  if (activeDeps.getSession().status !== 'signed-in') {
    resetAutoSyncState()
    return
  }
  if (running) return
  if (activeDeps.checkBusy()) {
    scheduleAutoSync()
    return
  }
  const signal = activeDeps.getSessionSignal()
  if (signal.aborted) return

  const [binding, manualGate] = await Promise.all([
    getSyncBinding(),
    db.syncMeta.get('manualSyncRequired'),
  ])
  if (signal.aborted || activeDeps.getSession().status !== 'signed-in') return
  if (!binding || !binding.checkpoint) {
    emit({ status: 'idle', message: null })
    return
  }
  if (manualGate?.value) {
    emit({ status: 'conflict', message: 'Cần xác nhận thủ công sau khi nhập/đặt lại dữ liệu.' })
    return
  }

  running = true
  suppressHooks = true
  emit({ status: 'syncing', message: 'Đang đồng bộ GitHub…' })
  try {
    const token = await activeDeps.getAccessToken()
    signal.throwIfAborted()
    const result = await activeDeps.runSync(token, { mode: 'auto', signal })
    if (signal.aborted || activeDeps.getSession().status !== 'signed-in') return
    if (result.status === 'uploaded' || result.status === 'downloaded' || result.status === 'unchanged') {
      emit({ status: 'synced', lastSyncedAt: Date.now(), message: null })
    } else if (result.status === 'uploaded-pending') {
      emit({ status: 'pending', message: 'Còn thay đổi mới chờ đồng bộ…' })
      scheduleAutoSync()
    } else {
      emit({ status: 'conflict', message: 'Có xung đột giữa 2 thiết bị — mở Đồng bộ GitHub để chọn.' })
    }
  } catch (err) {
    if (signal.aborted || activeDeps.getSession().status !== 'signed-in') return
    emit({
      status: 'error',
      message: err instanceof Error ? err.message : 'Không thể tự đồng bộ GitHub.',
    })
  } finally {
    running = false
    suppressHooks = false
  }
}

export function startAutoSync(deps: AutoSyncDeps = {}): () => void {
  activeDeps = {
    debounceMs: deps.debounceMs ?? DEFAULT_DEBOUNCE_MS,
    getSession: deps.getSession ?? getGithubSession,
    subscribeSession: deps.subscribeSession ?? subscribeGithubSession,
    getAccessToken: deps.getAccessToken ?? getGithubAccessToken,
    getSessionSignal: deps.getSessionSignal ?? getGithubSessionSignal,
    runSync: deps.runSync ?? syncProgress,
    checkBusy: deps.checkBusy ?? isSyncBusy,
  }

  const onLocalMutation = () => {
    if (suppressHooks) return
    if (activeDeps.getSession().status !== 'signed-in') return
    scheduleAutoSync()
  }

  const watchedTables = [db.cards, db.logs, db.kv, db.overrides, db.customWords] as const
  for (const table of watchedTables) {
    table.hook('creating', onLocalMutation)
    table.hook('updating', onLocalMutation)
    table.hook('deleting', onLocalMutation)
  }

  let lastStatus = activeDeps.getSession().status
  let lastRevision = activeDeps.getSession().revision
  const unsubSession = activeDeps.subscribeSession(() => {
    const s = activeDeps.getSession()
    if (s.status !== 'signed-in') {
      if (lastStatus !== 'signed-out' || state.status !== 'idle') {
        resetAutoSyncState()
      }
    } else if (lastStatus !== 'signed-in' || s.revision !== lastRevision) {
      // Newly signed in: run one automatic check/sync if a checkpoint already exists.
      void runAutoSyncOnce()
    }
    lastStatus = s.status
    lastRevision = s.revision
  })

  const onOnline = () => {
    if (activeDeps.getSession().status === 'signed-in' && (state.status === 'pending' || state.status === 'error')) {
      scheduleAutoSync(1000)
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
  }

  if (lastStatus === 'signed-in') {
    void runAutoSyncOnce()
  }

  return () => {
    cancelScheduledAutoSync()
    unsubSession()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
    }
    for (const table of watchedTables) {
      table.hook('creating').unsubscribe(onLocalMutation)
      table.hook('updating').unsubscribe(onLocalMutation)
      table.hook('deleting').unsubscribe(onLocalMutation)
    }
  }
}
