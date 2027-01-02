import { generateId, tabId } from './utils'
import { privateImagePattern, replaceMarkdownImageRef } from './imageMarkdown'
import { dimensionsOf, measureImage } from './imageDimensions'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  CachedImageRecord,
  LocalImageRecord,
  Note,
  PendingHardDelete,
} from '../types/note'
import { extractMarkdownImageRefs, normalizeTags } from './markdown'
import { samples,sampleNote } from './onboardingSamples'

const DB_NAME = 'inkflow-db'
const DB_VERSION = 1
const IMAGE_CACHE_MAX_BYTES = 150 * 1024 * 1024 // 150 MB
const legacyRecoveryKey = 'inkflow_recovery_drafts'
export const recoveryKey = legacyRecoveryKey + ':' + tabId
const CUSTOM_FOLDERS_KEY = 'inkflow_custom_folders'

function normalizeNoteRecord(note: Note): Note {
  return {
    ...note,
    folder: typeof note.folder === 'string' ? note.folder : '',
    tags: normalizeTags(note.tags),
  }
}

export function getCustomFolders(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_FOLDERS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return Array.from(
      new Set(
        parsed
          .filter((item): item is string => typeof item === 'string')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    )
  } catch {
    return []
  }
}

export function saveCustomFolders(folders: string[]): void {
  try {
    const cleaned = Array.from(
      new Set(folders.map((f) => f.trim()).filter(Boolean)),
    )
    localStorage.setItem(CUSTOM_FOLDERS_KEY, JSON.stringify(cleaned))
  } catch {
    // Ignore storage quota errors
  }
}

interface InkFlowDBSchema extends DBSchema {
  notes: {
    key: string
    value: Note
    indexes: { 'by-updated': string }
  }
  local_images: {
    key: string
    value: LocalImageRecord
  }
  image_cache: {
    key: string
    value: CachedImageRecord
  }
  pending_hard_deletes: {
    key: string
    value: PendingHardDelete
  }
  meta: {
    key: string
    value: { key: string; value: string }
  }
}

let dbPromise: Promise<IDBPDatabase<InkFlowDBSchema>> | null = null

export class LocalDbError extends Error {
  readonly code: 'connection_closed' | 'storage_error'
  readonly causeError: unknown

  constructor(
    message: string,
    code: 'connection_closed' | 'storage_error',
    causeError?: unknown,
  ) {
    super(message)
    this.name = 'LocalDbError'
    this.code = code
    this.causeError = causeError
  }
}

export function isLocalDbError(err: unknown): err is LocalDbError {
  return err instanceof LocalDbError
}

export function isRetriableDbConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const name = 'name' in err && typeof err.name === 'string' ? err.name : ''
  const message =
    'message' in err && typeof err.message === 'string' ? err.message : ''
  if (name === 'InvalidStateError') {
    return /clos|transaction|database/i.test(message) || message === ''
  }
  if (
    /database connection is clos|database has been closed|connection to indexed database server lost/i.test(
      message,
    )
  ) {
    return true
  }
  if (name === 'UnknownError' && /indexed database/i.test(message)) {
    return true
  }
  return false
}

export function formatLocalDbErrorMessage(err: unknown, action?: string): string {
  if (isLocalDbError(err)) {
    return err.message
  }
  const raw =
    err instanceof Error && err.message
      ? err.message
      : String(err || '未知本地存储错误')
  const prefix = action ? `${action}失败（本地浏览器数据库）` : '本地浏览器数据库异常'
  if (isRetriableDbConnectionError(err)) {
    return `${prefix}：本地连接已关闭且自动重连未成功（${raw}）。请先复制备份未保存内容，再刷新页面重试。`
  }
  if (err instanceof Error && err.name === 'QuotaExceededError') {
    return `${prefix}：浏览器本地存储空间不足（${raw}），请清理缓存或释放磁盘空间。`
  }
  return `${prefix}：${raw}`
}

