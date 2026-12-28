import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi, beforeEach } from 'vitest'
import { manageSamples, seedInitialNotesIfNeeded, getDb, putNote } from '../lib/db'
import { sampleNote } from '../lib/onboardingSamples'
import { ShortcutHelpModal } from '../components/ShortcutHelpModal'
import { Library } from '../components/Library'
import { loadLibrary } from '../lib/libraryMeta'
beforeEach(async () => {
  const db = await getDb()
  await db.clear('notes')
  await db.clear('meta')
})
it('欢迎页用蓝色问号与橘色星形区分折叠答案和便笺，词解保留空摘要', () => {
  const { content } = sampleNote(0)
  expect(content).toContain('data-color="blue" data-shape="question" data-mode="answer"')
  expect(content).toContain('data-color="orange" data-shape="star" data-mode="note"')
  expect(content).toContain('data-mode="gloss" data-id="guide-gloss" data-body="">双向实时词典')
})
it('首次空库、并发启动、清空后不再灌入', async () => {
  await Promise.all([seedInitialNotesIfNeeded(), seedInitialNotesIfNeeded()])
  const all = await seedInitialNotesIfNeeded()
  expect(all.map((n) => n.folder).sort()).toEqual(['指南', '指南', '指南', '词典/指南'])
  expect((await manageSamples('clear')).changed).toBe(4)
  expect(await seedInitialNotesIfNeeded()).toHaveLength(0)
})
it('已有笔记不灌入，清空重建保护同内容自建稿和改动稿', async () => {
  const custom = { ...sampleNote(1), title: '自写', isSeed: false }
  await putNote(custom)
  expect(await seedInitialNotesIfNeeded()).toEqual([custom])
  const { all } = await manageSamples('restore')
  const edit = { ...all.find((n) => n.isPinned)!, content: '我的内容' }
  await putNote(edit)
  const copy = { ...sampleNote(1), isSeed: false }
  await putNote(copy)
  expect(await manageSamples('clear')).toMatchObject({ changed: 3, kept: 1 })
  const restored = await manageSamples('restore')
  expect(restored.changed).toBe(2)
  expect(restored.all).toEqual(expect.arrayContaining([custom, copy, edit]))
})
it('快捷键切换至六张功能卡并打开云同步，空词典在有内容后隐藏', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const el = document.createElement('div'),
    root = createRoot(el),
    close = vi.fn(),
    cloud = vi.fn()
  await act(() =>
    root.render(
      <ShortcutHelpModal close={close} cloud={cloud} samples={vi.fn()} hasSamples={false} />,
    ),
  )
  expect(el.textContent).toContain('块级写作与排版')
  const click = (t: string) =>
    act(() =>
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent === t)!
        .click(),
    )
  await click('功能上手与示例')
  expect(el.querySelectorAll('section')).toHaveLength(6)
  await click('配置云同步 →')
  expect(close).toHaveBeenCalled()
  expect(cloud).toHaveBeenCalled()
  const render = (filled: boolean) =>
    act(() =>
      root.render(
        <Library permanentDelete={vi.fn()}
          initial="词典"
          notes={filled ? [sampleNote(3)] : []}
          folders={[]}
          meta={loadLibrary()}
          save={vi.fn()}
          open={vi.fn()}
          create={vi.fn()}
          forgetFolder={vi.fn()}
          newFolder={vi.fn()}
          rename={vi.fn()}
          edit={vi.fn()}
          exportBook={vi.fn()}
        />,
      ),
    )
  await render(false)
  expect(el.textContent).toContain('建入词典')
  await render(true)
  expect(el.textContent).not.toContain('加载互动示例体验词典')
  await act(() => root.unmount())
  vi.unstubAllGlobals()
})

it('manageSamples 返回规范化记录，且文库精准区分回收站/搜索无结果/空目录空态', async () => {
  const legacy = {
    ...sampleNote(0),
    title: '旧版记录',
    isSeed: false,
    folder: undefined as unknown as string,
    tags: ['  Tag ', 'tag', ''] as string[],
  }
  await putNote(legacy)
  const db = await getDb()
  await db.put('notes', legacy)
  const res = await manageSamples('first')
  const normalized = res.all.find((n) => n.id === legacy.id)!
  expect(normalized.folder).toBe('')
  expect(normalized.tags).toEqual(['Tag', 'tag'])

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const el = document.createElement('div')
  const root = createRoot(el)
  const renderLib = (notes: ReturnType<typeof sampleNote>[], initial: string | null = null) =>
    act(() =>
      root.render(
        <Library permanentDelete={vi.fn()}
          initial={initial}
          notes={notes}
          folders={[]}
          meta={loadLibrary()}
          save={vi.fn()}
          open={vi.fn()}
          create={vi.fn()}
          forgetFolder={vi.fn()}
          newFolder={vi.fn()}
          rename={vi.fn()}
          edit={vi.fn()}
          exportBook={vi.fn()}
        />,
      ),
    )

  // Empty all notes keeps create/restore actions
  await renderLib([])
  expect(el.querySelector('.lib-empty')?.textContent).toContain('恢复互动示例')
  expect(el.querySelector('.lib-empty')?.textContent).toContain('新建笔记')

  // Search with no match hides create/restore actions
  await renderLib([sampleNote(0)])
  const searchInput = el.querySelector<HTMLInputElement>('input[placeholder="筛选标题、摘要或标签"]')!
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      searchInput,
      '绝对不存在的关键词xyz',
    )
    searchInput.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(el.querySelector('.lib-empty')?.textContent).toBe('没有匹配的笔记')

  // Trash empty hides create/restore actions
  await act(() =>
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.getAttribute('aria-label') === '回收站')!
      .click(),
  )
  expect(el.querySelector('.lib-empty')?.textContent).toBe('回收站为空')

  await act(() => root.unmount())
  vi.unstubAllGlobals()
})
