import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanupUnusedLocalImage } from '../lib/images'
import * as db from '../lib/db'
import { snapshot, snapshotBytes } from '../lib/snapshots'
import type { Note } from '../types/note'
import {
  cleanupLocalOrphanImages, clearCloudImageCache, DEFAULT_ORPHAN_GRACE_MS,
  inspectLocalStorageHealth, markSessionLocalImage, requestStoragePersistence, scanLocalOrphanImages,
} from '../lib/storageHealth'

const now = Date.now()
const old = new Date(now - DEFAULT_ORPHAN_GRACE_MS - 1).toISOString()
// jsdom Blob loses its prototype when fake-indexeddb clones it.
const blob = { size: 3 } as Blob
const note = (content: string, isDeleted = false): Note => ({
  id: isDeleted ? 'trash' : 'live', title: '测试', content, isDeleted, tags: [], folder: '',
  createdAt: old, updatedAt: old, localRevision: 1, lastSyncedAt: null, serverVersion: null, serverUpdatedAt: null,
  ownerId: null, syncStatus: 'pending', isPinned: false,
})
async function image(id: string, createdAt = old) {
  await db.saveLocalImage({ id, blob, fileName: id, mimeType: 'image/png', createdAt })
}

beforeEach(async () => {
  localStorage.clear()
  const conn = await db.getDb()
  for (const store of ['notes', 'local_images', 'image_cache', 'pending_hard_deletes', 'meta'] as const)
    await conn.clear(store)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps Markdown, row, HTML, trash, drafts, session, recent and undated images', async () => {
  const ids = ['markdown', 'left', 'right', 'html', 'trash', 'draft', 'broken', 'unsaved', 'session']
  for (const id of [...ids, 'orphan']) await image(id)
  await image('recent', new Date(now - DEFAULT_ORPHAN_GRACE_MS + 1).toISOString())
  await image('unknown', '')
  await db.putNote(note('![](local-img://markdown)\n<!-- folio:row auto -->\n![](local-img://left)\n![](local-img://right)\n<!-- /folio:row -->\n<img src="local-img://html">'))
  await db.putNote(note('![](local-img://trash)', true))
  localStorage.setItem('inkflow_recovery_drafts', JSON.stringify([note('![](local-img://draft)')]))
  localStorage.setItem('folio:unsaved:1', '{bad ![](local-img://broken)')
  localStorage.setItem('folio:unsaved:2', '{"content":"local-img:\\/\\/unsaved"}')
  markSessionLocalImage('session')
  expect(await scanLocalOrphanImages({ now })).toMatchObject({ orphanIds: ['orphan'], orphanBytes: 3 })
  expect(await cleanupLocalOrphanImages({ now })).toEqual({ clearedCount: 1, clearedBytes: 3 })
  expect((await db.getAllLocalImages()).map(row => row.id).sort()).toEqual([...ids, 'recent', 'unknown'].sort())
})

it('immediately releases an unreferenced image after permanent deletion or upload', async () => {
  await image('uploaded', new Date().toISOString())
  markSessionLocalImage('uploaded')
  await cleanupUnusedLocalImage('uploaded', [note('![](sb-img://cloud/uploaded.png)')])
  expect(await db.getAllLocalImages()).toHaveLength(0)
})

it('keeps live, stored and draft references during immediate cleanup', async () => {
  const ids = ['inline', 'row', 'stored', 'recovery', 'escaped']
  for (const id of ids) await image(id)
  const live = note('<img src="local-img://inline">\n<!-- folio:row auto -->\n![](local-img://row)\n<!-- /folio:row -->')
  await db.putNote(note('![](local-img://stored)', true))
  localStorage.setItem('inkflow_recovery_drafts', 'local-img://recovery')
  localStorage.setItem('folio:unsaved:bad', '{bad "src":"local-img:\\/\\/escaped"')
  for (const id of ids) await cleanupUnusedLocalImage(id, [live])
  expect(await db.getAllLocalImages()).toHaveLength(ids.length)
  expect((await scanLocalOrphanImages()).orphanIds).not.toContain('escaped')
})

it('rechecks new notes and drafts between the scan and deletion transaction', async () => {
  await image('revived')
  await image('editing')
  const conn = await db.getDb()
  vi.spyOn(db, 'getDb').mockResolvedValueOnce(conn).mockImplementationOnce(async () => {
    await conn.put('notes', note('![](local-img://revived)'))
    localStorage.setItem('folio:unsaved:new', 'local-img://editing')
    return conn
  })
  expect((await cleanupLocalOrphanImages()).clearedCount).toBe(0)
  expect(await conn.count('local_images')).toBe(2)
})

it('accounts for UTF-8, snapshots and blobs and clears only the cloud cache', async () => {
  const conn = await db.getDb()
  const n = note('正文')
  await conn.put('notes', n)
  await image('saved')
  await db.setMeta('key', 'value')
  await db.putPendingHardDelete({ id: 'pending', ownerId: 'me', deletedAt: old, candidateImagePaths: [] })
  await snapshot(n, 'manual')
  const history = await snapshotBytes()
  expect(history).toBeGreaterThan(0)
  await conn.put('image_cache', { blob, path: 'cloud', sizeBytes: 3, mimeType: 'image/png', cachedAt: old })
  const notesBytes = new TextEncoder().encode(JSON.stringify(n)).length
  expect(await inspectLocalStorageHealth()).toMatchObject({
    notesBytes, snapshotsBytes: history, localImagesCount: 1, imageCacheCount: 1,
    localImagesBytes: 3, imageCacheBytes: 3, totalTrackedBytes: history + notesBytes + 6,
  })
  expect(await clearCloudImageCache()).toEqual({ clearedCount: 1, clearedBytes: 3 })
  expect(await conn.count('image_cache')).toBe(0)
  expect(await conn.get('notes', n.id)).toEqual(n)
  expect(await conn.count('local_images')).toBe(1)
  expect(await conn.count('pending_hard_deletes')).toBe(1)
  expect(await db.getMeta('key')).toBe('value')
  expect(await snapshotBytes()).toBe(history)
})

it.each([
  [{ persist: async (): Promise<boolean> => true }, 'granted'],
  [{ persist: async (): Promise<boolean> => false }, 'denied'],
  [undefined, 'unsupported'],
  [{ persist: async (): Promise<boolean> => { throw Error() } }, 'unsupported'],
] as const)('handles persistence %s', async (storage, result) => {
  vi.stubGlobal('navigator', { storage })
  expect(await requestStoragePersistence()).toBe(result)
})