function clearDbPromiseIfCurrent(
  target: Promise<IDBPDatabase<InkFlowDBSchema>> | null,
): void {
  if (!target || dbPromise === target) {
    dbPromise = null
  }
}

export function resetDbConnection(): void {
  const existing = dbPromise
  dbPromise = null
  if (existing) {
    void existing
      .then((db) => {
        try {
          db.close()
        } catch {
          // Ignore close errors
        }
      })
      .catch(() => {
        // Ignore rejected open promise
      })
  }
}

export function getDb(): Promise<IDBPDatabase<InkFlowDBSchema>> {
  if (!dbPromise) {
    let currentPromise: Promise<IDBPDatabase<InkFlowDBSchema>> | null = null
    const opening = openDB<InkFlowDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('notes')) {
          const noteStore = db.createObjectStore('notes', { keyPath: 'id' })
          noteStore.createIndex('by-updated', 'updatedAt')
        }
        if (!db.objectStoreNames.contains('local_images')) {
          db.createObjectStore('local_images', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('image_cache')) {
          db.createObjectStore('image_cache', { keyPath: 'path' })
        }
        if (!db.objectStoreNames.contains('pending_hard_deletes')) {
          db.createObjectStore('pending_hard_deletes', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' })
        }
      },
      blocking(_currentVersion, _blockedVersion, event) {
        try {
          ;(event.target as IDBDatabase | null)?.close()
        } catch {
          // Ignore close errors
        }
        clearDbPromiseIfCurrent(currentPromise)
      },
      terminated() {
        clearDbPromiseIfCurrent(currentPromise)
      },
    })

    currentPromise = opening.catch((err) => {
      clearDbPromiseIfCurrent(currentPromise)
      throw err
    })
    dbPromise = currentPromise
  }
  return dbPromise
}

async function withDbRetry<T>(
  action: string,
  operation: (db: IDBPDatabase<InkFlowDBSchema>) => Promise<T>,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const currentPromise = getDb()
    let db: IDBPDatabase<InkFlowDBSchema>
    try {
      db = await currentPromise
    } catch (openErr) {
      lastError = openErr
      clearDbPromiseIfCurrent(currentPromise)
      if (attempt === 0 && isRetriableDbConnectionError(openErr)) {
        continue
      }
      throw new LocalDbError(
        formatLocalDbErrorMessage(openErr, action),
        isRetriableDbConnectionError(openErr) ? 'connection_closed' : 'storage_error',
        openErr,
      )
    }

    try {
      return await operation(db)
    } catch (opErr) {
      lastError = opErr
      if (isRetriableDbConnectionError(opErr)) {
        try {
          db.close()
        } catch {
          // Ignore close errors on already-closing connection
        }
        clearDbPromiseIfCurrent(currentPromise)
        if (attempt === 0) {
          continue
        }
      }
      throw new LocalDbError(
        formatLocalDbErrorMessage(opErr, action),
        isRetriableDbConnectionError(opErr) ? 'connection_closed' : 'storage_error',
        opErr,
      )
    }
  }

  throw new LocalDbError(
    formatLocalDbErrorMessage(lastError, action),
    isRetriableDbConnectionError(lastError) ? 'connection_closed' : 'storage_error',
    lastError,
  )
}

export async function getAllNotes(): Promise<Note[]> {
  return withDbRetry('读取本地笔记', async (db) => {
    const rows = await db.getAll('notes')
    return rows.map(normalizeNoteRecord)
  })
}

export async function getNote(id: string): Promise<Note | undefined> {
  return withDbRetry('读取本地笔记', async (db) => {
    const row = await db.get('notes', id)
    return row ? normalizeNoteRecord(row) : undefined
  })
}

function unchanged(live?: Note, base?: Note) {
  return live?.ownerId === base?.ownerId && live?.localRevision === base?.localRevision &&
    live?.syncStatus === base?.syncStatus && live?.serverVersion === base?.serverVersion &&
    live?.updatedAt === base?.updatedAt
}

