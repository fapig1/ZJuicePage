import proseCss from '../styles/prose.css?raw'
import indexCss from '../styles/index.css?raw'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorView, keymap } from '@codemirror/view'
import { history, defaultKeymap, undo } from '@codemirror/commands'
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createInkMarkdownLanguage, createLivePreviewExtension } from '../lib/cmLivePreview'
import { collectBadges, dedupePastedBadges, staticBadges } from '../lib/badges'
import { markPrefix, type Badge } from '../lib/highlight'
import { renderMarkdown } from '../lib/markdown'
import { encodeLocalSharePayload, decodeLocalSharePayload } from '../lib/share'
import { MarkdownPreview } from '../components/MarkdownPreview'
import { OutlinePanel } from '../components/OutlinePanel'

const answer: Badge = { shape: 'question', mode: 'answer', body: 'SECRET', id: 'q1' }
const anchor = markPrefix(undefined, answer) + '</mark>'
const word = markPrefix('red', { shape: 'star', mode: 'gloss', body: '释义', id: 's1' }) + '词</mark>'
const doc = word + anchor
const host = document.createElement('div')
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom lacks the text geometry APIs that CodeMirror measures on focus.
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
  document.body.append(host)
})
afterEach(() => {
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  host.replaceChildren()
  host.remove()
  vi.unstubAllGlobals()
})

function editor(text: string) {
  return new EditorView({ parent: host, doc: text, extensions: [history(), createInkMarkdownLanguage(),
    createLivePreviewExtension(true), keymap.of(defaultKeymap)] })
}

it('renders editable colored words, adjacent atoms and no widgets in code', () => {
  const text = doc + anchor + '\n\n\x60' + anchor + '\x60\n\n~~~\n' + anchor + '\n~~~'
  const view = editor(text)
  try {
    expect(view.dom.querySelectorAll('.ink-badge svg')).toHaveLength(2)
    expect(view.dom.querySelector('[data-badge-mode=gloss]')?.textContent).toBe('词')
    expect(view.dom.querySelector('.cm-md-hl-red.ink-badge-word')?.textContent).toBe('词')
    const ranges: number[][] = []
    for (const provider of view.state.facet(EditorView.atomicRanges)) {
      provider(view).between(0, text.length, (a,b) => { ranges.push([a,b]) })
    }
    expect(ranges).toEqual([[0, word.indexOf('词')], [word.indexOf('</mark>'), word.length],
      [word.length, doc.length], [doc.length, doc.length + anchor.length]])
    expect(collectBadges(text)).toHaveLength(3)
  } finally { view.destroy() }
})

it.each([[anchor, ''], [word, '<mark data-color="red">词</mark>']])('backspace and undo %s', (text, expected) => {
  const view = editor(text)
  try {
    view.dispatch({ selection: { anchor: text.length } })
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    expect(view.state.doc.toString()).toBe(expected)
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe(text)
  } finally { view.destroy() }
})

it('repairs pasted collisions and leaves code literals alone', () => {
  const text = dedupePastedBadges(anchor + anchor + '\n\n\x60' + anchor + '\x60', doc)
  const ids = collectBadges(text).map(m => m.badge.id)
  expect(new Set(ids).size).toBe(2)
  expect(ids).not.toContain('q1')
  expect(text).toContain('\x60' + anchor + '\x60')
})

it('keeps only valid mark metadata and strips user SVG and event attributes', () => {
  const html = renderMarkdown(doc + '<svg onload="alert(1)"></svg><i data-mode="note" onclick="x">!</i>')
  const node = document.createElement('div')
  node.innerHTML = html
  expect(node.querySelectorAll('mark.ink-badge-target')).toHaveLength(2)
  expect(node.querySelector('mark[data-id="q1"]')?.getAttribute('data-body')).toBe('SECRET')
  expect(node.querySelector('svg,[onclick],[onload],i[data-mode]')).toBeNull()
})

