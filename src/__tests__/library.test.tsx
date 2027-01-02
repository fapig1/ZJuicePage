import 'fake-indexeddb/auto'
import { deleteAndQueueNotes, getAllNotes, getPendingHardDeletes, putNotes } from '../lib/db'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Library } from '../components/Library'
import { Home, Crumbs, NoteTabs } from '../components/NoteTabs'
import { OutlinePanel } from '../components/OutlinePanel'
import {
  archived,
  loadLibrary,
  metaKey,
  moveFolderPath,
  openTabs,
  persist,
  preview,
  recent,
  reorder,
  restoreTabs,
  sorted,
  tabsKey,
  toggle,
} from '../lib/libraryMeta'
import type { Note } from '../types/note'
const a: Note = {
  id: 'a',
  title: '第10章',
  content: '内容',
  folder: '课/一',
  tags: ['教材'],
  isDeleted: false,
  isPinned: false,
  updatedAt: '2026-01-01',
  createdAt: '2025-01-10',
  localRevision: 1,
  serverVersion: null,
  serverUpdatedAt: null,
  ownerId: null,
  syncStatus: 'pending',
  lastSyncedAt: null,
}
const b = {
  ...a,
  id: 'b',
  title: '第2章',
  folder: '课/二',
  updatedAt: '2026-01-02',
  createdAt: '2025-01-01',
}
const notes = [a, b]
const originalShowModal = HTMLDialogElement.prototype.showModal
const host = document.createElement('div')
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
  })
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  HTMLDialogElement.prototype.showModal = originalShowModal
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
it('ignores broken and malformed preferences', () => {
  localStorage.setItem(metaKey, '{')
  expect(loadLibrary().libraryView).toBe('grid')
  persist(metaKey, {
    folderColors: { a: 'black', b: 'sage' },
    pinnedFolders: [2, 'a', 'a'],
    librarySort: { field: 'oops' },
  })
  expect(loadLibrary()).toMatchObject({
    folderColors: { b: 'sage' },
    pinnedFolders: ['a'],
    librarySort: { field: 'updatedAt' },
  })
})
it('survives blocked storage', () => {
  vi.stubGlobal('localStorage', null)
  expect(persist(metaKey, {})).toBe(false)
  expect(loadLibrary().archivedFolders).toEqual([])
})
it('moves all descendant preferences without touching similar siblings', () => {
  const m = {
    ...loadLibrary(),
    folderColors: { 课: 'lake' as const, '课/一': 'sage' as const },
    pinnedFolders: ['课', '课外'],
    collapsedFolders: ['课/一'],
    archivedFolders: ['课/二'],
  }
  expect(moveFolderPath(m, '课', '新/课')).toMatchObject({
    folderColors: { '新/课': 'lake', '新/课/一': 'sage' },
    pinnedFolders: ['新/课', '课外'],
    collapsedFolders: ['新/课/一'],
    archivedFolders: ['新/课/二'],
  })
  expect(moveFolderPath(m, '课', null).folderColors).toEqual({})
  expect(m.pinnedFolders).toEqual(['课', '课外'])
})
it.each(['课', '课/一', '课 / 一 / 二'])('blocks cycles into %s', (dest) =>
  expect(() => moveFolderPath(loadLibrary(), '课', dest)).toThrow(),
)
it('restoring an ancestor preserves explicit note archives', () => {
  const m = { ...loadLibrary(), archivedNoteIds: ['a'], archivedFolders: ['课'] }
  expect(archived(m, b)).toBe(true)
  m.archivedFolders = toggle(m.archivedFolders, '课')
  expect(archived(m, a)).toBe(true)
  expect(archived(m, b)).toBe(false)
  expect(recent(notes, m)?.id).toBe('b')
  expect(recent(notes, m, 'b')).toBeUndefined()
})
it('keeps answers and figure metadata out of previews', () => {
  const excerpt = preview({
    ...a,
    content:
      '题目 <mark data-shape="dot" data-mode="answer" data-body="SECRET"></mark><!--foliotip-figure:SECRET-->',
  }).excerpt
  expect(excerpt).toBe('题目')
})
it.each([
  ['name', 'b'],
  ['updatedAt', 'a'],
  ['createdAt', 'b'],
] as const)('sorts both directions by %s', (field, id) => {
  expect(sorted(notes, { field, dir: 'asc' })[0].id).toBe(id)
  expect(sorted(notes, { field, dir: 'desc' })[1].id).toBe(id)
})
it('appends new tabs once and removes deleted or missing notes', () => {
  expect(openTabs(['a', 'a', 'missing'], notes, 'b')).toEqual(['a', 'b'])
  expect(openTabs(['a', 'b'], [a, { ...b, isDeleted: true }], 'b')).toEqual(['a'])
})
it('restores active tab and falls back after deletion', () => {
  persist(tabsKey, { ids: ['b', 'a'], active: 'a' })
  expect(restoreTabs(notes, loadLibrary())).toEqual({ ids: ['b', 'a'], active: 'a' })
  expect(restoreTabs([b], loadLibrary())).toEqual({ ids: ['b'], active: 'b' })
})
it('reorders in both directions and ignores foreign drops', () => {
  expect(reorder(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a'])
  expect(reorder(['a', 'b'], 'b', 'a')).toEqual(['b', 'a'])
  expect(reorder(['a'], 'z', 'a')).toEqual(['a'])
})
function click(selector: string) {
  act(() => host.querySelector<HTMLElement>(selector)!.click())
}
function button(text: string) {
  act(() =>
    Array.from(host.querySelectorAll('button'))
      .find((el) => el.textContent === text)!
      .click(),
  )
}
it('switches and closes tabs by button or middle click', () => {
  const select = vi.fn(),
    close = vi.fn()
  act(() =>
    root.render(
      <NoteTabs
        ids={['a', 'b']}
        notes={notes}
        active="a"
        select={select}
        close={close}
        add={vi.fn()}
        change={vi.fn()}
      />,
    ),
  )
  button(b.title)
  expect(select).toHaveBeenCalledWith('b')
  click('[aria-label="关闭 第2章"]')
  act(() => {
    host
      .querySelector('.current')!
      .dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }))
  })
  expect(close.mock.calls).toEqual([['b'], ['a']])
})
function mount(data = notes, permanentDelete = vi.fn(), onSearchAll = vi.fn()) {
  const edit = vi.fn(),
    exportBook = vi.fn(),
    open = vi.fn()
  function Harness() {
    const [m, save] = useState(loadLibrary)
    return (
      <Library permanentDelete={permanentDelete}
        notes={data}
        folders={['课', '课/一', '课/二']}
        meta={m}
        save={save}
        initial={null}
        current={a}
        open={open}
        create={vi.fn()}
        newFolder={vi.fn()}
        forgetFolder={vi.fn()}
        rename={vi.fn()}
        edit={edit}
        onSearchAll={onSearchAll}
        exportBook={exportBook}
      />
    )
  }
  act(() => root.render(<Harness />))
  return { edit, open, exportBook, onSearchAll }
}
it('passes the actual folder separately from the section export title', () => {
  const { exportBook } = mount()
  click('[title="导出当前目录"]')
  expect(exportBook).toHaveBeenLastCalledWith('', expect.arrayContaining(notes), '全部笔记')
  click('[title="课/一"]')
  click('[title="导出当前目录"]')
  expect(exportBook).toHaveBeenLastCalledWith('课/一', [a], '课/一')
})
it('switches grid to list and opens the selected note', () => {
  const { open } = mount()
  expect(host.querySelector('.grid')).toBeTruthy()
  click('[title="紧凑列表"]')
  click('.list .lib-card')
  expect(open).toHaveBeenCalledWith('b')
})
it('archives a selection, filters it out and restores it', () => {
  mount()
  button('多选')
  click('.lib-card')
  button('归档')
  expect(host.querySelectorAll('article')).toHaveLength(1)
  click('.lib-links button[aria-label="结课归档"]')
  button('多选')
  button('全选')
  button('恢复')
  expect(host.querySelectorAll('article')).toHaveLength(0)
})
it('confirms the exact trash count and respects cancellation', () => {
  const { edit } = mount(),
    confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  button('多选')
  button('全选')
  button('删除')
  expect(confirm.mock.calls[0][0]).toContain('2 篇')
  expect(edit).not.toHaveBeenCalled()
  button('删除')
  expect(edit.mock.calls[0][1](a).isDeleted).toBe(true)
})
it.each(['移动', '标签'])('applies %s to current selection', (label) => {
  HTMLDialogElement.prototype.showModal = vi.fn()
  const { edit } = mount()
  button('多选')
  button('全选')
  button(label)
  const el = host.querySelector('dialog input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      el,
      label === '移动' ? '课 / 三' : '教材 新 新',
    )
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(edit.mock.calls[0][0]).toHaveLength(2)
  expect(edit.mock.calls[0][1](a)).toEqual(
    label === '移动' ? { folder: '课/三' } : { tags: ['教材', '新'] },
  )
})
it('routes home and individual ancestors', () => {
  const go = vi.fn()
  act(() =>
    root.render(
      <>
        <Home go={go} />
        <Crumbs path="课/一/节" go={go} />
      </>,
    ),
  )
  button('文库')
  button('一')
  button('节')
  expect(go.mock.calls.slice(1)).toEqual([['课/一'], ['课/一/节']])
})
it('dismisses the overlay from backdrop or Escape', () => {
  const onClose = vi.fn()
  act(() =>
    root.render(<OutlinePanel allowPin={false} isOpen headings={[]} onSelectHeading={vi.fn()} onClose={onClose} />),
  )
  click('.outline-mask')
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })
  expect(onClose).toHaveBeenCalledTimes(2)
})