export async function commitSyncMerge(baseline: Note[], saves: Note[], deletes: string[]) {
  const before = new Map(baseline.map(n => [n.id, n]))
  const changes = new Map<string, Note | null>(saves.map(n => [n.id, n]))
  for (const id of deletes) changes.set(id, null)
  if (!changes.size) return
  await withDbRetry('同步本地笔记', async db => {
    const tx = db.transaction(['notes', 'pending_hard_deletes'], 'readwrite')
    void tx.done.catch(() => {})
    const notes = tx.objectStore('notes')
    for (const [id, next] of changes) {
      const live = await notes.get(id)
      if (!unchanged(live, before.get(id))) continue
      if (next) {
        if (live && live.ownerId !== next.ownerId) continue
        if (!live && await tx.objectStore('pending_hard_deletes').get(id)) continue
        await notes.put(next)
      } else if (live?.syncStatus === 'synced') {
        await notes.delete(id)
      }
    }
    await tx.done
  })
}

function conflictCopy(note: Note, id = generateId()): Note {
  return { ...note, id, title: note.title + '（多窗口冲突副本）',
    serverVersion: null, serverUpdatedAt: null, lastSyncedAt: null, localRevision: 1,
    isDeleted: false, syncStatus: 'pending' }
}

export function clearEditorUnsavedDraft(ownerId: Note['ownerId'], noteId: string) {
  const prefix = `folio:unsaved:${ownerId}:${noteId}`
  try {
    localStorage.removeItem(prefix + ':' + tabId)
    localStorage.removeItem(prefix)
    window.dispatchEvent(new CustomEvent('folio:draft-cleared', { detail: prefix }))
  } catch { /* IndexedDB already committed, storage may be restricted */ }
}

// An upload can commit while a debounced write is waiting for the transaction.
// Accept only the exact URL substitutions produced by our uploader.
export function rebaseEditorNote(note: Note, base: Note, live: Note): Note | undefined {
  if (live.ownerId !== base.ownerId || live.title !== base.title ||
      live.isDeleted !== base.isDeleted || live.isPinned !== base.isPinned ||
      (live.folder ?? '') !== base.folder || JSON.stringify(live.tags) !== JSON.stringify(base.tags)) return
  let content = note.content
  if (live.content !== base.content) {
    let expected = base.content
    for (const [, scheme, path] of live.content.matchAll(privateImagePattern())) {
      if (scheme !== 'sb-img' || !path.startsWith(live.ownerId + '/')) continue
      const dot = path.lastIndexOf('.')
      if (dot <= path.indexOf('/') + 1) continue
      const id = path.slice(path.indexOf('/') + 1, dot)
      const from = 'local-img://' + id
      if (!expected.includes(from)) continue
      expected = replaceMarkdownImageRef(expected, from, 'sb-img://' + path)
      content = replaceMarkdownImageRef(content, from, 'sb-img://' + path)
    }
    if (expected !== live.content) return
  }
  return { ...note, content, localRevision: Math.max(note.localRevision, live.localRevision + 1),
    serverVersion: live.serverVersion, serverUpdatedAt: live.serverUpdatedAt, lastSyncedAt: live.lastSyncedAt }
}

// Transfer keystrokes received while the conflicting write was in flight.
export function continueOnCopy(saved: Note, pending: Note): Note {
  return { ...conflictCopy(pending, saved.id), localRevision: saved.localRevision + 1 }
}

export async function saveEditorNote(note: Note, base: Note) {
  return withDbRetry('保存本地笔记', async db => {
    const tx = db.transaction('notes', 'readwrite')
    void tx.done.catch(() => {})
    const row = await tx.store.get(note.id)
    const live = row && normalizeNoteRecord(row)
    const next = live ? rebaseEditorNote(note, base, live) : note
    const saved = next ?? conflictCopy(note)
    if (next) await tx.store.put(saved)
    else await tx.store.add(saved)
    await tx.done
    return { saved, original: next ? undefined : live }
  })
}

