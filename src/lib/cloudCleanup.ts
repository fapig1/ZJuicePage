import type { SupabaseClient } from '@supabase/supabase-js'
import { collectionId } from './collection'
import { getAllNotes } from './db'

export const DEFAULT_CLOUD_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000
type Client = SupabaseClient
type Image = { path: string; bytes: number; id: string }
type Bucket = 'note-images' | 'shared-images'

export async function migrateCollectionShareSources(
  client: Client, owner: string, pairs: Array<{ from: string; to: string }>,
) {
  async function active(source: string) {
    const { data, error } = await client.from('shared_notes').select('id')
      .eq('owner_id', owner).eq('source_note_id', source).eq('is_active', true)
      .order('updated_at', { ascending: false })
    if (error || !data) throw error ?? Error('无法读取分享')
    return data
  }
  for (const { from, to } of pairs) {
    try {
      const previous = await collectionId(from)
      const next = await collectionId(to)
      if (previous === next) continue
      const rows = await active(previous)
      if (!rows.length) continue
      if ((await active(next)).length) {
        console.warn('目标目录已有分享，跳过迁移', from, to)
        continue
      }
      const { error } = await client.from('shared_notes').update({ source_note_id: next })
        .eq('owner_id', owner).eq('source_note_id', previous).eq('is_active', true)
      if (error) throw error
    } catch (error) {
      console.warn('合卷分享迁移失败', from, error)
    }
  }
}

async function* pages(client: Client, owner: string, table: 'notes' | 'shared_notes') {
  const notes = table === 'notes'
  const columns: string = notes ? 'content' : 'id,content,is_active,shared_image_paths'
  for (let start = 0; ; start += 500) {
    const { data, error } = await client.from(table)
      .select(columns)
      .eq(notes ? 'user_id' : 'owner_id', owner).order('id').range(start, start + 499)
      .returns<Array<{ content: string; id: string; is_active: boolean; shared_image_paths: string[] }>>()
    if (error || !data) throw error ?? Error('无法读取云端记录')
    yield* data
    if (data.length < 500) return
  }
}

async function listOrphans(client: Client, bucket: Bucket, owner: string, refs: Set<string>, now: number) {
  const images: Image[] = []
  async function walk(prefix: string) {
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await client.storage.from(bucket).list(prefix, {
        limit: 100, offset, sortBy: { column: 'name', order: 'asc' },
      })
      if (error || !data) throw error ?? Error('无法列举云端图片')
      for (const item of data) {
        const path = prefix + '/' + item.name
        if (item.id === null || !item.metadata) {
          await walk(path)
          continue
        }
        const created = Date.parse(item.created_at ?? item.updated_at ?? '')
        if (!refs.has(path) && now - created >= DEFAULT_CLOUD_ORPHAN_GRACE_MS) {
          images.push({ path, bytes: Number(item.metadata.size) || 0, id: item.id })
        }
      }
      if (data.length < 100) return
    }
  }
  await walk(owner)
  return images
}

export async function scanCloudRedundancy(client: Client, owner: string) {
  const now = Date.now()
  const notes = new Set<string>(), shared = new Set<string>()
  const inactive: string[] = []
  function protect(content: string) {
    const text = content.replace(/\\\//g, '/')
    for (const match of text.matchAll(/sb-img:\/\/([^\s"'<>\\)\]}#,?]+)/g)) notes.add(match[1])
    for (const match of text.matchAll(/shared-images\/([^\s"'<>\\)\]}#,?]+)/g)) {
      shared.add(match[1])
      try { shared.add(decodeURIComponent(match[1])) } catch { /* Keep the raw path. */ }
    }
  }
  for await (const row of pages(client, owner, 'notes')) protect(row.content)
  for await (const row of pages(client, owner, 'shared_notes')) {
    if (row.is_active === false) inactive.push(row.id)
    else {
      for (const path of row.shared_image_paths ?? []) shared.add(path)
      protect(row.content)
    }
  }
  for (const note of await getAllNotes()) protect(note.content)
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith('inkflow_recovery_drafts') || key?.startsWith('folio:unsaved:')) {
      const raw = localStorage.getItem(key) ?? ''
      let text = raw
      try { text = JSON.stringify(JSON.parse(raw)) } catch { /* Recover partial drafts too. */ }
      protect(text)
    }
  }
  const noteImages = await listOrphans(client, 'note-images', owner, notes, now)
  const sharedImages = await listOrphans(client, 'shared-images', owner, shared, now)
  return { owner, noteImages, sharedImages, inactive,
    bytes: [...noteImages, ...sharedImages].reduce((sum, item) => sum + item.bytes, 0) }
}

export type CloudScan = Awaited<ReturnType<typeof scanCloudRedundancy>>

export async function cleanupCloudRedundancy(client: Client, owner: string, scan: CloudScan) {
  if (owner !== scan.owner) throw Error('账号已变更')
  // Revalidate references and object identities after the confirmation delay.
  const live = await scanCloudRedundancy(client, owner)
  let failedCount = 0, removedBytes = 0, removedInactiveShares = 0
  async function remove(bucket: Bucket, candidates: Image[], current: Image[]) {
    const ids = new Map(current.map(item => [item.path, item.id]))
    const safe = candidates.filter(item => ids.get(item.path) === item.id)
    let count = 0
    for (let i = 0; i < safe.length; i += 50) {
      const batch = safe.slice(i, i + 50)
      try {
        const { data, error } = await client.storage.from(bucket).remove(batch.map(item => item.path))
        if (error || !data) throw error
        const deleted = new Set(data.map(item => item.name))
        for (const item of batch) {
          if (deleted.has(item.path)) {
            count++
            removedBytes += item.bytes
          } else failedCount++
        }
      } catch { failedCount += batch.length }
    }
    return count
  }
  for (let i = 0; i < scan.inactive.length; i += 50) {
    const ids = scan.inactive.slice(i, i + 50)
    try {
      const { data, error } = await client.from('shared_notes').delete().eq('owner_id', owner)
        .eq('is_active', false).in('id', ids).select('id')
      if (error || !data) throw error
      removedInactiveShares += data.length
    } catch { failedCount += ids.length }
  }
  const removedNoteImages = await remove('note-images', scan.noteImages, live.noteImages)
  const removedSharedImages = await remove('shared-images', scan.sharedImages, live.sharedImages)
  return { removedNoteImages, removedSharedImages, removedBytes, removedInactiveShares, failedCount }
}
