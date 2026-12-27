import { describe, expect, it } from 'vitest'
import { findOrphanImagePaths } from '../lib/images'
import {
  applyPushSuccessToLiveNote,
  claimSeedOwnership,
  evaluateAccountSwitch,
  mergeNotes,
  mergeReloadedNotesWithDirty,
  remoteRowToNote,
  shouldIgnoreRealtimeEvent,
} from '../lib/sync'
import type { Note, PendingHardDelete, RemoteNoteRow } from '../types/note'

function makeLocalNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note-1',
    title: '测试标题',
    content: '正文内容',
    folder: '',
    tags: [],
    isPinned: false,
    isDeleted: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    localRevision: 1,
    serverVersion: 1,
    serverUpdatedAt: '2026-12-01T00:00:00.000Z',
    ownerId: 'user-a',
    isSeed: false,
    syncStatus: 'synced',
    lastSyncedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeRemoteRow(overrides: Partial<RemoteNoteRow> = {}): RemoteNoteRow {
  return {
    id: 'note-1',
    user_id: 'user-a',
    title: '测试标题',
    content: '正文内容',
    folder: '',
    tags: [],
    is_pinned: false,
    is_deleted: false,
    version: 1,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('sync merge, concurrency control, and account isolation', () => {
  it('pulls new remote notes and updates synced local notes when remote version advances', () => {
    const local = makeLocalNote({ id: 'note-1', serverVersion: 1, syncStatus: 'synced' })
    const remote1 = makeRemoteRow({ id: 'note-1', version: 2, content: '云端更新' })
    const remote2 = makeRemoteRow({ id: 'note-2', version: 1, title: '新笔记' })

    const res = mergeNotes({
      localNotes: [local],
      remoteRows: [remote1, remote2],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })

    expect(res.conflictCopies).toHaveLength(0)
    expect(res.toPushRemote).toHaveLength(0)
    expect(res.toSaveLocally.map((n) => n.id)).toEqual(['note-1', 'note-2'])
    expect(res.toSaveLocally[0].content).toBe('云端更新')
    expect(res.toSaveLocally[0].serverVersion).toBe(2)
  })

  it('fast-forwards pending local note when remote version matches serverVersion', () => {
    const local = makeLocalNote({
      serverVersion: 3,
      syncStatus: 'pending',
      content: '本地新编辑',
    })
    const remote = makeRemoteRow({ version: 3, content: '旧版本' })

    const res = mergeNotes({
      localNotes: [local],
      remoteRows: [remote],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })

    expect(res.conflictCopies).toHaveLength(0)
    expect(res.toPushRemote).toHaveLength(1)
    expect(res.toPushRemote[0].content).toBe('本地新编辑')
  })

  it('merges metadata-only concurrent changes cleanly without conflict copies or CAS loops', () => {
    const local = makeLocalNote({
      serverVersion: 1,
      syncStatus: 'pending',
      isPinned: true,
      updatedAt: '2026-12-01T02:00:00.000Z',
    })
    const remote = makeRemoteRow({
      version: 2,
      is_pinned: false,
      is_deleted: false,
      updated_at: '2026-12-01T01:00:00.000Z',
    })

    const res = mergeNotes({
      localNotes: [local],
      remoteRows: [remote],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })

    expect(res.conflictCopies).toHaveLength(0)
    expect(res.toSaveLocally[0].serverVersion).toBe(2)
    expect(res.toSaveLocally[0].isPinned).toBe(true)
    expect(res.toSaveLocally[0].syncStatus).toBe('pending')
    expect(res.toPushRemote).toHaveLength(1)
  })

  it('creates a non-destructive conflict copy when both local and remote edited text concurrently', () => {
    const local = makeLocalNote({
      title: '灵感笔记',
      content: '电脑离线修改',
      serverVersion: 1,
      syncStatus: 'pending',
    })
    const remote = makeRemoteRow({
      title: '灵感笔记',
      content: '手机修改版本',
      version: 2,
    })

    const res = mergeNotes({
      localNotes: [local],
      remoteRows: [remote],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })

    expect(res.conflictCopies).toHaveLength(1)
    expect(res.conflictCopies[0].title).toBe('灵感笔记 (冲突副本)')
    expect(res.conflictCopies[0].content).toBe('电脑离线修改')
    expect(res.conflictCopies[0].serverVersion).toBeNull()
    expect(res.toPushRemote).toHaveLength(1)

    const updatedMain = res.toSaveLocally.find((n) => n.id === 'note-1')
    expect(updatedMain?.content).toBe('手机修改版本')
    expect(updatedMain?.syncStatus).toBe('synced')
  })

  it('never prunes missing local notes if pullComplete is false, and prunes synced ones when true', () => {
    const syncedMissing = makeLocalNote({ id: 'gone-synced', serverVersion: 4, syncStatus: 'synced' })
    const pendingMissing = makeLocalNote({
      id: 'gone-pending',
      serverVersion: 4,
      syncStatus: 'pending',
      content: '离线编辑过',
    })

    const incompleteRes = mergeNotes({
      localNotes: [syncedMissing, pendingMissing],
      remoteRows: [],
      pendingHardDeleteIds: new Set(),
      pullComplete: false,
      userId: 'user-a',
    })
    expect(incompleteRes.toDeleteLocalIds).toEqual([])

    const completeRes = mergeNotes({
      localNotes: [syncedMissing, pendingMissing],
      remoteRows: [],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })
    expect(completeRes.toDeleteLocalIds).toEqual(['gone-synced'])
    expect(completeRes.toPushRemote.map((n) => n.id)).toEqual(['gone-pending'])
    expect(completeRes.toPushRemote[0].serverVersion).toBeNull()
  })

  it('protects live typing from being clobbered or falsely marked synced after in-flight push', () => {
    const liveNote = makeLocalNote({
      content: '推送后又继续打的字',
      localRevision: 5,
      serverVersion: 2,
      syncStatus: 'pending',
    })

    const afterPush = applyPushSuccessToLiveNote(
      liveNote,
      4, // pushed earlier revision
      3,
      '2026-12-01T03:00:00.000Z',
    )

    expect(afterPush.content).toBe('推送后又继续打的字')
    expect(afterPush.serverVersion).toBe(3)
    expect(afterPush.syncStatus).toBe('pending')

    const cleanPush = applyPushSuccessToLiveNote(
      liveNote,
      5,
      3,
      '2026-12-01T03:00:00.000Z',
    )
    expect(cleanPush.syncStatus).toBe('synced')
  })

  it('ignores Realtime self-echo events with version <= local serverVersion', () => {
    const local = makeLocalNote({ serverVersion: 5 })
    expect(shouldIgnoreRealtimeEvent(local, 5)).toBe(true)
    expect(shouldIgnoreRealtimeEvent(local, 4)).toBe(true)
    expect(shouldIgnoreRealtimeEvent(local, 6)).toBe(false)
  })

  it('blocks account switch when previous owner has pending data, and adopts only anonymous non-seed notes', () => {
    const oldPending = makeLocalNote({ id: 'n1', ownerId: 'user-a', syncStatus: 'pending' })
    const oldSynced = makeLocalNote({ id: 'n2', ownerId: 'user-a', syncStatus: 'synced' })
    const anonNote = makeLocalNote({
      id: 'n3',
      ownerId: null,
      isSeed: false,
      serverVersion: null,
    })
    const seedNote = makeLocalNote({
      id: 'n4',
      ownerId: null,
      isSeed: true,
      serverVersion: null,
    })
    const pendingDel: PendingHardDelete = {
      id: 'd1',
      ownerId: 'user-a',
      deletedAt: '2026-12-01T00:00:00.000Z',
      candidateImagePaths: [],
    }

    const blocked = evaluateAccountSwitch('user-a', 'user-b', [oldPending, anonNote], [])
    expect(blocked.conflict).not.toBeNull()
    expect(blocked.conflict?.pendingNotesCount).toBe(1)

    const blockedByDelete = evaluateAccountSwitch('user-a', 'user-b', [oldSynced], [pendingDel])
    expect(blockedByDelete.conflict?.pendingDeletesCount).toBe(1)

    const cleanSwitch = evaluateAccountSwitch(
      'user-a',
      'user-b',
      [oldSynced, anonNote, seedNote],
      [],
    )
    expect(cleanSwitch.conflict).toBeNull()
    expect(cleanSwitch.previousOwnerToPurge).toBe('user-a')
    expect(cleanSwitch.anonymousNotesToAdopt.map((n) => n.id)).toEqual(['n3'])
    expect(cleanSwitch.untouchedSeedIdsToDrop).toEqual(['n4'])
  })

  it('only marks cloud images as orphans when zero surviving notes reference them', () => {
    const surviving = [
      makeLocalNote({
        id: 'conflict-copy',
        content: '![keep](sb-img://user-a/shared.png)',
      }),
    ]
    const orphans = findOrphanImagePaths(
      ['user-a/shared.png', 'user-a/only-deleted.png'],
      surviving,
    )
    expect(orphans).toEqual(['user-a/only-deleted.png'])
  })

  it('merges folder changes cleanly without conflict copy and preserves folder on conflict copies', () => {
    const localMeta = makeLocalNote({
      folder: '剧本',
      serverVersion: 1,
      syncStatus: 'pending',
      updatedAt: '2026-12-01T02:00:00.000Z',
    })
    const remoteMeta = makeRemoteRow({
      folder: '日记',
      version: 2,
      updated_at: '2026-12-01T01:00:00.000Z',
    })

    const metaRes = mergeNotes({
      localNotes: [localMeta],
      remoteRows: [remoteMeta],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })
    expect(metaRes.conflictCopies).toHaveLength(0)
    expect(metaRes.toSaveLocally[0].folder).toBe('剧本')
    expect(metaRes.toPushRemote).toHaveLength(1)

    const localText = makeLocalNote({
      folder: '剧本',
      content: '本地修改',
      serverVersion: 1,
      syncStatus: 'pending',
    })
    const remoteText = makeRemoteRow({
      folder: '剧本',
      content: '云端修改',
      version: 2,
    })

    const conflictRes = mergeNotes({
      localNotes: [localText],
      remoteRows: [remoteText],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })
    expect(conflictRes.conflictCopies).toHaveLength(1)
    expect(conflictRes.conflictCopies[0].folder).toBe('剧本')
  })

  it('uses remote row.tags directly without extracting #tags from content', () => {
    const remote = makeRemoteRow({
      content: '正文里提到 #不是标签',
      tags: ['工作', ' #重点 '],
    })
    const local = remoteRowToNote(remote)
    expect(local.tags).toEqual(['工作', '重点'])
  })

  it('merges tag-only changes cleanly and preserves manual tags on conflict copies', () => {
    const localMeta = makeLocalNote({
      tags: ['本地标签'],
      serverVersion: 1,
      syncStatus: 'pending',
      updatedAt: '2026-12-01T02:00:00.000Z',
    })
    const remoteMeta = makeRemoteRow({
      tags: ['云端标签'],
      version: 2,
      updated_at: '2026-12-01T01:00:00.000Z',
    })

    const metaRes = mergeNotes({
      localNotes: [localMeta],
      remoteRows: [remoteMeta],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })
    expect(metaRes.conflictCopies).toHaveLength(0)
    expect(metaRes.toSaveLocally[0].tags).toEqual(['本地标签'])
    expect(metaRes.toPushRemote).toHaveLength(1)

    const localText = makeLocalNote({
      tags: ['手工标签'],
      content: '本地修改正文（不含井号标签）',
      serverVersion: 1,
      syncStatus: 'pending',
    })
    const remoteText = makeRemoteRow({
      tags: ['手工标签'],
      content: '云端修改正文',
      version: 2,
    })

    const conflictRes = mergeNotes({
      localNotes: [localText],
      remoteRows: [remoteText],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })
    expect(conflictRes.conflictCopies).toHaveLength(1)
    expect(conflictRes.conflictCopies[0].tags).toEqual(['手工标签'])
  })

  it('preserves unsaved dirty notes over stale DB snapshots on reload', () => {
    const staleFromDb = makeLocalNote({ id: 'note-1', content: '', localRevision: 1 })
    const untouchedFromDb = makeLocalNote({ id: 'note-2', content: '已有内容' })
    const dirty = makeLocalNote({
      id: 'note-1',
      content: '刚刚打的字',
      localRevision: 2,
      syncStatus: 'pending',
    })

    const merged = mergeReloadedNotesWithDirty(
      [staleFromDb, untouchedFromDb],
      new Map([['note-1', dirty]]),
    )
    const byId = new Map(merged.map((n) => [n.id, n]))
    expect(byId.get('note-1')?.content).toBe('刚刚打的字')
    expect(byId.get('note-2')?.content).toBe('已有内容')
  })

  it('preserves restored sample notes on same-account reload and drops them on first login or account switch', () => {
    const restoredSeed = makeLocalNote({
      id: 'seed-1',
      ownerId: null,
      isSeed: true,
      serverVersion: null,
      syncStatus: 'pending',
    })

    const sameReload = evaluateAccountSwitch('user-a', 'user-a', [restoredSeed], [])
    expect(sameReload.untouchedSeedIdsToDrop).toEqual([])

    const firstLogin = evaluateAccountSwitch(null, 'user-a', [restoredSeed], [])
    expect(firstLogin.untouchedSeedIdsToDrop).toEqual(['seed-1'])

    const switched = evaluateAccountSwitch('user-a', 'user-b', [restoredSeed], [])
    expect(switched.untouchedSeedIdsToDrop).toEqual(['seed-1'])
  })

  it('claims ownership when editing a restored seed note while signed in so it syncs in the same session', () => {
    const seed = makeLocalNote({
      id: 'seed-edited',
      ownerId: null,
      isSeed: true,
      serverVersion: null,
      syncStatus: 'pending',
    })
    const edited = claimSeedOwnership(
      seed,
      { ...seed, content: '用户已修改', isSeed: false },
      'user-a',
    )
    expect(edited.isSeed).toBe(false)
    expect(edited.ownerId).toBe('user-a')

    const localEdit = claimSeedOwnership(seed, { ...seed, content: '本地改', isSeed: false }, null)
    expect(localEdit.ownerId).toBeNull()

    const merged = mergeNotes({
      localNotes: [edited],
      remoteRows: [],
      pendingHardDeleteIds: new Set(),
      pullComplete: true,
      userId: 'user-a',
    })
    expect(merged.toPushRemote.map((n) => n.id)).toEqual(['seed-edited'])
  })
})
