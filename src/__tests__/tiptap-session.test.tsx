import { tabId } from '../lib/utils'
import { badgeEditor } from './badgeEditorHelper'
import { promoteInlineImage } from '../lib/tiptap/mediaViews'
import { alignColumn, jumpEnd } from '../components/BlockTools'
import { OutlinePanel } from '../components/OutlinePanel'
import { exitBlock } from '../lib/tiptap/extensions'
import { markdownToTiptap, tiptapToMarkdown } from '../lib/tiptap/markdownCodec'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { EditorView } from '@codemirror/view'

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import type { Note } from '../types/note'
import TiptapEditor from '../components/TiptapEditor'
import type { EditorBridge, DocumentIndex } from '../lib/tiptap/documentIndex'
import { markPrefix } from '../lib/highlight'
import { getMeta, setMeta } from '../lib/db'
import { resolveNoteImageBlob } from '../lib/images'

vi.mock('../lib/db', () => ({ getMeta: vi.fn(async () => null), setMeta: vi.fn(async () => {}) }))
vi.mock('../lib/images', () => ({
  resolveImageUrlMap: vi.fn(async () => ({ urlMap: {}, objectUrls: [] })),
  resolveNoteImageBlob: vi.fn(async () => ({ blob: new Blob(), width: 640, height: 320 })),
}))
const host = document.createElement('div')
let root: ReturnType<typeof createRoot>
let index: DocumentIndex | undefined
const bridge = { current: null as EditorBridge | null }
const saved = vi.fn()
const picture =
  '![测试](local-img://image)\n<!--foliotip-figure:v1 width=mid align=center size=640x320-->'
const answer =
  markPrefix(undefined, { mode: 'answer', body: 'hidden-answer', id: 'qa', shape: 'dot' }) +
  '</mark>'
const node = () => host.querySelector('.tiptap') as HTMLElement & { editor: Editor }
const click = (sel: string) => act(() => host.querySelector<HTMLElement>(sel)!.click())
async function mount(content: string, readOnly = false) {
  const note = {
    id: 'test-' + expect.getState().currentTestName,
    content,
    title: 'Test',
    tags: [],
  } as unknown as Note
  await act(async () =>
    root.render(
      <TiptapEditor
        note={note}
        readOnly={readOnly}
        supabase={null}
        isOnline={false}
        allTags={[]}
        onAddTag={vi.fn()}
        onRemoveTag={vi.fn()}
        onDirty={vi.fn()}
        bridge={bridge}
        upload={vi.fn()}
        onTitleChange={vi.fn()}
        onContentChange={saved}
        onIndex={(v) => (index = v)}
      >
        <div>legacy editor</div>
      </TiptapEditor>,
    ),
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:img')
      static revokeObjectURL = vi.fn()
    },
  )
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  Reflect.deleteProperty(document, 'elementFromPoint')
  host.remove()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})
it.each([
  '<h1></h1>',
  '<h2></h2>',
  '<blockquote><p></p></blockquote>',
  '<ul><li><p></p></li></ul>',
  '<ol><li><p></p></li></ol>',
  '<pre><code></code></pre>',
  '<p></p><p></p>',
  '<p>正文</p>',
])('shows the writing guide only on a single empty paragraph, excluding %s', async (html) => {
  await mount('')
  const { editor } = node()
  const hasGuide = () => node().classList.contains('writing-empty')
  expect(hasGuide()).toBe(true)
  act(() => {
    editor.commands.setContent(html)
  })
  expect(hasGuide()).toBe(false)
  act(() => {
    editor.commands.clearContent()
  })
  expect(hasGuide()).toBe(true)
})

