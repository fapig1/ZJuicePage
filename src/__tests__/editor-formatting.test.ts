import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FormatAction } from '../components/EditorToolbar'
import { createLivePreviewExtension } from '../lib/cmLivePreview'
import { computeFormatChange } from '../lib/editorFormatting'

function parseFixture(spec: string): { doc: string; anchor: number; head: number } {
  if (spec.includes('|')) {
    const idx = spec.indexOf('|')
    return { doc: spec.slice(0, idx) + spec.slice(idx + 1), anchor: idx, head: idx }
  }
  const tokens: Array<{ index: number; kind: 'anchor' | 'head' }> = []
  let doc = ''
  let i = 0
  while (i < spec.length) {
    const ch = spec[i]
    if (ch === '[') {
      tokens.push({ index: doc.length, kind: 'anchor' })
    } else if (ch === ']') {
      tokens.push({ index: doc.length, kind: 'head' })
    } else {
      doc += ch
    }
    i += 1
  }
  const anchor = tokens.find((t) => t.kind === 'anchor')?.index ?? doc.length
  const head = tokens.find((t) => t.kind === 'head')?.index ?? anchor
  return { doc, anchor, head }
}

function serializeState(state: EditorState): string {
  const doc = state.doc.toString()
  const sel = state.selection.main
  if (sel.empty) {
    return `${doc.slice(0, sel.from)}|${doc.slice(sel.from)}`
  }
  return `${doc.slice(0, sel.from)}[${doc.slice(sel.from, sel.to)}]${doc.slice(sel.to)}`
}

function createState(spec: string, readOnly = false): EditorState {
  const { doc, anchor, head } = parseFixture(spec)
  return EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: readOnly ? [EditorState.readOnly.of(true)] : [],
  })
}

function runAction(state: EditorState, action: FormatAction): EditorState {
  const spec = computeFormatChange(state, action)
  return spec ? state.update(spec).state : state
}

function applySequence(initial: string, actions: FormatAction[]): string {
  let state = createState(initial)
  for (const action of actions) {
    state = runAction(state, action)
  }
  return serializeState(state)
}

