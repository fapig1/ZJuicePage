import { markSessionLocalImage } from './storageHealth'
import { SyncFault, classify } from './syncResilience'
import {snapshot} from './snapshots'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type {
  AccountSwitchConflict,
  Note,
  PendingHardDelete,
  RemoteNoteRow,
} from '../types/note'
import {
  clearImageCache,
  clearPendingHardDeletesByOwner,
  deleteNotesByOwner,
  deletePendingHardDeletes,
  getAllNotes,
  getLocalImage,
  getNote,
  getPendingHardDeletes,
  commitSyncMerge,
  updateExistingNotes,
  setMeta,
} from './db'
import {
  cleanupUnusedLocalImages,
  deleteCloudImagesBestEffort,
  findOrphanImagePaths,
  replaceMarkdownImageRef,
  uploadLocalImageIdempotent,
} from './images'
import { extractMarkdownImageRefs, normalizeTags } from './markdown'
import { generateId } from './utils'

export async function flushHardDeletes(client: SupabaseClient, userId: string, queue: PendingHardDelete[], signal?: AbortSignal) {
  const deleted: PendingHardDelete[] = []
  for (let offset = 0; offset < queue.length; offset += 50) {
    signal?.throwIfAborted()
    const batch = queue.slice(offset, offset + 50)
    const ids = batch.map(item => item.id)
    const { data, error, status } = await client.from('notes')
      .select('id, version, is_deleted').eq('user_id', userId).in('id', ids)
    if (error || !data) throw new SyncFault('删除', { status, message: error?.message || '无法核对云端笔记' })
    const rows = new Map(data.map(row => [row.id, row]))
    const safe = batch.filter(({ id, expectedServerVersion }) => {
      const row = rows.get(id)
      return row && !(expectedServerVersion != null && row.version > expectedServerVersion && row.is_deleted === false)
    })
    signal?.throwIfAborted()
    if (safe.length) {
      const result = await client.from('notes').delete().eq('user_id', userId).in('id', safe.map(item => item.id))
      if (result.error) throw new SyncFault('删除', { status: result.status, code: result.error.code,
        message: formatPostgrestError(result.error, '删除云端笔记') })
      deleted.push(...safe)
    }
    await deletePendingHardDeletes(ids)
  }
  return deleted
}

const PAGE_SIZE = 1000

export function remoteRowToNote(row: RemoteNoteRow): Note {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    folder: typeof row.folder === 'string' ? row.folder : '',
    tags: normalizeTags(row.tags),
    isPinned: Boolean(row.is_pinned),
    isDeleted: Boolean(row.is_deleted),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    localRevision: 1,
    serverVersion: row.version,
    serverUpdatedAt: row.updated_at,
    ownerId: row.user_id,
    isSeed: false,
    syncStatus: 'synced',
    lastSyncedAt: new Date().toISOString(),
  }
}

export function applyPushSuccessToLiveNote(
  liveNote: Note,
  pushedRevision: number,
  newServerVersion: number,
  newServerUpdatedAt: string,
): Note {
  const noConcurrentTyping = liveNote.localRevision === pushedRevision
  return {
    ...liveNote,
    serverVersion: newServerVersion,
    serverUpdatedAt: newServerUpdatedAt,
    syncStatus: noConcurrentTyping ? 'synced' : 'pending',
    lastSyncedAt: noConcurrentTyping ? new Date().toISOString() : liveNote.lastSyncedAt,
  }
}

export function shouldIgnoreRealtimeEvent(
  localNote: Note | undefined,
  remoteVersion: number,
): boolean {
  if (!localNote || localNote.serverVersion === null) return false
  return remoteVersion <= localNote.serverVersion
}

export function claimSeedOwnership(prev: Note, next: Note, uid: string | null): Note {
  if (uid && prev.isSeed && !next.isSeed && next.ownerId === null) {
    return { ...next, ownerId: uid }
  }
  return next
}

