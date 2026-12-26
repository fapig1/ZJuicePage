import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dictionaryReview } from '../components/DictionaryReview'
import { resolveDictionaryFolder } from '../lib/dictionary'
import { SplitPane } from '../components/SplitPane'
import type { Note } from '../types/note'
import { markPrefix } from '../lib/highlight'
import { collectBadges } from '../lib/badges'
import { markdownToTiptap, tiptapToMarkdown } from '../lib/tiptap/markdownCodec'
import {
  blockSlice,
  editGloss,
  glossContext,
  extractEntry,
  locateGloss,
  promote,
  readWidth,
  resolveSplit,
  splitKey,
  splitWidth,
  swap,
  type Gloss,
  type Split,
} from '../lib/split'
import { loadLibrary, persist } from '../lib/libraryMeta'
import type { EditorBridge } from '../lib/tiptap/documentIndex'

const note: Note = {
  id: 'a',
  title: '课堂',
  content: '前言\r\n\r\n## 调度\r\n\r\n段落\r\n\r\n### 子节\r\n\r\n正文\r\n\r\n## 新节\r\n\r\n内容',
  folder: '课',
  tags: [],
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
const gloss: Gloss = {
  mode: 'gloss',
  id: 'a',
  index: 0,
  word: '算法',
  badge: { id: 'g', shape: 'star', mode: 'gloss', body: '示例 $x$' },
}
const marked = '前缀 ' + markPrefix('blue', gloss.badge) + '算法</mark> 后文'
const next: Split = { mode: 'note', id: 'b', edit: true }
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
  vi.unstubAllGlobals()
})
it('permits a second writer only for a different note', () => {
  expect(resolveSplit(next, 'a', 768)).toEqual(next)
  expect(resolveSplit(next, 'b', 1440)).toEqual({ ...next, edit: false })
})
it('swaps to a read-only reference', () =>
  expect(swap('a', next)).toEqual({ left: 'b', right: { id: 'a', mode: 'note', edit: false } }))
it('degrades only note references to tabs', () => {
  expect(resolveSplit(next, 'a', 360)).toMatchObject({ mode: 'tab', id: 'b' })
  expect(resolveSplit(gloss, 'a', 360)).toEqual(gloss)
  expect(resolveSplit({ mode: 'pin', id: 'a', index: 0 }, 'a', 767).mode).toBe('pin')
})
it.each([
  [20, 28],
  [41, 41],
  [92, 62],
  [NaN, 42],
])('clamps width %s', (width, expected) => expect(splitWidth(width)).toBe(expected))
it('restores the divider and ignores bad JSON', () => {
  persist(splitKey, { width: 48 })
  expect(readWidth()).toBe(48)
  localStorage.setItem(splitKey, '[')
  expect(readWidth()).toBe(42)
})
it('extracts a section through its last descendant and preserves original CRLF', () => {
  const part = blockSlice(note, 1)
  expect(part.body).toBe('## 调度\r\n\r\n段落\r\n\r\n### 子节\r\n\r\n正文')
  const result = extractEntry(note, part, '调度', false)
  expect(result.content).toBe('前言\r\n\r\n[[调度]]\r\n\r\n## 新节\r\n\r\n内容')
  expect(tiptapToMarkdown(markdownToTiptap(result.entry))).toBe(part.body)
})
it('stops at a higher-level heading', () =>
  expect(blockSlice(note, 3).body).toBe('### 子节\r\n\r\n正文'))