it('falls back before mounting unsafe HTML and preserves the source', async () => {
  await mount('<script>bad()</script>')
  expect(host.textContent).toContain('兼容模式')
  expect(host.textContent).toContain('legacy editor')
  expect(bridge.current).toBeNull()
  expect(saved).not.toHaveBeenCalled()
})
it('keeps the exact view, selection, document, undo history and scroll position', async () => {
  const md = 'abc\n\n- [ ] item'
  await mount(md)
  const el = node(),
    e = el.editor,
    scroll = host.querySelector('.folio-scroll')!
  act(() => {
    e.commands.insertContentAt(2, 'Z')
  })
  const { doc, selection } = e.state
  scroll.scrollTop = 125
  await mount(md, true)
  expect(node()).toBe(el)
  expect(e.isEditable).toBe(false)
  expect(scroll.scrollTop).toBe(125)
  expect(e.state.selection).toBe(selection)
  act(() => {
    e.commands.insertContent('bad')
  })
  click('input[type=checkbox]')
  expect(e.state.doc).toBe(doc)
  expect(saved).not.toHaveBeenCalled()
  await mount(md, false)
  act(() => {
    e.commands.undo()
  })
  expect(e.getText()).toContain('abc')
})
it('reads the latest unsaved snapshot once and echoes it without remounting', async () => {
  await mount('abc')
  const e = node().editor
  act(() => {
    e.commands.insertContentAt(4, '中')
  })
  expect(saved).not.toHaveBeenCalled()
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved).toHaveBeenCalledWith('abc中')
  await mount('abc中')
  expect(node().editor).toBe(e)
  expect(bridge.current!.flush()).toBe(true)
  expect(saved).toHaveBeenCalledOnce()
})
it('retains lightbox and caption geometry in both modes, disables caption writes', async () => {
  await mount(picture)
  const fig = host.querySelector('figure')!
  const cap = fig.querySelector('textarea')!
  expect(fig.dataset.width).toBe('medium')
  click('[title=窄]')
  click('[title=右]')
  act(() => {
    cap.value = '图注'
    cap.dispatchEvent(new Event('input'))
  })
  expect(fig.dataset.width).toBe('narrow')
  expect(fig.dataset.align).toBe('right')
  act(() => {
    bridge.current!.flush()
  })
  expect(saved.mock.calls[0][0]).toContain('caption=title')
  await mount(saved.mock.calls[0][0], true)
  expect(cap.readOnly).toBe(true)
  expect(host.querySelector('figure')).toBe(fig)
  click('.folio-frame')
  expect(host.querySelector('dialog p')?.textContent).toBe('图注')
  click('[aria-label=关闭预览]')
  expect(host.querySelector('dialog')).toBeNull()
})
it('keeps a single private answer popover accessible in read-only mode', async () => {
  await mount('正文' + answer, true)
  expect(host.innerHTML).not.toContain('hidden-answer')
  expect(index?.badges).toHaveLength(1)
  click('.ink-badge')
  expect(document.querySelectorAll('.badge-card')).toHaveLength(1)
  expect(document.querySelector('.badge-card')?.textContent).toContain('hidden-answer')
  expect(saved).not.toHaveBeenCalled()
})
it.each([false, true])('locates body hits by visible wiki labels (readOnly=%s)', async (readOnly) => {
  await mount('见[[调度算法|策略]]部分\n\n见部分', readOnly)
  const find = (term: string) => bridge.current!.searchTarget?.(undefined, term)
  expect(find('策略')?.textContent).toBe('见策略部分')
  expect(find('cl')?.textContent).toBe('见策略部分')
  expect(find('见策略部分')?.textContent).toBe('见策略部分')
  expect(find('见部分')?.textContent).toBe('见部分')
  expect(find('调度算法')).toBeNull()
})
it('defers hidden math, code and image requests and reveals ancestors from the outline', async () => {
  await mount(
    '# 一\n\n' +
      '正'.repeat(20001) +
      '\n\n# 二\n\n## 小节\n\n$x$\n\n' +
      picture +
      '\n\n~~~c\nint x;\n~~~',
  )
  expect(host.querySelector('.katex')).toBeNull()
  expect(host.querySelector('.ink-code-keyword')).toBeNull()
  expect(resolveNoteImageBlob).not.toHaveBeenCalled()
  const root = host.querySelector<HTMLElement>('.folio-scroll')!
  Object.defineProperty(root, 'scrollHeight', { value: 5000 })
  const heading = host.querySelector<HTMLElement>('.tiptap h2')!
  let position = 2000
  heading.getBoundingClientRect = () => new DOMRect(0, position - root.scrollTop, 200, 40)
  await act(async () => {
    bridge.current!.jump(index!.headings[2].line)
    await new Promise(requestAnimationFrame)
  })
  expect(root.scrollTop).toBe(1952)
  position += 350
  await new Promise(requestAnimationFrame)
  expect(root.scrollTop).toBe(2302)
  root.dispatchEvent(new Event('wheel'))
  position -= 500
  await new Promise(requestAnimationFrame)
  expect(root.scrollTop).toBe(2302)
  expect(host.querySelector('.katex')).toBeTruthy()
  expect(host.querySelector('.ink-code-keyword')).toBeTruthy()
  expect(resolveNoteImageBlob).toHaveBeenCalledOnce()
  expect(setMeta).toHaveBeenCalledWith(expect.stringContaining('test'), '[]')
  expect(saved).not.toHaveBeenCalled()
})
it('keeps Tab in read-only prose without changing the list', async () => {
  await mount('# Heading\n\n- first\n- second', true)
  const prose = host.querySelector<HTMLElement>('.ProseMirror')!
  await act(async () => {
    prose.focus()
    window.getSelection()!.selectAllChildren(prose.querySelectorAll('li p')[1])
  })
  for (const shiftKey of [false, true]) {
    const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true })
    prose.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(prose)
    expect(prose.querySelector('li li')).toBeNull()
  }
  expect(saved).not.toHaveBeenCalled()
})
it('restores local fold state without changing Markdown', async () => {
  vi.mocked(getMeta).mockResolvedValueOnce('["1-标题-1"]')
  await mount('# 标题\n\n文本')
  expect(host.querySelector('.folio-folded')?.textContent).toBe('文本')
  expect(host.querySelector<HTMLButtonElement>('.folio-fold')?.tabIndex).toBe(-1)
  click('.folio-fold')
  expect(host.querySelector('.folio-folded')).toBeNull()
  expect(saved).not.toHaveBeenCalled()
})
it('shows a desktop toolbar and applies bold to a real PM selection', async () => {
  await mount('abc')
  const e = node().editor
  await act(async () => {
    e.view.focus()
    e.commands.setTextSelection({ from: 1, to: 3 })
    await new Promise((r) => setTimeout(r, 36))
  })
  click('.ink-bubble [aria-label=加粗]')
  expect(host.querySelector('strong')?.textContent).toBe('ab')
})
it('clears mixed marks directly and runs inline commands only from More', async () => {
  await mount('**ab**==cd==`ef`')
  const e = node().editor
  const selectText = async () => {
    await act(async () => {
      e.view.focus()
      e.commands.setTextSelection(1)
      e.commands.setTextSelection({ from: 1, to: 7 })
      await new Promise((r) => setTimeout(r, 40))
    })
  }
  await selectText()
  const bar = host.querySelector('.ink-bubble')!
  expect(bar.querySelector('[aria-label="行内代码"], [aria-label="行内公式"]')).toBeNull()
  expect(bar.querySelector('[aria-label="清除格式"][title="清除格式"] .lucide-eraser')).toBeTruthy()
  expect(node().querySelectorAll('strong, mark, code')).toHaveLength(3)
  click('.ink-bubble [aria-label="清除格式"]')
  expect(node().querySelector('strong, mark, code')).toBeNull()
  const more = '.ink-bubble [aria-label="更多格式"]'
  await selectText()
  click(more)
  expect(host.querySelector('.ink-more')?.textContent).not.toContain('清除格式')
  click('.ink-more [data-action=code]')
  expect(node().querySelector('code')?.textContent).toBe('abcdef')
  await selectText()
  click(more)
  click('.ink-more [data-action=math]')
  expect(host.querySelector('form input')?.getAttribute('value')).toBe('abcdef')
})
it('uses the mobile dock and slash insertion commands', async () => {
  vi.stubGlobal('innerWidth', 390)
  await mount('')
  const e = node().editor
  await act(async () => {
    e.view.focus()
    e.commands.insertContent('/bg')
    await new Promise((r) => setTimeout(r, 36))
  })
  expect(host.querySelector('.ink-dock')).toBeTruthy()
  expect(host.querySelector('.ink-blocks')?.textContent).toContain('表格')
  click('.ink-blocks button')
  expect(host.querySelectorAll('td')).toHaveLength(6)
  expect(e.getText()).not.toContain('/bg')
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
})

