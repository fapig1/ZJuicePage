import { Editor } from '@tiptap/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { folioExtensions } from '../lib/tiptap/extensions'
import { markdownToTiptap, tiptapToMarkdown } from '../lib/tiptap/markdownCodec'
import { markPrefix } from '../lib/highlight'
import { NavHistory, cycle } from '../lib/navHistory'
let editor: Editor
const host = document.createElement('div')
beforeEach(() => {
  document.body.append(host)
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})
afterEach(() => {
  editor?.destroy()
  host.remove()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  vi.restoreAllMocks()
})
function start(md: string, word: string) {
  editor = new Editor({
    element: host,
    extensions: folioExtensions(),
    content: markdownToTiptap(md),
  })
  editor.state.doc.descendants((n, p) => {
    if (n.isText && n.text === word) editor.commands.setTextSelection(p + 1)
  })
  editor.view.focus()
}
function press(key: string, opts: KeyboardEventInit = { altKey: true }) {
  return !editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key, ...opts, bubbles: true, cancelable: true }),
  )
}
const read = () => tiptapToMarkdown(editor.getJSON())
it('moves paragraphs with cursor, consumes edges and undoes', () => {
  start('abc\n\ndef', 'abc')
  expect(press('ArrowUp')).toBe(true)
  press('ArrowDown')
  expect(read()).toBe('def\n\nabc')
  expect(editor.state.selection.$from.parentOffset).toBe(1)
  expect(press('ArrowDown')).toBe(true)
  editor.commands.undo()
  expect(read()).toBe('abc\n\ndef')
})
it('moves nested siblings with children and undoes', () => {
  const md = '- root\n  - one\n    - child\n  - two'
  start(md, 'one')
  press('ArrowDown')
  expect(read().replace(/\s+-/g, '\n-')).toBe('- root\n- two\n- one\n- child')
  editor.commands.undo()
  expect(read()).toBe(md)
})
it.each(['answer', 'gloss'] as const)('clones %s with distinct id', (mode) => {
  const source =
    'abc' +
    markPrefix(undefined, { mode, shape: 'dot', body: 'private', id: 'old' }) +
    (mode === 'gloss' ? 'word' : '') +
    '</mark>'
  start(source, 'abc')
  press('D', { ctrlKey: true, shiftKey: true })
  const ids = [...read().matchAll(/data-id="([^"]+)"/g)].map((m) => m[1])
  expect(ids).toHaveLength(2)
  expect(new Set(ids).size).toBe(2)
  editor.commands.undo()
  expect(read()).toBe(source)
})
it('switches headings and trims edges', () => {
  start('abc', 'abc')
  editor.commands.insertContentAt(4, '  ')
  for (const level of [1, 2, 3]) {
    press(String(level), { ctrlKey: true, altKey: level === 2 })
    expect(read()).toBe('#'.repeat(level) + ' abc')
  }
  press('0', { metaKey: true })
  expect(read()).toBe('abc')
})
it('ignores composition and read-only input', () => {
  start('abc\n\ndef', 'abc')
  press('ArrowDown', { isComposing: true, altKey: true })
  editor.setEditable(false)
  press('ArrowDown')
  expect(read()).toBe('abc\n\ndef')
})
it('skips deleted notes, restores volumes and truncates forward history', () => {
  const h = new NavHistory()
  h.visit({ kind: 'glued', folder: 'a', chapterId: '1', scrollTop: 120 })
  for (const noteId of ['removed', '1']) h.visit({ kind: 'note', noteId })
  h.index = h.find(-1, (d) => d.kind === 'glued' || d.noteId !== 'removed')
  expect(h.current.scrollTop).toBe(120)
  expect(h.find(1, (d) => d.kind === 'note' && d.noteId === '1')).toBe(2)
  h.visit({ kind: 'note', noteId: 'wiki' })
  expect(h.find(1, () => true)).toBe(-1)
  for (let i = 0; i < 60; i++) h.visit({ kind: 'note', noteId: String(i) })
  expect(h.entries).toHaveLength(50)
})
it('preserves the reversed selection when moving upward', () => {
  start('abc\n\ndef', 'def')
  editor.commands.setTextSelection({ from: 8, to: 6 })
  press('ArrowUp')
  expect(read()).toBe('def\n\nabc')
  expect(editor.state.selection.anchor).toBe(3)
  expect(editor.state.selection.head).toBe(1)
})
it('clones a checked task inside its list and restores with a single undo', () => {
  const md = '- [x] one\n- [ ] two'
  start(md, 'one')
  press('D', {metaKey:true,shiftKey:true})
  expect(read()).toBe('- [x] one\n- [x] one\n- [ ] two')
  expect(editor.state.selection.$from.index(1)).toBe(1)
  editor.commands.undo()
  expect(read()).toBe(md)
})
it('cycles tabs in both directions', () => {
  expect(cycle(['a', 'b', 'c'], 'a', -1)).toBe('c')
  expect(cycle(['a', 'b', 'c'], 'c', 1)).toBe('a')
})
