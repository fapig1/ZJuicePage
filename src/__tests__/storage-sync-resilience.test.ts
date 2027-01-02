import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Note, PendingHardDelete } from '../types/note'
import * as db from '../lib/db'
import { tabId } from '../lib/utils'
import { cleanupUnusedLocalImages, MAX_COMPRESSED_BYTES } from '../lib/images'
import { downloadForkImage } from '../lib/share'
import { flushHardDeletes, subscribeToRemoteChanges, SyncCoordinator } from '../lib/sync'
import { pendingWork, signOutConfirmation, SyncFlight } from '../lib/syncResilience'

const base: Note = {
  id: 'a', ownerId: 'u', title: '原文', content: '旧', folder: '', tags: [],
  localRevision: 1, serverVersion: 3, syncStatus: 'synced', isPinned: false,
  isDeleted: false, createdAt: '', updatedAt: '', lastSyncedAt: null, serverUpdatedAt: null,
}
const edited: Note = { ...base, syncStatus: 'pending', localRevision: 2, content: '新' }
const deletion: PendingHardDelete = {
  id: 'a', ownerId: 'u', expectedServerVersion: 3, candidateImagePaths: [], deletedAt: '',
}

beforeEach(async () => {
  const conn = await db.getDb()
  for (const name of ['notes', 'pending_hard_deletes', 'local_images'] as const) await conn.clear(name)
  localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('reports a restricted recovery store and isolates other windows', () => {
  localStorage.setItem('inkflow_recovery_drafts:other', JSON.stringify({ a: edited }))
  expect(db.saveRecoveryDrafts([base])).toBe(true)
  db.removeRecoveryDraft('a')
  expect(localStorage.getItem('inkflow_recovery_drafts:other')).toContain('新')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
  expect(db.saveRecoveryDrafts([edited])).toBe(false)
})

it('confirms sign-out and retries a delete-only queue for its owner', async () => {
  const trashed = { ...base, isDeleted: true }
  await db.putNote(trashed)
  await db.deleteAndQueueNotes([trashed])
  const queue = await db.getPendingHardDeletes()
  expect(queue[0].expectedServerVersion).toBe(3)
  const count = pendingWork('u', [], queue, [])
  expect(count).toBe(1)
  expect(pendingWork('other', [], queue, [])).toBe(0)
  await db.deletePendingHardDeletes(['a'])
  const flush = () => db.putPendingHardDelete(deletion)
  const check = (confirmed: boolean) => signOutConfirmation('u', confirmed, flush,
    db.getAllNotes, db.getPendingHardDeletes, new Map())
  expect(await check(false)).toBe(1)
  expect(await check(true)).toBe(0)
  vi.useFakeTimers()
  const flight = new SyncFlight()
  const run = vi.fn(async () => { throw new Error('Failed to fetch') })
  const work = flight.request(true, { valid: () => true, pending: () => count > 0,
    run, failed: vi.fn(), retrying: vi.fn() })
  await vi.advanceTimersByTimeAsync(6000)
  await work
  expect(run).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(15000)
  expect(run).toHaveBeenCalledTimes(4)
  flight.cancel()
})

it.each([
  ['restored', { ...base, content: '已恢复的正文' }],
  ['trashed again', { ...base, isDeleted: true, updatedAt: '2026-12-31T00:00:00Z' }],
  ['reassigned', { ...base, isDeleted: true, ownerId: 'another-user' }],
  ['removed', undefined],
] as const)('rolls back the whole deletion and queue if a later note was %s', async (_, live) => {
  const first = { ...base, id: 'first', isDeleted: true }
  const second = { ...base, isDeleted: true }
  await db.putNote(first)
  if (live) await db.putNote(live)
  await expect(db.deleteAndQueueNotes([first, second])).rejects.toThrow('回收站已变化')
  expect(await db.getNote(first.id)).toEqual(first)
  expect(await db.getNote(second.id)).toEqual(live)
  expect(await db.getPendingHardDeletes()).toEqual([])
})

it('queues the committed version and image refs after a background upload', async () => {
  const trashed = { ...base, isDeleted: true, content: '![](local-img://photo)', serverVersion: null }
  await db.putNote({ ...trashed, content: '![](sb-img://u/photo.png)', localRevision: 2, serverVersion: 4 })
  expect(await db.deleteAndQueueNotes([trashed])).toEqual(new Set())
  expect(await db.getNote(trashed.id)).toBeUndefined()
  expect(await db.getPendingHardDeletes()).toEqual([
    expect.objectContaining({ id: trashed.id, expectedServerVersion: 4, candidateImagePaths: ['u/photo.png'] }),
  ])
})

it('resumes batches after a failure and protects restored or missing rows', async () => {
  const queue = Array.from({ length: 120 }, (_, i) => ({ ...deletion, id: String(i).padStart(3, '0') }))
  await db.hardDeleteNotes(queue.map(n => n.id), queue)
  const reads: number[] = [], writes: string[][] = []
  const query = (remove: boolean) => ({
    eq: () => ({ in: (_: string, ids: string[]) => {
      if (remove) {
        writes.push(ids)
        return writes.length === 2 ? { error: { message: 'failed' }, status: 503 } : {}
      }
      reads.push(ids.length)
      return { data: ids.filter(id => id !== '001').map(id => ({ id, version: 4, is_deleted: id !== '000' })) }
    } }),
  })
  const client = { from: () => ({ select: () => query(false), delete: () => query(true) }) } as unknown as SupabaseClient
  await expect(flushHardDeletes(client, 'u', queue)).rejects.toThrow()
  const left = await db.getPendingHardDeletes()
  expect(left).toHaveLength(70)
  await flushHardDeletes(client, 'u', left)
  expect(reads).toEqual([50, 50, 50, 20])
  expect(writes.map(ids => ids.length)).toEqual([48, 50, 50, 20])
  expect(writes.flat()).not.toContain('000')
  expect(writes.flat()).not.toContain('001')
  expect(await db.getPendingHardDeletes()).toEqual([])
})

it('preserves local commits across merge and realtime deletion', async () => {
  await db.putNote(base)
  const baseline = await db.getAllNotes()
  await db.putNote(edited)
  await db.commitSyncMerge(baseline, [{ ...base, content: 'remote' }], [])
  await db.commitSyncMerge(baseline, [], ['a'])
  expect(await db.getNote('a')).toEqual(edited)
  let receive!: (event: unknown) => void
  const channel = {
    on: (_: string, __: unknown, fn: typeof receive) => { receive = fn; return channel },
    subscribe: () => channel,
  }
  const coordinator = new SyncCoordinator()
  subscribeToRemoteChanges({ supabase: { channel: () => channel } as unknown as SupabaseClient,
    coordinator, userId: 'u', onDataChanged: vi.fn(), onReconnect: vi.fn() })
  await db.putNote(base)
  vi.spyOn(db, 'getNote').mockImplementationOnce(async () => {
    await db.putNote(edited)
    return base
  })
  receive({ eventType: 'DELETE', old: { id: 'a' } })
  await coordinator.runSerialized(async () => {})
  expect(await db.getNote('a')).toEqual(edited)
})

it('keeps both windows when two saves share a baseline', async () => {
  await db.putNote(base)
  await Promise.all([db.putNote(edited, base), db.putNote({ ...edited, content: '另一页' }, base)])
  const notes = await db.getAllNotes()
  expect(notes.map(n => n.content).sort()).toEqual(['新', '另一页'].sort())
  expect(notes.find(n => n.id !== 'a')?.title).toContain('多窗口冲突副本')
})

it('scans the notes store once for all candidate images', async () => {
  const conn = await db.getDb()
  for (const id of ['x', 'y', 'keep']) await db.saveLocalImage({
    id, fileName: id, createdAt: '', mimeType: 'image/png', blob: { size: 2 } as Blob,
  })
  await db.putNote({ ...base, content: '![](local-img://keep)' })
  const tx = vi.spyOn(IDBDatabase.prototype, 'transaction')
  await cleanupUnusedLocalImages(['x', 'y', 'keep'], [])
  expect(tx).toHaveBeenCalledTimes(1)
  expect(await conn.getAllKeys('local_images')).toEqual(['keep'])
})

it('cancels an oversized stream without buffering the rest', async () => {
  const read = vi.fn().mockResolvedValue({ done: false, value: new Uint8Array(MAX_COMPRESSED_BYTES + 1) })
  const cancel = vi.fn(async () => {})
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, headers: new Headers(),
    body: { getReader: () => ({ read, cancel }) } })))
  await expect(downloadForkImage('https://example.test/a')).rejects.toThrow('图片过大')
  expect(read).toHaveBeenCalledTimes(1)
  expect(cancel).toHaveBeenCalledOnce()
})

