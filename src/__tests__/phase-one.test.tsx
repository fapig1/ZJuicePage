import { renderMarkdown } from '../lib/markdown'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { RawMarkdown } from '../components/TopBar'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { normalizeViewMode, toggleViewMode } from '../types/note'
import { filterBlocks, slashAt } from '../lib/blockCommands'

const host = document.createElement('div')
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  document.body.append(host)
  root = createRoot(host)
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('migrates legacy modes and cycles the two remaining modes', () => {
  expect(['live', 'split', 'source', 'preview', null, 'bad'].map(normalizeViewMode)).toEqual([
    'live',
    'live',
    'live',
    'preview',
    'live',
    'live',
  ])
  expect(toggleViewMode('live')).toBe('preview')
  expect(toggleViewMode('preview')).toBe('live')
})

it('shows a read-only draft, copies it, falls back to selection and closes', async () => {
  const close = vi.fn()
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error())
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  act(() => root.render(<RawMarkdown content="未同步 **草稿**" close={close} />))
  const area = host.querySelector('textarea')!
  expect(area.readOnly).toBe(true)
  expect(area.value).toBe('未同步 **草稿**')
  const [, download, copy, exit] = host.querySelectorAll('button')
  expect(download.textContent).toContain('.md')
  await act(async () => copy.click())
  expect(copy.textContent).toContain('已复制')
  expect(writeText).toHaveBeenCalledWith(area.value)
  await act(async () => copy.click())
  expect(area.selectionEnd - area.selectionStart).toBe(area.value.length)
  act(() => exit.click())
  expect(close).toHaveBeenCalledOnce()
})

it('filters Chinese, pinyin, abbreviations and English and skips non-trigger slashes', () => {
  for (const q of ['图片', 'tupian', 'tp', 'image']) expect(filterBlocks(q)[0][0]).toBe('image')
  for (const q of ['bt', 'h1', 'h2', 'yy', 'rw', 'lb', 'dm', 'gs', 'tp', 'bg', 'fg', 'ly', 'da'])
    expect(filterBlocks(q).length).toBeGreaterThan(0)
  expect(filterBlocks('da').map((item) => item[0])).toEqual(['answer'])
  const trigger = (doc: string) =>
    slashAt(EditorState.create({ doc, selection: { anchor: doc.length } }))
  expect(trigger('前文 /标题')).toEqual({ from: 3, to: 6, query: '标题' })
  expect(trigger('https://tp')).toBeUndefined()
})

async function editor() {
  await act(async () =>
    root.render(
      <MarkdownEditor
        noteId="n"
        title=""
        content="正文"
        tags={[]}
        allTags={[]}
        editorMode="live"
        supabase={null}
        isOnline={false}
        onContentChange={vi.fn()}
        onTitleChange={vi.fn()}
        onAddTag={vi.fn()}
        onRemoveTag={vi.fn()}
        onUploadImageFile={vi.fn()}
      />,
    ),
  )
  const view = EditorView.findFromDOM(host.querySelector('.cm-content')!)!
  vi.spyOn(view, 'coordsAtPos').mockReturnValue({ left: 300, right: 302, top: 150, bottom: 170 })
  act(() => view.focus())
  return view
}

it('shows seven selection slots, switches mutually exclusive menus and exposes all legacy commands', async () => {
  const view = await editor()
  expect(host.querySelector('.ink-bubble')).toBeNull()
  act(() => view.dispatch({ selection: { anchor: 0, head: 2 } }))
  const slots = host.querySelectorAll<HTMLButtonElement>('.ink-bubble button')
  expect(Array.from(slots, (b) => b.ariaLabel)).toEqual([
    '加粗',
    '斜体',
    '高亮颜色',
    '词解/标记',
    '行内代码',
    '行内公式',
    '更多格式',
  ])
  act(() => slots[2].click())
  expect(host.querySelectorAll('.ink-colors button')).toHaveLength(7)
  act(() => slots[6].click())
  expect(host.querySelector('.ink-colors')).toBeNull()
  expect(host.querySelector('.ink-more')?.textContent).toContain('超链接')
  expect(filterBlocks('').map((item) => item[0])).toEqual(
    expect.arrayContaining(['h1', 'h2', 'quote', 'codeblock', 'mathblock', 'task', 'image']),
  )
  act(() => { view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})) })
  expect(host.querySelector('.ink-more')).toBeNull()
  expect(view.state.selection.main.empty).toBe(false)
  expect(host.querySelector('.ink-bubble')).not.toBeNull()
  act(() => view.dispatch({ selection: { anchor: 2 } }))
  expect(host.querySelector('.ink-bubble')).toBeNull()
})

it('keeps the trigger on Escape, ignores IME Enter and removes only the query on confirmation', async () => {
  const view = await editor()
  const type = async (text: string) => {
    await act(async () => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: text.length },
      })
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
  }
  const key = (key: string, isComposing = false) =>
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing, cancelable: true }))
    })
  await type('/bt')
  key('Escape')
  expect(view.state.doc.toString()).toBe('/bt')
  await type('正文 /bt')
  key('Enter', true)
  expect(view.state.doc.toString()).toBe('正文 /bt')
  key('ArrowDown')
  key('Enter')
  expect(view.state.doc.toString()).toBe('## 正文 ')
})

it('retains compact disabled task inputs in reading mode after sanitization', () => {
  const article = document.createElement('article')
  article.innerHTML = renderMarkdown('- [x] 已完成\n- [ ] 未完成\n\n<input type="text">', {
    interactiveCheckboxes: false,
  })
  expect(article.querySelectorAll('input')).toHaveLength(2)
  const tasks = article.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"]:disabled')
  expect(Array.from(tasks, task => task.checked)).toEqual([true, false])
})