it('prevents an incoming revision from overwriting a dirty editor or being overwritten', async () => {
  await mount('本地原文')
  const e = node().editor
  act(() => {
    e.commands.insertContentAt(1, '未保存')
  })
  await mount('远端原文')
  expect(node().editor).toBe(e)
  expect(e.getText()).toContain('未保存')
  act(() => {
    expect(bridge.current!.flush()).toBe(false)
  })
  expect(saved).not.toHaveBeenCalled()
  expect(host.querySelector('[role=alert]')?.textContent).toContain('下载私密草稿')
})
it('preserves pending edits on an unrepresentable write and resumes after undo', async () => {
  await mount('原文')
  const e = node().editor
  act(() => {
    // A literal dollar can now round-trip via TeX parentheses. Inline math cannot span lines.
    e.commands.insertContentAt(1, { type: 'inlineMath', attrs: { tex: 'a\nb' } })
  })
  act(() => {
    expect(bridge.current!.flush()).toBe(false)
  })
  expect(saved).not.toHaveBeenCalled()
  expect(bridge.current!.dirty()).toBe(true)
  act(() => {
    e.commands.undo()
  })
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved).toHaveBeenCalledWith('原文')
})
it('maps an upload onto the latest image without losing edits or recreating removed nodes', async () => {
  await mount('正文\n\n' + picture)
  const e = node().editor
  act(() => {
    e.commands.insertContentAt(1, '新')
  })
  act(() => {
    bridge.current!.replace('local-img://image', 'sb-img://user/x.webp')
  })
  expect(saved.mock.calls[0][0]).toContain('新正文')
  expect(saved.mock.calls[0][0]).toContain('sb-img://user/x.webp')
  await mount(saved.mock.calls[0][0])
  click('[title=删除]')
  act(() => {
    bridge.current!.replace('sb-img://user/x.webp', 'sb-img://user/y.webp')
  })
  expect(saved.mock.calls.at(-1)?.[0]).toBe('新正文')
  expect(host.querySelector('figure')).toBeNull()
})
it('opens a math field without exposing source delimiters and cancels without edits', async () => {
  await mount('关系 $a+b$。')
  click('.ink-math-inline')
  expect(host.querySelector<HTMLInputElement>('.folio-field input')?.value).toBe('a+b')
  click('.folio-field button[type=button]')
  expect(bridge.current!.dirty()).toBe(false)
  expect(host.querySelector('.tiptap')?.textContent).not.toContain('$a+b$')
})
function pointer(target: Element, type = 'touch') {
  const ev = new Event('pointerdown', { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'pointerType', { value: type })
  target.dispatchEvent(ev)
}
it.each([['mouse', 10]] as const)('places %s selection and palette below', async (type, gap) => {
  await mount('abc')
  const e = node().editor
  vi.spyOn(e.view, 'coordsAtPos').mockReturnValue({ left: 300, right: 300, top: 220, bottom: 244 })
  await act(async () => {
    pointer(host, type)
    e.view.focus()
    e.commands.setTextSelection({ from: 1, to: 3 })
    await new Promise((r) => setTimeout(r, 40))
  })
  expect(host.querySelector<HTMLElement>('.ink-tools')?.style.top).toBe(244 + gap + 'px')
  click('[aria-label="高亮颜色"]')
  expect(host.querySelector<HTMLElement>('.ink-colors')?.style.top).toBe('42px')
  click('[aria-label="更多格式"]')
  expect(host.querySelector<HTMLElement>('.ink-more')?.style.top).toBe('42px')
})
for (const engine of ['CM', 'PM']) {
  it.each(['bold', 'color', 'badge'])(
    engine + ' restores a collapsed mobile range for %s',
    async (action) => {
      vi.stubGlobal('innerWidth', 390)
      if (engine === 'PM') await mount('abcdef')
      else
        await act(async () =>
          root.render(
            <MarkdownEditor
              noteId="mobile"
              title=""
              content="abcdef"
              tags={[]}
              allTags={[]}
              editorMode="live"
              supabase={null}
              isOnline={false}
              onContentChange={saved}
              onTitleChange={vi.fn()}
              onAddTag={vi.fn()}
              onRemoveTag={vi.fn()}
              onUploadImageFile={vi.fn()}
            />,
          ),
        )
      expect(host.querySelector('.jump-end')).toBeTruthy()
      const e = node()?.editor
      const cm = e ? null : EditorView.findFromDOM(host.querySelector('.cm-content')!)!
      act(() => {
        if (cm) {
          cm.focus()
          cm.dispatch({ selection: { anchor: 0, head: 3 } })
        } else {
          e.view.focus()
          e.commands.setTextSelection({ from: 1, to: 4 })
        }
      })
      async function tap(sel: string) {
        const button = host.querySelector<HTMLElement>(sel)!
        act(() => pointer(button))
        await act(async () => {
          if (cm) {
            cm.contentDOM.blur()
            cm.dispatch({ selection: { anchor: 6 } })
          } else {
            e.view.dom.blur()
            e.commands.setTextSelection(7)
          }
          await new Promise((r) => setTimeout(r, 35))
        })
        expect(button.isConnected).toBe(true)
        act(() => button.click())
      }
      if (action === 'badge') {
        await tap('[aria-label="词解/标记"]')
        expect(host.querySelector('.badge-modal')?.textContent).toContain('悬停在词上查看释义')
      } else if (action === 'bold') {
        await tap('[aria-label="加粗"]')
        if (cm) expect(cm.state.doc.toString()).toBe('**abc**def')
        else expect(host.querySelector('strong')?.textContent).toBe('abc')
      } else {
        await tap('[aria-label="高亮颜色"]')
        await tap('.ink-colors button:nth-of-type(2)')
        if (cm) expect(cm.state.doc.toString()).toMatch(/>abc<\/mark>def$/)
        else expect(e.state.doc.rangeHasMark(1, 4, e.schema.marks.mildlinerHighlight)).toBe(true)
      }
    },
  )
}

it.each(['touch', 'pen'])('uses a direct palette on wide %s devices', async (type) => {
  vi.stubGlobal('innerWidth', 820)
  await mount('abcdef')
  act(() => {
    pointer(host, type)
    node().editor.view.focus()
    node().editor.commands.setTextSelection({ from: 1, to: 4 })
  })
  expect(host.querySelectorAll('.ink-tablet .ink-dot')).toHaveLength(6)
  expect(host.querySelector<HTMLElement>('.ink-tablet')?.style.bottom).toBe('28px')
  expect(host.querySelector('.ink-bubble')).toBeNull()
  click('.ink-dot')
  expect(host.querySelector('mark')?.textContent).toBe('abc')
})
it('restricts reading annotations to marks and persists them', async () => {
  await mount('abcdef', true)
  const e = node().editor
  act(() => {
    e.commands.setTextSelection({ from: 1, to: 4 })
  })
  expect(node().contentEditable === 'true').toBe(false)
  expect(host.querySelectorAll('.ink-study .ink-dot')).toHaveLength(6)
  for (const dot of host.querySelectorAll<HTMLElement>('.ink-dot')) {
    act(() => dot.click())
    expect(host.querySelector('mark')?.textContent).toBe('abc')
    act(() => {
      expect(bridge.current!.flush()).toBe(true)
    })
    expect(saved.mock.lastCall?.[0]).toContain('>abc</mark>def')
  }
  click('[aria-label="清除高亮"]')
  expect(host.querySelector('mark')).toBeNull()
  click('[aria-label="加粗"]')
  expect(host.querySelector('strong')?.textContent).toBe('abc')
  act(() => {
    e.view.dispatch(e.state.tr.insertText('oops').setMeta('folioReadOnlyAnnotation', true))
  })
  expect(e.getText()).toBe('abcdef')
  click('[aria-label="词解/标记"]')
  act(() => { badgeEditor(host).commands.setContent('definition') })
  click('.badge-modal [type=submit]')
  expect(host.querySelector('.ink-gloss')?.textContent).toBe('abc')
  expect(index?.badges[0]?.badge.body).toBe('definition')
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved.mock.lastCall?.[0]).toContain('definition')
  expect(e.isEditable).toBe(false)
})
const shortWord = (word: string) =>
  markPrefix(undefined, { mode: 'gloss', shape: 'dot', body: 'definition', id: 'short' }) +
  word +
  '</mark>'
it('opens a touch editing sheet only through the active dock action', async () => {
  await mount(shortWord('复习') + 'abc')
  const el = host.querySelector<HTMLElement>('.ink-gloss')!
  expect(el.dataset.shortGloss).toBe('true')
  act(() => {
    pointer(el)
    node().editor.view.focus()
    node().editor.commands.setTextSelection(2)
  })
  click('.ink-gloss')
  expect(document.querySelector('.folio-sheet')).toBeNull()
  click('[data-gloss-active]')
  expect(document.querySelector('.folio-sheet')?.textContent).toContain('definition')
})
it('gives a single reading character a ten pixel touch margin', async () => {
  await mount(shortWord('忆') + 'abc', true)
  const el = host.querySelector<HTMLElement>('.ink-gloss')!
  expect(el.dataset.shortGloss).toBe('true')
  Object.defineProperty(el, 'getClientRects', { value: () => [new DOMRect(20, 20, 16, 18)] })
  act(() => pointer(host))
  const tap = (x: number) =>
    act(() => {
      el.parentElement!.dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: x, clientY: 25 }),
      )
    })
  tap(47)
  expect(document.querySelector('.folio-sheet')).toBeNull()
  tap(46)
  expect(document.querySelector('.folio-sheet')).toBeTruthy()
})

it('edits and removes an existing reading gloss without changing text', async () => {
  await mount(shortWord('忆') + 'abc', true)
  const e = node().editor
  act(() => pointer(host))
  click('.ink-gloss')
  act(() => document.querySelector<HTMLButtonElement>('.folio-sheet [aria-label="编辑"]')!.click())
  act(() => { badgeEditor(host).commands.setContent('updated') })
  click('.badge-modal [type=submit]')
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved.mock.lastCall?.[0]).toContain('updated')
  click('.ink-gloss')
  act(() => document.querySelector<HTMLButtonElement>('.folio-sheet [aria-label="删除"]')!.click())
  expect(host.querySelector('.ink-gloss')).toBeNull()
  expect(e.getText()).toBe('忆abc')
  expect(e.isEditable).toBe(false)
})