export async function putNote(note: Note, base?: Note) {
  if (base) {
    const { saved, original } = await saveEditorNote(note, base)
    clearEditorUnsavedDraft(base.ownerId, note.id)
    return original ? saved : undefined
  }
  await withDbRetry('保存本地笔记', db => db.put('notes', note))
  clearEditorUnsavedDraft(note.ownerId, note.id)
}

export async function putNotes(notes: Note[], expected: Note[] = []): Promise<void> {
  if (notes.length === 0) return
  await withDbRetry('批量保存本地笔记', async (db) => {
    const tx = db.transaction('notes', 'readwrite')
    // Check all snapshots in the same transaction before issuing the first write.
    for (const before of expected) {
      const current = await tx.store.get(before.id)
      if (!current || current.ownerId !== before.ownerId ||
          current.localRevision !== before.localRevision ||
          current.serverVersion !== before.serverVersion ||
          (current.folder ?? '') !== before.folder || current.updatedAt !== before.updatedAt) {
        throw new Error('笔记已在其他窗口或设备中更新，请刷新后重试')
      }
    }
    for (const note of notes) {
      await tx.store.put(note)
    }
    await tx.done
  })
}

// Sync and library actions can interleave. Read, transform and write under one
// lock so an upload finishing after a recycle cannot resurrect the note.
export async function updateExistingNotes(
  expected: Note[],
  transform: (live: Note, before: Note) => Note,
  missing: 'reject' | 'skip' = 'reject',
): Promise<Note[]> {
  if (!expected.length) return []
  return withDbRetry('批量保存本地笔记', async (db) => {
    const tx = db.transaction('notes', 'readwrite')
    try {
      const updated: Note[] = []
      for (const before of expected) {
        const row = await tx.store.get(before.id)
        if (!row && missing === 'skip') continue
        if (!row || row.ownerId !== before.ownerId)
          throw new Error('笔记已删除或归属已变更，请刷新后重试')
        updated.push(transform(normalizeNoteRecord(row), before))
      }
      for (const note of updated) await tx.store.put(note)
      await tx.done
      return updated
    } catch (error) {
      try { tx.abort() } catch { /* Already aborted. */ }
      await tx.done.catch(() => {})
      throw error
    }
  })
}

export function updateLibraryNotes(expected: Note[], edit: (live: Note) => Note) {
  return updateExistingNotes(expected, (live, before) => {
    // Image migration and push acknowledgements leave user edit time unchanged.
    if (live.updatedAt !== before.updatedAt || live.folder !== before.folder ||
        live.isDeleted !== before.isDeleted || live.isPinned !== before.isPinned)
      throw new Error('笔记已在其他窗口或设备中更新，请刷新后重试')
    return edit(live)
  })
}

export async function insertCollection(
  build: (existing: Note[]) => Note[],
  images: LocalImageRecord[],
) {
  return withDbRetry('保存整卷', async (db) => {
    const tx = db.transaction(['notes', 'local_images'], 'readwrite')
    try {
      const store = tx.objectStore('notes')
      const notes = build(await store.getAll())
      for (const n of notes) await store.add(n)
      for (const image of images) await tx.objectStore('local_images').add(image)
      await tx.done
      return notes
    } catch (error) {
      try {
        tx.abort()
      } catch {
        /* Already aborted by IndexedDB. */
      }
      await tx.done.catch(() => {})
      throw error
    }
  })
}

export async function hardDeleteNote(id: string): Promise<void> {
  await withDbRetry('删除本地笔记', async (db) => {
    await db.delete('notes', id)
  })
}

