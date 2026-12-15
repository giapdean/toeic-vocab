import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, exportBackup } from '../src/lib/db'
import { deleteLocalPdf, listLocalPdfs, openLocalPdf, saveLocalPdf, updateLocalPdfPage } from '../src/lib/localDocuments'

describe('local PDF cache', () => {
  beforeEach(async () => {
    await db.localDocs.clear()
  })

  it('saves, deduplicates by name+size, tracks lastPage, reopens, deletes, and stays excluded from JSON backups', async () => {
    const file = new File(['%PDF-1.4\nsynthetic test bytes'], 'ETS-2026-Test1.pdf', { type: 'application/pdf' })
    const id1 = await saveLocalPdf(file, 50, 12)
    expect(id1).toBeTruthy()

    // Re-saving the same PDF deduplicates instead of creating a duplicate entry
    const id2 = await saveLocalPdf(file, 50, 18)
    expect(id2).toBe(id1)
    expect(await db.localDocs.count()).toBe(1)

    await updateLocalPdfPage(id1!, 25)
    const list = await listLocalPdfs()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: id1, name: 'ETS-2026-Test1.pdf', numPages: 50, lastPage: 25 })
    expect('data' in list[0]).toBe(false)

    const reopened = await openLocalPdf(id1!)
    expect(reopened?.lastPage).toBe(25)
    expect(reopened?.file.name).toBe('ETS-2026-Test1.pdf')
    expect(await reopened?.file.text()).toBe('%PDF-1.4\nsynthetic test bytes')

    // Never exported inside JSON learning backups
    const backup = await exportBackup()
    expect(JSON.stringify(backup)).not.toContain('ETS-2026-Test1.pdf')

    await deleteLocalPdf(id1!)
    expect(await listLocalPdfs()).toHaveLength(0)
  })
})