it.each([
  ['正文 $x$。', '.ink-math-inline'],
  ['前文\n\n$$\nx\n$$', '.ink-math-block'],
])('removes blank TeX safely in %s', async (md, sel) => {
  await mount(md)
  click(sel)
  const field = host.querySelector('.folio-field input, .folio-field textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, '  ')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    field.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(host.querySelector(sel)).toBeNull()
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved.mock.lastCall?.[0]).not.toContain('$')
})
it('opens inline slash commands after an anchor in a long paragraph', async () => {
  await mount('正文'.repeat(40) + answer)
  const e = node().editor
  await act(async () => {
    e.view.focus()
    e.commands.insertContentAt(e.state.doc.content.size - 1, ' /da')
    await new Promise((r) => setTimeout(r, 45))
  })
  expect(host.querySelector('.ink-blocks')?.textContent).toContain('折叠答案')
})
it('reserves space for three orbs without changing Markdown', async () => {
  const mock = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.parentElement
  })
  try {
    await mount('正文' + answer + answer.replace('qa', 'q2') + answer.replace('qa', 'q3'))
    expect(
      host.querySelector<HTMLElement>('.tiptap p')?.style.getPropertyValue('--orb-space'),
    ).toBe('92px')
    expect(bridge.current!.dirty()).toBe(false)
  } finally {
    mock.mockRestore()
  }
})
it('backs up dirty conflicting content on unmount', async () => {
  await mount('原文')
  act(() => {
    node().editor.commands.insertContentAt(1, '本地修改')
  })
  await mount('远端版本')
  act(() => root.render(null))
  const key = 'folio:unsaved:undefined:test-' + expect.getState().currentTestName + ':' + tabId
  expect(localStorage.getItem(key)).toContain('本地修改')
  localStorage.removeItem(key)
  expect(saved).not.toHaveBeenCalled()
})
it('saves a Shift+Enter in a GFM data cell', async () => {
  await mount('| A | B |\n| --- | --- |\n| first | second |')
  const e = node().editor
  act(() => {
    e.view.focus()
    const pos = e.view.posAtDOM(host.querySelector('td p')!, 0)
    e.commands.setTextSelection(pos + 2)
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved.mock.lastCall?.[0]).toContain('fi<br>rst')
})

it('normalizes pasted block boundaries in the caption input before saving', async () => {
  await mount(picture)
  const cap = host.querySelector('figure textarea') as HTMLTextAreaElement
  act(() => {
    cap.value = '说明\n\n# 小标题'
    cap.dispatchEvent(new Event('input'))
  })
  expect(cap.value).toBe('说明 # 小标题')
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
})
it('ignores a detached DOM selection during reading', async () => {
  await mount('abc', true)
  const e = node().editor
  const range = document.createRange()
  range.selectNodeContents(host.querySelector('.tiptap p')!)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  const pos = vi.spyOn(e.view, 'posAtDOM').mockImplementation(() => {
    throw new RangeError('detached')
  })
  act(() => {
    document.dispatchEvent(new Event('selectionchange'))
  })
  expect(pos).toHaveBeenCalled()
  expect(e.getText()).toBe('abc')
  expect(bridge.current?.dirty()).toBe(false)
  expect(host.querySelector('.folio-alert')).toBeNull()
  sel.removeAllRanges()
})

it('aligns a whole column and jumps out of the final table', async () => {
  await mount('| A | B |\n| --- | --- |\n| x | y |')
  const e = node().editor
  act(() => {
    e.commands.setTextSelection(e.view.posAtDOM(host.querySelector('td p')!, 0))
    alignColumn(e, 'center')
  })
  expect(host.querySelector('.table-tools')).toBeTruthy()
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(saved.mock.lastCall![0]).toContain(':---:')
  act(() => {
    e.commands.addRowAfter()
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(host.querySelectorAll('tr')).toHaveLength(3)
  act(() => {
    jumpEnd(e)
  })
  expect(e.state.doc.lastChild?.type.name).toBe('paragraph')
})
it('exits a code block and appends paragraphs below trailing blocks', async () => {
  await mount('~~~python\nx\n~~~')
  const e = node().editor
  act(() => {
    e.commands.setTextSelection(1)
    exitBlock(e)
  })
  expect(e.state.doc.childCount).toBe(2)
  act(() => {
    e.commands.undo()
  })
  act(() => {
    node().dispatchEvent(new MouseEvent('click', { clientY: 400, bubbles: true }))
  })
  expect(e.state.doc.lastChild?.type.name).toBe('paragraph')
})
it('pastes a URL over a word and renders pasted Markdown', async () => {
  await mount('word')
  const e = node().editor
  const paste = (text: string) => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: (key: string) => (key === 'text/plain' ? text : '') },
    })
    node().dispatchEvent(event)
  }
  act(() => {
    e.commands.setTextSelection({ from: 1, to: 5 })
    paste('https://example.org')
  })
  expect(host.querySelector('a')?.textContent).toBe('word')
  act(() => {
    e.commands.setTextSelection(2)
    const a = host.querySelector('a')!
    e.view.someProp('handleClick', (fn) =>
      fn(e.view, 2, { target: a, preventDefault: vi.fn() } as unknown as MouseEvent),
    )
  })
  expect(host.querySelector('.link-tools')).toBeTruthy()
  click('[title="取消链接"]')
  act(() => {
    e.commands.selectAll()
    paste('# 标题\n\n**内容**')
  })
  expect(host.querySelector('h1')?.textContent).toContain('标题')
})
it('persists keyboard resizing on the right', () => {
  act(() =>
    root.render(<OutlinePanel isOpen headings={[]} onSelectHeading={vi.fn()} onClose={vi.fn()} />),
  )
  act(() => {
    host
      .querySelector('[role=separator]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  })
  expect(localStorage.getItem('inkflow_right_sidebar_width')).toBe('276')
  localStorage.removeItem('inkflow_right_sidebar_width')
})
it('edits a badge with sanitized math', async () => {
  await mount(shortWord('字'))
  click('.ink-gloss')
  act(() => document.querySelector<HTMLButtonElement>('.badge-card [aria-label="编辑"]')!.click())
  act(() => { badgeEditor(host).view.pasteText('**例子** $x$', new Event('paste') as ClipboardEvent) })
  expect(host.querySelector('.badge-editor .katex')).toBeTruthy()
})

it('moves from the last table cell into a fresh aligned row on Tab', async () => {
  await mount('| A | B |\n| --- | :---: |\n| x | y |')
  const e = node().editor
  act(() => {
    e.view.focus()
    e.commands.setTextSelection(e.view.posAtDOM(host.querySelectorAll('td p')[1], 0))
    node().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }),
    )
  })
  expect(host.querySelectorAll('tr')).toHaveLength(3)
  expect(e.state.selection.$from.index(2)).toBe(0)
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
})
it('handles a second Enter at the end of code and verifies the resulting Markdown', async () => {
  await mount('~~~js\nfoo\n~~~')
  const e = node().editor
  act(() => {
    e.view.focus()
    e.commands.setTextSelection(4)
    for (let i = 0; i < 2; i++)
      node().dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
  })
  expect(e.state.doc.lastChild?.type.name).toBe('paragraph')
  act(() => {
    expect(bridge.current!.flush()).toBe(true)
  })
})

