import { db, exportBackup, importBackup, validateBackup, type BackupPayload } from './db'
import { GitHubApi, GitHubError, type VerifiedRepository } from './githubApi'
export interface SyncBinding { repository: VerifiedRepository; checkpoint?: { localFingerprint: string; remoteSha: string|null }; bindingId: string }
export interface SyncInspection { status:'unchanged'|'conflict'|'local-only'|'remote-only'|'initial'; remoteSha:string|null; localFingerprint:string; remoteFingerprint:string|null; manualSyncRequired:boolean }
export interface SyncOptions { mode:'auto'|'upload'|'download'; expectedRemoteSha?:string|null; expectedLocalFingerprint?:string; signal?:AbortSignal }
export interface SyncResult { status:'unchanged'|'conflict'|'uploaded'|'uploaded-pending'|'downloaded' }
const tables = () => [db.cards,db.logs,db.kv,db.overrides,db.customWords,db.recovery,db.syncMeta]
const secretKey = /(?:token|secret|password|authorization|apikey|api_key|pexelsKey)/i
function stripSecrets(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k])=>!secretKey.test(k)).map(([k,v])=>[k,stripSecrets(v)]))
  return value
}
export function safeSyncBackup(input: unknown): BackupPayload {
  const data = validateBackup(input)
  // Tokens are never used in kv. Filter legacy/imported credential-like rows defensively.
  data.kv = data.kv.filter(row => !secretKey.test(row.key) && !/^github|^syncMeta/i.test(row.key))
  return validateBackup(stripSecrets({version:data.version,exportedAt:data.exportedAt,cards:data.cards,logs:data.logs,kv:data.kv,overrides:data.overrides,customWords:data.customWords ?? []}))
}
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key=>[key, sorted((value as Record<string,unknown>)[key])]))
  return value
}
export function canonicalBackup(input: unknown): string {
  const data = safeSyncBackup(input)
  const rows = <T,>(items: T[]) => items.map(item=>sorted(item)).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b),'en'))
  return JSON.stringify(sorted({version:data.version,cards:rows(data.cards),logs:rows(data.logs),kv:rows(data.kv),overrides:rows(data.overrides),customWords:rows(data.customWords ?? [])}))
}
export async function fingerprintBackup(input: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalBackup(input)))
  return Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('')
}
export async function getSyncBinding(): Promise<SyncBinding|null> { return (await db.syncMeta.get('binding'))?.value as SyncBinding ?? null }
export async function connectRepository(token: string, owner: string, repo: string, signal?:AbortSignal): Promise<SyncBinding> {
  const repository = await new GitHubApi(token).validateRepository(owner,repo,signal)
  signal?.throwIfAborted()
  return db.transaction('rw',db.syncMeta,async()=>{
    const datasetOwner = (await db.syncMeta.get('datasetOwner'))?.value
    const previous = await getSyncBinding()
    if ((datasetOwner !== undefined && datasetOwner !== repository.userId) || (previous && previous.repository.userId !== repository.userId)) throw new GitHubError(403,'Dữ liệu thuộc tài khoản khác. Hãy xuất bản sao lưu, ngắt kết nối và xóa dữ liệu cục bộ trước khi đổi tài khoản.')
    if (previous && previous.repository.id === repository.id) return previous
    if (previous) throw new GitHubError(409,'Hãy ngắt kết nối repository hiện tại trước khi chọn repository khác.')
    const binding: SyncBinding = {repository,bindingId:crypto.randomUUID()}
    await db.syncMeta.put({key:'binding',value:binding})
    await db.syncMeta.put({key:'datasetOwner',value:repository.userId})
    return binding
  })
}
export async function disconnectRepository(): Promise<void> { await db.syncMeta.delete('binding') }
async function inspect(token:string,signal?:AbortSignal) {
  const binding = await getSyncBinding()
  if (!binding) throw new GitHubError(400,'Chưa kết nối repository.')
  const api = new GitHubApi(token)
  await api.assertRepository(binding.repository,signal)
  const remote = await api.readProgress(binding.repository,signal)
  const remoteData = remote ? safeSyncBackup(remote.content) : null
  const {local,gate} = await db.transaction('r',tables(),async()=>({local:safeSyncBackup(await exportBackup()),gate:(await db.syncMeta.get('manualSyncRequired'))?.value}))
  const localFingerprint = await fingerprintBackup(local)
  const remoteFingerprint = remoteData ? await fingerprintBackup(remoteData) : null
  const remoteSha = remote?.sha ?? null
  let status: SyncInspection['status']
  if (gate || !binding.checkpoint) status = 'initial'
  else if (localFingerprint === remoteFingerprint) status = 'unchanged'
  else {
    const localChanged = localFingerprint !== binding.checkpoint.localFingerprint
    const remoteChanged = remoteSha !== binding.checkpoint.remoteSha
    status = localChanged && remoteChanged ? 'conflict' : localChanged ? 'local-only' : remoteChanged ? 'remote-only' : 'unchanged'
  }
  return {api,binding,local,remoteData,gate,inspection:{status,remoteSha,localFingerprint,remoteFingerprint,manualSyncRequired:!!gate} satisfies SyncInspection}
}
export async function inspectSync(token:string,signal?:AbortSignal):Promise<SyncInspection> { return (await inspect(token,signal)).inspection }
// Serialize in this tab; cross-tab correctness still relies on SHA CAS and IndexedDB checks.
let busy = false
export function isSyncBusy(): boolean { return busy }
export async function syncProgress(token:string,options:SyncOptions):Promise<SyncResult> {
  if (busy) return {status:'conflict'}
  busy = true
  try {
    const state = await inspect(token,options.signal)
    const {api,binding,local,remoteData,gate,inspection:i} = state
    const canonical = canonicalBackup(local)
    let mode = options.mode
    if (mode === 'auto') {
      if (i.status === 'initial' || i.status === 'conflict') return {status:'conflict'}
      if (i.status === 'unchanged') return {status:'unchanged'}
      mode = i.status === 'local-only' ? 'upload' : 'download'
    } else if (options.expectedLocalFingerprint !== i.localFingerprint || !Object.hasOwn(options,'expectedRemoteSha') || options.expectedRemoteSha !== i.remoteSha) return {status:'conflict'}
    options.signal?.throwIfAborted()
    const unchanged = async () => (await getSyncBinding())?.bindingId === binding.bindingId && (await db.syncMeta.get('manualSyncRequired'))?.value === gate && canonicalBackup(await exportBackup()) === canonical
    if (mode === 'download') {
      if (!remoteData) return {status:'conflict'}
      // Re-read remote SHA before destructive import. Local comparison + recovery + checkpoint are atomic.
      if ((await api.readProgress(binding.repository,options.signal))?.sha !== i.remoteSha) return {status:'conflict'}
      return await db.transaction('rw',tables(),async()=>{
        options.signal?.throwIfAborted()
        if (!(await unchanged())) return {status:'conflict'} as SyncResult
        await importBackup(remoteData)
        await db.syncMeta.delete('manualSyncRequired')
        await db.syncMeta.put({key:'binding',value:{...binding,checkpoint:{localFingerprint:i.remoteFingerprint!,remoteSha:i.remoteSha}}})
        return {status:'downloaded'} as SyncResult
      })
    }
    // Final local preflight: no reset/import since the inspected snapshot.
    const preflight = await db.transaction('r', tables(), async () => {
      const sameMeta = (await getSyncBinding())?.bindingId === binding.bindingId && (await db.syncMeta.get('manualSyncRequired'))?.value === gate
      if (!sameMeta) return 'conflict' as const
      return canonicalBackup(await exportBackup()) === canonical ? 'ok' as const : 'local-moved' as const
    })
    if (preflight === 'conflict') return {status:'conflict'}
    if (preflight === 'local-moved') return {status: options.mode === 'auto' ? 'uploaded-pending' : 'conflict'}
    const sha = await api.writeProgress(binding.repository,local,i.remoteSha,options.signal)
    return await db.transaction('rw',tables(),async():Promise<SyncResult>=>{
      const current = await getSyncBinding()
      // The commit may already exist, but never clear a reset/import gate or update a new binding.
      if (options.signal?.aborted || current?.bindingId !== binding.bindingId ||
          current.checkpoint?.remoteSha !== binding.checkpoint?.remoteSha ||
          (await db.syncMeta.get('manualSyncRequired'))?.value !== gate) return {status:'uploaded-pending'}
      const localStillMatches = canonicalBackup(await exportBackup()) === canonical
      await db.syncMeta.put({key:'binding',value:{...binding,checkpoint:{localFingerprint:i.localFingerprint,remoteSha:sha}}})
      await db.syncMeta.delete('manualSyncRequired')
      return {status:localStillMatches ? 'uploaded' : 'uploaded-pending'}
    })
  } catch (error) {
    if (error instanceof GitHubError && (error.status === 409 || error.status === 422)) return {status:'conflict'}
    throw error
  } finally { busy = false }
}