// Commit cloud tombstones and local removal together, including while offline.
export async function deleteAndQueueNotes(targets: Note[]) {
  return withDbRetry('清理回收站', async (db) => {
    const tx = db.transaction(['notes', 'pending_hard_deletes'], 'readwrite')
    const notes = tx.objectStore('notes')
    const localImages = new Set<string>()
    try {
      for (const target of targets) {
        const live = await notes.get(target.id)
        // A restore in another tab invalidates the entire confirmed batch.
        if (!target.isDeleted || !live?.isDeleted || live.ownerId !== target.ownerId ||
            live.updatedAt !== target.updatedAt)
          throw new Error('回收站已变化，请刷新后重试')

        // Uploads can advance the server version or replace image URLs without a user edit.
        const refs = extractMarkdownImageRefs(live.content)
        refs.localIds.forEach((id) => localImages.add(id))
        if (live.ownerId && live.serverVersion !== null) {
          await tx.objectStore('pending_hard_deletes').put({
            id: live.id,
            ownerId: live.ownerId,
            deletedAt: new Date().toISOString(),
            candidateImagePaths: refs.sbPaths,
            expectedServerVersion: live.serverVersion,
          })
        }
        await notes.delete(live.id)
      }
      await tx.done
      return localImages
    } catch (error) {
      try { tx.abort() } catch { /* Already aborted. */ }
      await tx.done.catch(() => {})
      throw error
    }
  })
}

export async function hardDeleteNotes(ids: string[], pending: PendingHardDelete[] = []): Promise<void> {
  if (ids.length === 0) return
  await withDbRetry('批量删除本地笔记', async (db) => {
    const tx = db.transaction(['notes', 'pending_hard_deletes'], 'readwrite')
    for (const record of pending) {
      await tx.objectStore('pending_hard_deletes').put(record)
    }
    for (const id of ids) {
      await tx.objectStore('notes').delete(id)
    }
    await tx.done
  })
}

export async function deleteNotesByOwner(ownerId: string): Promise<void> {
  const all = await withDbRetry('读取待清理笔记', (db) => db.getAll('notes'))
  const toDelete = all.filter((n) => n.ownerId === ownerId).map((n) => n.id)
  await hardDeleteNotes(toDelete)
}

export async function saveLocalImage(record: LocalImageRecord): Promise<void> {
  await withDbRetry('保存本地图片', async (db) => {
    await db.put('local_images', record)
  })
}

export async function getLocalImage(id: string): Promise<LocalImageRecord | undefined> {
  return withDbRetry('读取本地图片', async db => {
    const record = await db.get('local_images', id)
    if (record && !record.width) {
      const size = await measureImage(record.blob)
      if (size.width) {
        Object.assign(record, size)
        try {
          const tx = db.transaction('local_images', 'readwrite')
          const current = await tx.store.get(id)
          if (current && !current.width) await tx.store.put({ ...current, ...size })
          await tx.done
        } catch { /* optional hint */ }
      }
    }
    return record
  })
}

export async function markLocalImageUploaded(id: string, uploadedPath: string): Promise<void> {
  await withDbRetry('更新图片上传记录', async (db) => {
    const existing = await db.get('local_images', id)
    if (!existing) return
    await db.put('local_images', { ...existing, uploadedPath })
  })
}

export async function deleteLocalImage(id: string): Promise<void> {
  await withDbRetry('删除本地图片', async (db) => {
    await db.delete('local_images', id)
  })
}

export async function getAllLocalImages(): Promise<LocalImageRecord[]> {
  return withDbRetry('读取本地图片列表', (db) => db.getAll('local_images'))
}

export async function getCachedImage(path: string): Promise<CachedImageRecord | undefined> {
  return withDbRetry('读取图片缓存', async (db) => {
    const record = await db.get('image_cache', path)
    if (record) {
      if (!record.width) Object.assign(record, await measureImage(record.blob))
      // Decode outside the transaction, then refresh only a still-present
      // record so clearing the cache during decode cannot resurrect it.
      void (async () => {
        const tx = db.transaction('image_cache', 'readwrite')
        const current = await tx.store.get(path)
        if (current) {
          const hints = current.width ? {} : dimensionsOf(record)
          await tx.store.put({ ...current, ...hints, cachedAt: new Date().toISOString() })
        }
        await tx.done
      })().catch(() => {})
    }
    return record
  })
}