it('reveals and hides answers in read-only preview without writing Markdown', async () => {
  const root = createRoot(host)
  const answers = new Set<string>()
  const change = vi.fn()
  await act(async () => root.render(<MarkdownPreview noteId="n" title="" content={doc} tags={[]}
    answers={answers} readOnly supabase={null} isOnline={false} onContentChange={change} />))
  try {
    const btn = host.querySelector<HTMLButtonElement>('[data-badge-id="q1"]')!
    const gloss = host.querySelector<HTMLElement>('[data-badge-mode=gloss]')!
    expect(gloss.tagName).toBe('MARK')
    expect(gloss.querySelector('svg')).toBeNull()
    act(() => gloss.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(document.body.querySelector('[role=group]')?.textContent).toContain('词释义')
    expect(btn.querySelector('svg')).toBeTruthy()
    expect(document.body.textContent).not.toContain('SECRET')
    act(() => btn.click())
    expect(answers.has('n:q1')).toBe(true)
    expect(document.body.textContent).toContain('SECRET')
    act(() => btn.click())
    expect(document.body.textContent).not.toContain('SECRET')
    expect(answers.size).toBe(0)
    expect(change).not.toHaveBeenCalled()
  } finally { act(() => root.unmount()) }
})

it('filters sidebar by shape and mode and jumps without leaking an answer', () => {
  const root = createRoot(host)
  const jump = vi.fn()
  act(() => root.render(<OutlinePanel isOpen content={doc} headings={[]} onSelectBadge={jump}
    onClose={vi.fn()} onSelectHeading={vi.fn()} />))
  const click = (label: string) => act(() => Array.from(host.querySelectorAll('button'))
    .find(b => b.textContent === label || b.getAttribute('aria-label') === label)!.click())
  try {
    click('标记2')
    expect(host.textContent).not.toContain('SECRET')
    click('star')
    expect(host.textContent).not.toContain('点击定位查看')
    click('star')
    click('答案')
    expect(Array.from(host.querySelectorAll('button')).some(b => b.textContent === '词')).toBe(false)
    click('答案（点击定位查看）')
    expect(jump.mock.calls[0][0].from).toBe(word.length)
  } finally { act(() => root.unmount()) }
})

it('redacts answers in static exports but preserves interactive share payloads', async () => {
  const snapshot = staticBadges(doc)
  expect(snapshot).not.toContain('SECRET')
  expect(renderMarkdown(snapshot)).toContain('释义')
  const { encoded } = await encodeLocalSharePayload({ title: '', content: doc, tags: [] })
  const shared = (await decodeLocalSharePayload(encoded)).content
  expect(shared).toBe(doc)
  expect(staticBadges(shared, { keepGloss: true })).toBe(word + '〔答案已折叠〕')
})

it('blocks partial deletion and multiline input inside an attached word', () => {
  const view = editor(doc)
  try {
    view.dispatch({ changes: { from: word.indexOf('词'), to: word.length }, userEvent: 'delete.selection' })
    view.dispatch({ changes: { from: word.indexOf('词'), insert: '\n' }, userEvent: 'input.type' })
    expect(view.state.doc.toString()).toBe(doc)
    view.dispatch({ changes: { from: word.indexOf('词'), insert: '新' }, userEvent: 'input.type' })
    expect(view.state.doc.toString()).toBe(doc.replace('词', '新词'))
  } finally { view.destroy() }
})

it('creates a note from the mobile dock and opens it from its live widget', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener: vi.fn(), removeListener: vi.fn() }))
  const root = createRoot(host)
  const save = vi.fn()
  function render(content: string) {
    root.render(<MarkdownEditor noteId="n" title="" content={content} tags={[]} allTags={[]}
      editorMode="live" supabase={null} isOnline={false} onContentChange={save}
      onTitleChange={vi.fn()} onAddTag={vi.fn()} onRemoveTag={vi.fn()} onUploadImageFile={vi.fn()} />)
  }
  await act(async () => render(''))
  try {
    act(() => {
      const view = EditorView.findFromDOM(host.querySelector('.cm-content')!)!
      view.focus()
      view.dispatch({ selection: { anchor: 0 } })
    })
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="词解/标记"]')!.click())
    expect(host.querySelector('dialog .badge-modes [aria-pressed=true]')!.textContent).toBe('留言')
    act(() => {
      const area = host.querySelector('textarea')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, '课堂留言')
      area.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true })))
    const text = save.mock.calls[0][0]
    expect(collectBadges(text)[0].badge.mode).toBe('note')
    await act(async () => render(text))
    act(() => host.querySelector<HTMLButtonElement>('button.ink-badge')!.click())
    expect(document.body.querySelector('[role=group][aria-label=留言]')?.textContent).toContain('编辑')
  } finally { act(() => root.unmount()) }
})
it.each([undefined, 'blue'] as const)('limits %s gloss styling to the selected word', async color => {
  const root = createRoot(host)
  const style = document.createElement('style')
  style.textContent = proseCss + indexCss.replace(/^@(import|custom-variant).*$/gm, '')
  document.head.append(style)
  const prefix = color ? markPrefix(color, { shape: 'star', mode: 'gloss', body: '释义' })
    : '<mark data-mode="gloss">'
  const content = '关于' + prefix + '中断</mark>（Interrupt）'
  await act(async () => root.render(<MarkdownPreview title="" content={content} tags={[]}
    readOnly supabase={null} isOnline={false} />))
  try {
    const paragraph = host.querySelector('article p')!
    expect(paragraph.textContent).toBe('关于中断（Interrupt）')
    expect(paragraph.children).toHaveLength(1)
    const gloss = paragraph.querySelector('mark.ink-badge-target[data-badge-mode="gloss"]')!
    expect(gloss.textContent).toBe('中断')
    expect(gloss.getAttribute('data-color')).toBe(color ?? null)
    const css = getComputedStyle(gloss)
    expect(css.paddingLeft).toBe('0px')
    expect(css.borderBottomWidth).toBe('0px')
    expect(css.textDecorationLine).toBe('underline')
    expect(css.textDecorationStyle).toBe('dotted')
    expect(css.textUnderlineOffset).toBe('4px')
    expect(gloss.nextSibling?.nodeType).toBe(Node.TEXT_NODE)
    expect(gloss.nextSibling?.textContent).toBe('（Interrupt）')
    expect(staticBadges(content, { keepGloss: true })).toBe(content)
  } finally {
    style.remove()
    act(() => root.unmount())
  }
})