it('can retain a paragraph and append a wiki link', () => {
  const result = extractEntry(note, blockSlice(note, 2), '术语', true)
  expect(result.entry).toBe('段落')
  expect(result.content).toBe(note.content.replace('段落', '段落\r\n\r\n[[术语]]'))
})
it.each([
  '~~~js\nlet n = 1\n~~~',
  '> [!TIP]\n> 复习',
  '| a | b |\n|---|---|\n| 1 | 2 |',
  '![图](local-img://abc)',
])('preserves standalone rich blocks %s', (content) => {
  const source = { ...note, content }
  expect(extractEntry(source, blockSlice(source, 0), '独立', false)).toEqual({
    entry: content,
    content: '[[独立]]',
  })
})
it('rejects stale selections and malformed links', () => {
  const part = blockSlice(note, 1)
  expect(() => extractEntry({ ...note, content: '新正文' }, part, '调度', false)).toThrow()
  expect(() => extractEntry(note, part, 'a]] [[b', false)).toThrow()
  expect(() => blockSlice(note, 999)).toThrow()
})
it('edits only the selected badge and preserves its label and color', () => {
  const body = '代码\n\n~~~js\nlet n = 1\n~~~'
  const result = editGloss(marked, gloss, body)
  expect(collectBadges(result)[0]).toMatchObject({ color: 'blue', badge: { ...gloss.badge, body } })
  expect(result.endsWith('算法</mark> 后文')).toBe(true)
})
it('preserves the original anchor when promoting', () => {
  const source = { ...note, folder: '课/第一章', content: marked }
  const part = promote(source, gloss)
  const { content, entry } = extractEntry(source, part, part.title, false)
  expect(content).toBe(editGloss(marked, gloss, ''))
  expect(entry).toBe(gloss.badge.body)
  const meta = loadLibrary()
  const folder = resolveDictionaryFolder(source.folder, meta)
  const term = { ...note, id: 'b', title: part.title, folder, content: entry }
  expect(folder).toBe('词典/课')
  const pane = resolveSplit(next, source.id, 1200)
  expect(pane).toMatchObject({ mode: 'note', id: term.id, edit: true })
  expect(dictionaryReview(next, term, [source, term], meta)?.links).toMatchObject([
    { note: { id: source.id }, badgeIndex: 0 },
  ])
})
it('rejects removed, stale and answer anchors', () => {
  expect(() => locateGloss('', gloss)).toThrow()
  expect(() =>
    locateGloss(marked, { ...gloss, badge: { ...gloss.badge, body: 'changed' } }),
  ).toThrow()
  const answer = { ...gloss.badge, mode: 'answer' as const }
  expect(() =>
    locateGloss(markPrefix(undefined, answer) + '</mark>', { ...gloss, badge: answer }),
  ).toThrow()
})
async function render(pane: Split, content: string, same = true) {
  const saveGloss = vi.fn(() => true),
    raise = vi.fn()
  await act(async () => {
    await import('../components/MarkdownPreview')
    root.render(
      <SplitPane
        draftDirty={{ current: false }}
        pane={pane}
        note={{ ...note, content }}
        same={same}
        bridge={createRef<EditorBridge>()}
        supabase={null}
        isOnline={false}
        upload={async () => {}}
        allTags={[]}
        close={vi.fn()}
        swap={vi.fn()}
        left={vi.fn()}
        toggle={vi.fn()}
        change={vi.fn()}
        saveGloss={saveGloss}
        promote={raise}
        follow={vi.fn()}
      />,
    )
  })
  return { saveGloss, raise }
}
it('forces same-note preview in the UI even with stale edit state', async () => {
  await render({ ...next, id: 'a' }, note.content)
  expect(host.textContent).toContain('同篇对照 · 只读')
  expect(host.querySelector('[contenteditable=true]')).toBeNull()
})
it('keeps answers folded in the reference preview', async () => {
  await render(
    { ...next, edit: false },
    markPrefix('blue', { ...gloss.badge, mode: 'answer', body: 'PRIVATE' }) + '</mark>',
  )
  expect(host.querySelector('button.ink-badge')).toBeTruthy()
  expect(host.textContent).not.toContain('PRIVATE')
})
it('renders rich glosses and exposes editing and promotion', async () => {
  const { saveGloss, raise } = await render(gloss, marked)
  expect(host.querySelector('.katex')).toBeTruthy()
  const click = (text: string) =>
    act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.textContent === text)!
        .click()
    })
  await click('编辑内容')
  expect(host.querySelector('textarea')?.value).toBe(gloss.badge.body)
  await click('保存')
  expect(saveGloss).toHaveBeenCalledWith(gloss.badge.body)
  await click('升格为词条笔记')
  expect(raise).toHaveBeenCalledTimes(1)
})

it('redacts adjacent private answers from the gloss context', () => {
  const answer =
    markPrefix('blue', { ...gloss.badge, id: 'x', mode: 'answer', body: 'PRIVATE' }) + '</mark>'
  const text = glossContext(answer + marked, gloss)
  expect(text).toContain('算法')
  expect(text).not.toContain('PRIVATE')
})
