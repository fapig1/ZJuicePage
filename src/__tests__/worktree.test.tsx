import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi, afterEach } from 'vitest'
import { buildTree, normalizePath, readingOrder, rewritePath } from '../lib/worktree'
import { splitChapters } from '../lib/chapterSplit'
import { directoryBook, markdownFile } from '../lib/export'
import { markPrefix } from '../lib/highlight'
import { ChapterNav, SplitDialog } from '../components/Chapters'
import { Worktree } from '../components/Worktree'
import { Sidebar } from '../components/Sidebar'
import type { Note } from '../types/note'
import type { ComponentProps, ReactNode } from 'react'

vi.mock('../lib/images', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/images')>()),
  resolveExportImages: async () => ({
    missingCount: 0,
    dataUriByRef: new Map([['local-img://id', 'data:image/png;base64,AAAA']]),
  }),
}))
function note(title: string, folder = '学习/系统', content = '正文') {
  return {
    title,
    id: title,
    content,
    folder,
    isDeleted: false,
    isPinned: false,
    tags: [],
    updatedAt: new Date().toISOString(),
    createdAt: '',
    localRevision: 1,
    serverVersion: null,
    serverUpdatedAt: null,
    ownerId: null,
    syncStatus: 'pending',
    lastSyncedAt: null,
  } satisfies Note
}
const answer =
  markPrefix(undefined, { id: 'a1', mode: 'answer', shape: 'question', body: 'SECRET' }) + '</mark>'
const notes = [note('第 10 章'), note('第 2 章'), note('第 1 章')]
it.each([
  [' / 学习 // A /', '学习/A'],
  ['a/../b', ''],
  ['./a', ''],
  ['', ''],
  ['旧分组', '旧分组'],
])('normalizes %s', (path, result) => expect(normalizePath(path)).toBe(result))
it('retains empty ancestors and counts only live descendants', () => {
  const { index, root } = buildTree(
    [...notes, note('根', ''), { ...note('删除'), isDeleted: true }],
    ['学习/空/子'],
  )
  expect(index.get('学习')?.count).toBe(3)
  expect(index.get('学习/空/子')?.count).toBe(0)
  expect(root.notes[0].title).toBe('根')
})
it('orders numbered chapters and pins, then unnumbered titles', () => {
  const { root } = buildTree([
    ...notes,
    note('第三章'),
    note('附录'),
    { ...note('置顶'), isPinned: true },
  ])
  expect(readingOrder(root).map((n) => n.title)).toEqual([
    '置顶',
    '第 1 章',
    '第 2 章',
    '第三章',
    '第 10 章',
    '附录',
  ])
})
it('sorts numeric suffixes naturally in both folder and note titles', () => {
  const { root } = buildTree([
    note('例题 1', '课程 10'),
    note('例题 10', '课程 2'),
    note('例题 2', '课程 2'),
  ])
  expect(readingOrder(root).map(n => n.title)).toEqual(['例题 2', '例题 10', '例题 1'])
})
it('renames exact subtrees only', () =>
  expect(['学习', '学习//系统', '学习计划'].map((p) => rewritePath(p, '学习', '课程'))).toEqual([
    '课程',
    '课程/系统',
    '学习计划',
  ]))
it('ungroups every descendant without touching nearby names', () =>
  expect(['学习', '学习/a/b', '学习计划'].map((p) => rewritePath(p, '学习', ''))).toEqual([
    '',
    '',
    '学习计划',
  ]))
it.each(['~~~', '```', '$$'])('skips headings inside %s', (fence) => {
  const src = ['# A', fence, '# hidden', fence, '# B'].join('\n')
  expect(splitChapters(src).map((c) => c.title)).toEqual(['01 A', '02 B'])
})
it('rejects single headings and nested quotes', () =>
  expect(splitChapters('# only\n> # nested\n## second')).toEqual([]))
