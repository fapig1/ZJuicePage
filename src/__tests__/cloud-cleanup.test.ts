import './shareWebApis.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { collectionId } from '../lib/collection'
import { revokeCloudShare } from '../lib/share'
import { cleanupCloudRedundancy, migrateCollectionShareSources, scanCloudRedundancy } from '../lib/cloudCleanup'

vi.mock('../lib/db', () => ({ getAllNotes: async () => [{ content: 'sb-img://u/local' }] }))
afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

function fixture(fail = '') {
  const events: string[] = []
  const rows = new Map<string, { id: string; share_token: string; source_note_id: string }>()
  const notes = [...Array(500).fill({ content: '' }), { content: 'sb-img://u/trash', is_deleted: true }]
  const shares = [...Array(500).fill({ content: '', is_active: true }), {
    content: '![x](https://example.org/storage/v1/object/public/shared-images/u/t/body)',
    shared_image_paths: ['u/t/list'], is_active: true,
  }, { id: 'old', is_active: false }]
  const old = (name: string) => ({ name, id: name, metadata: { size: 7 }, created_at: '2020-01-01' })
  const files = [
    ...['local', 'draft', 'trash', 'orphan'].map(old),
    { ...old('recent'), created_at: new Date().toISOString() },
    { ...old('missing'), created_at: null }, { ...old('bad'), created_at: '?' },
  ]
  const nested = [...Array.from({ length: 101 }, (_, i) => old(String(i))), old('list'), old('body')]
  const remove = vi.fn(async (paths: string[]) => {
    events.push('remove')
    return { data: paths.map(name => ({ name })) }
  })
  const client = {
    from(table: string) {
      const filters = new Map<string, string>()
      let deleting = false
      let update: { source_note_id: string } | undefined
      const query = {
        eq(key: string, value: string) { filters.set(key, value); return query },
        in(key: string, values: string[]) { expect([key, values]).toEqual(['id', ['old']]); return query },
        order: () => query, select: () => query,
        delete() { deleting = true; return query },
        update(value: { source_note_id: string }) { update = value; return query },
        range(start: number, end: number) {
          const data = (table === 'notes' ? notes : shares).slice(start, end + 1)
          return { returns: () => start && fail === table ? { error: Error(table) } : { data } }
        },
        single() {
          expect(deleting).toBe(true)
          events.push('delete')
          return fail ? { error: Error('failed') } : { data: { shared_image_paths: ['u/latest'] } }
        },
        then(resolve: (value: unknown) => void) {
          const matches = [...rows.values()].filter(row => row.source_note_id === filters.get('source_note_id'))
          if (!deleting && !update) return resolve({ data: matches })
          if (update) for (const row of matches) Object.assign(row, update)
          if (deleting) expect(filters.get('is_active')).toBe(false)
          resolve({ data: [{ id: 'old' }] })
        },
      }
      return query
    },
    storage: { from: (bucket: string) => ({
      remove,
      list(prefix: string, { offset, limit }: { offset: number; limit: number }) {
        if (fail === bucket && (prefix === 'u/t' ? offset : bucket === 'note-images')) return { error: Error(bucket) }
        const entries = bucket === 'note-images' ? files : prefix === 'u' ? [{ id: null, name: 't' }] : nested
        return { data: entries.slice(offset, offset + limit) }
      },
    }) },
  } as unknown as SupabaseClient
  return { client, events, remove, rows, notes }
}

it('deletes before removing the latest snapshot and preserves images on failure', async () => {
  const share = { id: 's', sharedImagePaths: ['u/stale'] } as Parameters<typeof revokeCloudShare>[2]
  const ok = fixture()
  await revokeCloudShare(ok.client, 'u', share)
  expect(ok.events).toEqual(['delete', 'remove'])
  expect(ok.remove).toHaveBeenCalledWith(['u/latest'])
  const bad = fixture('delete')
  await expect(revokeCloudShare(bad.client, 'u', share)).rejects.toThrow()
  expect(bad.remove).not.toHaveBeenCalled()
})

it('moves parent and child without changing tokens or overwriting a destination', async () => {
  const { client, rows } = fixture()
  const pairs = ['', '/子章', '/冲突'].map(s => ({ from: '学习/旧名' + s, to: '新名' + s }))
  for (const path of [...pairs.map(p => p.from), pairs[2].to]) {
    const id = await collectionId(path)
    rows.set(id, { id, share_token: path, source_note_id: id })
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await migrateCollectionShareSources(client, 'u', pairs)
  for (const pair of pairs) {
    expect(rows.get(await collectionId(pair.from))).toMatchObject({
      share_token: pair.from, source_note_id: await collectionId(pair === pairs[2] ? pair.from : pair.to),
    })
  }
  expect(rows.get(await collectionId(pairs[2].to))?.share_token).toBe(pairs[2].to)
})

it.each(['notes', 'shared_notes', 'note-images', 'shared-images'])('fails closed on %s errors', async fail => {
  const { client, remove } = fixture(fail)
  await expect(scanCloudRedundancy(client, 'u')).rejects.toThrow(fail)
  expect(remove).not.toHaveBeenCalled()
})

it('protects late pages, trash, drafts, local edits, active shares and uncertain ages', async () => {
  localStorage.setItem('folio:unsaved:x', 'sb-img://u/draft')
  const { client, remove } = fixture()
  const scan = await scanCloudRedundancy(client, 'u')
  expect(scan.noteImages.map(x => x.path)).toEqual(['u/orphan'])
  expect(scan.sharedImages.map(x => x.path)).toEqual(Array.from({ length: 101 }, (_, i) => 'u/t/' + i))
  expect(remove).not.toHaveBeenCalled()
  expect(await cleanupCloudRedundancy(client, 'u', scan)).toEqual({
    removedNoteImages: 1, removedSharedImages: 101, removedBytes: 714, removedInactiveShares: 1, failedCount: 0,
  })
  expect(remove.mock.calls.map(([paths]) => paths.length)).toEqual([1, 50, 50, 1])
})

it('rechecks new references before deleting', async () => {
  const { client, notes } = fixture()
  const scan = await scanCloudRedundancy(client, 'u')
  notes.push({ content: 'sb-img://u/orphan sb-img://u/draft' })
  expect((await cleanupCloudRedundancy(client, 'u', scan)).removedNoteImages).toBe(0)
})

it('migrates all active rows sharing the same old source', async () => {
  const { client, rows } = fixture()
  const source = await collectionId('旧')
  for (const id of ['a', 'b']) rows.set(id, { id, share_token: id, source_note_id: source })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await migrateCollectionShareSources(client, 'u', [{ from: '旧', to: '新' }])
  expect(warn).not.toHaveBeenCalled()
  const target = await collectionId('新')
  expect([...rows.values()].map(row => row.source_note_id)).toEqual([target, target])
})

it('keeps scanning after malformed percent escapes', async () => {
  const { client, notes } = fixture()
  notes.push({ content: 'shared-images/100% shared-images/%ZZ shared-images/u/t/%62ody sb-img://u/orphan' })
  const scan = await scanCloudRedundancy(client, 'u')
  expect(scan.noteImages.map(item => item.path)).not.toContain('u/orphan')
})
