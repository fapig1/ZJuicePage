import { openDB } from 'idb'
import type { Note } from '../types/note'
import { generateId } from './utils'

export const reasons = {
  auto: '自动保存',
  manual: '手动保存',
  'before-split': '拆章前',
  'before-batch': '批量操作前',
  'before-conflict': '同步冲突前',
  'before-restore': '覆盖恢复前',
}
export type Snapshot = Pick<Note, 'title' | 'content' | 'tags' | 'folder'> & {
  id: string
  noteId: string
  scope: string
  reason: keyof typeof reasons
  createdAt: number
  bytes: number
  contentHash: string
}
const limit = 15 * 1024 * 1024
function open() {
  return openDB('foliotip-snapshots-v1', 1, {
    upgrade(db) {
      const store = db.createObjectStore('versions', { keyPath: 'id' })
      db.createObjectStore('totals')
      store.createIndex('oldest', ['scope', 'createdAt'])
      store.createIndex('note', ['scope', 'noteId', 'createdAt'])
    },
  })
}
export async function snapshotBytes(): Promise<number> {
  const db = await open()
  try {
    const totals = await db.getAll('totals')
    return totals.reduce((sum, entry) => sum + entry.bytes, 0)
  } finally {
    db.close()
  }
}

function noteRange(scope: string, id: string) {
  return IDBKeyRange.bound([scope, id, 0], [scope, id, Number.MAX_SAFE_INTEGER])
}
export async function historyFor(scope: string, id: string): Promise<Snapshot[]> {
  const db = await open()
  try {
    return (await db.getAllFromIndex('versions', 'note', noteRange(scope, id))).sort(
      (a, b) => b.createdAt - a.createdAt,
    )
  } finally {
    db.close()
  }
}
export async function snapshot(
  note: Note,
  reason: Snapshot['reason'],
  scope = note.ownerId ?? 'local',
) {
  try {
    if (note.ownerId && scope !== note.ownerId) return false
    const { title, content, folder, tags } = note
    const data = new TextEncoder().encode(JSON.stringify([title, content, folder, tags]))
    if (data.length > limit) return false
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([title, content])),
    )
    const contentHash = Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    const db = await open()
    try {
      const tx = db.transaction(['versions', 'totals'], 'readwrite')
      void tx.done.catch(() => {})
      const versions = tx.objectStore('versions'),
        totals = tx.objectStore('totals')
      const range = noteRange(scope, note.id)
      const last: Snapshot | undefined = (await versions.index('note').openCursor(range, 'prev'))
        ?.value
      if (last && last.title === title && last.content === content) return 'duplicate'
      if (reason === 'auto' && last && Date.now() - last.createdAt < 180000) return 'recent'
      const state = (await totals.get(scope)) ?? { bytes: 0, time: 0 }
      const version: Snapshot = {
        scope,
        id: generateId(),
        noteId: note.id,
        title,
        content,
        folder,
        tags,
        reason,
        bytes: data.length,
        contentHash,
        createdAt: Math.max(Date.now(), state.time + 1),
      }
      // Keep the counter and payloads in the same transaction, including quota aborts.
      await versions.add(version)
      state.bytes += version.bytes
      state.time = version.createdAt
      if ((await versions.index('note').count(range)) > 30) {
        const oldest = await versions.index('note').openCursor(range)
        if (oldest) {
          state.bytes -= oldest.value.bytes
          await oldest.delete()
        }
      }
      if (state.bytes > limit) {
        let cursor = await versions
          .index('oldest')
          .openCursor(IDBKeyRange.bound([scope, 0], [scope, state.time]))
        while (cursor && state.bytes > limit) {
          state.bytes -= cursor.value.bytes
          await cursor.delete()
          cursor = await cursor.continue()
        }
      }
      await totals.put(state, scope)
      await tx.done
      return true
    } finally {
      db.close()
    }
  } catch {
    return false
  }
}
export function restoredNote(n: Note, v: Snapshot, copy: boolean): Note {
  const now = new Date(),
    updatedAt = now.toISOString()
  const stamp = [now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()].map((x) =>
    String(x).padStart(2, '0'),
  )
  return {
    ...n,
    content: v.content,
    folder: v.folder,
    tags: v.tags,
    title:
      v.title +
      (copy ? '（快照 ' + stamp.slice(0, 2).join('-') + ' ' + stamp.slice(2).join(':') + '）' : ''),
    updatedAt,
    isSeed: false,
    syncStatus: 'pending',
    localRevision: n.localRevision + 1,
    ...(copy
      ? {
          id: generateId(),
          isPinned: false,
          isDeleted: false,
          createdAt: updatedAt,
          localRevision: 1,
          serverVersion: null,
          serverUpdatedAt: null,
          lastSyncedAt: null,
        }
      : {}),
  }
}