it('preserves all original slices and CRLF with optional preface', () => {
  const source =
    '开场\r\n# 第一章\r\n' +
    answer +
    '\r\n![图](local-img://id)\r\n# 第二章\r\n> [!TIP]\r\n> ![](sb-img://a/b)'
  expect(splitChapters(source)[0].title).toBe('00 · 前言')
  expect(splitChapters(source, false)).toHaveLength(2)
  expect(
    splitChapters(source)
      .map((c) => c.content)
      .join(''),
  ).toBe(source)
})
it('copies referenced definitions across chapters', () => {
  expect(splitChapters('# A\n[x][site]\n# B\n[site]: https://example.org')[0].content).toContain(
    '[site]: https://example.org',
  )
})
it('keeps top-level folders for section exports and strips only the selected base folder', () => {
  const { root, index } = buildTree([
    note('期末', '高数/复习'),
    { ...note('期末', '线代/复习'), id: 'another' },
    note('例题', '高数/复习/积分'),
    note('未分组', ''),
  ])
  const all = directoryBook({ ...root, name: '全部笔记' })
  expect(all.content).toContain('## 高数 / 复习 / 期末')
  expect(all.content).toContain('## 线代 / 复习 / 期末')
  expect(all.content).toContain('## 未分组')
  const nested = directoryBook(index.get('高数/复习')!)
  expect(nested.content).toContain('## 期末')
  expect(nested.content).toContain('## 积分 / 例题')
})
it('exports a safe recursive volume and reuses embedded images', async () => {
  const img = '![a](local-img://id)'
  const tree = buildTree([
    note('10', 'A', img),
    note('2', 'A', answer),
    note('子章', 'A/B', img),
    { ...note('丢弃', 'A'), isDeleted: true },
  ])
  const { finalMd } = await markdownFile(directoryBook(tree.index.get('A')!), null, false)
  expect(finalMd).toMatch(/## 2[\s\S]*答案已折叠[\s\S]*## 10[\s\S]*## B \/ 子章/)
  expect(finalMd).not.toMatch(/SECRET|data-body|丢弃/)
  expect(finalMd.match(/base64/g)).toHaveLength(1)
  expect(finalMd.match(/!\[a\]\[img-1\]/g)).toHaveLength(2)
})
let root: ReturnType<typeof createRoot> | undefined
function mount(element: ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(element))
  return host
}
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('navigates siblings and skips trash', () => {
  const open = vi.fn()
  const host = mount(
    <ChapterNav
      notes={[...notes, { ...note('第 3 章'), isDeleted: true }]}
      note={notes[1]}
      open={open}
    />,
  )
  host.querySelectorAll('button').forEach((b) => b.click())
  expect(open.mock.calls).toEqual([['第 1 章'], ['第 10 章']])
})
it('hides unrelated and root navigation', () => {
  expect(mount(<ChapterNav notes={notes} note={note('根', '')} open={vi.fn()} />).textContent).toBe(
    '',
  )
})
it('toggles sidebar, expands active ancestors and persists collapse', () => {
  localStorage.setItem('inkflow_worktree_collapsed', '["学习"]')
  const props = {
    isOpen: true,
    theme: 'light',
    filter: 'all',
    notes,
    activeNoteId: notes[1].id,
    folders: ['学习/系统'],
    allTags: [],
    folderCounts: {},
    syncSummary: { mode: 'local' },
    typography: {},
    searchQuery: '',
  } as unknown as ComponentProps<typeof Sidebar>
  function Harness() {
    const [tree, set] = useState(false)
    return <Sidebar {...props} tree={tree} changeView={set} />
  }
  const host = mount(<Harness />)
  const click = (title: string) =>
    act(() => host.querySelector<HTMLButtonElement>('button[title="' + title + '"]')!.click())
  click('按名称自然排序')
  click('切换为降序')
  click('切换为升序')
  click('按最近编辑排序')
  expect(host.querySelector('[title="切换为升序"]')).toBeTruthy()
  click('目录树')
  expect(host.querySelector('[aria-label="列表排序"]')).toBeNull()
  expect(host.querySelector('[aria-current=true]')?.textContent).toContain('第 2 章')
  click('学习')
  expect(localStorage.getItem('inkflow_worktree_collapsed')).toContain('学习')
  click('列表')
  expect(host.querySelector('.tree-row')).toBeNull()
})
it('previews and combines preface before confirming', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    value: vi.fn(),
    configurable: true,
  })
  const save = vi.fn()
  const host = mount(
    <SplitDialog
      folders={[]}
      note={note('讲义', '课程', '前言\n# A\n# B')}
      close={vi.fn()}
      save={save}
    />,
  )
  expect(host.querySelectorAll('li')).toHaveLength(3)
  act(() => host.querySelector<HTMLInputElement>('[type=checkbox]')!.click())
  expect(host.querySelectorAll('li')).toHaveLength(2)
  await act(async () => host.querySelector<HTMLButtonElement>('footer button:last-child')!.click())
  expect(save).toHaveBeenCalledWith(
    '课程/讲义',
    expect.arrayContaining([expect.objectContaining({ content: '前言\n# A\n' })]),
  )
})

