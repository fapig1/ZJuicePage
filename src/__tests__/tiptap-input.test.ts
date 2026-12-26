import { Editor, type JSONContent } from '@tiptap/core'
import { expect, it, afterEach } from 'vitest'
import { folioExtensions } from '../lib/tiptap/extensions'
import { markdownToTiptap, tiptapToMarkdown } from '../lib/tiptap/markdownCodec'

let editor: Editor
afterEach(() => editor.destroy())
function type(input: string, md = ''): JSONContent {
  editor = new Editor({ extensions: folioExtensions(), content: markdownToTiptap(md) })
  for (const ch of input) {
    const view = editor.view
    const { from, to } = view.state.selection
    const handled =
      ch === '\n' || ch === '\t' || ch === '⇧'
        ? view.someProp('handleKeyDown', (fn) =>
            fn(
              view,
              new KeyboardEvent('keydown', {
                key: ch === '\n' ? 'Enter' : 'Tab',
                keyCode: ch === '\n' ? 13 : 9,
                shiftKey: ch === '⇧',
              }),
            ),
          )
        : view.someProp('handleTextInput', (fn) =>
            fn(view, from, to, ch, () => view.state.tr.insertText(ch)),
          )
    if (!handled) view.dispatch(view.state.tr.insertText(ch))
  }
  return editor.getJSON().content![0]
}
it.each([
  ['# ', 'heading'],
  ['###### ', 'heading'],
  ['> ', 'blockquote'],
  ['- ', 'bulletList'],
  ['7. ', 'orderedList'],
  ['- [ ] ', 'taskList'],
  ['- [x] ', 'taskList'],
  ['$$\n', 'blockMath'],
  ['\x60\x60\x60python\n', 'codeBlock'],
])('turns %s into %s', (input, kind) => {
  const block = type(input)
  expect(block.type).toBe(kind)
  if (kind === 'taskList') expect(block.content![0].attrs?.checked).toBe(input.includes('x'))
  if (kind === 'orderedList') expect(block.attrs?.start).toBe(7)
  if (kind === 'codeBlock') expect(block.attrs?.language).toBe('python')
})
it.each([
  ['**1**', 'bold'],
  ['*1*', 'italic'],
  ['~~1~~', 'strike'],
  ['\x60code\x60', 'code'],
  ['==词==', 'mildlinerHighlight'],
])('formats adjacent %s', (input, kind) => {
  const block = type('中文，' + input + '。')
  expect(block.content![1].marks![0].type).toBe(kind)
  expect(tiptapToMarkdown(editor.getJSON())).toBe('中文，' + input + '。')
})
it.each(['\\==词==', '\\**1**', '\\*1*', '\\$x$', '$12$', '价格$12.50', '$x', '==词', '\\~~1~~'])(
  'leaves %s literal',
  (input) => {
    expect(type(input).content).toEqual([{ type: 'text', text: input }])
  },
)
it('renders inline math', () => expect(type('中$x$').content![1].type).toBe('inlineMath'))
it('keeps highlighting out of code source', () => {
  type('int x = 1; ==词==', '\x60\x60\x60c\n\n\x60\x60\x60')
  expect(editor.view.dom.querySelector('.ink-code-keyword')).toBeTruthy()
  expect(tiptapToMarkdown(editor.getJSON())).toBe('\x60\x60\x60c\nint x = 1; ==词==\n\x60\x60\x60')
})

it.each(['- ', '1. ', '- [ ] '])('nests and lifts %s items with Tab and markers', (prefix) => {
  const block = type(prefix + 'one\n- two\n\tthree\n⇧four')
  const second = block.content![0].content![1]
  expect(second.content).toHaveLength(2)
  expect(second.content![0].content![1].content![0].content![0].content![0].text).toBe('three')
  expect(second.content![1].content![0].content![0].text).toBe('four')
  tiptapToMarkdown(editor.getJSON())
})
it.each(['- - - deep', '- one\n  - two\n* deep', '- one\n\n  - two\n- deep'])(
  'nests repeated markers %s',
  (input) => {
    const block = type(input)
    expect(
      block.content![0].content![1].content![0].content![1].content![0].content![0].content![0]
        .text,
    ).toBe('deep')
    tiptapToMarkdown(editor.getJSON())
  },
)
it('keeps hyphens in prose and preserves the divider shortcut', () => {
  expect(type('word - text').content![0].text).toBe('word - text')
  editor.destroy()
  expect(type('---').type).toBe('horizontalRule')
})

function selectText(md: string, text: string) {
  type('', '# Heading\n\n' + md)
  editor.setOptions({ editorProps: { handleScrollToSelection: () => true } })
  document.body.append(editor.view.dom)
  editor.state.doc.descendants((node, pos) => {
    if (!node.text?.includes(text)) return
    const from = pos + node.text.indexOf(text)
    editor.commands.setTextSelection({ from, to: from + text.length })
  })
  editor.view.focus()
}

function pressTab(shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, shiftKey, cancelable: true })
  editor.view.dom.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(editor.view.dom)
}

function selected() {
  const { from, to } = editor.state.selection
  return editor.state.doc.textBetween(from, to)
}

it.each(['- ', '1. ', '- [ ] '])('keeps selected text while nesting and lifting %s', (prefix) => {
  selectText(prefix + 'first\n' + prefix + 'second sentence.', 'second sentence.')
  pressTab()
  expect(editor.view.dom.querySelector('li li')?.textContent).toContain('second sentence.')
  expect(selected()).toBe('second sentence.')
  pressTab(true)
  expect(editor.view.dom.querySelector('li li')).toBeNull()
  expect(selected()).toBe('second sentence.')
})

