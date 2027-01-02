import { alignHeading } from '../lib/alignHeading'
import { settleSearch } from '../lib/searchScroll'
import { SplitDialog } from '../components/Chapters'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { CommandPalette } from '../components/CommandPalette'
import { Sidebar } from '../components/Sidebar'
import { DEFAULT_TYPOGRAPHY } from '../components/TypographyPopover'
import { Backlinks, WikiSuggest, wikiTrigger } from '../components/WikiTools'
import { folioExtensions } from '../lib/tiptap/extensions'
import { markdownToTiptap, tiptapToMarkdown, fallbackReason } from '../lib/tiptap/markdownCodec'
import { commands, matchAt, matchesNote, searchNotes } from '../lib/globalSearch'
import { backlinks, wikiAt, wikiLinks, visibleText } from '../lib/wikilinks'
import { markPrefix } from '../lib/highlight'
import { renderMarkdown } from '../lib/markdown'
import type { Note } from '../types/note'

function note(title: string, content = '', extra: Partial<Note> = {}): Note {
  return {
    title,
    id: title,
    content,
    folder: '课程/操作系统',
    tags: ['复习'],
    isPinned: false,
    isDeleted: false,
    createdAt: '2026',
    updatedAt: '2026',
    ownerId: null,
    serverUpdatedAt: null,
    serverVersion: null,
    lastSyncedAt: null,
    localRevision: 1,
    syncStatus: 'pending',
    ...extra,
  }
}
const answer =
  markPrefix(undefined, {
    mode: 'answer',
    shape: 'question',
    id: 'a',
    body: 'TOPSECRET 隐藏答案 [[进程调度]]',
  }) + '</mark>'
const gloss =
  markPrefix('blue', { mode: 'gloss', shape: 'dot', id: 'g', body: '可运行队列' }) + '就绪表</mark>'
const memo =
  markPrefix(undefined, { mode: 'note', shape: 'dot', id: 'm', body: '额外说明' }) + '</mark>'
const target = note('进程调度', '运行策略')
const source = note(
  '调度器',
  '前言 ' + answer + ' [[进程调度|策略]] ' + gloss + ' ' + memo + ' <!--layout-secret-->',
)
const trash = note('删除的内容', '[[进程调度]]', { isDeleted: true })
const notes = [source, target, trash]

