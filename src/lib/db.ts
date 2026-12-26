import { dimensionsOf, measureImage } from './imageDimensions'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  CachedImageRecord,
  LocalImageRecord,
  Note,
  PendingHardDelete,
} from '../types/note'
import { normalizeTags } from './markdown'
import { generateId } from './utils'

const DB_NAME = 'inkflow-db'
const DB_VERSION = 1
const IMAGE_CACHE_MAX_BYTES = 150 * 1024 * 1024 // 150 MB
const RECOVERY_STORAGE_KEY = 'inkflow_recovery_drafts'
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

export async function putNote(note: Note): Promise<void> {
  await withDbRetry('保存本地笔记', async (db) => {
    await db.put('notes', note)
  })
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

export async function hardDeleteNote(id: string): Promise<void> {
  await withDbRetry('删除本地笔记', async (db) => {
    await db.delete('notes', id)
  })
}

export async function hardDeleteNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  await withDbRetry('批量删除本地笔记', async (db) => {
    const tx = db.transaction('notes', 'readwrite')
    for (const id of ids) {
      await tx.store.delete(id)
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
function readRecoveryMap(): Record<string, Note> {
  try {
    const raw = localStorage.getItem(RECOVERY_STORAGE_KEY)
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

function writeRecoveryMap(map: Record<string, Note>): void {
  try {
    const keys = Object.keys(map)
    if (keys.length === 0) {
      localStorage.removeItem(RECOVERY_STORAGE_KEY)
    } else {
      localStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify(map))
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function saveRecoveryDrafts(notes: Note[]): void {
  if (notes.length === 0) return
  const map = readRecoveryMap()
  for (const note of notes) {
    map[note.id] = note
  }
  writeRecoveryMap(map)
}

export function removeRecoveryDraft(noteId: string): void {
  const map = readRecoveryMap()
  if (noteId in map) {
    delete map[noteId]
    writeRecoveryMap(map)
  }
}

export async function flushRecoveryDraftsToDb(): Promise<number> {
  const map = readRecoveryMap()
  const entries = Object.values(map)
  if (entries.length === 0) return 0

  let restored = 0
  for (const draft of entries) {
    const existing = await getNote(draft.id)
    if (!existing || draft.localRevision >= existing.localRevision) {
      await putNote(draft)
      restored += 1
    }
    removeRecoveryDraft(draft.id)
  }
  return restored
}

export async function seedInitialNotesIfNeeded(): Promise<Note[]> {
  const seeded = await getMeta('seeded')
  const existing = await getAllNotes()
  if (seeded || existing.length > 0) {
    return existing
  }

  const now = new Date()
  const t1 = now.toISOString()
  const t2 = new Date(now.getTime() - 60_000).toISOString()

  const welcomeContent = `在这里，你可以享受如纸张般干净的沉浸式写作体验。

> 灵感不会等人，断网也能随时落笔。所有内容默认实时保存在你的本地浏览器 IndexedDB 中。

### 核心功能一览

- [x] 支持 **GFM Markdown** 语法（标题、引用、表格、删除线、代码块）
- [x] 在实时编辑中输入 /rw 插入任务清单
- [ ] 在右上角切换「实时编辑 / 纯净阅读」或开启专注模式
- [ ] 直接 \`Ctrl/Cmd + V\` 粘贴截图或拖拽图片到编辑区

### 标签与快捷键

在标题下方点击「+ 添加标签」即可为笔记添加或移除标签，保持正文干净整洁。

| 快捷键 | 功能 |
| :--- | :--- |
| \`Ctrl/Cmd + B\` | 加粗选中文字 |
| \`Ctrl/Cmd + I\` | 斜体选中文字 |
| \`Ctrl/Cmd + Shift + K\` | 插入链接 |
| \`Ctrl/Cmd + \\\\\` | 展开 / 收起侧边栏 |
| \`Ctrl/Cmd + Shift + E\` | 切换 实时编辑 / 纯净阅读 |
| \`Ctrl/Cmd + Shift + F\` | 切换专注模式 |

\`\`\`ts
// 代码块同样拥有清晰柔和的排版
export function greet(name: string) {
  return \`Hello, \${name}!\`
}
\`\`\`
`

  const syncGuideContent = `FolioTip · 叶笺 支持通过免费的 **Supabase** 服务在电脑与手机间实时同步笔记，并采用**私有图床**严格保护个人图片隐私。

### 3 步快速开启云同步

1. 打开左下角「**云同步设置**」按钮，展开 5 分钟配置指南并复制一键建表 SQL。
2. 前往 [Supabase](https://supabase.com) 新建免费项目，在 **SQL Editor** 中粘贴执行。
3. 将项目的 \`Project URL\` 与 \`anon public key\` 填入弹窗（或写入项目 \`.env.local\`），注册/登录邮箱账号即可。

### 离线与防丢稿保障

- **离线可写**：断网时照常新建、编辑、粘贴图片，联网后自动双向合并并补传本地图片。
- **并发冲突保护**：如果两台设备离线同时修改同一篇笔记，系统会自动生成「(冲突副本)」，绝不覆盖丢失文字。
`

  const seedNotes: Note[] = [
    {
      id: generateId(),
      title: '欢迎使用 FolioTip · 叶笺',
      content: welcomeContent,
      folder: '指南',
      tags: ['入门', '指南'],
      isPinned: true,
      isDeleted: false,
      createdAt: t1,
      updatedAt: t1,
      localRevision: 1,
      serverVersion: null,
      serverUpdatedAt: null,
      ownerId: null,
      isSeed: true,
      syncStatus: 'pending',
      lastSyncedAt: null,
    },
    {
      id: generateId(),
      title: '跨设备云同步配置指南',
      content: syncGuideContent,
      folder: '指南',
      tags: ['指南', '云同步'],
      isPinned: false,
      isDeleted: false,
      createdAt: t2,
      updatedAt: t2,
      localRevision: 1,
      serverVersion: null,
      serverUpdatedAt: null,
      ownerId: null,
      isSeed: true,
      syncStatus: 'pending',
      lastSyncedAt: null,
    },
  ]

  await putNotes(seedNotes)
  await setMeta('seeded', 'true')
  return seedNotes
}