describe('editor formatting state machine', () => {
  describe('bold and italic 2-bit transition matrix', () => {
    it('toggles bold on/off cleanly and heals the selection on inner text', () => {
      let state = createState('[hello]')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('**[hello]**')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('[hello]')
    })

    it('toggles italic on/off cleanly and keeps selection on inner text', () => {
      let state = createState('[hello]')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('*[hello]*')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('[hello]')
    })

    it('handles bold -> italic -> bold -> italic transitions cleanly', () => {
      let state = createState('**[hello]**')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('***[hello]***')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('*[hello]*')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('[hello]')
    })

    it('handles italic -> bold -> italic -> bold transitions cleanly', () => {
      let state = createState('*[hello]*')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('***[hello]***')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('**[hello]**')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('[hello]')
    })

    it('never stacks duplicate asterisks on repeated clicks', () => {
      let boldState = createState('[hello]')
      const boldResults: string[] = []
      for (let i = 0; i < 6; i += 1) {
        boldState = runAction(boldState, 'bold')
        boldResults.push(serializeState(boldState))
      }
      expect(boldResults).toEqual([
        '**[hello]**',
        '[hello]',
        '**[hello]**',
        '[hello]',
        '**[hello]**',
        '[hello]',
      ])

      let italicState = createState('[hello]')
      const italicResults: string[] = []
      for (let i = 0; i < 6; i += 1) {
        italicState = runAction(italicState, 'italic')
        italicResults.push(serializeState(italicState))
      }
      expect(italicResults).toEqual([
        '*[hello]*',
        '[hello]',
        '*[hello]*',
        '[hello]',
        '*[hello]*',
        '[hello]',
      ])
    })

    it('preserves reversed selection direction when toggling', () => {
      const state = EditorState.create({
        doc: '**hello**',
        selection: { anchor: 7, head: 2 },
      })
      const next = runAction(state, 'bold')
      expect(next.doc.toString()).toBe('hello')
      expect(next.selection.main.anchor).toBe(5)
      expect(next.selection.main.head).toBe(0)
    })

    it('handles emphasis containing inline code or inline math', () => {
      expect(applySequence('[**`a*b`**]', ['bold'])).toBe('[`a*b`]')
      expect(applySequence('**[`a*b`]**', ['bold'])).toBe('[`a*b`]')
      expect(applySequence('[**$a*b$**]', ['bold'])).toBe('[$a*b$]')
      expect(applySequence('**[$a*b$]**', ['bold'])).toBe('[$a*b$]')
    })

    it('handles asymmetric outer star runs without dropping extra stars', () => {
      expect(applySequence('**[hello]***', ['bold'])).toBe('[hello]*')
      expect(applySequence('***[hello]**', ['bold'])).toBe('*[hello]')
    })

    it('handles CJK text and surrounding punctuation cleanly', () => {
      expect(applySequence('这是**[重点]**文字', ['bold'])).toBe('这是[重点]文字')
      expect(applySequence('这是[重点]文字', ['bold', 'italic', 'bold', 'italic'])).toBe(
        '这是[重点]文字',
      )
      expect(applySequence('**重点**，继续'.replace('重点', '[重点]'), ['bold'])).toBe(
        '[重点]，继续',
      )
    })

    it('unwraps clean single wrappers that fail CommonMark punctuation or whitespace flanking', () => {
      let state = createState('这是[（重点）]文字')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('这是**[（重点）]**文字')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('这是[（重点）]文字')

      expect(applySequence('这是[**（重点）**]文字', ['bold'])).toBe('这是[（重点）]文字')
      expect(applySequence('[**（重点）**]', ['bold'])).toBe('[（重点）]')

      let quoteState = createState('这是[「重点」]文字')
      quoteState = runAction(quoteState, 'italic')
      expect(serializeState(quoteState)).toBe('这是*[「重点」]*文字')
      quoteState = runAction(quoteState, 'italic')
      expect(serializeState(quoteState)).toBe('这是[「重点」]文字')

      expect(applySequence('**[hello ]**', ['bold'])).toBe('[hello ]')

      // Neighboring-span guard: do not strip `*a*` / `*b*` delimiters
      expect(applySequence('*a*[hello]*b*', ['italic'])).toBe('*a**[hello]**b*')
    })
  })

  describe('selection including markers, multi-span guard, legacy healing, underscores', () => {
    it('toggles selections that include markers without stacking', () => {
      expect(applySequence('[**hello**]', ['bold'])).toBe('[hello]')
      expect(applySequence('[*hello*]', ['italic'])).toBe('[hello]')
      expect(applySequence('[***hello***]', ['bold'])).toBe('*[hello]*')
      expect(applySequence('[***hello***]', ['italic'])).toBe('**[hello]**')
      expect(applySequence('[**hello**]', ['italic'])).toBe('***[hello]***')
      expect(applySequence('[*hello*]', ['bold'])).toBe('***[hello]***')
      expect(applySequence('[**hello**]', ['bold', 'bold'])).toBe('**[hello]**')
    })

    it('combines outer and inner markers cleanly', () => {
      expect(applySequence('**[*hello*]**', ['bold'])).toBe('*[hello]*')
      expect(applySequence('*[**hello**]*', ['bold'])).toBe('*[hello]*')
      expect(applySequence('**[**hello**]**', ['bold', 'bold'])).toBe('[hello]')
    })

    it('guards multi-span selections from corrupting inner markers', () => {
      expect(applySequence('[*foo* and *bar*]', ['bold'])).toBe('**[*foo* and *bar*]**')
      expect(applySequence('[*foo* and *bar*]', ['bold', 'bold'])).toBe('[*foo* and *bar*]')

      expect(applySequence('[**foo** and **bar**]', ['bold'])).toBe('**[**foo** and **bar**]**')
      expect(applySequence('[**foo** and **bar**]', ['bold', 'bold'])).toBe('[**foo** and **bar**]')

      expect(applySequence('*[foo* and *bar]*', ['italic'])).toBe('**[foo* and *bar]**')
      expect(applySequence('**[foo** and **bar]**', ['bold'])).toBe('****[foo** and **bar]****')

      expect(applySequence('[*foo* and **bar**]', ['italic'])).toBe('*[*foo* and **bar**]*')
      expect(applySequence('[**foo** and *bar*]', ['italic'])).toBe('*[**foo** and *bar*]*')
      expect(applySequence('[*a*b*c*]', ['italic'])).toBe('*[*a*b*c*]*')
    })

    it('does not corrupt balanced nested emphasis inside outer markers', () => {
      expect(applySequence('[**foo *bar* baz**]', ['bold'])).toBe('[foo *bar* baz]')
      expect(applySequence('**[foo *bar* baz]**', ['bold'])).toBe('[foo *bar* baz]')
      expect(applySequence('[**foo *bar***]', ['bold'])).toBe('[foo *bar*]')
    })

    it('heals legacy stacked markers (4+ stars)', () => {
      let state = createState('****[hello]****')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('**[hello]**')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('[hello]')

      expect(applySequence('[****hello****]', ['bold', 'bold'])).toBe('[hello]')
      expect(applySequence('*****[hello]*****', ['bold', 'bold', 'italic'])).toBe('[hello]')
    })

    it('supports underscore emphasis compatibility without wrapping stars around underscores', () => {
      expect(applySequence('__[hello]__', ['bold'])).toBe('[hello]')
      expect(applySequence('[__hello__]', ['bold'])).toBe('[hello]')
      expect(applySequence('_[hello]_', ['italic'])).toBe('[hello]')
      expect(applySequence('[_hello_]', ['italic'])).toBe('[hello]')
      expect(applySequence('__[hello]__', ['italic', 'bold', 'italic'])).toBe('[hello]')
      expect(applySequence('_[hello]_', ['bold', 'italic', 'bold'])).toBe('[hello]')
      expect(applySequence('__he|llo__', ['bold'])).toBe('he|llo')
      expect(applySequence('_he|llo_', ['italic'])).toBe('he|llo')
      expect(applySequence('__|__', ['bold'])).toBe('|')
      expect(applySequence('_|_', ['italic'])).toBe('|')
    })

    it('does not treat intraword snake_case underscores as emphasis', () => {
      expect(applySequence('snake_ca|se_name', ['italic'])).toBe('snake_ca*[斜体文本]*se_name')
      expect(applySequence('snake_ca|se_name', ['bold'])).toBe('snake_ca**[加粗文本]**se_name')
    })

    it('ignores escaped emphasis markers', () => {
      expect(applySequence('\\*[hello]\\*', ['italic'])).toBe('\\**[hello]*\\*')
      expect(applySequence('\\*\\*[hello]\\*\\*', ['bold'])).toBe('\\*\\***[hello]**\\*\\*')
    })
  })

  describe('collapsed cursor behavior', () => {
    it('inserts bold placeholder and toggles cleanly on repeated clicks', () => {
      let state = createState('|')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('**[加粗文本]**')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('[加粗文本]')
      state = runAction(state, 'bold')
      expect(serializeState(state)).toBe('**[加粗文本]**')
    })

    it('inserts italic placeholder and toggles cleanly on repeated clicks', () => {
      let state = createState('|')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('*[斜体文本]*')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('[斜体文本]')
      state = runAction(state, 'italic')
      expect(serializeState(state)).toBe('*[斜体文本]*')
    })

    it('toggles enclosing single-line emphasis span while preserving exact cursor offset', () => {
      expect(applySequence('**he|llo**', ['bold'])).toBe('he|llo')
      expect(applySequence('**he|llo**', ['italic'])).toBe('***he|llo***')
      expect(applySequence('***he|llo***', ['bold'])).toBe('*he|llo*')
      expect(applySequence('*he|llo*', ['italic'])).toBe('he|llo')
      expect(applySequence('**|hello**', ['bold'])).toBe('|hello')
      expect(applySequence('**hello|**', ['bold'])).toBe('hello|')
      expect(applySequence('****he|llo****', ['bold', 'bold'])).toBe('he|llo')
    })

    it('toggles empty symmetric markers cleanly keeping cursor centered', () => {
      expect(applySequence('**|**', ['bold'])).toBe('|')
      expect(applySequence('*|*', ['italic'])).toBe('|')
      expect(applySequence('***|***', ['bold'])).toBe('*|*')
      expect(applySequence('**|**', ['italic'])).toBe('***|***')
      expect(applySequence('*|*', ['bold'])).toBe('***|***')
    })

    it('does not merge adjacent spans when cursor sits right between them', () => {
      // `*a***b**` parses as `<em>a</em><strong>b</strong>` (Rule of 3 allows 1+3 and 3+2).
      expect(applySequence('*a*|**b**', ['bold'])).toBe('*a***[加粗文本]****b**')
      expect(applySequence('**a**| **b**', ['bold'])).toBe('**a****[加粗文本]** **b**')
      expect(applySequence('**a** |**b**', ['bold'])).toBe('**a** **[加粗文本]****b**')
      // `**a****b**` parses as `<strong>a****b</strong>` in CommonMark (2+4=6 triggers Rule of 3).
      expect(applySequence('**a**|**b**', ['bold'])).toBe('a**|**b')
    })

    it('targets the innermost enclosing span in nested emphasis', () => {
      expect(applySequence('**foo *b|ar***', ['italic'])).toBe('**foo b|ar**')
      expect(applySequence('**f|oo *bar***', ['bold'])).toBe('f|oo *bar*')
    })

    it('does not swallow emphasis between currency amounts', () => {
      expect(applySequence('*$5 and *f|oo* costs $10*', ['italic'])).toBe(
        '*$5 and f|oo costs $10*',
      )
    })

    it('returns null when editor state is readOnly', () => {
      const state = createState('[hello]', true)
      expect(computeFormatChange(state, 'bold')).toBeNull()
      expect(computeFormatChange(state, 'italic')).toBeNull()
      expect(computeFormatChange(state, 'code')).toBeNull()
      expect(computeFormatChange(state, 'math')).toBeNull()
      expect(computeFormatChange(state, 'h1')).toBeNull()
    })
  })

  describe('inline code and inline math dynamic toggle', () => {
    it('toggles inline code on/off for selections, markers, and collapsed cursors', () => {
      expect(applySequence('[foo]', ['code'])).toBe('`[foo]`')
      expect(applySequence('`[foo]`', ['code'])).toBe('[foo]')
      expect(applySequence('[`foo`]', ['code'])).toBe('[foo]')
      expect(applySequence('[foo]', ['code', 'code', 'code'])).toBe('`[foo]`')
      expect(applySequence('`foo|bar`', ['code'])).toBe('foo|bar')
      expect(applySequence('`|`', ['code'])).toBe('|')
      expect(applySequence('|', ['code', 'code', 'code'])).toBe('`[code]`')
    })

    it('guards inline code against multi-span, adjacent, escaped, and multi-backtick fences', () => {
      expect(applySequence('`[foo` and `bar]`', ['code'])).toBe('``[foo` and `bar]``')
      // Outside boundary of adjacent single-backtick spans inserts placeholder instead of unwrapping
      expect(applySequence('`a`| `b`', ['code'])).toBe('`a``[code]` `b`')
      expect(applySequence('`a` |`b`', ['code'])).toBe('`a` `[code]``b`')
      // CommonMark parses `` `a``b` `` as one single-backtick code span containing `` a``b ``
      expect(applySequence('`a`|`b`', ['code'])).toBe('a`|`b')
      expect(applySequence('\\`[foo]\\`', ['code'])).toBe('\\``[foo]`\\`')

      const fenced = createState('```[code]```')
      expect(computeFormatChange(fenced, 'code')).toBeNull()
      const fencedInside = createState('```co|de```')
      expect(computeFormatChange(fencedInside, 'code')).toBeNull()
      const fencedFull = createState('[```code```]')
      expect(computeFormatChange(fencedFull, 'code')).toBeNull()
      const doubleTick = createState('``[code]``')
      expect(computeFormatChange(doubleTick, 'code')).toBeNull()
    })

    it('toggles TeX parentheses and protects internal emphasis markers', () => {
      expect(applySequence('\\(x|\\)', ['math'])).toBe('x|')
      expect(applySequence('\\([x]\\)', ['math'])).toBe('[x]')
      expect(applySequence('[\\(x\\)]', ['math'])).toBe('[x]')
      expect(applySequence('\\(*x|*\\)', ['italic'])).toContain('*x')
      expect(applySequence('\\(**x|**\\)', ['bold'])).toContain('**x')
    })

    it('toggles inline math on/off cleanly without mangling $$E=mc^2$$', () => {
      expect(applySequence('[a + b]', ['math'])).toBe('$[a + b]$')
      expect(applySequence('$[a + b]$', ['math'])).toBe('[a + b]')
      expect(applySequence('[$a + b$]', ['math'])).toBe('[a + b]')
      expect(applySequence('[x]', ['math', 'math', 'math'])).toBe('$[x]$')
      expect(applySequence('$a + |b$', ['math'])).toBe('a + |b')
      expect(applySequence('$|$', ['math'])).toBe('|')
      expect(applySequence('|', ['math', 'math', 'math'])).toBe('$[a + b]$')

      const blockOuter = createState('[$$E=mc^2$$]')
      expect(computeFormatChange(blockOuter, 'math')).toBeNull()
      const blockInner = createState('$$[E=mc^2]$$')
      expect(computeFormatChange(blockInner, 'math')).toBeNull()
      const blockCursor = createState('$$E=|mc^2$$')
      expect(computeFormatChange(blockCursor, 'math')).toBeNull()
      const blockEmpty = createState('$$|$$')
      expect(computeFormatChange(blockEmpty, 'math')).toBeNull()
    })

    it('guards inline math against multi-span, adjacent, currency, and inline-code spans', () => {
      expect(applySequence('$[a$ and $b]$', ['math'])).toBe('$$[a$ and $b]$$')
      expect(applySequence('$a$| $b$', ['math'])).toBe('$a$$[a + b]$ $b$')
      expect(applySequence('$a$ |$b$', ['math'])).toBe('$a$ $[a + b]$$b$')
      expect(applySequence('$5 and $1|0', ['math'])).toBe('$5 and $1$[a + b]$0')
      expect(applySequence('$5 and $a + |b$', ['math'])).toBe('$5 and a + |b')
      expect(applySequence('`$a|b$`', ['math'])).toBe('`$a$[a + b]$b$`')
      expect(applySequence('\\$[a]\\$', ['math'])).toBe('\\$$[a]$\\$')
    })
  })

  describe('line prefixes, blocks, and links', () => {
    it('toggles h1 and switches between heading levels cleanly', () => {
      expect(applySequence('Title|', ['h1'])).toBe('# Title|')
      expect(applySequence('# Title|', ['h1'])).toBe('Title|')
      expect(applySequence('## Title|', ['h1'])).toBe('# Title|')
      expect(applySequence('### Title|', ['h1'])).toBe('# Title|')
      expect(applySequence('|# Title', ['h1'])).toBe('|Title')
      expect(applySequence('#| Title', ['h1'])).toBe('|Title')
      expect(applySequence('#tag|', ['h1'])).toBe('# #tag|')
    })

    it('toggles h2 and switches between heading levels cleanly', () => {
      expect(applySequence('Title|', ['h2'])).toBe('## Title|')
      expect(applySequence('## Title|', ['h2'])).toBe('Title|')
      expect(applySequence('# Title|', ['h2'])).toBe('## Title|')
      expect(applySequence('#### Title|', ['h2'])).toBe('## Title|')
      expect(applySequence('## [Title]', ['h2'])).toBe('[Title]')
      expect(applySequence('[Title]', ['h2'])).toBe('## [Title]')
    })

    it('toggles quote prefix cleanly', () => {
      expect(applySequence('Note|', ['quote'])).toBe('> Note|')
      expect(applySequence('> Note|', ['quote'])).toBe('Note|')
      expect(applySequence('|> Note', ['quote'])).toBe('|Note')
      expect(applySequence('> [Note]', ['quote'])).toBe('[Note]')
    })

    it('toggles task prefixes (- [ ], - [x], - [X]) cleanly', () => {
      expect(applySequence('Buy milk|', ['task'])).toBe('- [ ] Buy milk|')
      expect(applySequence('- [ ] Buy milk|', ['task'])).toBe('Buy milk|')
      expect(applySequence('- [x] Buy milk|', ['task'])).toBe('Buy milk|')
      expect(applySequence('- [X] Buy milk|', ['task'])).toBe('Buy milk|')
      expect(applySequence('- |[x] Buy milk', ['task'])).toBe('|Buy milk')
    })

    it('preserves existing codeblock, mathblock, and link behavior', () => {
      expect(applySequence('|', ['codeblock'])).toBe('\n```ts\n[// 在此输入代码]\n```\n')
      expect(applySequence('[const x = 1]', ['codeblock'])).toBe('\n```ts\n[const x = 1]\n```\n')
      expect(applySequence('|', ['mathblock'])).toBe('\n$$\n[E = mc^2]\n$$\n')
      expect(applySequence('[a + b]', ['mathblock'])).toBe('\n$$\n[a + b]\n$$\n')
      expect(applySequence('|', ['link'])).toBe('[链接描述]([https://])')
      expect(applySequence('[InkFlow]', ['link'])).toBe('[InkFlow]([https://])')
    })
  })

  describe('EditorView integration with live preview and keymaps', () => {
    let container: HTMLDivElement | null = null
    let view: EditorView | null = null
    const originalGetClientRects = Range.prototype.getClientRects
    const originalGetBoundingClientRect = Range.prototype.getBoundingClientRect
    const originalResizeObserver = globalThis.ResizeObserver

    beforeEach(() => {
      if (!Range.prototype.getClientRects) {
        Range.prototype.getClientRects = () =>
          ({
            length: 0,
            item: () => null,
            [Symbol.iterator]: function* () {},
          }) as unknown as DOMRectList
      }
      if (!Range.prototype.getBoundingClientRect) {
        Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
      }
      if (!globalThis.ResizeObserver) {
        globalThis.ResizeObserver = class {
          observe() {}
          unobserve() {}
          disconnect() {}
        }
      }
    })

    afterEach(() => {
      view?.destroy()
      view = null
      container?.remove()
      container = null
      Range.prototype.getClientRects = originalGetClientRects
      Range.prototype.getBoundingClientRect = originalGetBoundingClientRect
      globalThis.ResizeObserver = originalResizeObserver
    })

    it('dispatches toggle transitions repeatedly through a mounted CodeMirror 6 EditorView', () => {
      container = document.createElement('div')
      document.body.appendChild(container)
      const apply = (targetView: EditorView, action: FormatAction) => {
        const spec = computeFormatChange(targetView.state, action)
        if (spec) targetView.dispatch(spec)
        return true
      }

      view = new EditorView({
        state: EditorState.create({
          doc: 'hello world',
          selection: { anchor: 0, head: 5 },
          extensions: [
            markdown({ base: markdownLanguage }),
            createLivePreviewExtension(true),
            keymap.of([
              { key: 'Mod-b', run: (v) => apply(v, 'bold') },
              { key: 'Mod-i', run: (v) => apply(v, 'italic') },
              { key: 'Mod-k', run: (v) => apply(v, 'link') },
            ]),
          ],
        }),
        parent: container,
      })

      apply(view, 'bold')
      expect(view.state.doc.toString()).toBe('**hello** world')
      expect(view.state.selection.main.from).toBe(2)
      expect(view.state.selection.main.to).toBe(7)

      apply(view, 'italic')
      expect(view.state.doc.toString()).toBe('***hello*** world')

      apply(view, 'bold')
      expect(view.state.doc.toString()).toBe('*hello* world')

      apply(view, 'italic')
      expect(view.state.doc.toString()).toBe('hello world')
      expect(view.state.selection.main.from).toBe(0)
      expect(view.state.selection.main.to).toBe(5)
    })
  })
})