export function evaluateAccountSwitch(
  lastOwnerId: string | null,
  newUserId: string,
  localNotes: Note[],
  pendingDeletes: PendingHardDelete[],
): {
  conflict: AccountSwitchConflict | null
  previousOwnerToPurge: string | null
  anonymousNotesToAdopt: Note[]
  untouchedSeedIdsToDrop: string[]
} {
  if (lastOwnerId !== null && lastOwnerId !== newUserId) {
    const oldPendingNotes = localNotes.filter(
      (n) => n.ownerId === lastOwnerId && n.syncStatus === 'pending',
    )
    const oldPendingDeletes = pendingDeletes.filter(
      (d) => d.ownerId === lastOwnerId,
    )

    if (oldPendingNotes.length > 0 || oldPendingDeletes.length > 0) {
      return {
        conflict: {
          previousOwnerId: lastOwnerId,
          newUserId,
          newUserEmail: null,
          pendingNotesCount: oldPendingNotes.length,
          pendingDeletesCount: oldPendingDeletes.length,
        },
        previousOwnerToPurge: null,
        anonymousNotesToAdopt: [],
        untouchedSeedIdsToDrop: [],
      }
    }
  }

  const anonymousNotesToAdopt = localNotes.filter(
    (n) => n.ownerId === null && !n.isSeed,
  )
  const untouchedSeedIdsToDrop =
    lastOwnerId !== newUserId
      ? localNotes
          .filter((n) => n.ownerId === null && Boolean(n.isSeed))
          .map((n) => n.id)
      : []

  return {
    conflict: null,
    previousOwnerToPurge:
      lastOwnerId !== null && lastOwnerId !== newUserId ? lastOwnerId : null,
    anonymousNotesToAdopt,
    untouchedSeedIdsToDrop,
  }
}

export function mergeReloadedNotesWithDirty(
  freshNotes: Note[],
  dirtyNotes: ReadonlyMap<string, Note>,
): Note[] {
  const byId = new Map<string, Note>(freshNotes.map((n) => [n.id, n]))
  for (const [dirtyId, dirtyNote] of dirtyNotes.entries()) {
    byId.set(dirtyId, dirtyNote)
  }
  return Array.from(byId.values())
}

export interface MergeNotesInput {
  localNotes: Note[]
  remoteRows: RemoteNoteRow[]
  pendingHardDeleteIds: Set<string>
  pullComplete: boolean
  userId: string
}

export interface MergeNotesResult {
  toSaveLocally: Note[]
  toDeleteLocalIds: string[]
  toPushRemote: Note[]
  conflictCopies: Note[]
}