it('diagnoses multiple lines and lets a corrected session retry', async () => {
  await mount('hello\n\n<div>x</div>\n\n<!-- note -->')
  await click('.compat-trigger')
  expect(host.textContent).toContain('第 3 行')
  expect(host.textContent).toContain('第 5 行')
  await mount('hello')
  await click('.compat-retry')
  expect(node()).toBeTruthy()
})
it('promotes an inline image while preserving both sides', async () => {
  await mount('a![alt](local-img://a)b')
  const e = node().editor
  act(() => {
    expect(promoteInlineImage(e, 2)).toBe(true)
  })
  expect(e.getJSON().content?.map((n) => n.type)).toEqual(['paragraph', 'figureImage', 'paragraph'])
  expect(e.getText().replace(/\s/g, '')).toBe('ab')
})

it.each([true, false])(
  'shows the jump on first layout and hides at 48px, reading=%s',
  async (reading) => {
    await mount('hello', reading)
    const scroll = host.querySelector('.folio-scroll')!
    Object.defineProperties(scroll, { clientHeight: { value: 600 }, scrollHeight: { value: 649 } })
    const tick = async () => {
      scroll.dispatchEvent(new Event('scroll'))
      await new Promise(requestAnimationFrame)
    }
    await tick()
    const jump = host.querySelector<HTMLButtonElement>('.jump-end')!
    expect(jump.disabled).toBe(false)
    scroll.scrollTop = 1
    await tick()
    expect(jump.disabled).toBe(true)
  },
)

it('corrects a late layout shift and stops following on manual scroll', async () => {
  await mount('hello', true)
  const scroll = host.querySelector<HTMLElement>('.folio-scroll')!
  Object.defineProperties(scroll, { clientHeight: { value: 600 }, scrollHeight: { value: 1000 } })
  scroll.dispatchEvent(new Event('scroll'))
  await new Promise(requestAnimationFrame)
  await click('.jump-end')
  scroll.dispatchEvent(new Event('load'))
  await new Promise((resolve) => setTimeout(resolve, 220))
  expect(scroll.scrollTop).toBe(1000)
  window.dispatchEvent(new Event('wheel'))
  scroll.scrollTop = 20
  scroll.dispatchEvent(new Event('load'))
  await new Promise((resolve) => setTimeout(resolve, 220))
  expect(scroll.scrollTop).toBe(20)
})

it.each([
  'a![alt](local-img://a)b',
  'a ![alt](local-img://a) b',
  'a\n![alt](local-img://a)\nb',
  '![alt](sb-img://a "title")b',
  'a![alt](https://example.com/a)',
  '![alt](local-img://a)![alt](local-img://b)',
  '4. **用户（users）**：人、机器、其他计算机![图片](local-img://a)',
  '- ![](local-img://a)b',
  '> a![](local-img://a)b',
  '- a![图](local-img://a "title")b\n- c',
  'a  \n![图](local-img://a)  \nb',
  shortWord('词') +
    markPrefix(undefined, { mode: 'note', body: 'note', shape: 'dot', id: 'note' }) +
    '</mark>![](sb-img://a)正文',
  '**bold** *abc* `code` $x$ ==hi== ' + answer + '![](local-img://a)b',
])('saves promoted %s', async (md) => {
  await mount(md)
  const e = node().editor
  act(() => {
    let pos = -1
    e.state.doc.descendants((n, p) => {
      if (n.type.name === 'inlineImage') pos = p
    })
    expect(promoteInlineImage(e, pos)).toBe(true)
    expect(bridge.current!.flush()).toBe(true)
    e.state.doc.descendants((n, p) => {
      if (n.type.name === 'figureImage') pos = p
    })
    e.view.dispatch(
      e.state.tr.setNodeMarkup(pos, undefined, {
        ...e.state.doc.nodeAt(pos)!.attrs,
        caption: '图注 *1*',
        width: 'medium',
        align: 'right',
      }),
    )
    expect(bridge.current!.flush()).toBe(true)
    expect(saved.mock.lastCall![0]).toContain('width=mid align=right')
  })
})
it('protects images in table cells', async () => {
  await mount('| img |\n| --- |\n| a![](local-img://a) |')
  const e = node().editor
  e.state.doc.descendants((n, p) => {
    if (n.type.name === 'inlineImage') expect(promoteInlineImage(e, p)).toBe(false)
  })
  expect(
    host.querySelector<HTMLButtonElement>('.folio-inline-image .folio-figure-tools button')
      ?.disabled,
  ).toBe(true)
})

it('keeps selection when indenting and lifting from the compact menu', async () => {
  vi.stubGlobal('scrollBy', vi.fn())
  await mount('- one\n- two\n\nend')
  const e = node().editor
  vi.spyOn(e.view, 'coordsAtPos').mockReturnValue({ left: 300, right: 300, top: 220, bottom: 244 })
  async function openMenu(word: string) {
    await act(async () => {
      let from = 0
      e.state.doc.descendants((n, p) => {
        if (n.text === word) from = p
      })
      pointer(host, 'mouse')
      e.view.focus()
      e.commands.setTextSelection({ from, to: from + 3 })
      await new Promise((r) => setTimeout(r, 40))
    })
    await click('button[aria-label="更多格式"]')
  }
  await openMenu('one')
  expect(host.querySelector<HTMLButtonElement>('[data-action=indent]')?.disabled).toBe(true)
  await click('button[aria-label="更多格式"]')
  await openMenu('two')
  expect(host.querySelectorAll('.ink-bubble button')).toHaveLength(6)
  await click('[data-action=indent]')
  expect(host.querySelector('li li')?.textContent).toBe('two')
  await openMenu('two')
  await click('[data-action=outdent]')
  expect(host.querySelector('li li')).toBeNull()
  expect(e.state.doc.textBetween(e.state.selection.from, e.state.selection.to)).toBe('two')
  await openMenu('end')
  await click('[data-action=indent]')
  expect(host.querySelector('li li')?.textContent).toBe('end')
})

it('indents and lifts a task at the mobile caret and indents a plain paragraph', async () => {
  vi.stubGlobal('innerWidth', 390)
  vi.stubGlobal('scrollBy', vi.fn())
  await mount('正文\n\n- [ ] one\n- [x] two')
  const e = node().editor
  act(() => {
    e.view.focus()
    e.commands.setTextSelection(1)
  })
  const more = '.ink-dock [aria-label="更多格式"]'
  await click(more)
  expect(host.querySelectorAll('.ink-list-indent button:disabled')).toHaveLength(1)
  await click('[data-action=indent]')
  expect(host.querySelector('li p')?.textContent).toBe('正文')
  await click(more)
  await click('[data-action=outdent]')
  act(() => {
    e.commands.focus('end')
  })
  for (const action of ['indent', 'outdent']) {
    await click(more)
    const selector = '[data-action=' + action + ']'
    act(() => pointer(host.querySelector(selector)!))
    await click(selector)
    expect(e.state.selection.$from.parent.textContent).toBe('two')
    expect(!!host.querySelector('li li')).toBe(action === 'indent')
    expect(host.querySelector('li[data-checked=true] p')?.textContent).toBe('two')
    act(() => {
      expect(bridge.current!.flush()).toBe(true)
    })
  }
})

