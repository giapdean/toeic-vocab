import Dexie, { type Table } from 'dexie'
import type { CardRow, Goal, LogRow, PlacementResult, Settings, Word } from './types'
import { startOfDay, toYmd } from './roadmap'
import { validateBackup } from './backupValidation'
export { validateBackup } from './backupValidation'

export interface RecoveryRow {
  id: 'previous'
  savedAt: string
  payload: BackupPayload
  datasetOwner?: number
}

export interface KvRow {
  key: string
  value: unknown
}

export interface OverrideRow {
  wordId: string
  imageUrl?: string
  meaning_vi?: string
  note?: string
}

export interface LocalDocRow {
  id: string
  name: string
  size: number
  numPages: number
  lastPage: number
  lastOpenedAt: number
  data: ArrayBuffer
}

export class ToeicVocabDB extends Dexie {
  cards!: Table<CardRow, string>
  logs!: Table<LogRow, number>
  kv!: Table<KvRow, string>
  overrides!: Table<OverrideRow, string>
  customWords!: Table<Word, string>
  // Internal, one-level recovery only. Never part of an exported backup.
  recovery!: Table<RecoveryRow, string>
  // Connection metadata only; never include in exported/restored learning data.
  syncMeta!: Table<KvRow, string>
  // Cached local PDFs for quick reopen; never exported in JSON progress backups.
  localDocs!: Table<LocalDocRow, string>

  constructor(name = 'toeic-vocab-db') {
    super(name)
    this.version(1).stores({
      cards: 'wordId, status, due, firstLearnedAt, lastReviewedAt',
      logs: '++id, wordId, ts, mode',
      kv: 'key',
      overrides: 'wordId',
    })
    this.version(2).stores({
      cards: 'wordId, status, due, firstLearnedAt, lastReviewedAt',
      logs: '++id, wordId, ts, mode',
      kv: 'key',
      overrides: 'wordId',
      customWords: 'id, word',
    })
    this.version(3).stores({ recovery: 'id' })
    this.version(4).stores({ syncMeta: 'key' })
    this.version(5).stores({ localDocs: 'id, name, lastOpenedAt' })
    this.on('versionchange', () => {
      this.close()
    })
  }
}

export const db = new ToeicVocabDB()

export async function isDbReady(timeoutMs = 3000): Promise<boolean> {
  try {
    const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DB_LOCKED')), timeoutMs))
    await Promise.race([db.open(), timer])
    return true
  } catch {
    return false
  }
}

export const DEFAULT_SETTINGS: Settings = {
  voice: 'both',
  autoplay: true,
}

export async function getKv<T>(key: string, fallback: T): Promise<T> {
  const row = await db.kv.get(key)
  return row ? (row.value as T) : fallback
}

export async function setKv<T>(key: string, value: T): Promise<void> {
  await db.kv.put({ key, value })
}

export const getGoal = () => getKv<Goal | null>('goal', null)
export const setGoal = (g: Goal) => setKv('goal', g)

export const getPlacement = () => getKv<PlacementResult | null>('placement', null)
export const setPlacement = (p: PlacementResult) => setKv('placement', p)

export const getSettings = () => getKv<Settings>('settings', DEFAULT_SETTINGS)
export const setSettings = (s: Settings) => setKv('settings', s)

/** Cards scheduled for review up to end of today (local) or `now`. */
export async function getDueCards(now = Date.now()): Promise<CardRow[]> {
  return db.cards
    .where('status')
    .equals('learning')
    .and((c) => c.due <= now)
    .sortBy('due')
}

/** Count of words first learned today (local time). */
export async function getTodayNewCount(now = new Date()): Promise<number> {
  const start = startOfDay(now).getTime()
  return db.cards
    .where('firstLearnedAt')
    .aboveOrEqual(start)
    .and((c) => c.source === 'learn')
    .count()
}

/** Count of distinct days with >=1 non-placement log, ending today or yesterday. */
export async function getStreak(now = new Date()): Promise<number> {
  const logs = await db.logs.where('mode').notEqual('placement').toArray()
  if (logs.length === 0) return 0
  const days = new Set(logs.map((l) => toYmd(new Date(l.ts))))
  const d = startOfDay(now)
  if (!days.has(toYmd(d))) {
    d.setDate(d.getDate() - 1)
    if (!days.has(toYmd(d))) return 0
  }
  let streak = 0
  while (days.has(toYmd(d))) {
    streak++
    d.setDate(d.getDate() - 1)
  }
  return streak
}

