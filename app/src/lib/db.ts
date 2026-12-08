import Dexie, { type Table } from 'dexie'
import type { CardRow, Goal, LogRow, PlacementResult, Settings, Word } from './types'
import { startOfDay, toYmd } from './roadmap'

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

export class ToeicVocabDB extends Dexie {
  cards!: Table<CardRow, string>
  logs!: Table<LogRow, number>
  kv!: Table<KvRow, string>
  overrides!: Table<OverrideRow, string>
  customWords!: Table<Word, string>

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

export async function exportBackup(): Promise<BackupPayload> {
  const [cards, logs, kv, overrides, customWords] = await Promise.all([
    db.cards.toArray(),
    db.logs.toArray(),
    db.kv.toArray(),
    db.overrides.toArray(),
    db.customWords.toArray(),
  ])
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    cards,
    logs,
    kv,
    overrides,
    customWords,
  }
}

export async function importBackup(data: BackupPayload): Promise<void> {
  if (!data || data.version !== 1 || !Array.isArray(data.cards)) {
    throw new Error('File sao lưu không hợp lệ')
  }
  await db.transaction('rw', db.cards, db.logs, db.kv, db.overrides, db.customWords, async () => {
    await Promise.all([db.cards.clear(), db.logs.clear(), db.kv.clear(), db.overrides.clear(), db.customWords.clear()])
    if (data.cards.length) await db.cards.bulkPut(data.cards)
    if (data.logs?.length) await db.logs.bulkPut(data.logs)
    if (data.kv?.length) await db.kv.bulkPut(data.kv)
    if (data.overrides?.length) await db.overrides.bulkPut(data.overrides)
    if (data.customWords?.length) await db.customWords.bulkPut(data.customWords)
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