it.each([360, 767, 768, 1440])('keeps a single document interactive from 768px at %i', width => {
  vi.stubGlobal('innerWidth', width)
  function Harness() {
    const [open, setOpen] = useState(false)
    return <><button onClick={() => setOpen(!open)}>文档大纲</button>
      <OutlinePanel isOpen={open} headings={[]} onSelectHeading={vi.fn()} onClose={() => setOpen(false)} /></>
  }
  act(() => root.render(<Harness />))
  button('文档大纲')
  expect(!!host.querySelector('.outline-mask')).toBe(width < 768)
  expect(!!host.querySelector('.outline-clear')).toBe(width >= 768)
  button('文档大纲')
  expect(host.querySelector('.outline-float')).toBeNull()
  button('文档大纲')
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})) })
  expect(host.querySelector('.outline-float')).toBeNull()
})

it('筛选回收站时隐藏清空入口，仍允许选择匹配的笔记', () => {
  mount(notes.map(n => ({ ...n, isDeleted: true })))
  click('.lib-links [aria-label="回收站"]')
  const input = host.querySelector<HTMLInputElement>('.lib-actions input')!
  const search = (text: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  search(a.title)
  expect(host.querySelector('[aria-label="清空回收站"]')).toBeNull()
  expect(host.querySelectorAll('[title="彻底删除"]')).toHaveLength(1)
  search('')
  expect(host.querySelector('[aria-label="清空回收站"]')).toBeTruthy()
})

it('文库筛选复用拼音、词解与全文智能匹配，并可带词打开全局搜索', () => {
  const deep = {
    ...a,
    id: 'deep',
    title: '操作系统导论',
    content:
      '前导文字 '.repeat(60) +
      '深层正文里的页表映射 ' +
      '<mark data-mode="gloss" data-shape="dot" data-id="g1" data-body="可运行队列注释">就绪表</mark> ' +
      '<mark data-mode="answer" data-shape="question" data-id="a1" data-body="SECRET_ANSWER"></mark>',
  }
  const { onSearchAll } = mount([deep, b])
  const input = host.querySelector<HTMLInputElement>('.lib-actions input')!
  const type = (text: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  for (const term of ['czxt', '页表映射', '可运行队列注释', 'kyx']) {
    type(term)
    expect(host.querySelectorAll('.lib-card')).toHaveLength(1)
    expect(host.querySelector('.lib-card')?.textContent).toContain('操作系统导论')
  }
  type('SECRET_ANSWER')
  expect(host.querySelectorAll('.lib-card')).toHaveLength(0)

  type('页表')
  click('[aria-label="全局搜索"]')
  expect(onSearchAll).toHaveBeenCalledWith('页表')
  click('[aria-label="清空筛选"]')
  expect(input.value).toBe('')
  expect(host.querySelectorAll('.lib-card')).toHaveLength(2)
})

it.each(['单篇', '批量', '清空'])('回收站%s删除仅在确认后执行', async (mode) => {
  HTMLDialogElement.prototype.showModal = vi.fn()
  const remove = vi.fn()
  const trash = notes.map((n) => ({ ...n, isDeleted: true }))
  mount([...trash, { ...a, id: 'live' }], remove)
  expect(host.querySelector('[title="彻底删除"]')).toBeNull()
  click('.lib-links [aria-label="回收站"]')
  expect(host.querySelector('header [aria-label="清空回收站"]')?.textContent).toBe('清空')
  expect(host.querySelector('header .primary')).toBeNull()
  if (mode === '批量') {
    button('多选')
    button('全选')
    expect(host.querySelector('.lib-batch [aria-label="彻底删除"]')?.textContent).toBe('删除')
  }
  const request = () => mode === '单篇' ? click('[title="彻底删除"]') :
    button(mode === '批量' ? '删除' : '清空')
  request()
  expect(host.querySelector('dialog')?.textContent).toContain(mode === '单篇' ? '1 篇' : '2 篇')
  expect(host.querySelector('dialog .btn-danger-solid')?.textContent).toBe('永久删除')
  button('取消')
  expect(remove).not.toHaveBeenCalled()
  request()
  await act(async () => { host.querySelector<HTMLButtonElement>('dialog .btn-danger-solid')!.click() })
  expect(remove).toHaveBeenCalledExactlyOnceWith(mode === '单篇' ? [trash[1]] : expect.arrayContaining(trash))
  expect(host.querySelector('.lib-batch')).toBeNull()
})

it('硬删同步笔记时保留云端删除队列与候选图片，跳过未同步笔记', async () => {
  const synced = { ...a, ownerId: 'user', isDeleted: true, serverVersion: 0,
    content: '![](sb-img://user/cloud.png) ![](local-img://photo)' }
  const local = { ...b, isDeleted: true, ownerId: 'user' }
  await putNotes([synced, local])
  expect(await deleteAndQueueNotes([synced, local])).toEqual(new Set(['photo']))
  expect((await getAllNotes()).filter((note) => ['a', 'b'].includes(note.id))).toEqual([])
  expect(await getPendingHardDeletes()).toEqual([
    expect.objectContaining({ id: 'a', ownerId: 'user', candidateImagePaths: ['user/cloud.png'] }),
  ])
})