export async function putCachedImage(record: CachedImageRecord): Promise<void> {
  await withDbRetry('写入图片缓存', async (db) => {
    await db.put('image_cache', record)

    // Enforce 150 MB LRU eviction
    const all = await db.getAll('image_cache')
    let totalBytes = all.reduce((sum, item) => sum + item.sizeBytes, 0)
    if (totalBytes <= IMAGE_CACHE_MAX_BYTES) return

    const sortedOldestFirst = all
      .filter((item) => item.path !== record.path)
      .sort((a, b) => a.cachedAt.localeCompare(b.cachedAt))

    const tx = db.transaction('image_cache', 'readwrite')
    for (const item of sortedOldestFirst) {
      if (totalBytes <= IMAGE_CACHE_MAX_BYTES) break
      await tx.store.delete(item.path)
      totalBytes -= item.sizeBytes
    }
    await tx.done
  })
}

export async function clearImageCache(): Promise<void> {
  await withDbRetry('清理图片缓存', (db) => db.clear('image_cache'))
}

export async function getPendingHardDeletes(): Promise<PendingHardDelete[]> {
  return withDbRetry('读取待同步删除队列', (db) => db.getAll('pending_hard_deletes'))
}

export async function putPendingHardDelete(record: PendingHardDelete): Promise<void> {
  await withDbRetry('记录待同步删除', async (db) => {
    await db.put('pending_hard_deletes', record)
  })
}

export async function deletePendingHardDeletes(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  await withDbRetry('清理待同步删除队列', async (db) => {
    const tx = db.transaction('pending_hard_deletes', 'readwrite')
    for (const id of ids) {
      await tx.store.delete(id)
    }
    await tx.done
  })
}

export async function clearPendingHardDeletesByOwner(ownerId: string): Promise<void> {
  const all = await withDbRetry('读取待同步删除队列', (db) =>
    db.getAll('pending_hard_deletes'),
  )
  const ids = all.filter((d) => d.ownerId === ownerId).map((d) => d.id)
  await deletePendingHardDeletes(ids)
}

export async function getMeta(key: string): Promise<string | null> {
  return withDbRetry('读取本地配置元数据', async (db) => {
    const row = await db.get('meta', key)
    return row ? row.value : null
  })
}

export async function setMeta(key: string, value: string): Promise<void> {
  await withDbRetry('写入本地配置元数据', async (db) => {
    await db.put('meta', { key, value })
  })
}

export async function deleteMeta(key: string): Promise<void> {
  await withDbRetry('删除本地配置元数据', async (db) => {
    await db.delete('meta', key)
  })
}

// Synchronous multi-note crash recovery buffer in localStorage
function readRecoveryMap(key = recoveryKey): Record<string, Note> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, Note>
    }
    return {}
  } catch {
    return {}
  }
}

function writeRecoveryMap(map: Record<string, Note>): boolean {
  try {
    const keys = Object.keys(map)
    if (keys.length === 0) {
      localStorage.removeItem(recoveryKey)
    } else {
      localStorage.setItem(recoveryKey, JSON.stringify(map))
    }
    return true
  } catch {
    return false
  }
}

export function saveRecoveryDrafts(notes: Note[]): boolean {
  if (notes.length === 0) return true
  const map = readRecoveryMap()
  for (const note of notes) {
    map[note.id] = note
  }
  return writeRecoveryMap(map)
}

export function removeRecoveryDraft(noteId: string): void {
  const map = readRecoveryMap()
  if (noteId in map) {
    delete map[noteId]
    writeRecoveryMap(map)
  }
}