export interface BackupPayload {
  version: 1
  exportedAt: string
  cards: CardRow[]
  logs: LogRow[]
  kv: KvRow[]
  overrides: OverrideRow[]
  customWords?: Word[]
}

const dataTables = () => [db.cards, db.logs, db.kv, db.overrides, db.customWords]

/** Caller supplies a transaction to ensure all tables represent one point in time. */
async function readSnapshot(): Promise<BackupPayload> {
  const [cards, logs, kv, overrides, customWords] = await Promise.all([
    db.cards.toArray(), db.logs.toArray(), db.kv.toArray(), db.overrides.toArray(), db.customWords.toArray(),
  ])
  return { version: 1, exportedAt: new Date().toISOString(), cards, logs, kv, overrides, customWords }
}

export async function exportBackup(): Promise<BackupPayload> {
  const snapshot = await db.transaction('r', dataTables(), readSnapshot)
  // Only the downloaded copy is redacted; local settings and recovery remain intact.
  snapshot.kv = snapshot.kv.map((row) => {
    if (row.key !== 'settings' || !row.value || typeof row.value !== 'object') return row
    const value = { ...(row.value as Record<string, unknown>) }
    delete value.pexelsKey
    return { ...row, value }
  })
  return snapshot
}

async function replaceSnapshot(data: BackupPayload): Promise<void> {
  await Promise.all(dataTables().map((table) => table.clear()))
  if (data.cards.length) await db.cards.bulkAdd(data.cards)
  if (data.logs.length) await db.logs.bulkAdd(data.logs)
  if (data.kv.length) await db.kv.bulkAdd(data.kv)
  if (data.overrides.length) await db.overrides.bulkAdd(data.overrides)
  if (data.customWords?.length) await db.customWords.bulkAdd(data.customWords)
}

export async function importBackup(input: unknown): Promise<void> {
  const data = validateBackup(input)
  // Snapshot creation and replacement commit together; quota/write failures abort both.
  await db.transaction('rw', [...dataTables(), db.recovery, db.syncMeta], async () => {
    await db.syncMeta.put({ key: 'manualSyncRequired', value: crypto.randomUUID() })
    const previous = await readSnapshot()
    const owner = (await db.syncMeta.get('datasetOwner'))?.value
    await db.recovery.put({ id: 'previous', savedAt: new Date().toISOString(), payload: previous, datasetOwner: typeof owner === 'number' ? owner : undefined })
    await replaceSnapshot(data)
  })
}

export async function getRecoveryInfo(): Promise<{ savedAt: string } | null> {
  const row = await db.recovery.get('previous')
  return row ? { savedAt: row.savedAt } : null
}

export async function restorePreviousBackup(): Promise<void> {
  await db.transaction('rw', [...dataTables(), db.recovery, db.syncMeta], async () => {
    await db.syncMeta.put({ key: 'manualSyncRequired', value: crypto.randomUUID() })
    const previous = await db.recovery.get('previous')
    if (!previous) throw new Error('Chưa có bản phục hồi trước lần nhập gần nhất.')
    const owner = (await db.syncMeta.get('datasetOwner'))?.value
    if (previous.datasetOwner !== undefined && owner !== undefined && owner !== previous.datasetOwner) {
      throw new Error('Bản phục hồi thuộc tài khoản GitHub khác. Hãy ngắt kết nối và đặt lại dữ liệu trước khi chuyển tài khoản.')
    }
    if (previous.datasetOwner !== undefined) {
      await db.syncMeta.put({ key: 'datasetOwner', value: previous.datasetOwner })
    }
    const data = validateBackup(previous.payload)
    await replaceSnapshot(data)
    // Keep the recovery point, including across reset/reloads; never recursively snapshot it.
  })
}

export async function resetAllData(): Promise<void> {
  await db.transaction('rw', [...dataTables(), db.syncMeta], async () => {
    await db.syncMeta.put({ key: 'manualSyncRequired', value: crypto.randomUUID() })
    // Only an explicit reset while disconnected permits a new dataset owner.
    if (!(await db.syncMeta.get('binding'))) await db.syncMeta.delete('datasetOwner')
    await Promise.all(dataTables().map((table) => table.clear()))
  })
}
export async function requestPersistence(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      return await navigator.storage.persist()
    } catch {
      return false
    }
  }
  return false
}