it('aborts an unresponsive image request after 15 seconds', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) => new Promise((_, reject) => {
    signal!.addEventListener('abort', () => reject(new Error('aborted')))
  }))
  const result = expect(downloadForkImage('https://example.test/a')).rejects.toThrow('aborted')
  await vi.advanceTimersByTimeAsync(15000)
  await result
})

it('saves a new note in place and rebases typing over an upload and push acknowledgement', async () => {
  const first = { ...base, serverVersion: null, content: '![](local-img://pic)' }
  expect(await db.putNote(first, first)).toBeUndefined()
  const [uploaded] = await db.updateExistingNotes([first], live => ({
    ...live, content: '![](sb-img://u/pic.png)', localRevision: 2,
  }))
  await db.updateExistingNotes([uploaded], live => ({ ...live, serverVersion: 4, serverUpdatedAt: 'push' }))
  const { saved, original } = await db.saveEditorNote({ ...first, content: first.content + '继续输入', localRevision: 2 }, first)
  expect(original).toBeUndefined()
  expect(saved).toMatchObject({ id: first.id, content: uploaded.content + '继续输入', localRevision: 3, serverVersion: 4 })
  await db.putNote({ ...saved, title: '改标题', localRevision: 4 }, saved)
  expect(await db.getAllNotes()).toEqual([{ ...saved, title: '改标题', localRevision: 4 }])
})