it('preserves decoded inline and block ratios across eviction', async () => {
  let notify!: (entries: Partial<IntersectionObserverEntry>[]) => void
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  const decode = vi.fn(async () => {})
  vi.stubGlobal('Image', class extends Image {
    override decode = decode
    constructor() {
      super()
      Object.defineProperties(this, {
        naturalWidth: { value: 9000 },
        naturalHeight: { value: 6000 },
      })
    }
  })
  await mount('inline ![a](local-img://a) text\n\n' + picture)
  const nodes = Array.from(host.querySelectorAll<HTMLElement>('.folio-inline-image, .folio-figure'))
  expect(nodes).toHaveLength(2)
  const enter = (isIntersecting: boolean) => act(async () => {
    notify(nodes.map(target => ({ target, isIntersecting, boundingClientRect: new DOMRect() })))
  })
  await enter(true)
  expect(decode).toHaveBeenCalledTimes(2)
  for (const node of nodes) expect(node.querySelector('img')?.decoding).toBe('async')
  await enter(false)
  for (const node of nodes) {
    expect(node.querySelector('img')).toBeNull()
    expect(node.querySelector<HTMLElement>('.folio-frame')!.style.aspectRatio).toBe('9000 / 6000')
  }
})

it.each(['MsoNormal', 'MsoPowerPoint', 'wps-text'])(
  'saves %s HTML after paste, bold and heading',
  async (cls) => {
    await mount('')
    const e = node().editor
    act(() => {
      e.view.pasteHTML(
        '<p class="' +
          cls +
          '">&nbsp;\ufeffPeterson’s\vSolution\u2003\u3000\u2028\r</p><p><strong>text&nbsp;</strong></p><p><span style="font-weight:700">text&nbsp;</span></p><p><br></p><p> </p>',
        new Event('paste') as ClipboardEvent,
      )
      expect(bridge.current!.flush()).toBe(true)
      expect(node().querySelectorAll('strong')).toHaveLength(2)
      e.commands.setTextSelection({ from: 1, to: e.state.doc.firstChild!.nodeSize - 1 })
      e.commands.setBold()
      expect(bridge.current!.flush()).toBe(true)
      e.commands.setHeading({ level: 3 })
      expect(bridge.current!.flush()).toBe(true)
      expect(saved.mock.lastCall?.[0]).toContain('### **Peterson’s Solution**')
    })
  },
)

function dispatchClipboardPaste(
  dom: HTMLElement,
  { plain = '', html = '' }: { plain?: string; html?: string },
) {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      getData: (type: string) =>
        type === 'text/plain' ? plain : type === 'text/html' ? html : '',
    },
  })
  dom.dispatchEvent(event)
}

it('pastes a table with extra cells as text without losing the last cell on save', async () => {
  await mount('')
  const plain = '| 章节 | 进度 |\n| --- | --- |\n| [[微积分|导数]] | 已完成 |'
  act(() => {
    dispatchClipboardPaste(node(), { plain })
    expect(bridge.current!.flush()).toBe(true)
  })
  expect(node().editor.getText({ blockSeparator: '\n' })).toBe(plain)
  expect(saved.mock.lastCall?.[0]).toContain('已完成')
})

it('renders pasted inline and block math from both text/plain and text/html clipboards', async () => {
  await mount('')
  const e = node().editor
  const cases: Array<{ plain: string; html?: string; expectedType: string; expectedMd: string }> = [
    { plain: '$123$', expectedType: 'inlineMath', expectedMd: '$123$' },
    { plain: '$E=mc^2$', expectedType: 'inlineMath', expectedMd: '$E=mc^2$' },
    { plain: '$a+b$', expectedType: 'inlineMath', expectedMd: '$a+b$' },
    {
      plain: '$$a^2+b^2=c^2$$',
      expectedType: 'blockMath',
      expectedMd: '$$\na^2+b^2=c^2\n$$',
    },
    {
      plain: '$123$',
      html: '<span>$123$</span>',
      expectedType: 'inlineMath',
      expectedMd: '$123$',
    },
    {
      plain: '$E=mc^2$',
      html: '<p>$E=mc^2$</p>',
      expectedType: 'inlineMath',
      expectedMd: '$E=mc^2$',
    },
    {
      plain: '$a_1 + b_2$ and $x * y * z$',
      html: '<p>$a_1 + b_2$ and $x * y * z$</p>',
      expectedType: 'inlineMath',
      expectedMd: '$a_1 + b_2$ and $x * y * z$',
    },
    {
      plain: '已知 $a=1$ 且 $b=2$',
      html: '<p>已知 $a=1$ 且 $b=2$</p>',
      expectedType: 'inlineMath',
      expectedMd: '已知 $a=1$ 且 $b=2$',
    },
    {
      plain: '$$a^2+b^2=c^2$$',
      html: '<p>$$a^2+b^2=c^2$$</p>',
      expectedType: 'blockMath',
      expectedMd: '$$\na^2+b^2=c^2\n$$',
    },
  ]

  for (const c of cases) {
    act(() => {
      e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
      e.commands.focus(1)
      dispatchClipboardPaste(e.view.dom, { plain: c.plain, html: c.html })
    })
    const json = e.getJSON()
    expect(JSON.stringify(json), `case ${c.plain} (${c.html ? 'html' : 'plain'})`).toContain(
      `"type":"${c.expectedType}"`,
    )
    expect(JSON.stringify(json), `case ${c.plain} no italic`).not.toContain('"type":"italic"')
    expect(tiptapToMarkdown(json), `roundtrip ${c.plain}`).toBe(c.expectedMd)
  }
})