it.each(['进程', 'jcd', 'czxt', '#复习', '课程'])('matches metadata %s', (term) => {
  expect(searchNotes(notes, term).some((h) => h.group === '笔记与目录' && h.id === target.id)).toBe(
    true,
  )
})
it('matches English case insensitively and supports pinyin initials', () => {
  expect(matchAt('MacBook', 'book')).toBe(3)
  expect(matchAt('第七章 西方史', 'xf')).toBe(4)
})
it.each(['就绪表', '可运行队列', '额外说明', 'kyx'])('puts annotations first for %s', (term) => {
  expect(searchNotes(notes, term)[0]).toMatchObject({ id: source.id, group: '词解与留言' })
})
it('never indexes or returns encoded or plain answer bodies', () => {
  for (const term of [
    'TOPSECRET',
    '隐藏答案',
    encodeURIComponent('隐藏答案'),
    'layout-secret',
    '删除的内容',
  ])
    expect(searchNotes(notes, term)).toEqual([])
  const results = searchNotes(notes, '参考答案')
  expect(results[0]).toMatchObject({
    title: '参考答案（点击定位查看）',
    detail: source.title,
    badgeIndex: 0,
  })
  for (const term of ['', '参考答案', '进程', '前言', '调度器', '策略', '复习']) {
    expect(JSON.stringify(searchNotes(notes, term))).not.toMatch(
      /TOPSECRET|隐藏答案|data-body|layout-secret|%E9/,
    )
  }
})
it('returns commands only after > and recent edits first on empty input', () => {
  expect(searchNotes(notes, '>')).toHaveLength(commands.length)
  expect(searchNotes(notes, '>浮世松烟')[0].command).toBe('kanagawa')
  expect(searchNotes(notes, '导入')[0].command).toBe('import')
  expect(searchNotes([...notes, note('新的', '', { updatedAt: '2027' })], '')[0].id).toBe('新的')
})
it('extracts only visible body snippets', () => {
  expect(searchNotes(notes, '前言')[0].detail).toBe('前言 策略 就绪表')
  expect(visibleText('<span class="hide">可见</span>')).toBe('可见')
})
it('parses aliases, offsets and trimmed targets', () => {
  const text = '一 [[ A | 显示 ]] 与 [[B]]'
  expect(wikiLinks(text).map((l) => [l.target, l.label, text.slice(l.from, l.to)])).toEqual([
    ['A', '显示', '[[ A | 显示 ]]'],
    ['B', 'B', '[[B]]'],
  ])
})
it.each(['[[ ]]', '[[A| ]]', '[[A|B|C]]', '[[A\nB]]', '[[A', '[[<script>]]'])(
  'rejects malformed %s',
  (text) => expect(wikiAt(text)).toBeUndefined(),
)
it.each([
  '\x60a[[0]]\x60',
  '~~~js\na[[0]]\n~~~',
  '\x60\x60\x60\n[[0]]\n\x60\x60\x60',
  '$a[[0]]$',
  '$$\na[[0]]\n$$',
  '\\[[0]]',
])('ignores literals %s', (text) => {
  expect(wikiLinks(text)).toEqual([])
  expect(renderMarkdown(text)).not.toContain('wiki-chip')
  expect(JSON.stringify(markdownToTiptap(text).content)).not.toContain('"wikiLink"')
})
it('deduplicates sources, ignores self, trash and answer payloads', () => {
  const links = backlinks(
    [
      ...notes,
      note('secret', answer),
      note('重复', '[[进程调度]][[进程调度]]'),
      note('进程调度', '[[进程调度]]'),
    ],
    target,
  )
  expect(links.map((l) => l.title)).toEqual([source.title, '重复'])
  expect(JSON.stringify(links)).not.toMatch(/TOPSECRET|隐藏答案|data-body|layout-secret/)
  expect(links[0].context).toContain('策略')
})
it('renders safe chips in compatibility and share HTML', () => {
  const html = renderMarkdown('见 [[目标|A & B]]', { omitBadgeBodies: true })
  expect(html).toContain('data-wiki="目标"')
  expect(html).toContain('A &amp; B')
})
it.each(['[[笔记]]', '[[ 目标 |别名 ]]', '[[C++|A_B]]', '[[目标]] 与 [[目标2]]'])(
  'retains %s when rewriting the same paragraph',
  (raw) => {
    const md = '前言 ' + raw + '。'
    const doc = markdownToTiptap(md)
    expect(fallbackReason(doc)).toBeUndefined()
    expect(doc.content![0].content?.some((n) => n.type === 'wikiLink')).toBe(true)
    expect(tiptapToMarkdown(doc)).toBe(md)
    doc.content![0].content![0].text = '修改 '
    expect(tiptapToMarkdown(doc)).toBe('修改 ' + raw + '。')
  },
)

let root: ReturnType<typeof createRoot> | undefined
let editor: Editor | undefined
function mount(child: ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(child))
  return host
}
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  editor?.destroy()
  editor = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function key(el: Element, key: string) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}
it('supports palette arrows, enter, escape and click', () => {
  const select = vi.fn(),
    close = vi.fn()
  const host = mount(<CommandPalette notes={notes} select={select} close={close} />)
  const input = host.querySelector('input')!
  key(input, 'ArrowDown')
  key(input, 'Enter')
  expect(select.mock.calls[0][0].id).toBe(target.id)
  key(input, 'ArrowUp')
  key(input, 'ArrowUp')
  key(input, 'Enter')
  expect(select.mock.calls[1][0].command).toBe('export')
  act(() => host.querySelector<HTMLButtonElement>('[role=option]')!.click())
  expect(select.mock.calls[2][0].id).toBe(source.id)
  key(input, 'Escape')
  expect(close).toHaveBeenCalled()
})
it('shows collapsed backlinks and opens the referring note', () => {
  const open = vi.fn()
  const host = mount(<Backlinks notes={notes} note={target} open={open} />)
  expect(host.querySelector('details')!.open).toBe(false)
  expect(host.textContent).not.toContain('TOPSECRET')
  host.querySelector('button')!.click()
  expect(open).toHaveBeenCalledWith(source.id)
})
function suggest(query: string) {
  const create = vi.fn()
  const e = (editor = new Editor({ extensions: folioExtensions(), content: markdownToTiptap('') }))
  document.body.append(e.view.dom)
  vi.spyOn(e.view, 'coordsAtPos').mockReturnValue({ top: 100, left: 80, bottom: 112, right: 80 })
  mount(
    <WikiSuggest editor={e} notes={[...notes, note('第三章')]} id={source.id} create={create} />,
  )
  act(() => {
    e.view.dom.focus()
    e.commands.insertContent('[[' + query)
  })
  return { e, create }
}
it('suggests by pinyin, skips self and trash, inserts original title', () => {
  const { e } = suggest('jcd')
  expect(document.querySelectorAll('[role=option]')).toHaveLength(1)
  key(e.view.dom, 'Enter')
  expect(tiptapToMarkdown(e.getJSON())).toBe('[[进程调度]]')
})
it('supports suggestion arrows and escape without changing text', () => {
  const { e } = suggest('')
  expect(document.querySelectorAll('[role=option]')).toHaveLength(2)
  key(e.view.dom, 'ArrowDown')
  expect(document.querySelector('[aria-selected=true]')?.textContent).toContain('第三章')
  key(e.view.dom, 'Escape')
  expect(document.querySelector('.wiki-suggest')).toBeNull()
  expect(e.state.doc.textContent).toBe('[[')
})
it('creates and links missing titles by click', () => {
  const { e, create } = suggest('新概念')
  act(() => document.querySelector<HTMLButtonElement>('.wiki-suggest button')!.click())
  expect(create).toHaveBeenCalledWith('新概念')
  expect(tiptapToMarkdown(e.getJSON())).toBe('[[新概念]]')
})
it('does not suggest inside an unfinished inline code span', () => {
  const { e } = suggest('')
  act(() => {
    e.commands.setContent(markdownToTiptap('\x60a[['))
    e.commands.setTextSelection(5)
  })
  expect(wikiTrigger(e)).toBeUndefined()
})