it.each(['- ', '1. ', '- [ ] ', '## '])('consumes Tab without replacing %s text', (prefix) => {
  selectText(prefix + 'first sentence.', 'first sentence.')
  const before = editor.state.doc
  pressTab()
  expect(editor.state.doc.eq(before)).toBe(true)
  expect(selected()).toBe('first sentence.')
})

it('adds a row from the last table cell and returns to the previous cell', () => {
  selectText('| head |\n| --- |\n| last |', 'last')
  editor.commands.setTextSelection(editor.state.selection.to)
  pressTab()
  expect(editor.view.dom.querySelectorAll('tr')).toHaveLength(3)
  pressTab(true)
  expect(editor.state.selection.$from.parent.textContent).toBe('last')
})

it('indents selected code lines and inserts spaces at the caret', () => {
  selectText('~~~js\none\ntwo\n~~~', 'one\ntwo')
  pressTab()
  expect(editor.state.selection.$from.parent.textContent).toBe('  one\n  two')
  pressTab(true)
  expect(selected()).toBe('one\ntwo')
  editor.commands.setTextSelection(editor.state.selection.from)
  pressTab()
  expect(editor.state.selection.$from.parent.textContent).toBe('  one\ntwo')
})

it.each(['', '> ', '> [!NOTE]\n> '])('wraps and unwraps selected prose in %s', (prefix) => {
  selectText(prefix + 'a full sentence.', 'full sentence')
  const before = editor.state.doc
  pressTab(true)
  expect(editor.state.doc.eq(before)).toBe(true)
  pressTab()
  expect(editor.isActive('bulletList')).toBe(true)
  expect(selected()).toBe('full sentence')
  tiptapToMarkdown(editor.getJSON())
  pressTab(true)
  expect(editor.state.doc.eq(before)).toBe(true)
  expect(selected()).toBe('full sentence')
})

it.each(['- ', '1. ', '- [x] '])('nests paragraphs below %s and lifts twice', (prefix) => {
  selectText(prefix + 'parent\n\nchild', 'child')
  pressTab()
  expect(editor.view.dom.querySelector('li li p')?.textContent).toBe('child')
  if (prefix === '1. ') expect(editor.view.dom.querySelector('ol ul')).toBeTruthy()
  tiptapToMarkdown(editor.getJSON())
  pressTab(true)
  expect(editor.view.dom.querySelectorAll('li')).toHaveLength(2)
  tiptapToMarkdown(editor.getJSON())
  pressTab(true)
  expect(editor.view.dom.querySelectorAll('li')).toHaveLength(1)
  expect(selected()).toBe('child')
  tiptapToMarkdown(editor.getJSON())
})

it('preserves multiple selected paragraphs and merges the following list', () => {
  selectText('abc\n\ndef\n\n- last', 'abc')
  const from = editor.state.selection.from + 1
  editor.commands.setTextSelection({ from, to: from + 6 })
  pressTab()
  expect(selected()).toBe('bcde')
  expect(editor.view.dom.querySelectorAll('li')).toHaveLength(3)
  tiptapToMarkdown(editor.getJSON())
  pressTab(true)
  expect(selected()).toBe('bcde')
})

it.each(['- [x] first\n- second', '- first\n- [x] second', '- first\n- second\n\n  continuation'])(
  'round trips mixed and loose items in %s',
  (md) => {
    selectText(md, 'second')
    const before = editor.state.doc
    pressTab()
    expect(editor.view.dom.querySelector('li li')).toBeTruthy()
    tiptapToMarkdown(editor.getJSON())
    pressTab(true)
    expect(selected()).toBe('second')
    expect(editor.state.doc.eq(before)).toBe(true)
  },
)

it('appends at the caret and moves down to level three and back', () => {
  selectText('- parent\n  - sibling\n\nchild', 'child')
  editor.commands.setTextSelection(editor.state.selection.from + 2)
  for (const [index, depth] of [2, 3, 2, 1, 0].entries()) {
    pressTab(index >= 2)
    expect(editor.state.selection.$from.depth).toBe(2 * depth + 1)
    expect(editor.state.selection.$from.parentOffset).toBe(2)
    tiptapToMarkdown(editor.getJSON())
  }
})

it('adds a paragraph after existing nested checkboxes without splitting the Markdown list', () => {
  selectText('- parent\n  - [x] done\n\nchild', 'child')
  pressTab()
  expect(selected()).toBe('child')
  tiptapToMarkdown(editor.getJSON())
  pressTab(true)
  tiptapToMarkdown(editor.getJSON())
})

it('indents and lifts a multiline list selection together', () => {
  selectText('- parent\n- first\n- second', 'first')
  const from = editor.state.selection.from
  editor.commands.setTextSelection({ from, to: from + 15 })
  pressTab()
  expect(editor.view.dom.querySelectorAll('li li')).toHaveLength(2)
  expect(selected()).toBe('firstsecond')
  tiptapToMarkdown(editor.getJSON())
  pressTab(true)
  expect(selected()).toBe('firstsecond')
  expect(editor.view.dom.querySelectorAll('li li')).toHaveLength(0)
})

it('converts typed wikilinks into round-trippable atoms', () => {
  const block = type('见 [[目标|别名]]。')
  expect(block.content![1]).toMatchObject({ type: 'wikiLink', attrs: { raw: '[[目标|别名]]' } })
  expect(tiptapToMarkdown(editor.getJSON())).toBe('见 [[目标|别名]]。')
})
it.each(['\x60a[[0]]\x60', '$a[[0]]$'])('keeps typed %s literal inside code and math', input => {
  const block = type(input)
  expect(JSON.stringify(block)).not.toContain('wikiLink')
  expect(tiptapToMarkdown(editor.getJSON())).toBe(input)
})