export function mergeNotes(params: MergeNotesInput): MergeNotesResult {
  const { localNotes, remoteRows, pendingHardDeleteIds, pullComplete, userId } = params
  const nowIso = new Date().toISOString()

  const localForUser = localNotes.filter((n) => n.ownerId === userId)
  const localById = new Map<string, Note>(localForUser.map((n) => [n.id, n]))
  const remoteById = new Map<string, RemoteNoteRow>(remoteRows.map((r) => [r.id, r]))

  const toSaveLocally: Note[] = []
  const toDeleteLocalIds: string[] = []
  const toPushRemote: Note[] = []
  const conflictCopies: Note[] = []

  for (const remote of remoteRows) {
    if (pendingHardDeleteIds.has(remote.id)) {
      continue
    }

    const local = localById.get(remote.id)
    if (!local) {
      toSaveLocally.push(remoteRowToNote(remote))
      continue
    }

    if (local.syncStatus !== 'pending') {
      if (local.serverVersion !== remote.version) {
        toSaveLocally.push({
          ...remoteRowToNote(remote),
          localRevision: local.localRevision + 1,
        })
      }
      continue
    }

    // Local has pending changes
    const cloudUnchanged =
      local.serverVersion !== null && remote.version === local.serverVersion

    if (cloudUnchanged) {
      toPushRemote.push(local)
      continue
    }

    // Remote changed (or both created same ID independently)
    const sameText =
      local.title === remote.title && local.content === remote.content

    if (sameText) {
      // Metadata-only concurrent edit: advance serverVersion & merge deterministically
      const localNewer = local.updatedAt >= remote.updated_at
      const mergedPinned = localNewer ? local.isPinned : Boolean(remote.is_pinned)
      const mergedDeleted = localNewer ? local.isDeleted : Boolean(remote.is_deleted)
      const remoteFolder = typeof remote.folder === 'string' ? remote.folder : ''
      const mergedFolder = localNewer ? (local.folder || '') : remoteFolder
      const remoteTags = normalizeTags(remote.tags)
      const localTags = normalizeTags(local.tags)
      const mergedTags = localNewer ? localTags : remoteTags
      const tagsMatchRemote =
        mergedTags.length === remoteTags.length &&
        mergedTags.every((t, idx) => t === remoteTags[idx])
      const matchesRemote =
        mergedPinned === Boolean(remote.is_pinned) &&
        mergedDeleted === Boolean(remote.is_deleted) &&
        mergedFolder === remoteFolder &&
        tagsMatchRemote

      const updatedLocal: Note = {
        ...local,
        folder: mergedFolder,
        tags: mergedTags,
        isPinned: mergedPinned,
        isDeleted: mergedDeleted,
        serverVersion: remote.version,
        serverUpdatedAt: remote.updated_at,
        syncStatus: matchesRemote ? 'synced' : 'pending',
        lastSyncedAt: matchesRemote ? nowIso : local.lastSyncedAt,
      }
      toSaveLocally.push(updatedLocal)
      if (!matchesRemote) {
        toPushRemote.push(updatedLocal)
      }
      continue
    }

    // Substantive concurrent edit: keep remote version as authoritative and preserve local as conflict copy
    const syncedRemote: Note = {
      ...remoteRowToNote(remote),
      localRevision: local.localRevision + 1,
    }
    toSaveLocally.push(syncedRemote)

    const conflictCopy: Note = {
      id: generateId(),
      title: local.title ? `${local.title} (冲突副本)` : '无标题笔记 (冲突副本)',
      content: local.content,
      folder: local.folder || '',
      tags: normalizeTags(local.tags),
      isPinned: local.isPinned,
      isDeleted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      localRevision: 1,
      serverVersion: null,
      serverUpdatedAt: null,
      ownerId: userId,
      isSeed: false,
      syncStatus: 'pending',
      lastSyncedAt: null,
    }
    conflictCopies.push(conflictCopy)
    toSaveLocally.push(conflictCopy)
    toPushRemote.push(conflictCopy)
  }

  // Local-only notes (not present in remoteRows)
  for (const local of localForUser) {
    if (remoteById.has(local.id)) continue

    if (local.serverVersion === null) {
      // Never pushed to cloud yet
      toPushRemote.push(local)
      continue
    }

    // Previously synced note disappeared from remote
    if (!pullComplete) {
      // Never prune unless paginated full pull completed with zero errors
      if (local.syncStatus === 'pending') {
        toPushRemote.push(local)
      }
      continue
    }

    if (local.syncStatus === 'synced') {
      toDeleteLocalIds.push(local.id)
    } else {
      // User edited offline while another device hard-deleted it: preserve as new pending note
      const resurrectedLocal: Note = {
        ...local,
        serverVersion: null,
        serverUpdatedAt: null,
        syncStatus: 'pending',
      }
      toSaveLocally.push(resurrectedLocal)
      toPushRemote.push(resurrectedLocal)
    }
  }

  return {
    toSaveLocally,
    toDeleteLocalIds,
    toPushRemote,
    conflictCopies,
  }
}

export function formatPostgrestError(
  err: {
    code?: string
    message?: string
    details?: string
  },
  action?: string,
): string {
  const code = err.code || ''
  const message = err.message || ''
  const raw = `${code ? `[${code}] ` : ''}${message || '未知云端错误'}`

  if (
    code === 'PGRST205' ||
    code === '42P01' ||
    /could not find the table|relation .*notes.* does not exist/i.test(message)
  ) {
    return `云端尚未创建 notes 表（${raw}）：请到 Supabase SQL Editor 执行建表 SQL`
  }
  if (
    code === '42703' ||
    code === 'PGRST204' ||
    /folder.*schema cache|column .*folder.* does not exist/i.test(message)
  ) {
    return `云端 notes 表尚未添加 folder 分组列（${raw}）：请在 Supabase SQL Editor 执行 alter table public.notes add column if not exists folder text not null default ''; 后重试`
  }
  if (code === '42501' || /row-level security|permission denied/i.test(message)) {
    return `${action ? `${action}被拒绝` : '云端权限不足'}（${raw}）：请在 Supabase SQL Editor 执行最新的建表与授权 SQL（含 grant 授权）`
  }
  if (/jwt|invalid api key|unauthorized/i.test(message)) {
    return `登录凭证或 Key 无效（${raw}）：请检查配置或退出后重新登录`
  }
  return `${action ? `${action}失败：` : ''}${raw}`
}