it('retargets pending keystrokes and subsequent autosaves to a single conflict copy', async () => {
  await db.putNote(base)
  await db.putNote(edited, base)
  const other = { ...edited, content: '另一页' }
  const { saved, original } = await db.saveEditorNote(other, base)
  expect(original).toEqual(edited)
  expect(saved.id).not.toBe(base.id)
  let current = db.continueOnCopy(saved, { ...other, content: '另一页继续' })
  expect(await db.putNote(current, saved)).toBeUndefined()
  for (const text of ['输入', '保存', '再保存']) {
    const next = { ...current, localRevision: current.localRevision + 1, content: current.content + text }
    expect(await db.putNote(next, current)).toBeUndefined()
    current = next
  }
  expect(await db.getAllNotes()).toHaveLength(2)
  expect(await db.getNote(base.id)).toEqual(edited)
  expect(await db.getNote(saved.id)).toMatchObject({ content: '另一页继续输入保存再保存' })
})

it.each([
  [1, 3, 'u', false],
  [2, 3, 'u', true],
  [3, 3, 'u', true],
  [1, 4, 'u', true],
  [1, 3, 'other', true],
] as const)('restores a draft against revision %i, server %i and owner %s', async (localRevision, serverVersion, ownerId, conflict) => {
  const live = { ...base, localRevision, serverVersion, ownerId }
  await db.putNote(live)
  localStorage.setItem('inkflow_recovery_drafts:closed', JSON.stringify({ a: edited }))
  expect(await db.flushRecoveryDraftsToDb()).toBe(1)
  expect(await db.getNote('a')).toEqual(conflict ? live : edited)
  const records = await db.getAllNotes()
  expect(records).toHaveLength(conflict ? 2 : 1)
  if (conflict) expect(records.find(n => n.id !== 'a')?.content).toBe(edited.content)
})

it('clears current and legacy editor drafts only after a committed save', async () => {
  await db.putNote(base)
  const key = 'folio:unsaved:u:a'
  for (const suffix of ['', ':' + tabId, ':otherTab']) localStorage.setItem(key + suffix, 'draft')
  const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
  await expect(db.putNote(edited, base)).rejects.toThrow()
  fail.mockRestore()
  expect(localStorage.getItem(key + ':' + tabId)).toBe('draft')
  expect(localStorage.getItem(key)).toBe('draft')
  await db.putNote(edited, base)
  expect(localStorage.getItem(key + ':' + tabId)).toBeNull()
  expect(localStorage.getItem(key)).toBeNull()
  expect(localStorage.getItem(key + ':otherTab')).toBe('draft')
})

it('only returns image candidates from records submitted for deletion', async () => {
  const queue = ['restored', 'missing', 'trash'].map(id => ({ ...deletion, id, candidateImagePaths: ['u/' + id] }))
  await db.hardDeleteNotes(queue.map(n => n.id), queue)
  const remove = vi.fn(async () => ({ error: null }))
  const client = { from: () => ({
    select: () => ({ eq: () => ({ in: () => ({ data: [
      { id: 'restored', is_deleted: false, version: 4 }, { id: 'trash', is_deleted: true, version: 4 },
    ] }) }) }),
    delete: () => ({ eq: () => ({ in: remove }) }),
  }) } as unknown as SupabaseClient
  const deleted = await flushHardDeletes(client, 'u', queue)
  expect(remove).toHaveBeenCalledWith('id', ['trash'])
  expect(deleted).toEqual([queue[2]])
  expect(deleted.flatMap(n => n.candidateImagePaths)).toEqual(['u/trash'])
  expect(await db.getPendingHardDeletes()).toEqual([])
})
