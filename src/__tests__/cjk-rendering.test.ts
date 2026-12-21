import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createInkMarkdownLanguage, createLivePreviewExtension } from '../lib/cmLivePreview'
import { computeFormatChange, computeHighlightChange } from '../lib/editorFormatting'
import type { HighlightColor } from '../lib/highlight'
import { renderMarkdown } from '../lib/markdown'

function parseFixture(spec: string): { doc: string; anchor: number; head: number } {
  if (spec.includes('|')) {
    const idx = spec.indexOf('|')
    return { doc: spec.slice(0, idx) + spec.slice(idx + 1), anchor: idx, head: idx }
  }
  const openIdx = spec.indexOf('[')
  const closeIdx = spec.indexOf(']')
  if (openIdx >= 0 && closeIdx > openIdx) {
    const doc =
      spec.slice(0, openIdx) + spec.slice(openIdx + 1, closeIdx) + spec.slice(closeIdx + 1)
    return { doc, anchor: openIdx, head: closeIdx - 1 }
  }
  return { doc: spec, anchor: spec.length, head: spec.length }
}

function serializeState(state: EditorState): string {
  const doc = state.doc.toString()
  const sel = state.selection.main
  if (sel.empty) {
    return `${doc.slice(0, sel.from)}|${doc.slice(sel.from)}`
  }
  return `${doc.slice(0, sel.from)}[${doc.slice(sel.from, sel.to)}]${doc.slice(sel.to)}`
}

function createEditorState(spec: string): EditorState {
  const { doc, anchor, head } = parseFixture(spec)
  return EditorState.create({ doc, selection: { anchor, head } })
}

function runBold(state: EditorState): EditorState {
  const tr = computeFormatChange(state, 'bold')
  return tr ? state.update(tr).state : state
}

function runHighlight(state: EditorState, color: HighlightColor | 'clear'): EditorState {
  const tr = computeHighlightChange(state, color)
  return tr ? state.update(tr).state : state
}