export async function fetchAllRemoteNotes(
  supabase: SupabaseClient,
  userId: string,
  signal?: AbortSignal,
): Promise<{ rows: RemoteNoteRow[]; complete: boolean; errorMessage?: string; fault?: SyncFault }> {
  const allRows: RemoteNoteRow[] = []
  let offset = 0

  while (true) {
    try {
      signal?.throwIfAborted()
      const query = supabase
        .from('notes')
        .select('*')
        .eq('user_id', userId)
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1)
      const { data, error, status } = await (signal ? query.abortSignal(signal) : query)
      signal?.throwIfAborted()

      if (error) {
        if (error.code === 'PGRST103') {
          return { rows: allRows, complete: true }
        }
        return {
          rows: allRows,
          complete: false,
          fault: new SyncFault('拉取', { status, code: error.code, message: formatPostgrestError(error, '拉取云端笔记') }),
          errorMessage: formatPostgrestError(error, '拉取云端笔记'),
        }
      }

      const page = (data || []) as RemoteNoteRow[]
      allRows.push(...page)

      if (page.length < PAGE_SIZE) {
        return { rows: allRows, complete: true }
      }
      offset += PAGE_SIZE
    } catch (err) {
      signal?.throwIfAborted()
      const timeout = err && typeof err === 'object' && 'name' in err && err.name === 'TimeoutError'
      return {
        rows: allRows,
        fault: err instanceof SyncFault ? err : new SyncFault('拉取', {
          code: timeout ? 'TIMEOUT' : 'NETWORK',
          message: err instanceof Error ? err.message : '拉取云端笔记时网络异常',
        }),
        complete: false,
        errorMessage:
          err instanceof Error
            ? `网络请求失败：${err.message}`
            : '拉取云端笔记时网络异常',
      }
    }
  }
}

export interface FullSyncOutcome {
  syncedCount: number
  conflictCopiesCount: number
  blockedImageNoteIds: string[]
  updatedNoteContents: Map<string, string>
}

export class SyncCoordinator {
  private queue: Promise<unknown> = Promise.resolve()

  runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const runWithCrossTabLock = async (): Promise<T> => {
      if (
        typeof navigator !== 'undefined' &&
        navigator.locks &&
        typeof navigator.locks.request === 'function'
      ) {
        return navigator.locks.request('inkflow-cloud-sync', async () => task())
      }
      return task()
    }