it('protects currency, inline code, code blocks, escapes, and Ctrl+Shift+V literal paste from math conversion', async () => {
  await mount('')
  const e = node().editor

  // Currency stays literal (plain & HTML)
  for (const payload of [
    { plain: 'It costs $5 and $10.' },
    { plain: 'It costs $5 and $10.', html: '<p>It costs $5 and $10.</p>' },
    { plain: '价格 $100 或 $200', html: '<p>价格 $100 或 $200</p>' },
    { plain: '\\$123\\$', html: '<p>\\$123\\$</p>' },
  ]) {
    act(() => {
      e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
      e.commands.focus(1)
      dispatchClipboardPaste(e.view.dom, payload)
    })
    expect(JSON.stringify(e.getJSON()), JSON.stringify(payload)).not.toContain('Math')
  }

  // Mixed currency + math keeps $5 literal and renders $a$
  act(() => {
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
    e.commands.focus(1)
    dispatchClipboardPaste(e.view.dom, {
      plain: 'It costs $5. Formula: $a$.',
      html: '<p>It costs $5. Formula: $a$.</p>',
    })
  })
  const mixedJson = e.getJSON()
  expect(mixedJson.content![0].content!.filter((n) => n.type === 'inlineMath')).toHaveLength(1)
  expect(tiptapToMarkdown(mixedJson)).toContain('\\$5')
  expect(tiptapToMarkdown(mixedJson)).toContain('$a$')

  // Inline <code> protects $a$ while allowing sibling $b$ to render
  act(() => {
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
    e.commands.focus(1)
    dispatchClipboardPaste(e.view.dom, {
      plain: '$a$ and $b$',
      html: '<p><code>$a$</code> and $b$</p>',
    })
  })
  const inlineCodeJson = JSON.stringify(e.getJSON())
  expect(inlineCodeJson).toContain('"type":"code"')
  expect(inlineCodeJson).toContain('"tex":"b"')
  expect(inlineCodeJson).not.toContain('"tex":"a"')

  // Inside codeBlock stays literal
  act(() => {
    e.commands.setContent({
      type: 'doc',
      content: [{ type: 'codeBlock', attrs: { language: 'md' } }],
    })
    e.commands.focus(1)
    dispatchClipboardPaste(e.view.dom, { plain: '$123$', html: '<span>$123$</span>' })
  })
  expect(JSON.stringify(e.getJSON())).not.toContain('Math')
  expect(e.state.doc.textContent).toBe('$123$')

  // Escaped pipe inside table cell math ($a\|b$) stays literal so round-trip save succeeds
  act(() => {
    e.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [{ type: 'tableHeader', attrs: { align: null }, content: [{ type: 'paragraph' }] }],
            },
            {
              type: 'tableRow',
              content: [{ type: 'tableCell', attrs: { align: null }, content: [{ type: 'paragraph' }] }],
            },
          ],
        },
      ],
    })
    e.commands.focus(e.state.doc.content.size - 3)
    dispatchClipboardPaste(e.view.dom, { plain: '$a\\|b$', html: '<span>$a\\|b$</span>' })
  })
  expect(JSON.stringify(e.getJSON())).not.toContain('inlineMath')
  expect(() => tiptapToMarkdown(e.getJSON())).not.toThrow()

  // HardBreak (<br>) inside $x<br>y$ end must NOT swallow U+FFFC into inlineMath
  act(() => {
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
    e.commands.focus(1)
    dispatchClipboardPaste(e.view.dom, {
      plain: '$x\ny$ end',
      html: '<p>$x<br>y$ end</p>',
    })
  })
  const brJson = JSON.stringify(e.getJSON())
  expect(brJson).not.toContain('inlineMath')
  expect(brJson).not.toContain('\\ufffc')
  expect(brJson).toContain('"type":"hardBreak"')

  // Mid-line $$a^2$$ tail must NOT be silently rewritten into inline $a^2$
  act(() => {
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
    e.commands.focus(1)
    dispatchClipboardPaste(e.view.dom, {
      plain: '$$a^2$$ tail',
      html: '<p>$$a^2$$ tail</p>',
    })
  })
  expect(JSON.stringify(e.getJSON())).not.toContain('Math')
  expect(e.state.doc.textContent).toBe('$$a^2$$ tail')

  // Ctrl+Shift+V literal paste stays literal
  act(() => {
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] })
    e.commands.focus(1)
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    dispatchClipboardPaste(e.view.dom, { plain: '$123$', html: '<span>$123$</span>' })
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'Shift', keyCode: 16, bubbles: true }),
    )
  })
  expect(JSON.stringify(e.getJSON())).not.toContain('Math')
  expect(e.state.doc.textContent).toBe('$123$')
})
it.each([true, false])('trims slash heading with prefix %s', async (prefix) => {
  await mount('Peterson’s Solution')
  const e = node().editor
  await act(async () => {
    e.view.focus()
    if (prefix) {
      e.commands.insertContentAt(1, '/h3 ')
      e.commands.setTextSelection(4)
    } else e.commands.insertContentAt(e.state.doc.content.size - 1, ' /h3')
    await new Promise((r) => setTimeout(r, 50))
  })
  click('.ink-blocks button')
  expect(node().querySelector('h3')?.textContent).toBe('Peterson’s Solution')
})

it('uses a wrapping heading only while reading', async () => {
  await mount('Body', true)
  const heading = host.querySelector('h1')!
  expect(heading.textContent).toBe('Test')
  expect(heading.style.overflowWrap).toBe('anywhere')
  expect(host.querySelector('input[aria-label="笔记标题"]')).toBeNull()
  await mount('Body')
  expect(host.querySelector<HTMLInputElement>('input[aria-label="笔记标题"]')?.value).toBe('Test')
})

it.each([
  { plain: '\\[a\\]\\[b\\]', count: 2 },
  { plain: '\\[ 1024\\times4KB=4096KB \\]\\[ =\\boxed{4MB} \\]', count: 2 },
  { plain: '文字 \\[x\\] 文字', count: 1 },
  { plain: '\\[a\\] \\[b\\]', html: '<p>\\[a\\] \\[b\\]</p>', count: 2 },
  { plain: 'a\\(x\\)', html: '<p>a\\(x\\)</p>', count: 1 },
  { plain: '\\[\na+b\n\\]', count: 1 },
  { plain: 'x', html: '<span data-tex="x">visual</span>', count: 1 },
  {
    plain: 'y',
    html: '<div class="katex-display"><span class="katex"><math><annotation encoding="application/x-tex">y</annotation></math><span class="katex-html">duplicate</span></span></div>',
    count: 1,
  },
  {
    plain: 'duplicate',
    html: '<p><strong>before</strong><span class="katex"><math><annotation encoding="application/x-tex">x</annotation></math><span class="katex-html">duplicate</span></span></p>',
    count: 1,
  },
])('pastes math without duplicate layers $plain', async ({ plain, html, count }) => {
  await mount('')
  const e = node().editor
  act(() => dispatchClipboardPaste(e.view.dom, { plain, html }))
  const json = e.getJSON()
  expect(JSON.stringify(json.content).match(/Math"/g)).toHaveLength(count)
  expect(tiptapToMarkdown(json)).not.toContain('duplicate')
  if (plain === 'duplicate') expect(tiptapToMarkdown(json)).toContain('**before**')
})
it('keeps literal TeX after saving and reopening', async () => {
  await mount('')
  const e = node().editor
  act(() => {
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    dispatchClipboardPaste(e.view.dom, { plain: '\\[a\\]' })
  })
  expect(tiptapToMarkdown(e.getJSON())).toBe('\\\\\\[a\\\\\\]')
})
it('retains LF when editing display math', async () => {
  await mount('\\[\na\nb\n\\]')
  click('.ink-math-block')
  const field = host.querySelector('textarea')!
  expect(field.value).toBe('a\nb')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'a\nb\nc',
    )
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
    )
  })
  expect(node().editor.getJSON().content![0].attrs?.tex).toBe('a\nb\nc')
})

it('round trips a mixed AI response with code, inline and consecutive display formulas', async () => {
  await mount('')
  const e = node().editor
  const html = String.raw`<pre><code>地址1024 -> 4KB</code></pre><p><strong>第二步</strong></p><p>每个地址指向 <code>4KB</code>，共 \(1024\) 项</p><p>\[ 1024\times4KB=4096KB \]\[ =\boxed{4MB} \]</p>`
  act(() => dispatchClipboardPaste(e.view.dom, { plain: '第二步 \\(1024\\) \\[a\\]\\[b\\]', html }))
  const json = e.getJSON()
  expect(json.content?.filter((n) => n.type === 'blockMath')).toHaveLength(2)
  expect(JSON.stringify(json.content)).toContain('inlineMath')
  const md = tiptapToMarkdown(json)
  for (const part of ['地址1024 -> 4KB', '**第二步**', '`4KB`', '1024\\times4KB', '\\boxed{4MB}'])
    expect(md).toContain(part)
})
it.each([
  ['<pre><code>\\[literal\\]</code></pre><p>\\[</p><p>a</p><p>b</p><p>\\]</p>', 'a\nb'],
  [
    '<div data-math="true"><math><annotation encoding="application/x-tex">x+y</annotation></math></div>',
    'x+y',
  ],
  [
    '<span data-tex="inline"><math><annotation encoding="application/x-tex">y</annotation></math></span>',
    'y',
  ],
  ['<table><tbody><tr><td><p>\\[a\\]</p></td></tr></tbody></table>', 'a'],
])('extracts only eligible pasted math %s', async (html, tex) => {
  await mount('')
  const e = node().editor
  act(() => dispatchClipboardPaste(e.view.dom, { plain: 'text', html }))
  const types: string[] = []
  e.state.doc.descendants((n) => {
    if (n.attrs.tex === tex) types.push(n.type.name)
  })
  expect(types).toEqual([
    html.startsWith('<pre') || html.startsWith('<div') ? 'blockMath' : 'inlineMath',
  ])
})

