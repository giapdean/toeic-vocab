import { db, type LocalDocRow } from './db'

export type LocalDocMeta = Omit<LocalDocRow, 'data'>

/** Save or update a locally opened PDF in IndexedDB for quick reopen (never exported in JSON backups). */
export async function saveLocalPdf(file: File, numPages: number, lastPage = 1): Promise<string | null> {
  try {
    const data = await file.arrayBuffer()
    const now = Date.now()
    return await db.transaction('rw', db.localDocs, async () => {
      const sameName = await db.localDocs.where('name').equals(file.name).toArray()
      const existing = sameName.find((d) => d.size === file.size)
      if (existing) {
        await db.localDocs.update(existing.id, {
          numPages: Math.max(1, numPages),
          lastPage: Math.max(1, Math.min(lastPage, Math.max(1, numPages))),
          lastOpenedAt: now,
          data,
        })
        return existing.id
      }
      const id = crypto.randomUUID()
      await db.localDocs.add({
        id,
        name: file.name,
        size: file.size,
        numPages: Math.max(1, numPages),
        lastPage: Math.max(1, Math.min(lastPage, Math.max(1, numPages))),
        lastOpenedAt: now,
        data,
      })
      return id
    })
  } catch {
    // Browser storage quota or private mode: never block reading the PDF.
    return null
  }
}

export async function updateLocalPdfPage(id: string, lastPage: number): Promise<void> {
  try {
    await db.localDocs.update(id, { lastPage: Math.max(1, lastPage), lastOpenedAt: Date.now() })
  } catch {
    // Ignore storage errors while flipping pages.
  }
}

/** Return metadata only (without heavy ArrayBuffer bytes) sorted by most recently opened. */
export async function listLocalPdfs(): Promise<LocalDocMeta[]> {
  const metas: LocalDocMeta[] = []
  await db.localDocs.orderBy('lastOpenedAt').reverse().each((row) => {
    metas.push({
      id: row.id,
      name: row.name,
      size: row.size,
      numPages: row.numPages,
      lastPage: row.lastPage,
      lastOpenedAt: row.lastOpenedAt,
    })
  })
  return metas
}

export async function openLocalPdf(id: string): Promise<{ file: File; lastPage: number; id: string } | null> {
  const row = await db.localDocs.get(id)
  if (!row || !row.data) return null
  await updateLocalPdfPage(id, row.lastPage)
  const file = new File([row.data.slice(0)], row.name, { type: 'application/pdf' })
  return { file, lastPage: row.lastPage, id: row.id }
}

export async function deleteLocalPdf(id: string): Promise<void> {
  await db.localDocs.delete(id)
}