it('redacts quoted delimiters before matching or clipping text', () => {
  const privateNote = note(
    '例子',
    '<mark data-mode="answer" data-shape="dot" data-body="x > SECRET [[私密]]"></mark> [[进程调度]]',
  )
  expect(searchNotes([privateNote], 'SECRET')).toEqual([])
  expect(backlinks([privateNote], note('私密'))).toEqual([])
  expect(backlinks([privateNote], target)[0].context).not.toContain('SECRET')
})

it('blurs the IME input before handing off a body result', () => {
  const select = vi.fn(() => document.activeElement?.tagName)
  const host = mount(<CommandPalette notes={notes} select={select} close={vi.fn()} />)
  const input = host.querySelector('input')!
  input.focus()
  key(input, 'Enter')
  expect(select.mock.results[0].value).not.toBe('INPUT')
  expect(searchNotes(notes, '运行策略').find(h => h.group === '正文命中')?.bodyTerm).toBe('运行策略')
})

it('rechecks late layout changes and stops on user input', () => {
  vi.useFakeTimers()
  try {
    const host = mount(<div data-note-scroll=""><span>目标</span></div>)
    const root = host.firstElementChild as HTMLElement
    const target = host.querySelector('span')!
    root.getBoundingClientRect = () => new DOMRect(0, 0, 360, 600)
    let y = 2600
    target.getBoundingClientRect = () => new DOMRect(0, y - root.scrollTop, 50, 20)
    Object.defineProperty(target, 'getClientRects', { value: () => [target.getBoundingClientRect()] })
    const done = vi.fn()
    settleSearch(() => target, done)
    vi.advanceTimersByTime(230)
    expect(root.scrollTop).toBe(2408)
    y += 300
    vi.advanceTimersByTime(900)
    expect(root.scrollTop).toBe(2708)
    expect(done).toHaveBeenCalledOnce()
    settleSearch(() => target, done)
    window.dispatchEvent(new Event('touchstart'))
    root.scrollTop = 0
    vi.advanceTimersByTime(900)
    expect(root.scrollTop).toBe(0)
  } finally { vi.useRealTimers() }
})

it('tracks a 352px split viewport and its offset', () => {
  const vv = Object.assign(new EventTarget(), { height: 706, width: 360, offsetTop: 0 })
  vi.stubGlobal('visualViewport', vv)
  const host = mount(<SplitDialog note={note('讲义','# 一\n# 二')} folders={[]} close={vi.fn()} save={vi.fn()} />)
  vv.height = 352
  vv.offsetTop = 5
  vv.dispatchEvent(new Event('resize'))
  const dialog = host.querySelector('dialog')!
  expect(dialog.style.getPropertyValue('--app-height')).toBe('352px')
  expect(dialog.style.getPropertyValue('--view-top')).toBe('5px')
  expect(dialog.hasAttribute('data-short-view')).toBe(true)
})

