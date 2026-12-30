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
it.each(['bold', 'italic', 'strike', 'code', 'mildlinerHighlight'])(
  'leaves %s at a selected or reopened paragraph end but keeps it inside',
  (name) => {
    type('今天复习了操作系统')
    editor.commands.setTextSelection({ from: 6, to: 10 })
    editor.commands.setMark(name)
    const saved = editor.getJSON()
    for (const reopen of [false, true]) {
      if (reopen) editor.commands.setContent(saved)
      editor.commands.setTextSelection(10)
      editor.view.dispatch(editor.state.tr.insertText('，重点记牢'))
      expect(editor.state.doc.nodeAt(10)?.marks).toEqual([])
      editor.commands.setTextSelection(8)
      editor.view.dispatch(editor.state.tr.insertText('新'))
      expect(editor.state.doc.nodeAt(8)?.marks[0]?.type.name).toBe(name)
    }
  },
)

it.each(['toggleBold', 'toggleItalic'] as const)('keeps %s through typing and composition', toggle => {
  type('')
  editor.commands[toggle]()
  for (const ch of 'CPU') editor.view.dispatch(editor.state.tr.insertText(ch))
  editor.view.dispatch(editor.state.tr.insertText('zh').setMeta('composition', 1))
  editor.view.dispatch(editor.state.tr.insertText('中文', 4, 6).setMeta('composition', 1))
  editor.view.dispatch(editor.state.tr.insertText('字'))
  expect(editor.getJSON().content![0].content).toEqual([
    { type: 'text', text: 'CPU中文字', marks: [{ type: toggle === 'toggleBold' ? 'bold' : 'italic' }] },
  ])
  editor.commands[toggle]()
  editor.view.dispatch(editor.state.tr.insertText('调度'))
  expect(editor.state.doc.nodeAt(7)?.marks).toEqual([])
})

it('waits for compositionend before restoring explicit marks', async () => {
  type('')
  editor.commands.toggleBold()
  const { view } = editor
  for (const text of ['中文', '输入']) {
    view.dom.dispatchEvent(new CompositionEvent('compositionstart'))
    const start = view.state.selection.from
    view.dispatch(view.state.tr.insertText('zh').setMeta('composition', 1))
    view.dispatch(view.state.tr.insertText(text, start, start + 2).setMeta('composition', 1))
    expect(view.state.storedMarks).toBeNull()
    view.dom.dispatchEvent(new CompositionEvent('compositionend'))
    await Promise.resolve()
    expect(view.state.storedMarks?.[0].type.name).toBe('bold')
  }
  expect(editor.getHTML()).toBe('<p><strong>中文输入</strong></p>')
})

it.each(['move', 'split'])('ends explicit formatting on %s', action => {
  type('a')
  editor.commands.toggleBold()
  editor.view.dispatch(editor.state.tr.insertText('b'))
  if (action === 'move') editor.commands.setTextSelection(1)
  else editor.commands.splitBlock()
  const pos = editor.state.selection.from
  editor.view.dispatch(editor.state.tr.insertText('c'))
  expect(editor.state.doc.nodeAt(pos)?.marks).toEqual([])
})

it('exits bold after the Markdown input rule', () => {
  expect(type('**CPU**调度').content).toEqual([
    { type: 'text', text: 'CPU', marks: [{ type: 'bold' }] },
    { type: 'text', text: '调度' },
  ])
})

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
it('accepts TeX delimiters while typing', () => {
  expect(type('中\\(x\\)').content![1].type).toBe('inlineMath')
  expect(type('\\[x\\]').type).toBe('blockMath')
})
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

function findEmptyParagraphPos(e: Editor): number {
  let found = -1
  e.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'paragraph' && node.content.size === 0) found = pos + 1
  })
  expect(found).toBeGreaterThan(0)
  return found
}

function pressBackspace() {
  const event = new KeyboardEvent('keydown', {
    key: 'Backspace',
    keyCode: 8,
    cancelable: true,
    bubbles: true,
  })
  editor.view.dom.dispatchEvent(event)
}

