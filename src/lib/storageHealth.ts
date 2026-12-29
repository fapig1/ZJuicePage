import { getDb } from './db'
import { extractMarkdownImageRefs } from './markdown'
import { snapshotBytes } from './snapshots'
import type { LocalImageRecord, Note } from '../types/note'

export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000
type Options = { now?: number; graceMs?: number }
const sessionProtectedIds = new Set<string>()

export function markSessionLocalImage(id: string) {
  sessionProtectedIds.add(id)
}

export function collectRefs(text: string, ids: Set<string>) {
  if (!text.includes('local-img:')) return
  for (const id of extractMarkdownImageRefs(text).localIds) ids.add(id)
  collectRawRefs(text, ids)
}

function collectRawRefs(text: string, ids: Set<string>) {
  text = text.replace(/\\\//g, '/')
  // Also retain HTML, partial markup and broken draft JSON.
  for (const match of text.matchAll(/local-img:\/\/([^\s"'<>\\)\]}#,?]+)/g)) ids.add(match[1])
}

// Lazy images can leave the editor before a blob read registers them.
export function protectEditedImages(content: string) {
  collectRawRefs(content, sessionProtectedIds)
}

export function protectedIds(notes: Note[]) {
  const ids = new Set<string>()
  for (const note of notes) collectRefs(note.content, ids)
  // Fail closed if the browser blocks access to drafts.
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (!key || (!key.startsWith('inkflow_recovery_drafts') && !key.startsWith('folio:unsaved:'))) continue
    const raw = localStorage.getItem(key) ?? ''
    let text = raw
    try {
      text = JSON.stringify(JSON.parse(raw))
    } catch { /* Keep the raw text. */ }
    collectRefs(text, ids)
  }
  return ids
}

function classify(notes: Note[], images: LocalImageRecord[], options: Options) {
  const { now = Date.now(), graceMs = DEFAULT_ORPHAN_GRACE_MS } = options
  const protectedSet = protectedIds(notes)
  const orphanIds: string[] = []
  let orphanBytes = 0
  let protectedRecentCount = 0
  for (const { id, createdAt, blob } of images) {
    if (protectedSet.has(id) || sessionProtectedIds.has(id)) continue
    const time = Date.parse(createdAt)
    if (!Number.isFinite(time) || !(now - time >= Math.max(0, graceMs))) {
      protectedRecentCount++
      continue
    }
    orphanIds.push(id)
    orphanBytes += blob.size
  }
  return { orphanIds, orphanCount: orphanIds.length, orphanBytes, protectedRecentCount }
}

async function readLibrary() {
  const tx = (await getDb()).transaction(['notes', 'local_images'])
  return Promise.all([tx.objectStore('notes').getAll(), tx.objectStore('local_images').getAll()])
}

export async function scanLocalOrphanImages(options: Options = {}) {
  const [notes, images] = await readLibrary()
  return classify(notes, images, options)
}

export async function cleanupLocalOrphanImages(options: Options = {}) {
  const { orphanIds } = await scanLocalOrphanImages(options)
  if (!orphanIds.length) return { clearedCount: 0, clearedBytes: 0 }

  // Serialize the final reference check and deletes with concurrent note writes.
  const tx = (await getDb()).transaction(['notes', 'local_images'], 'readwrite')
  const store = tx.objectStore('local_images')
  const [notes, rows] = await Promise.all([
    tx.objectStore('notes').getAll(),
    Promise.all(orphanIds.map(id => store.get(id))),
  ])
  const live = classify(notes, rows.filter((row): row is LocalImageRecord => !!row), options)
  await Promise.all([...live.orphanIds.map(id => store.delete(id)), tx.done])
  return { clearedCount: live.orphanCount, clearedBytes: live.orphanBytes }
}

function bytes(rows: { sizeBytes?: number; blob?: Blob }[]) {
  return rows.reduce((sum, row) => sum + (row.sizeBytes ?? row.blob?.size ?? 0), 0)
}

export async function clearCloudImageCache() {
  const tx = (await getDb()).transaction('image_cache', 'readwrite')
  const rows = await tx.store.getAll()
  const clearedBytes = bytes(rows)
  await tx.store.clear()
  await tx.done
  return { clearedCount: rows.length, clearedBytes }
}

async function persistenceStatus() {
  try {
    if (await navigator.storage?.persisted?.()) return 'granted' as const
    if (typeof navigator.storage?.persist === 'function') return 'default' as const
  } catch { /* Private browsing. */ }
  return 'unsupported' as const
}

export async function requestStoragePersistence(): Promise<'granted' | 'denied' | 'unsupported'> {
  try {
    if (!navigator.storage?.persist) return 'unsupported'
    return await navigator.storage.persist() ? 'granted' : 'denied'
  } catch {
    return 'unsupported'
  }
}

async function estimate() {
  try { return await navigator.storage?.estimate?.() } catch { return undefined }
}

export async function inspectLocalStorageHealth(options: Options = {}) {
  const [[notes, images], cache, snapshotsBytes, browser, persisted] = await Promise.all([
    readLibrary(), getDb().then(db => db.getAll('image_cache')), snapshotBytes(), estimate(), persistenceStatus(),
  ])
  const encoder = new TextEncoder()
  const notesBytes = notes.reduce((sum, note) => sum + encoder.encode(JSON.stringify(note)).length, 0)
  const localImagesBytes = bytes(images)
  const imageCacheBytes = bytes(cache)
  return {
    notesBytes, snapshotsBytes, localImagesBytes, imageCacheBytes,
    localImagesCount: images.length, imageCacheCount: cache.length,
    totalTrackedBytes: notesBytes + snapshotsBytes + localImagesBytes + imageCacheBytes,
    browserUsage: browser?.usage ?? null, browserQuota: browser?.quota ?? null, persisted,
    ...classify(notes, images, options),
  }
}

let checked = false
export function trySilentPersistence() {
  if (checked || /Firefox|FxiOS/i.test(navigator.userAgent)) return
  checked = true
  void persistenceStatus().then(status => {
    if (status === 'default') void requestStoragePersistence()
  })
}

let scheduled = false
export function scheduleStorageCleanup() {
  if (scheduled) return
  scheduled = true
  window.setTimeout(() => {
    void cleanupLocalOrphanImages().catch(error => console.warn('本地图清理失败', error))
  }, 8000)
}