const glossWord = '<mark data-mode="gloss" data-body="YQ==">中断</mark>'
it.each([
  '==' + glossWord + '==',
  '<mark>' + glossWord + '</mark>',
  glossWord.replace('中断', '==中断=='),
  glossWord.replace('中断', '<mark data-color="green">中断</mark>'),
  glossWord.replace('YQ==', '==重点== a == b > (x)'),
  glossWord.replace('data-mode', 'data-color="none" data-mode'),
  glossWord.replace('data-mode', 'data-color="" data-mode'),
  markPrefix(undefined, { shape: 'dot', mode: 'gloss', body: '==重点== `a == b` "$x$" [链接](url)' }) + '中断</mark>',
])('keeps one live and reading gloss for %s', source => {
  const text = '关于' + source + '（Interrupt）==重点=='
  const view = editor(text)
  try {
    const matches = collectBadges(text)
    expect(matches).toHaveLength(1)
    expect(text.slice(matches[0].innerFrom, matches[0].innerTo)).toBe('中断')
    expect(view.dom.querySelector('[data-badge-mode=gloss]')?.textContent).toBe('中断')
    const node = document.createElement('div')
    node.innerHTML = renderMarkdown(text)
    expect(node.querySelectorAll('mark')).toHaveLength(2)
    const gloss = node.querySelector('mark.ink-badge-target[data-mode=gloss]')!
    expect(gloss.textContent).toBe('中断')
    expect(gloss.nextSibling?.textContent).toBe('（Interrupt）')
    expect(gloss.getAttribute('data-color')).toBe(matches[0].explicitColor ? matches[0].color : null)
    expect(node.querySelector('mark:last-child')?.textContent).toBe('重点')
  } finally { view.destroy() }
})

it('does not let crossing equals delimiters create a highlight on the English suffix', () => {
  for (const source of ['==<mark data-mode="gloss">中断==</mark>（Interrupt）',
    '<mark data-mode="gloss">==中断</mark>（In==terrupt）']) {
    const node = document.createElement('div')
    node.innerHTML = renderMarkdown(source)
    expect(node.querySelectorAll('mark')).toHaveLength(1)
    expect(node.querySelector('mark')?.textContent).not.toContain('（In')
  }
})

it('supports wrapped gloss attributes and keeps definitions in print without interactive metadata', () => {
  const source = '<mark data-body="YQ=="\n data-color="blue" data-mode="gloss">中断</mark>'
  expect(collectBadges(source)[0].badge.body).toBe('YQ==')
  expect(renderMarkdown(source)).toContain('ink-badge-target')
  expect(staticBadges(source, { printGloss: true })).toBe('<mark class="ink-gloss" data-color="blue">中断</mark>〔YQ==〕')
})

it('normalizes both delimiters when pasting a nested gloss with a duplicate ID', () => {
  const pasted = dedupePastedBadges('==' + word + '==（Interrupt）', word)
  const [match] = collectBadges(pasted)
  expect(match.badge.id).not.toBe('s1')
  expect(pasted.slice(match.innerTo)).toBe('</mark>（Interrupt）')
})
