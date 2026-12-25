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