it.each([
  ['bulletList', '- first\n\n<!--foliotip-empty:v1-->\n\n- second', 'bulletList', 2],
  ['orderedList', '3. first\n\n<!--foliotip-empty:v1-->\n\n7. second', 'orderedList', 2],
  ['taskList', '- [ ] first\n\n<!--foliotip-empty:v1-->\n\n- [x] second', 'taskList', 2],
  ['bulletList+taskList', '- first\n\n<!--foliotip-empty:v1-->\n\n- [x] second', 'bulletList', 2],
  ['taskList+bulletList', '- [ ] first\n\n<!--foliotip-empty:v1-->\n\n- second', 'bulletList', 2],
])('auto-merges adjacent %s on Backspace with atomic undo/redo', (_label, md, expectedType, count) => {
  type('', md)
  const before = editor.state.doc
  editor.commands.setTextSelection(findEmptyParagraphPos(editor))
  pressBackspace()
  const json = editor.getJSON()
  expect(json.content).toHaveLength(1)
  expect(json.content![0].type).toBe(expectedType)
  expect(json.content![0].content).toHaveLength(count)
  expect(editor.state.selection.$from.parent.textContent).toBe('first')
  expect(editor.state.selection.$from.parentOffset).toBe(5)
  const saved = tiptapToMarkdown(json)
  expect(markdownToTiptap(saved).content![0].content).toHaveLength(count)
  if (expectedType === 'orderedList') expect(json.content![0].attrs?.start).toBe(3)
  expect(editor.commands.undo()).toBe(true)
  expect(editor.state.doc.eq(before)).toBe(true)
  expect(editor.commands.redo()).toBe(true)
  expect(editor.getJSON().content).toHaveLength(1)
  expect(editor.getJSON().content![0].content).toHaveLength(count)
})

it('auto-merges nested adjacent lists when deleting an inner empty paragraph', () => {
  type('', '- outer\n  - inner-1\n\n  <!--foliotip-empty:v1-->\n\n  - inner-2')
  const emptyPos = findEmptyParagraphPos(editor)
  editor.view.dispatch(editor.state.tr.delete(emptyPos - 1, emptyPos + 1))
  let json: JSONContent = editor.getJSON()
  expect(json.content).toHaveLength(1)
  let innerNodes: JSONContent[] = json.content![0].content![0].content!
  expect(innerNodes.map((n) => n.type)).toEqual(['paragraph', 'bulletList'])
  expect(innerNodes[1].content).toHaveLength(2)
  expect(tiptapToMarkdown(json)).toContain('  - inner-1\n  - inner-2')

  // Also verify Backspace merges nested lists even when ProseMirror lifts the empty paragraph into a listItem.
  editor.destroy()
  type('', '- outer\n  - inner-1\n\n  <!--foliotip-empty:v1-->\n\n  - inner-2')
  editor.commands.setTextSelection(findEmptyParagraphPos(editor))
  pressBackspace()
  json = editor.getJSON()
  innerNodes = json.content![0].content![0].content!
  expect(innerNodes.map((n) => n.type)).toEqual(['paragraph', 'bulletList'])
  expect(tiptapToMarkdown(json)).toContain('- inner-1')
  expect(tiptapToMarkdown(json)).toContain('- inner-2')
})

it('merges three adjacent unordered lists added in a single replacement transaction', () => {
  type('', '- a\n\n<!--foliotip-empty:v1-->\n\n- [ ] b\n\n<!--foliotip-empty:v1-->\n\n- c')
  const { tr } = editor.state
  const gaps: [number, number][] = []
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph' && node.content.size === 0)
      gaps.push([pos, pos + node.nodeSize])
  })
  for (const [from, to] of gaps.reverse()) tr.delete(from, to)
  editor.view.dispatch(tr)
  const json = editor.getJSON()
  expect(json.content).toHaveLength(1)
  expect(json.content![0].type).toBe('bulletList')
  expect(json.content![0].content).toHaveLength(3)
  expect(tiptapToMarkdown(json)).toBe('- a\n- [ ] b\n- c')
})

it.each([
  ['bulletList+orderedList', '- a\n\n<!--foliotip-empty:v1-->\n\n1. b', ['bulletList', 'orderedList']],
  ['blockquote+blockquote', '> first\n\n<!--foliotip-empty:v1-->\n\n> second', ['blockquote', 'blockquote']],
  ['blockquote+callout', '> plain\n\n<!--foliotip-empty:v1-->\n\n> [!NOTE]\n> note', ['blockquote', 'blockquote']],
  ['callout+callout', '> [!NOTE]\n> one\n\n<!--foliotip-empty:v1-->\n\n> [!TIP]\n> two', ['blockquote', 'blockquote']],
])('keeps %s separate when deleting the blank line between them', (_label, md, types) => {
  type('', md)
  editor.commands.setTextSelection(findEmptyParagraphPos(editor))
  pressBackspace()
  const json = editor.getJSON()
  expect(json.content?.map((n) => n.type)).toEqual(types)
  const saved = tiptapToMarkdown(json)
  expect(markdownToTiptap(saved).content?.map((n) => n.type)).toEqual(types)
  if (md.includes('> plain')) {
    expect(json.content?.map((n) => n.attrs?.callout)).toEqual([null, 'NOTE'])
  } else if (md.includes('[!TIP]')) {
    expect(json.content?.map((n) => n.attrs?.callout)).toEqual(['NOTE', 'TIP'])
  }
})

it.each(['# Heading', '| A |\n| --- |\n| B |'])('keeps typed bracket math inline in %s', (md) => {
  const doc = type('\\[x\\]', md)
  expect(JSON.stringify(doc)).toContain('inlineMath')
  expect(JSON.stringify(doc)).not.toContain('blockMath')
})