it('keeps bracket formulas inline when pasting into an existing table body', async () => {
  await mount('| A |\n| --- |\n| B |')
  const e = node().editor
  act(() => {
    e.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell') e.commands.setTextSelection(pos + 2)
    })
    dispatchClipboardPaste(e.view.dom, { plain: '\\[x\\]', html: '<p>\\[x\\]</p>' })
  })
  expect(JSON.stringify(e.getJSON().content)).toContain('inlineMath')
  expect(JSON.stringify(e.getJSON().content)).not.toContain('blockMath')
})
it('does not merge display delimiters across code, headings, or marked text', async () => {
  await mount('')
  const e = node().editor
  const html = String.raw`<p>\[</p><h2>title</h2><p>\]</p><p>\[</p><p><code>x</code></p><p>\]</p><p><code>\(literal\)</code> and \[x\] with $y$</p>`
  act(() => dispatchClipboardPaste(e.view.dom, { plain: 'mixed', html }))
  const content = JSON.stringify(e.getJSON().content)
  expect(content).not.toContain('blockMath')
  expect(content.match(/inlineMath/g)).toHaveLength(2)
  expect(content).toContain('literal')
})

it.each(['[普通]', '\\[a\\]'])('keeps literal paste after more typing %s', async (plain) => {
  await mount('')
  const e = node().editor
  act(() => {
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    dispatchClipboardPaste(e.view.dom, { plain })
    e.commands.insertContent('后')
  })
  const md = tiptapToMarkdown(e.getJSON())
  expect(e.state.doc.textContent).toBe(plain + '后')
  expect(markdownToTiptap(md).content?.[0].content?.[0].text).toBe(plain + '后')
})

const allocation = String.raw`2. 必须掌握的计算公式
连续分配
\[
物理块号=起始块号+逻辑块号
\]
文件需要的数据块数量
\[
数据块数量=\left\lceil\frac{文件大小}{每块可存储的数据大小}\right\rceil
\]
索引块能存放的地址数量
\[
N=\frac{磁盘块大小}{指针大小}
\]
UNIX 混合索引最大文件大小
\[
S=(D+N+N^2+N^3)\times B
\]
位图大小
\[
位图大小(Byte)=\frac{磁盘总容量}{磁盘块大小\times8}
\]`
const allocationLines = allocation.split('\n')
const formulas = allocationLines.filter((_, i) => i % 4 === 3)
function blocks(doc: ReturnType<typeof markdownToTiptap>) {
  const result: string[] = []
  function walk(n: typeof doc) {
    if (n.type === 'blockMath') result.push(n.attrs!.tex)
    n.content?.forEach(walk)
  }
  walk(doc)
  return result
}

it.each([
  ['LF', allocation],
  ['CRLF', allocation.replaceAll('\n', '\r\n')],
  ['lastSpace', allocation + ' '],
  ['close1', allocation.replaceAll('\\]', '\\] ')],
  ['closeTab', allocation.replaceAll('\\]', '\\]\t')],
  ['openTab', allocation.replaceAll('\\[', '\\[\t')],
])('loads, rewrites and pastes allocation formulas %s', async (id, plain) => {
  const doc = markdownToTiptap(plain)
  expect(tiptapToMarkdown(doc)).toBe(plain)
  expect(blocks(doc)).toEqual(id === 'openTab' ? [] : formulas)
  const md = tiptapToMarkdown({ type: 'doc', content: doc.content })
  expect(markdownToTiptap(md).content).toEqual(doc.content)
  await mount('')
  const e = node().editor
  act(() => dispatchClipboardPaste(e.view.dom, { plain }))
  expect(blocks(e.getJSON())).toEqual(formulas)
  expect(blocks(markdownToTiptap(tiptapToMarkdown(e.getJSON())))).toEqual(formulas)
})

const heading = '<h3>' + allocationLines[0] + '</h3>'
const paragraphs = (tag = '') => allocationLines.slice(1).map((line) =>
  tag && ['\\[', '\\]'].includes(line)
    ? '<p><' + tag + '>' + line + '</' + tag + '></p>'
    : '<p>' + line + '</p>',
).join('')

it.each([
  ['ol', '<ol start="2"><li><p>必须掌握的计算公式</p>' + paragraphs() + '</li></ol>'],
  ['ul', '<ul><li>' + paragraphs() + '</li></ul>'],
  ['quoteForced', heading + '<blockquote>' + paragraphs() + '</blockquote>'],
  ...['strong', 'em'].map((t) => [t, paragraphs(t)]),
  ...['strong', 'em', 'b'].map((t) => ['h' + t, heading + paragraphs(t)]),
  ...[3, 4].map((n) => ['hbr' + n, heading + '<p>' + allocationLines.slice(5 - n, 5).join('<br>') + '</p>']),
])('converts rich clipboard %s and undoes as one edit', async (id, html) => {
  await mount('')
  const e = node().editor
  const expected = id.startsWith('hbr') ? formulas.slice(0, 1) : formulas
  act(() => dispatchClipboardPaste(e.view.dom, { html, plain: allocation }))
  e.state.doc.check()
  if (id === 'ol') expect(e.getJSON().content![0].attrs?.start).toBe(2)
  expect(blocks(e.getJSON())).toEqual(expected)
  expect(blocks(markdownToTiptap(tiptapToMarkdown(e.getJSON())))).toEqual(expected)
  act(() => { e.commands.undo() })
  expect(e.isEmpty).toBe(true)
})

it('retains marked prose around mixed paragraph and break formulas', async () => {
  await mount('')
  const e = node().editor
  const html = '<p><strong>before</strong><br>\\[</p><p>x<br>\\]<br>\\[a\\]\\[b\\]<br><em>after</em></p>'
  act(() => dispatchClipboardPaste(e.view.dom, { html, plain: allocation }))
  expect(blocks(e.getJSON())).toEqual(['x', 'a', 'b'])
  expect(e.getHTML()).toContain('<strong>before</strong>')
  expect(e.getHTML()).toContain('<em>after</em>')
})

it('keeps a required leading list paragraph and rejects unsafe pairs', async () => {
  await mount('')
  const e = node().editor
  const html = [
    '<ul><li><p>\\[</p><p>ok</p><p>\\]</p></li><li><p>\\[</p></li><li><p>x</p><p>\\]</p></li></ul>',
    '<p>\\[<br><br>\\]</p>',
    '<p>\\[</p><h1>x</h1><p>\\]</p>',
    '<p>\\[</p><p><code>x</code></p><p>\\]</p>',
    '<p><a href="https://example.org">\\[</a></p><p>x</p><p>\\]</p>',
    '<pre><code>\\[\nx\n\\]</code></pre>',
    '<table><tr><td><p>\\[</p><p>x</p><p>\\]</p></td></tr></table>',
    '<p>\\[<br>unfinished</p>',
  ].join('')
  act(() => dispatchClipboardPaste(e.view.dom, { html, plain: allocation }))
  e.state.doc.check()
  expect(blocks(e.getJSON())).toEqual(['ok'])
  expect(e.state.doc.textContent).toContain('unfinished')
})

it('protects literal brackets, hard breaks and explicit plain paste', async () => {
  for (const text of ['[普通]', '\\[  \nx\n\\]']) expect(blocks(markdownToTiptap(text))).toEqual([])
  await mount('')
  const e = node().editor
  act(() => {
    e.view.dom.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'v', ctrlKey: true, shiftKey: true, bubbles: true,
    }))
    dispatchClipboardPaste(e.view.dom, { plain: allocation, html: paragraphs() })
  })
  expect(blocks(e.getJSON())).toEqual([])
  expect(e.state.doc.textContent).toContain('\\[')
})