// Hold a per-window lock while this page owns its recovery buffer.
export function ownRecoveryBuffer() {
  if (!navigator.locks) return
  let release!: () => void
  const lifetime = new Promise<void>(resolve => { release = resolve })
  void navigator.locks.request(recoveryKey, () => lifetime).catch(console.warn)
  return release
}

async function restoreBuffer(key: string) {
  let restored = 0
  const map = readRecoveryMap(key)
  for (const draft of Object.values(map)) {
    await withDbRetry('恢复本地草稿', async db => {
      const tx = db.transaction('notes', 'readwrite')
      const live = await tx.store.get(draft.id)
      if (!live || live.content !== draft.content || live.title !== draft.title ||
          live.folder !== draft.folder || live.isDeleted !== draft.isDeleted || live.isPinned !== draft.isPinned ||
          JSON.stringify(live.tags) !== JSON.stringify(draft.tags)) {
        const newer = !live || (draft.localRevision > live.localRevision && draft.ownerId === live.ownerId &&
          (draft.serverVersion ?? null) === (live.serverVersion ?? null))
        await tx.store.put(newer ? draft : conflictCopy(draft))
        restored++
      }
      await tx.done
    })
  }
  // Never clear a draft updated during the asynchronous restore.
  try {
    if (localStorage.getItem(key) === JSON.stringify(map)) localStorage.removeItem(key)
  } catch { /* leave the durable backup intact */ }
  return restored
}

export async function flushRecoveryDraftsToDb(): Promise<number> {
  let keys: string[]
  try {
    keys = Object.keys(localStorage).filter(k => k === legacyRecoveryKey || k.startsWith(legacyRecoveryKey + ':'))
  } catch { return 0 }
  let restored = 0
  for (const key of keys) {
    if (key === recoveryKey) continue
    if (navigator.locks) {
      restored += await navigator.locks.request(key, { ifAvailable: true }, lock =>
        lock ? restoreBuffer(key) : Promise.resolve(0))
    } else {
      restored += await restoreBuffer(key)
    }
  }
  return restored
}


const registry = 'foliotip_onboarding_samples_v1'
export async function sampleIds(): Promise<string[]> {
  return JSON.parse((await getMeta(registry)) || '[]')
}
export async function manageSamples(action: 'first' | 'clear' | 'restore') {
  return withDbRetry('更新互动示例', async (db) => {
    const tx = db.transaction(['notes', 'meta'], 'readwrite')
    const store = tx.objectStore('notes'),
      meta = tx.objectStore('meta')
    const notes = await store.getAll()
    const ids: string[] = JSON.parse((await meta.get(registry))?.value || '[]')
    let changed = 0,
      kept = 0
    if (action !== 'first' || (!notes.length && !(await meta.get('seeded')) && !ids.length)) {
      for (const [index, [title, folder, content]] of samples.entries()) {
        const existing = notes.find((n) => n.id === ids[index])
        if (existing && !existing.isDeleted) {
          if (
            !existing.isSeed ||
            existing.ownerId ||
            existing.title !== title ||
            existing.content !== content ||
            existing.folder !== folder
          ) {
            kept++
            continue
          }
          if (action === 'clear') {
            await store.delete(existing.id)
            ids[index] = ''
            changed++
          }
        } else if (action !== 'clear') {
          if (
            notes.some(
              (n) =>
                !n.isDeleted &&
                (n.title === title || (index === 2 && n.title === '跨设备云同步配置指南')),
            )
          ) {
            kept++
            continue
          }
          const note = sampleNote(index)
          await store.add(note)
          ids[index] = note.id
          changed++
        }
      }
      await meta.put({ key: registry, value: JSON.stringify(ids) })
    }
    await meta.put({ key: 'seeded', value: 'true' })
    const all = (changed ? await store.getAll() : notes).map(normalizeNoteRecord)
    await tx.done
    return { all, changed, kept }
  })
}
export async function seedInitialNotesIfNeeded() {
  if (await getMeta('seeded')) return getAllNotes()
  return (await manageSamples('first')).all
}