it('keeps chapter heading hierarchy without changing fenced code or colliding link labels', () => {
  const content = '# Intro\n\n[text][doc]\n\n[doc]: https://one.org\n\n~~~\n# code\n~~~'
  const { root } = buildTree([
    note('1', 'A', content),
    note('2', 'A', content.replace('one', 'two')),
  ])
  const book = directoryBook(root.children[0])
  expect(book.content).toContain('### Intro')
  expect(book.content).toContain('~~~\n# code\n~~~')
  expect(book.content).toContain('[text][ch-1-doc]')
  expect(book.content).toContain('[ch-2-doc]: https://two.org')
})

it('reserves the same action slot for nested folders and the inert ungrouped row', () => {
  const actions = {
    folders: ['学习', '学习/系统'],
    onDeleteFolder: vi.fn(),
    onRenameFolder: vi.fn(),
    onCreateFolder: vi.fn(),
  }
  const host = mount(<Worktree notes={notes} actions={actions} active={null} open={vi.fn()} />)
  for (const title of ['学习', '学习/系统', '未分组']) {
    const slot = host.querySelector(`.tree-row > button[title="${title}"] + .tree-folder-actions`)
    expect(slot).toBeTruthy()
    if (title === '未分组') {
      expect(slot!.getAttribute('aria-hidden')).toBe('true')
      expect(slot!.childElementCount).toBe(0)
      expect((slot as HTMLElement).tabIndex).toBe(-1)
    } else {
      expect(slot!.querySelector('button.tree-more')).toBeTruthy()
    }
  }
})

it('moves a note via the touch menu or a desktop drop', () => {
  const onMove = vi.fn()
  const actions = {
    folders: ['学习', '学习/系统'],
    onMove,
    onDeleteFolder: vi.fn(),
    onRenameFolder: vi.fn(),
    onCreateFolder: vi.fn(),
  }
  const host = mount(<Worktree notes={notes} actions={actions} active={null} open={vi.fn()} />)
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="第 2 章 的操作"]')!.click())
  const select = document.querySelector('select')!
  act(() => {
    select.value = '学习'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(onMove).toHaveBeenCalledWith('学习', '第 2 章')
  const drop = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(drop, 'dataTransfer', { value: { getData: () => notes[0].id } })
  act(() => {
    host.querySelector('button[title="未分组"]')!.dispatchEvent(drop)
  })
  expect(onMove).toHaveBeenCalledWith('', notes[0].id)
})
it('disables confirmation on a folder collision', () => {
  const host = mount(
    <SplitDialog
      note={note('讲义', '课程', '# A\n# B')}
      folders={['课程/讲义']}
      close={vi.fn()}
      save={vi.fn()}
    />,
  )
  expect(host.querySelector<HTMLButtonElement>('footer button:last-child')!.disabled).toBe(true)
})
