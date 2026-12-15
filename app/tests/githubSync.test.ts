import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, importBackup, resetAllData, restorePreviousBackup, setKv } from '../src/lib/db'
import { GitHubApi, type VerifiedRepository } from '../src/lib/githubApi'
import { canonicalBackup, connectRepository, disconnectRepository, inspectSync, safeSyncBackup, syncProgress } from '../src/lib/githubSync'
import { newCard } from '../src/lib/srs'

const now = new Date('2026-12-14T08:00:00.000Z')
const backup = () => ({
  version: 1, exportedAt: now.toISOString(),
  cards: [{wordId: 'tsl-invoice', status: 'learning', fsrs: newCard(now), due: now.getTime(), firstLearnedAt: now.getTime(), lastReviewedAt: now.getTime(), correct: 0, wrong: 0, source: 'learn'}],
  logs: [], overrides: [], customWords: [], kv: [{key:'test',value:'remote'}],
})
const repo: VerifiedRepository = {id:1,owner:'alice',name:'private-data',defaultBranch:'main',userId:10,userLogin:'alice'}
const token = 'mock-token'

async function explicitUpload() {
  const i = await inspectSync(token)
  return syncProgress(token, {mode:'upload',expectedRemoteSha:i.remoteSha,expectedLocalFingerprint:i.localFingerprint})
}

describe('GitHub snapshot serialization', () => {
  it('preserves FSRS dates when sanitizing IndexedDB data', () => {
    const safe = safeSyncBackup(backup())
    expect((safe.cards[0].fsrs as {due: string}).due).toBe(now.toISOString())
  })
  it('fingerprints Date objects and JSON roundtrips identically regardless of export time', () => {
    const json = JSON.parse(JSON.stringify(backup()))
    json.exportedAt = '2026-12-15T08:00:00.000Z'
    expect(canonicalBackup(backup())).toBe(canonicalBackup(json))
  })
})

describe('private repo synchronization', () => {
  let remote: Awaited<ReturnType<GitHubApi['readProgress']>>
  let duringWrite: (() => Promise<void>) | undefined
  let writes: number
  beforeEach(async () => {
    await disconnectRepository()
    await resetAllData()
    await db.syncMeta.clear()
    await db.recovery.clear()
    remote = null
    writes = 0
    duringWrite = undefined
    vi.spyOn(GitHubApi.prototype, 'validateRepository').mockResolvedValue(repo)
    vi.spyOn(GitHubApi.prototype, 'assertRepository').mockImplementation(async () => repo)
    vi.spyOn(GitHubApi.prototype, 'readProgress').mockImplementation(async () => remote)
    vi.spyOn(GitHubApi.prototype, 'writeProgress').mockImplementation(async (_repo, content, expectedSha) => {
      expect(expectedSha).toBe(remote?.sha ?? null)
      await duringWrite?.()
      const sha = `revision-${++writes}`
      remote = {sha,content}
      return sha
    })
    await setKv('test', 'local')
    await connectRepository(token, 'alice', 'private-data')
  })
  afterEach(() => vi.restoreAllMocks())

  it('requires an explicit decision initially, and rejects an obsolete preview', async () => {
    expect((await syncProgress(token,{mode:'auto'})).status).toBe('conflict')
    const preview = await inspectSync(token)
    await setKv('test','later')
    expect((await syncProgress(token,{mode:'upload',expectedRemoteSha:preview.remoteSha,expectedLocalFingerprint:preview.localFingerprint})).status).toBe('conflict')
    expect(writes).toBe(0)
  })

  it('leaves both versions untouched after simultaneous device changes', async () => {
    expect((await explicitUpload()).status).toBe('uploaded')
    await setKv('test','local edit')
    remote = {sha:'another-device',content:backup()}
    expect((await inspectSync(token)).status).toBe('conflict')
    expect((await syncProgress(token,{mode:'auto'})).status).toBe('conflict')
    expect((await db.kv.get('test'))?.value).toBe('local edit')
    expect(remote.sha).toBe('another-device')
    expect(writes).toBe(1)
  })

  it('downloads a remote-only change and retains a local recovery point', async () => {
    await explicitUpload()
    remote = {sha:'another-device',content:backup()}
    expect((await syncProgress(token,{mode:'auto'})).status).toBe('downloaded')
    expect((await db.kv.get('test'))?.value).toBe('remote')
    await restorePreviousBackup()
    expect((await db.kv.get('test'))?.value).toBe('local')
    expect((await syncProgress(token,{mode:'auto'})).status).toBe('conflict')
  })

  it('reports pending edits made while the previous snapshot is uploading', async () => {
    duringWrite = () => setKv('test','new local edit')
    expect((await explicitUpload()).status).toBe('uploaded-pending')
    expect((await inspectSync(token)).status).toBe('local-only')
  })

  it('does not clear the reset gate when a prior upload finishes late', async () => {
    duringWrite = () => resetAllData()
    expect((await explicitUpload()).status).toBe('uploaded-pending')
    expect((await inspectSync(token)).manualSyncRequired).toBe(true)
    expect((await syncProgress(token,{mode:'auto'})).status).toBe('conflict')
    expect(await db.kv.count()).toBe(0)
  })

  it('returns uploaded-pending instead of false conflict when local edits occur during auto preflight', async () => {
    await explicitUpload()
    await setKv('test', 'edit-1')
    const origDigest = crypto.subtle.digest.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (alg, data) => {
      // Simulate user answering another question right after inspect() snapshots local state
      await setKv('test', 'edit-2')
      return origDigest(alg, data)
    })
    expect((await syncProgress(token, { mode: 'auto' })).status).toBe('uploaded-pending')
  })

  it('blocks recovery data from another account even after disconnect and reset', async () => {
    await importBackup(backup())
    await disconnectRepository()
    await resetAllData()
    vi.mocked(GitHubApi.prototype.validateRepository).mockResolvedValue({...repo,id:2,userId:20,userLogin:'bob',owner:'bob'})
    await connectRepository(token,'bob','private-data')
    await expect(restorePreviousBackup()).rejects.toThrow('thuộc tài khoản GitHub khác')
    expect(await db.kv.count()).toBe(0)
  })
})
