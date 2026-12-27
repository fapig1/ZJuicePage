// @vitest-environment node
vi.mock('../lib/markdown', () => ({}))
import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { commitPlan, folderPlan, undoPlan } from '../lib/folderImport'
import { getDb } from '../lib/db'
const yaml = '---\ncover: ![[图.png]]\ntags: [test]\n---\n'
const source =
  yaml +
  '![a](../img/%E5%9B%BE.png)\n![[图.png|480]]\n![[sub/pic.png]]\n![[same.png]]\n![[missing.gif]]\n![[math]]\n`![[图.png]]`'
const files = new Map([
  ['a/test.markdown', new File([source], 'test.markdown')],
  ...['img/图.png', 'a/sub/pic.png', 'x/same.png', 'y/same.png'].map((p): [string, File] => [
    p,
    new File(['png'], p, { type: 'image/png' }),
  ]),
] as [string, File][])
it('preserves YAML, code, unknown syntax and ambiguous wiki embeds', async () => {
  const p = await folderPlan(files, null, '迁移')
  expect(p.images).toHaveLength(2)
  expect(p.notes[0].folder).toBe('迁移/a')
  expect(p.notes[0].content).toBe(
    yaml +
      '![a](local-img://' +
      p.images[0].id +
      ')\n![图.png|480](local-img://' +
      p.images[0].id +
      ')\n![pic.png](local-img://' +
      p.images[1].id +
      ')\n![[same.png]]\n![[missing.gif]]\n![[math]]\n`![[图.png]]`',
  )
  expect(p.warnings.join()).toMatch(/歧义.*缺少图片/)
})
it('cleans notes and images atomically', async () => {
  const plan = await folderPlan(files, null),
    batch = await commitPlan(plan)
  const db = await getDb()
  expect(await db.count('local_images')).toBe(2)
  await undoPlan(batch)
  expect(await db.count('notes')).toBe(0)
  expect(await db.count('local_images')).toBe(0)
})
it('rolls back on duplicate keys or abort', async () => {
  const plan = await folderPlan(files, null)
  await expect(commitPlan(plan, AbortSignal.abort())).rejects.toThrow()
  plan.images.push(plan.images[0])
  await expect(commitPlan(plan)).rejects.toThrow()
  const db = await getDb()
  expect(await db.count('notes')).toBe(0)
  expect(await db.count('local_images')).toBe(0)
})
it('leaves SVG references alone', async () => {
  const p = await folderPlan(
    new Map([
      ['a.md', new File(['![a](x.svg)'], 'a.md')],
      ['x.svg', new File(['<svg/>'], 'x.svg')],
    ]),
    null,
  )
  expect(p.images).toHaveLength(0)
  expect(p.warnings.join()).toContain('SVG')
})