    const next = this.queue.then(runWithCrossTabLock, runWithCrossTabLock)
    this.queue = next.catch(() => undefined)
    return next
  }

  private async migrateNoteImages(
    note: Note,
    supabase: SupabaseClient,
    userId: string,
    onNoteContentReplaced?: (committed: Note, fromUrl: string, toUrl: string) => void,
    signal?: AbortSignal,
  ): Promise<{ note: Note; blocked: boolean } | null> {
    const { localIds } = extractMarkdownImageRefs(note.content)
    if (localIds.length === 0) {
      return { note, blocked: false }
    }

    let changed = false
    let blocked = false

    for (const localId of localIds) {
      signal?.throwIfAborted()
      markSessionLocalImage(localId)
      const record = await getLocalImage(localId)
      if (!record) {
        // User typed literal `local-img://` or file doesn't exist locally: don't deadlock sync
        continue
      }

      try {
        await uploadLocalImageIdempotent(localId, userId, supabase)
        changed = true
      } catch (err) {
        if (err instanceof Error && classify(err) === 'network_transient')
          throw new SyncFault('图片上传', { message: err.message })
        blocked = true
      }
    }

    if (!changed) {
      return { note, blocked }
    }

    const replacements = new Map<string, string>()
    for (const localId of localIds) {
      signal?.throwIfAborted()
      const record = await getLocalImage(localId)
      if (record?.uploadedPath) replacements.set(localId, record.uploadedPath)
    }
    signal?.throwIfAborted()
    const [nextNote] = await updateExistingNotes([note], (live) => {
      let content = live.content
      for (const [id, path] of replacements) {
        content = replaceMarkdownImageRef(content, 'local-img://' + id, 'sb-img://' + path)
      }
      return { ...live, content, localRevision: live.localRevision + 1, syncStatus: 'pending' }
    }, 'skip')
    if (!nextNote) return null

    signal?.throwIfAborted()
    const migrated = Array.from(replacements)
      .filter(([, path]) => nextNote.content.includes('sb-img://' + path))
      .map(([id]) => id)
    for (const id of migrated) {
      onNoteContentReplaced?.(nextNote, 'local-img://' + id, 'sb-img://' + replacements.get(id))
    }
    await cleanupUnusedLocalImages(migrated, [nextNote]).catch(console.warn)
    return { note: nextNote, blocked }
  }

  async pushSingleNoteCAS(
    note: Note,
    supabase: SupabaseClient,
    userId: string,
    signal?: AbortSignal,
  ): Promise<{ status: 'pushed' | 'skipped' | 'conflict' | 'error'; updatedNote?: Note; error?: string }> {
    const pushedRevision = note.localRevision

    if (note.serverVersion === null) {
      const { data, error, status } = await supabase
        .from('notes')
        .insert({
          id: note.id,
          user_id: userId,
          title: note.title,
          content: note.content,
          folder: note.folder || '',
          tags: note.tags,
          is_pinned: note.isPinned,
          is_deleted: note.isDeleted,
          created_at: note.createdAt,
        })
        .select('id, version, updated_at')
        .single()

      if (error) {
        if (error.code === '23505') {
          return { status: 'conflict' }
        }
        throw new SyncFault('新增云端笔记', { status, code: error.code, message: formatPostgrestError(error, '新增云端笔记') })
      }

      signal?.throwIfAborted()
      const [next] = await updateExistingNotes(
        [note],
        (live) => applyPushSuccessToLiveNote(live, pushedRevision, Number(data.version), data.updated_at),
        'skip',
      )
      if (!next) return { status: 'skipped' }
      return { status: 'pushed', updatedNote: next }
    }

    const { data, error, status } = await supabase
      .from('notes')
      .update({
        title: note.title,
        content: note.content,
        folder: note.folder || '',
        tags: note.tags,
        is_pinned: note.isPinned,
        is_deleted: note.isDeleted,
      })
      .eq('id', note.id)
      .eq('user_id', userId)
      .eq('version', note.serverVersion)
      .select('id, version, updated_at')

    if (error) {
      throw new SyncFault('更新云端笔记', { status, code: error.code, message: formatPostgrestError(error, '更新云端笔记') })
    }

    if (!data || data.length === 0) {
      // Concurrent remote update or remote hard delete detected
      return { status: 'conflict' }
    }

    const row = data[0]
    signal?.throwIfAborted()
    const [next] = await updateExistingNotes(
      [note],
      (live) => applyPushSuccessToLiveNote(live, pushedRevision, Number(row.version), row.updated_at),
      'skip',
    )
    if (!next) return { status: 'skipped' }
    return { status: 'pushed', updatedNote: next }
  }

  async fullSync(params: {
    supabase: SupabaseClient
    userId: string
    onNoteContentReplaced?: (committed: Note, fromUrl: string, toUrl: string) => void
    signal?: AbortSignal
    onNotePushed?: (noteId: string, serverVersion: number, serverUpdatedAt: string) => void
  }): Promise<FullSyncOutcome> {
    const { supabase, userId, onNoteContentReplaced, onNotePushed } = params

    return this.runSerialized(async () => {
      params.signal?.throwIfAborted()
      // 1. Flush offline hard deletes BEFORE pulling remote rows
      const pendingDeletes = (await getPendingHardDeletes()).filter(
        (d) => d.ownerId === userId,
      )
      const deleted = await flushHardDeletes(supabase, userId, pendingDeletes, params.signal)
      const candidateImagePaths = deleted.flatMap(item => item.candidateImagePaths)

      params.signal?.throwIfAborted()
      // 2. Paginated full pull
      const {
        rows: remoteRows,
        complete: pullComplete,
        errorMessage: pullErrorMessage, fault,
      } = await fetchAllRemoteNotes(supabase, userId, params.signal)
      if (!pullComplete) {
        if (fault) throw fault
        throw new Error(
          pullErrorMessage || '拉取云端笔记未完整完成，已跳过裁剪以保护本地数据',
        )
      }

      params.signal?.throwIfAborted()
      // 3. Merge remote + local
      const localNotes = await getAllNotes()
      const merged = mergeNotes({
        localNotes,
        remoteRows,
        pendingHardDeleteIds: new Set(),
        pullComplete,
        userId,
      })

      const replaced = new Set([...merged.toDeleteLocalIds,...merged.toSaveLocally.map(n=>n.id)])
      for(const n of localNotes)if(n.ownerId===userId&&replaced.has(n.id))void snapshot(n,'before-conflict',userId)
      params.signal?.throwIfAborted()
      await commitSyncMerge(localNotes, merged.toSaveLocally, merged.toDeleteLocalIds)
      params.signal?.throwIfAborted()
      // 4. Push pending notes (migrating local-img:// first with failure guard)
      let syncedCount = 0
      const blockedImageNoteIds: string[] = []
      const updatedNoteContents = new Map<string, string>()

      for (const noteToPush of merged.toPushRemote) {
        params.signal?.throwIfAborted()
        const latestLocal = await getNote(noteToPush.id)
        if (!latestLocal) continue
        const migration = await this.migrateNoteImages(
          latestLocal,
          supabase,
          userId,
          onNoteContentReplaced,
          params.signal,
        )
        if (!migration) continue
        const { note: prepared, blocked } = migration
        if (prepared.content !== latestLocal.content) {
          updatedNoteContents.set(prepared.id, prepared.content)
        }

        if (blocked) {
          blockedImageNoteIds.push(prepared.id)
          continue
        }

        params.signal?.throwIfAborted()
        const pushRes = await this.pushSingleNoteCAS(prepared, supabase, userId, params.signal)
        params.signal?.throwIfAborted()
        if (pushRes.status === 'skipped') {
          updatedNoteContents.delete(prepared.id)
          continue
        }
        if (pushRes.status === 'pushed') {
          syncedCount += 1
          if (
            pushRes.updatedNote &&
            pushRes.updatedNote.serverVersion !== null &&
            pushRes.updatedNote.serverUpdatedAt !== null
          ) {
            onNotePushed?.(
              pushRes.updatedNote.id,
              pushRes.updatedNote.serverVersion,
              pushRes.updatedNote.serverUpdatedAt,
            )
          }
        } else if (pushRes.status === 'conflict') {
          // Re-fetch single note conflict cleanly on next cycle
          throw new Error('检测到云端有并发修改，请再次同步合并')
        } else if (pushRes.status === 'error') {
          throw new Error(pushRes.error || '同步推送失败')
        }
      }

      // 5. Post-merge orphan image cleanup across ALL surviving notes
      if (candidateImagePaths.length > 0) {
        const survivingNotes = await getAllNotes()
        const orphans = findOrphanImagePaths(candidateImagePaths, survivingNotes)
        await deleteCloudImagesBestEffort(orphans, supabase)
      }

      params.signal?.throwIfAborted()
      await setMeta('lastSyncedAt', new Date().toISOString())

      return {
        syncedCount,
        conflictCopiesCount: merged.conflictCopies.length,
        blockedImageNoteIds,
        updatedNoteContents,
      }
    })
  }
}

