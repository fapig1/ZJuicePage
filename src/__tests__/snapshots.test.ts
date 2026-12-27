// @vitest-environment node
vi.mock('../lib/markdown', () => ({}))
import 'fake-indexeddb/auto'
import { it, expect, vi } from 'vitest'
import { snapshot, historyFor, restoredNote } from '../lib/snapshots'
import { fresh } from '../lib/folderImport'
import { getDb } from '../lib/db'
it('deduplicates title and body only within a note and account', async () => {
  const n = fresh(null)
  expect(await snapshot(n, 'manual')).toBe(true)
  expect(await snapshot({ ...n, tags: ['X'] }, 'manual')).toBe('duplicate')
  expect(await snapshot({ ...n, title: '新' }, 'auto')).toBe('recent')
  await snapshot({ ...n, title: '新' }, 'manual', 'cloud')
  expect((await historyFor('local', n.id)).map((v) => v.title)).toEqual([''])
  expect((await historyFor('cloud', n.id))[0].title).toBe('新')
})
it('retains the newest 30 even under concurrent writes', async () => {
  const n = fresh('many')
  await Promise.all(
    Array.from({ length: 32 }, (_, i) => snapshot({ ...n, title: String(i) }, 'before-batch')),
  )
  const rows = await historyFor('many', n.id)
  expect(rows).toHaveLength(30)
  expect(new Set(rows.map((v) => v.createdAt)).size).toBe(30)
})
it('purges oldest across notes by UTF-8 bytes', async () => {
  const a = fresh('limit'),
    b = fresh('limit'),
    content = '叶'.repeat(2700000)
  for (const n of [a, b]) await snapshot({ ...n, content }, 'manual')
  expect(await historyFor('limit', a.id)).toHaveLength(0)
  expect(await historyFor('limit', b.id)).toHaveLength(1)
})
it('degrades safely under quota pressure while main store works', async () => {
  const n = fresh(null)
  const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(() => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
  expect(await snapshot(n, 'manual')).toBe(false)
  spy.mockRestore()
  const db = await getDb()
  await db.put('notes', n)
  expect(await db.get('notes', n.id)).toEqual(n)
})
it('creates independent copy and preserves a pre-restore revision', async () => {
  const n = { ...fresh(null), title: '第一稿', content: '旧' }
  await snapshot(n, 'manual')
  const [old] = await historyFor('local', n.id)
  const draft = { ...n, content: '当前' }
  const copy = restoredNote(draft, old, true)
  expect(copy.id).not.toBe(n.id)
  expect(copy.title).toContain('快照')
  await snapshot(draft, 'before-restore')
  expect(restoredNote(draft, old, false)).toMatchObject({
    id: n.id,
    content: '旧',
    localRevision: 2,
  })
  expect((await historyFor('local', n.id))[0]).toMatchObject({
    reason: 'before-restore',
    content: '当前',
  })
})