describe('CJK punctuation and highlighter rendering without surrounding spaces', () => {
  describe('Marked HTML rendering (Preview / Share / Export)', () => {
    it('renders bold, italic, bold+italic, and strikethrough around CJK parentheses and punctuation without spaces', () => {
      const expectedPairs: Array<[string, string]> = [
        ['这是**（重点）**文字', '<p>这是<strong>（重点）</strong>文字</p>'],
        ['**重点（说明）**文字', '<p><strong>重点（说明）</strong>文字</p>'],
        ['文字**（说明）重点**文字', '<p>文字<strong>（说明）重点</strong>文字</p>'],
        ['使用**InkFlow（墨流）**笔记', '<p>使用<strong>InkFlow（墨流）</strong>笔记</p>'],
        ['使用**InkFlow(墨流)**笔记', '<p>使用<strong>InkFlow(墨流)</strong>笔记</p>'],
        ['这是**(重点)**文字', '<p>这是<strong>(重点)</strong>文字</p>'],
        ['这是**重点(说明)**文字', '<p>这是<strong>重点(说明)</strong>文字</p>'],
        ['这是**“重点”**文字', '<p>这是<strong>“重点”</strong>文字</p>'],
        ['这是**「重点」**文字', '<p>这是<strong>「重点」</strong>文字</p>'],
        ['这是**《重点》**文字', '<p>这是<strong>《重点》</strong>文字</p>'],
        ['这是**【重点】**文字', '<p>这是<strong>【重点】</strong>文字</p>'],
        ['这是**重点：**说明', '<p>这是<strong>重点：</strong>说明</p>'],
        ['这是**重点！**继续', '<p>这是<strong>重点！</strong>继续</p>'],
        ['这是**100%**确定', '<p>这是<strong>100%</strong>确定</p>'],
        ['这是**C++**语言', '<p>这是<strong>C++</strong>语言</p>'],
        ['这是**#1**方案', '<p>这是<strong>#1</strong>方案</p>'],
        ['Use**（重点）**now', '<p>Use<strong>（重点）</strong>now</p>'],
        ['**重点（说明）**text', '<p><strong>重点（说明）</strong>text</p>'],
        ['text**（说明）重点**', '<p>text<strong>（说明）重点</strong></p>'],
        ['这是*（重点）*文字', '<p>这是<em>（重点）</em>文字</p>'],
        ['这是*重点（说明）*文字', '<p>这是<em>重点（说明）</em>文字</p>'],
        ['这是***（重点）***文字', '<p>这是<em><strong>（重点）</strong></em>文字</p>'],
        ['这是***重点（说明）***文字', '<p>这是<em><strong>重点（说明）</strong></em>文字</p>'],
        ['这是~~（重点）~~文字', '<p>这是<del>（重点）</del>文字</p>'],
        ['这是~~重点（说明）~~文字', '<p>这是<del>重点（说明）</del>文字</p>'],
        ['𠮷**（重点）**文', '<p>𠮷<strong>（重点）</strong>文</p>'],
        ['**（第一行）\n（第二行）**', '<p><strong>（第一行）<br>（第二行）</strong></p>'],
      ]

      for (const [md, expected] of expectedPairs) {
        expect(renderMarkdown(md).trim(), `case ${md}`).toBe(expected)
      }
    })

    it('does not invert multiple CJK parenthesized bold spans on the same line', () => {
      expect(renderMarkdown('**（第一）**和**（第二）**').trim()).toBe(
        '<p><strong>（第一）</strong>和<strong>（第二）</strong></p>',
      )
      expect(renderMarkdown('**第一（a）**和**第二（b）**').trim()).toBe(
        '<p><strong>第一（a）</strong>和<strong>第二（b）</strong></p>',
      )
    })

    it('renders ==...== and <mark data-color="..."> highlights combined with bold, italic, and strikethrough without spaces', () => {
      const expectedPairs: Array<[string, string]> = [
        [
          '文字**==重点==**文字',
          '<p>文字<strong><mark data-color="yellow">重点</mark></strong>文字</p>',
        ],
        [
          '**==重点==**文字',
          '<p><strong><mark data-color="yellow">重点</mark></strong>文字</p>',
        ],
        [
          '文字**==重点==**',
          '<p>文字<strong><mark data-color="yellow">重点</mark></strong></p>',
        ],
        [
          'word**==hi==**word',
          '<p>word<strong><mark data-color="yellow">hi</mark></strong>word</p>',
        ],
        [
          '**==hi==**word',
          '<p><strong><mark data-color="yellow">hi</mark></strong>word</p>',
        ],
        [
          'word**==hi==**',
          '<p>word<strong><mark data-color="yellow">hi</mark></strong></p>',
        ],
        [
          '文字**<mark data-color="red">重点</mark>**文字',
          '<p>文字<strong><mark data-color="red">重点</mark></strong>文字</p>',
        ],
        [
          '**<mark data-color="red">重点</mark>**文字',
          '<p><strong><mark data-color="red">重点</mark></strong>文字</p>',
        ],
        [
          '文字**<mark data-color="red">重点</mark>**',
          '<p>文字<strong><mark data-color="red">重点</mark></strong></p>',
        ],
        [
          'word**<mark data-color="blue">hi</mark>**word',
          '<p>word<strong><mark data-color="blue">hi</mark></strong>word</p>',
        ],
        [
          '文字**==（重点）==**文字',
          '<p>文字<strong><mark data-color="yellow">（重点）</mark></strong>文字</p>',
        ],
        [
          '文字**<mark data-color="green">（重点）</mark>**文字',
          '<p>文字<strong><mark data-color="green">（重点）</mark></strong>文字</p>',
        ],
        [
          '文字==**（重点）**==文字',
          '<p>文字<mark data-color="yellow"><strong>（重点）</strong></mark>文字</p>',
        ],
        [
          '文字==重点**（说明）**==文字',
          '<p>文字<mark data-color="yellow">重点<strong>（说明）</strong></mark>文字</p>',
        ],
        [
          '<mark data-color="red">重点**（说明）**文字</mark>',
          '<p><mark data-color="red">重点<strong>（说明）</strong>文字</mark></p>',
        ],
        [
          '文字**重点==高亮==**文字',
          '<p>文字<strong>重点<mark data-color="yellow">高亮</mark></strong>文字</p>',
        ],
        [
          '文字**==高亮==重点**文字',
          '<p>文字<strong><mark data-color="yellow">高亮</mark>重点</strong>文字</p>',
        ],
        [
          '文字**重点<mark data-color="orange">高亮</mark>**文字',
          '<p>文字<strong>重点<mark data-color="orange">高亮</mark></strong>文字</p>',
        ],
        [
          '文字**<mark data-color="orange">高亮</mark>重点**文字',
          '<p>文字<strong><mark data-color="orange">高亮</mark>重点</strong>文字</p>',
        ],
        [
          '文字*==重点==*文字',
          '<p>文字<em><mark data-color="yellow">重点</mark></em>文字</p>',
        ],
        [
          '文字*<mark data-color="purple">重点</mark>*文字',
          '<p>文字<em><mark data-color="purple">重点</mark></em>文字</p>',
        ],
        [
          '文字~~==重点==~~文字',
          '<p>文字<del><mark data-color="yellow">重点</mark></del>文字</p>',
        ],
        [
          '文字~~<mark data-color="red">重点</mark>~~文字',
          '<p>文字<del><mark data-color="red">重点</mark></del>文字</p>',
        ],
        [
          '文字**==重点==（说明）**文字',
          '<p>文字<strong><mark data-color="yellow">重点</mark>（说明）</strong>文字</p>',
        ],
      ]

      for (const [md, expected] of expectedPairs) {
        expect(renderMarkdown(md).trim(), `case ${md}`).toBe(expected)
      }

      const mathThenHighlight = renderMarkdown('$a == b$ word**==hi==**word')
      expect(mathThenHighlight).toContain('class="ink-math-inline"')
      expect(mathThenHighlight).toContain(
        'word<strong><mark data-color="yellow">hi</mark></strong>word',
      )
    })

    it('renders inline code, inline math, links, headings, lists, and tables with CJK bold without spaces', () => {
      expect(renderMarkdown('文字**`code`**文字').trim()).toBe(
        '<p>文字<strong><code>code</code></strong>文字</p>',
      )
      expect(renderMarkdown('word**`code`**word').trim()).toBe(
        '<p>word<strong><code>code</code></strong>word</p>',
      )
      expect(renderMarkdown('文字**$x+1$**文字')).toContain(
        '文字<strong><span class="ink-math-inline">',
      )
      expect(renderMarkdown('word**$x+1$**word')).toContain(
        'word<strong><span class="ink-math-inline">',
      )
      expect(renderMarkdown('文字**[链接](https://example.com)**文字')).toContain(
        '文字<strong><a href="https://example.com" target="_blank" rel="noopener noreferrer">链接</a></strong>文字',
      )
      expect(renderMarkdown('**[链接](https://example.com/a*b)**')).toContain(
        '<strong><a href="https://example.com/a*b" target="_blank" rel="noopener noreferrer">链接</a></strong>',
      )

      const containers = [
        '## **（重点）**标题',
        '',
        '- 文字**（列表）**项',
        '- 文字**==高亮==**项',
        '',
        '> 引用**（说明）**文字',
        '',
        '| 列1 | 列2 |',
        '| --- | --- |',
        '| 文字**（表格）**项 | 文字**<mark data-color="blue">高亮</mark>**项 |',
      ].join('\n')
      const html = renderMarkdown(containers)
      expect(html).toContain('<h2><strong>（重点）</strong>标题</h2>')
      expect(html).toContain('<li>文字<strong>（列表）</strong>项</li>')
      expect(html).toContain('<li>文字<strong><mark data-color="yellow">高亮</mark></strong>项</li>')
      expect(html).toContain('<blockquote>\n<p>引用<strong>（说明）</strong>文字</p>\n</blockquote>')
      expect(html).toContain('<td>文字<strong>（表格）</strong>项</td>')
      expect(html).toContain('<td>文字<strong><mark data-color="blue">高亮</mark></strong>项</td>')
    })

    it('preserves CommonMark edge cases, Rule of 3, math/code guards, and rejects === highlights', () => {
      expect(renderMarkdown('===重点==').trim()).toBe('<p>===重点==</p>')
      expect(renderMarkdown('===重点== ==真高亮==').trim()).toBe(
        '<p>===重点== <mark data-color="yellow">真高亮</mark></p>',
      )
      expect(renderMarkdown('a*(b+c) + d*(e+f)').trim()).toBe('<p>a*(b+c) + d*(e+f)</p>')
      expect(renderMarkdown('x**(n+1) + y**(n+1)').trim()).toBe('<p>x**(n+1) + y**(n+1)</p>')
      expect(renderMarkdown('2 * 3 * 4').trim()).toBe('<p>2 * 3 * 4</p>')
      expect(renderMarkdown('** 空格 **').trim()).toBe('<p>** 空格 **</p>')
      expect(renderMarkdown('snake_case_name').trim()).toBe('<p>snake_case_name</p>')
      expect(renderMarkdown('中文_变量_名').trim()).toBe('<p>中文_变量_名</p>')
      expect(renderMarkdown('***foo**').trim()).toBe('<p>*<strong>foo</strong></p>')
      expect(renderMarkdown('**b*c*').trim()).toBe('<p>**b<em>c</em></p>')
      expect(renderMarkdown('a***b*c*').trim()).toBe('<p>a*<em><em>b</em>c</em></p>')
      expect(renderMarkdown('**a****b**').trim()).toBe('<p><strong>a****b</strong></p>')
      expect(renderMarkdown('（*a**').trim()).toBe('<p>（<em>a</em>*</p>')
      expect(renderMarkdown('**a\\*b**').trim()).toBe('<p><strong>a*b</strong></p>')
    })
  })

  describe('CodeMirror 6 Live Preview parity', () => {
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

    function mount(doc: string, anchor = doc.length): HTMLDivElement {
      container = document.createElement('div')
      document.body.appendChild(container)
      const state = EditorState.create({
        doc,
        selection: { anchor },
        extensions: [createInkMarkdownLanguage(), createLivePreviewExtension(true)],
      })
      view = new EditorView({ state, parent: container })
      return container
    }

    it('renders CJK bold/italic/strikethrough and bold+highlighter spans with hidden markers', () => {
      const doc = [
        '这是**（重点）**文字',
        '**重点（说明）**文字',
        '**（第一）**和**（第二）**',
        '这是***（重点）***文字',
        '这是~~（重点）~~文字',
        '文字**==重点==**文字',
        '文字**<mark data-color="red">重点</mark>**文字',
        'word**==hi==**word',
        'word**<mark data-color="blue">hi</mark>**word',
        '文字~~==重点==~~文字',
        '文字~~<mark data-color="green">重点</mark>~~文字',
        '文字**`code`**文字',
        '文字**$x+1$**文字',
        '文字**[链接](https://example.com)**文字',
        'tail',
      ].join('\n')

      const el = mount(doc)
      const lines = Array.from(el.querySelectorAll('.cm-line'))

      expect(lines[0].textContent).toBe('这是（重点）文字')
      expect(lines[0].querySelector('.cm-md-strong')?.textContent).toBe('（重点）')

      expect(lines[1].textContent).toBe('重点（说明）文字')
      expect(lines[1].querySelector('.cm-md-strong')?.textContent).toBe('重点（说明）')

      expect(lines[2].textContent).toBe('（第一）和（第二）')
      expect(
        Array.from(lines[2].querySelectorAll('.cm-md-strong')).map((n) => n.textContent),
      ).toEqual(['（第一）', '（第二）'])

      expect(lines[3].textContent).toBe('这是（重点）文字')
      expect(lines[3].querySelector('.cm-md-strong')?.textContent).toBe('（重点）')
      expect(lines[3].querySelector('.cm-md-em')?.textContent).toBe('（重点）')

      expect(lines[4].textContent).toBe('这是（重点）文字')
      expect(lines[4].querySelector('.cm-md-strike')?.textContent).toBe('（重点）')

      expect(lines[5].textContent).toBe('文字重点文字')
      expect(lines[5].querySelector('.cm-md-strong')?.textContent).toBe('重点')
      expect(lines[5].querySelector('.cm-md-hl-yellow')?.textContent).toBe('重点')

      expect(lines[6].textContent).toBe('文字重点文字')
      expect(lines[6].querySelector('.cm-md-strong')?.textContent).toBe('重点')
      expect(lines[6].querySelector('.cm-md-hl-red')?.textContent).toBe('重点')

      expect(lines[7].textContent).toBe('wordhiword')
      expect(lines[7].querySelector('.cm-md-strong')?.textContent).toBe('hi')
      expect(lines[7].querySelector('.cm-md-hl-yellow')?.textContent).toBe('hi')

      expect(lines[8].textContent).toBe('wordhiword')
      expect(lines[8].querySelector('.cm-md-strong')?.textContent).toBe('hi')
      expect(lines[8].querySelector('.cm-md-hl-blue')?.textContent).toBe('hi')

      expect(lines[9].textContent).toBe('文字重点文字')
      expect(lines[9].querySelector('.cm-md-strike')?.textContent).toBe('重点')
      expect(lines[9].querySelector('.cm-md-hl-yellow')?.textContent).toBe('重点')

      expect(lines[10].textContent).toBe('文字重点文字')
      expect(lines[10].querySelector('.cm-md-strike')?.textContent).toBe('重点')
      expect(lines[10].querySelector('.cm-md-hl-green')?.textContent).toBe('重点')

      expect(lines[11].textContent).toBe('文字code文字')
      expect(lines[11].querySelector('.cm-md-strong')?.textContent).toBe('code')

      expect(lines[12].querySelector('.cm-md-strong .cm-md-math-inline .katex')).not.toBeNull()

      expect(lines[13].textContent).toBe('文字链接文字')
      expect(lines[13].querySelector('.cm-md-strong .cm-md-link')?.textContent).toBe('链接')
    })

    it('reveals raw delimiters cleanly when cursor enters bold+highlight span and keeps guards intact', () => {
      const doc = [
        '文字**<mark data-color="red">重点</mark>**文字',
        'a*(b+c) + d*(e+f)',
        'x**(n+1) + y**(n+1)',
        '===重点==',
        'snake_case_name',
        'tail',
      ].join('\n')
      const el = mount(doc)

      const lines = Array.from(el.querySelectorAll('.cm-line'))
      expect(lines[1].querySelector('.cm-md-em')).toBeNull()
      expect(lines[2].querySelector('.cm-md-strong')).toBeNull()
      expect(lines[3].querySelector('.cm-md-hl')).toBeNull()
      expect(lines[4].querySelector('.cm-md-em')).toBeNull()

      // Move cursor into `重点` on line 0 -> both `**` and `<mark>` delimiters reveal
      view?.dispatch({ selection: { anchor: doc.indexOf('重点') + 1 } })
      const activeLine = el.querySelector('.cm-line')
      expect(activeLine?.textContent).toBe('文字**<mark data-color="red">重点</mark>**文字')
      expect(activeLine?.querySelectorAll('.cm-md-hl-delim')).toHaveLength(2)
    })
  })

  describe('editorFormatting parity for CJK parens and adjacent highlights', () => {
    it('toggles bold off cleanly with collapsed cursor inside CJK parens and bold+highlight spans', () => {
      expect(serializeState(runBold(createEditorState('这是**（重|点）**文字')))).toBe(
        '这是（重|点）文字',
      )
      expect(serializeState(runBold(createEditorState('文字**==重|点==**文字')))).toBe(
        '文字==重|点==文字',
      )
      expect(
        serializeState(runBold(createEditorState('文字**<mark data-color="red">重|点</mark>**文字'))),
      ).toBe('文字<mark data-color="red">重|点</mark>文字')
      expect(serializeState(runBold(createEditorState('**（第|一）**和**（第二）**')))).toBe(
        '（第|一）和**（第二）**',
      )
    })

    it('falls back to <mark data-color="yellow"> when yellow highlight would touch adjacent "="', () => {
      expect(serializeState(runHighlight(createEditorState('==第一==[第二]'), 'yellow'))).toBe(
        '==第一==<mark data-color="yellow">[第二]</mark>',
      )
      expect(serializeState(runHighlight(createEditorState('[第一]==第二=='), 'yellow'))).toBe(
        '<mark data-color="yellow">[第一]</mark>==第二==',
      )
      expect(serializeState(runHighlight(createEditorState('a=[重点]'), 'yellow'))).toBe(
        'a=<mark data-color="yellow">[重点]</mark>',
      )
      expect(serializeState(runHighlight(createEditorState('[重点]=a'), 'yellow'))).toBe(
        '<mark data-color="yellow">[重点]</mark>=a',
      )
      expect(
        serializeState(
          runHighlight(createEditorState('==第一==<mark data-color="red">[第二]</mark>'), 'yellow'),
        ),
      ).toBe('==第一==<mark data-color="yellow">[第二]</mark>')
    })
  })
})