it('follows expansion when backlinks push the chapter into floating controls', async () => {
  const host = mount(<div data-note-scroll=""><Backlinks notes={notes} note={target} open={vi.fn()} /><nav className="chapter-nav"><button /></nav></div>)
  const root = host.firstElementChild as HTMLElement
  root.scrollTo = vi.fn()
  root.getBoundingClientRect = () => new DOMRect(0, 48, 360, 630)
  host.querySelector('nav button')!.getBoundingClientRect = () => new DOMRect(181, 610, 157, 67)
  host.querySelector('summary')!.click()
  await vi.waitFor(() => expect(root.scrollTo).toHaveBeenCalledWith({top: root.scrollHeight, behavior: 'smooth'}))
})

it('lets the latest outline or search jump take over until manual scrolling', () => {
  vi.useFakeTimers()
  try {
    const root = mount(<div />)
    const heading = vi.fn(() => 48)
    alignHeading(root, heading)
    const done = vi.fn()
    settleSearch(() => null, done)
    vi.advanceTimersByTime(200)
    expect(heading).not.toHaveBeenCalled()
    alignHeading(root, heading)
    expect(done).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(40)
    expect(heading).toHaveBeenCalled()
    window.dispatchEvent(new Event('wheel'))
    heading.mockClear()
    vi.advanceTimersByTime(200)
    expect(heading).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

it('indexes equality inside TeX', () => {
  expect(searchNotes([note('math', '\\(a=b\\)')], 'a=b')[0]).toMatchObject({
    id: 'math',
    group: '正文命中',
  })
})

it('matchesNote shares globalSearch rules and never leaks answer bodies', () => {
  for (const term of ['进程', 'jcd', 'czxt', '#复习', '课程']) {
    expect(matchesNote(target, term)).toBe(true)
  }
  for (const term of ['策略', '就绪表', '可运行队列', '额外说明', 'kyx', '参考答案']) {
    expect(matchesNote(source, term)).toBe(true)
  }
  for (const secret of ['TOPSECRET', '隐藏答案', 'layout-secret']) {
    expect(matchesNote(source, secret)).toBe(false)
  }
})

it('CommandPalette starts with initialQuery when provided', () => {
  const select = vi.fn()
  const host = mount(<CommandPalette notes={notes} initialQuery="kyx" select={select} close={vi.fn()} />)
  const input = host.querySelector('input')!
  expect(input.value).toBe('kyx')
  key(input, 'Enter')
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: source.id, group: '词解与留言' }))
})

it('Sidebar opens global search palette outside trash and switches to local filter in trash', () => {
  const onSearchAll = vi.fn()
  const onCloseMobile = vi.fn()
  const baseProps = {
    isOpen: true,
    width: 280,
    notes: [source, target],
    allActiveNotesCount: 2,
    ungroupedCount: 0,
    folderCounts: {},
    folders: [],
    selectedFolder: null,
    activeNoteId: source.id,
    searchQuery: '',
    selectedTag: null,
    allTags: [],
    theme: 'light' as const,
    typography: DEFAULT_TYPOGRAPHY,
    syncSummary: { mode: 'local' as const, state: 'local' as const, pendingCount: 0, lastSyncedAt: null, userEmail: null, userId: null },
    onCloseMobile,
    onCollapseDesktop: vi.fn(),
    onCreateNote: vi.fn(),
    onSelectNote: vi.fn(),
    onChangeSearch: vi.fn(),
    onChangeFilter: vi.fn(),
    onSelectFolder: vi.fn(),
    onCreateFolder: vi.fn(),
    onRenameFolder: vi.fn(),
    onDeleteFolder: vi.fn(),
    onSelectTag: vi.fn(),
    onEmptyTrash: vi.fn(),
    onChangeTheme: vi.fn(),
    onChangeTypography: vi.fn(),
    onOpenSyncModal: vi.fn(),
    onSearchAll,
  }
  const host = mount(<Sidebar {...baseProps} filter="all" />)
  expect(host.querySelector('aside input[type="text"]')).toBeNull()
  const trigger = host.querySelector<HTMLButtonElement>('.sidebar-search-trigger')!
  expect(trigger).not.toBeNull()
  act(() => trigger.click())
  expect(onSearchAll).toHaveBeenCalledOnce()
  expect(onCloseMobile).toHaveBeenCalledOnce()

  act(() => root!.render(<Sidebar {...baseProps} filter="trash" />))
  expect(host.querySelector('.sidebar-search-trigger')).toBeNull()
  expect(host.querySelector('aside input[type="text"]')?.getAttribute('placeholder')).toBe('筛选回收站笔记')
})