export async function purgeAccountLocalCache(ownerId: string): Promise<void> {
  await deleteNotesByOwner(ownerId)
  await clearPendingHardDeletesByOwner(ownerId)
  await clearImageCache()
}

export function subscribeToRemoteChanges(params: {
  supabase: SupabaseClient
  userId: string
  coordinator: SyncCoordinator
  onDataChanged: () => void
  onReconnect: () => void
}): () => void {
  const { supabase, userId, coordinator, onDataChanged, onReconnect } = params
  let wasSubscribedOnce = false
  let needsReconnectSync = false

  const channel: RealtimeChannel = supabase
    .channel(`notes-realtime-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'notes',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        void coordinator.runSerialized(async () => {
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as Partial<RemoteNoteRow> | null
            if (!oldRow?.id) return
            const local = await getNote(oldRow.id)
            if (local?.ownerId === userId && local.syncStatus === 'synced') {
              void snapshot(local,'before-conflict',userId)
              await commitSyncMerge([local], [], [oldRow.id])
              onDataChanged()
            }
            return
          }

          const remote = payload.new as RemoteNoteRow | null
          if (!remote?.id) return
          const local = await getNote(remote.id)

          if (local && local.ownerId !== userId) return
          if (shouldIgnoreRealtimeEvent(local, Number(remote.version))) {
            return
          }

          if(local?.ownerId===userId)void snapshot(local,'before-conflict',userId)
          if (!local || local.syncStatus !== 'pending') {
            await commitSyncMerge(local ? [local] : [], [{
              ...remoteRowToNote(remote),
              localRevision: (local?.localRevision ?? 0) + 1,
            }], [])
            onDataChanged()
          } else {
            // Concurrent edit while local is pending: run safe merge on caller
            onReconnect()
          }
        })
      },
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        if (wasSubscribedOnce && needsReconnectSync) {
          needsReconnectSync = false
          onReconnect()
        }
        wasSubscribedOnce = true
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        needsReconnectSync = true
      }
    })

  return () => {
    void supabase.removeChannel(channel)
  }
}
