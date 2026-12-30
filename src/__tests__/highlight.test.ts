import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorToolbar } from '../components/EditorToolbar'
import { createLivePreviewExtension } from '../lib/cmLivePreview'
import { computeHighlightChange, getActiveHighlightColor } from '../lib/editorFormatting'
import {
  ALLOWED_HIGHLIGHT_COLORS,
  HIGHLIGHT_PALETTE,
  type HighlightColor,
  findHighlightRanges,
  findNextEqualsHighlightStart,
  isHighlightColor,
  scanEqualsHighlightAt,
} from '../lib/highlight'
import { extractExcerpt, renderMarkdown } from '../lib/markdown'
import { buildExportCss } from '../styles/exportCss'
import type { ThemeMode } from '../types/note'

function parseFixture(spec: string): { doc: string; anchor: number; head: number } {
  if (spec.includes('|')) {
    const idx = spec.indexOf('|')
    return { doc: spec.slice(0, idx) + spec.slice(idx + 1), anchor: idx, head: idx }
  }
  const openIdx = spec.indexOf('[')
  const closeIdx = spec.indexOf(']')
  if (openIdx >= 0 && closeIdx > openIdx) {
    const doc = spec.slice(0, openIdx) + spec.slice(openIdx + 1, closeIdx) + spec.slice(closeIdx + 1)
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

function createEditorState(spec: string, readOnly = false): EditorState {
  const { doc, anchor, head } = parseFixture(spec)
  return EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: readOnly ? [EditorState.readOnly.of(true)] : [],
  })
}

function runHighlight(state: EditorState, color: HighlightColor | 'clear'): EditorState {
  const spec = computeHighlightChange(state, color)
  return spec ? state.update(spec).state : state
}

describe('highlight model, scanner, markdown rendering, and security', () => {
  it('exposes the 6 curated Mildliner colors and validates color names strictly', () => {
    expect(HIGHLIGHT_PALETTE).toHaveLength(6)
    expect(Array.from(ALLOWED_HIGHLIGHT_COLORS)).toEqual([
      'yellow',
      'red',
      'blue',
      'green',
      'purple',
      'orange',
    ])
    for (const c of ALLOWED_HIGHLIGHT_COLORS) {
      expect(isHighlightColor(c)).toBe(true)
    }
    expect(isHighlightColor('pink')).toBe(false)
    expect(isHighlightColor('red;background:url(x)')).toBe(false)
    expect(isHighlightColor('')).toBe(false)
  })

  it('scans ==...== and <mark> ranges accurately while respecting escapes, code, math, and ===', () => {
    expect(findNextEqualsHighlightStart('`==not==` and ==yes==')).toBe(14)
    expect(findNextEqualsHighlightStart('\\==escaped==')).toBe(-1)
    expect(findNextEqualsHighlightStart('\\==no\\== and ==yes==')).toBe(13)
    expect(findNextEqualsHighlightStart('===no===')).toBe(-1)
    expect(findNextEqualsHighlightStart('===no and ==yes==')).toBe(10)
    expect(findNextEqualsHighlightStart('$a == b$ and ==yes==')).toBe(13)
    expect(findNextEqualsHighlightStart('\\\\==yes==')).toBe(2)
    expect(scanEqualsHighlightAt('====', 0)).toBeNull()
    expect(scanEqualsHighlightAt('==   ==', 0)).toBeNull()
    expect(scanEqualsHighlightAt('==line1\nline2==', 0)).toBeNull()
    expect(scanEqualsHighlightAt('==foo\\\nbar==', 0)).toBeNull()
    expect(findHighlightRanges('==foo\\\nbar==')).toEqual([])
    expect(findHighlightRanges('<mark data-color="red">foo\\\nbar</mark>')).toEqual([])
    expect(scanEqualsHighlightAt('==a === b==', 0)).toEqual({
      from: 0,
      to: 11,
      innerFrom: 2,
      innerTo: 9,
      color: 'yellow',
      syntax: 'equals',
    })
    expect(scanEqualsHighlightAt('==$a == b$==', 0)).toEqual({
      from: 0,
      to: 12,
      innerFrom: 2,
      innerTo: 10,
      color: 'yellow',
      syntax: 'equals',
    })

    const doc = '==重点== `<mark data-color="red">no</mark>` <MARK DATA-COLOR="BLUE">参考</MARK> <mark>默认</mark>'
    const matches = findHighlightRanges(doc)
    expect(matches).toHaveLength(3)
    expect(matches.map((m) => ({ text: doc.slice(m.innerFrom, m.innerTo), color: m.color, syntax: m.syntax }))).toEqual([
      { text: '重点', color: 'yellow', syntax: 'equals' },
      { text: '参考', color: 'blue', syntax: 'mark' },
      { text: '默认', color: 'yellow', syntax: 'mark' },
    ])

    // Excluded ranges block delimiters overlapping code/URL while allowing inner inline code/math
    const urlText = 'https://example.com/?a==1== ==ok=='
    const excluded = [{ from: 0, to: 27 }]
    const urlMatches = findHighlightRanges(urlText, excluded)
    expect(urlMatches).toHaveLength(1)
    expect(urlText.slice(urlMatches[0].innerFrom, urlMatches[0].innerTo)).toBe('ok')
  })

  it('renders ==text==, all 6 <mark data-color="..."> colors, and plain <mark>', () => {
    expect(renderMarkdown('==重点==')).toContain('<mark data-color="yellow">重点</mark>')
    expect(renderMarkdown('<mark>默认</mark>')).toContain('<mark>默认</mark>')

    for (const color of ['yellow', 'red', 'blue', 'green', 'purple', 'orange'] as const) {
      const html = renderMarkdown(`<mark data-color="${color}">内容-${color}</mark>`)
      expect(html).toContain(`<mark data-color="${color}">内容-${color}</mark>`)
    }

    expect(renderMarkdown('<MARK DATA-COLOR=" GREEN ">结论</MARK>')).toContain(
      '<mark data-color="green">结论</mark>',
    )
  })

  it('renders nested Markdown and KaTeX inside both ==...== and <mark> highlights', () => {
    const equalsHtml = renderMarkdown('==**加粗** 与 $a^2$==')
    expect(equalsHtml).toContain('<mark data-color="yellow"><strong>加粗</strong> 与 <span class="ink-math-inline">')
    expect(equalsHtml).toContain('katex')

    const markHtml = renderMarkdown('<mark data-color="blue">*斜体* 与 $\\frac{1}{2}$</mark>')
    expect(markHtml).toContain('<mark data-color="blue"><em>斜体</em> 与 <span class="ink-math-inline">')
    expect(markHtml).toContain('katex')
  })

  it('ignores non-highlight syntax in inline code, fenced code blocks, escapes, ===, and ====', () => {
    const md = [
      '`==not==`',
      '',
      '```md',
      '==fenced==',
      '<mark data-color="red">fenced-mark</mark>',
      '```',
      '',
      '\\==escaped==',
      '',
      '===',
      '',
      '====',
    ].join('\n')

    const html = renderMarkdown(md)
    expect(html).not.toContain('<mark')
    expect(html).toContain('<code>==not==</code>')
    expect(html).toContain('==fenced==')
    expect(html).toContain('==escaped==')
  })

  it('enforces strict DOMPurify sanitization against highlight XSS attempts', () => {
    const invalidColor = renderMarkdown(
      '<mark data-color="red;background:url(javascript:alert(1))">x</mark>',
    )
    expect(invalidColor).toContain('<mark>x</mark>')
    expect(invalidColor).not.toContain('data-color')
    expect(invalidColor).not.toContain('javascript:')

    const forbiddenAttrs = renderMarkdown('<mark style="color:red" onclick="alert(1)">x</mark>')
    expect(forbiddenAttrs).toContain('<mark>x</mark>')
    expect(forbiddenAttrs).not.toContain('style=')
    expect(forbiddenAttrs).not.toContain('onclick=')

    const scriptInsideEquals = renderMarkdown('==<script>alert(1)</script>==')
    expect(scriptInsideEquals).not.toContain('<script')
    expect(scriptInsideEquals).not.toContain('alert(1)')

    const forgedSlot = renderMarkdown('<mark data-color="yellow"><span data-ink-math-slot="fake-0"></span></mark>')
    expect(forgedSlot).not.toContain('data-ink-math-slot')

    const nonMarkDataColor = renderMarkdown('<span data-color="red">x</span>')
    expect(nonMarkDataColor).toContain('<span>x</span>')
    expect(nonMarkDataColor).not.toContain('data-color')
  })

  it('strips ==...== and <mark> tags cleanly in extractExcerpt', () => {
    const md = [
      '这是 ==重点内容== 与 <mark data-color="red">警示信息</mark> 和 <mark>默认标注</mark>',
      '```md',
      '==忽略代码块==',
      '```',
      '还有 `==保留行内代码==` 与 ==$a^2$==',
    ].join('\n')
    const excerpt = extractExcerpt(md, 200)
    expect(excerpt).toBe('这是 重点内容 与 警示信息 和 默认标注 还有 ==保留行内代码== 与 a^2')
    expect(excerpt).not.toContain('<mark')
    expect(excerpt).not.toContain('</mark>')
    expect(extractExcerpt('==$a == b$==')).toBe('a == b')
  })

  it('includes highlight theme tokens, .markdown-prose mark, all 6 colors, and print-color-adjust in buildExportCss', () => {
    const themes: ThemeMode[] = ['light', 'sage', 'kraft', 'choco', 'cyber', 'kanagawa']
    for (const theme of themes) {
      const css = buildExportCss(theme, 'sans', false)
      expect(css).toContain('.markdown-prose mark')
      for (const color of ALLOWED_HIGHLIGHT_COLORS) {
        expect(css).toContain(`mark[data-color="${color}"]`)
        expect(css).toContain(`--hl-${color}-bg:`)
        expect(css).toContain(`--hl-${color}-line:`)
      }
      expect(css).not.toContain('print-color-adjust: exact')
    }

    const printCss = buildExportCss('kanagawa', 'serif', true)
    expect(printCss).toContain('.markdown-prose mark')
    expect(printCss).toContain('-webkit-print-color-adjust: exact;')
    expect(printCss).toContain('print-color-adjust: exact;')
  })
})

describe('highlight formatting state machine', () => {
  it('toggles plain -> yellow -> unwrapped cleanly', () => {
    let state = createEditorState('[hello]')
    expect(getActiveHighlightColor(state)).toBeNull()

    state = runHighlight(state, 'yellow')
    expect(serializeState(state)).toBe('==[hello]==')
    expect(getActiveHighlightColor(state)).toBe('yellow')

    state = runHighlight(state, 'yellow')
    expect(serializeState(state)).toBe('[hello]')
    expect(getActiveHighlightColor(state)).toBeNull()
  })

  it('switches colors in-place: yellow -> red -> blue -> yellow -> clear without nesting', () => {
    let state = createEditorState('==[hello]==')
    expect(getActiveHighlightColor(state)).toBe('yellow')

    state = runHighlight(state, 'red')
    expect(serializeState(state)).toBe('<mark data-color="red">[hello]</mark>')
    expect(getActiveHighlightColor(state)).toBe('red')

    state = runHighlight(state, 'blue')
    expect(serializeState(state)).toBe('<mark data-color="blue">[hello]</mark>')
    expect(getActiveHighlightColor(state)).toBe('blue')

    state = runHighlight(state, 'yellow')
    expect(serializeState(state)).toBe('==[hello]==')
    expect(getActiveHighlightColor(state)).toBe('yellow')

    state = runHighlight(state, 'clear')
    expect(serializeState(state)).toBe('[hello]')
    expect(getActiveHighlightColor(state)).toBeNull()
  })

  it('handles plain <mark> and selections including full markers cleanly', () => {
    let state = createEditorState('[<mark>hello</mark>]')
    expect(getActiveHighlightColor(state)).toBe('yellow')
    state = runHighlight(state, 'orange')
    expect(serializeState(state)).toBe('<mark data-color="orange">[hello]</mark>')

    let equalsOuter = createEditorState('[==hello==]')
    expect(getActiveHighlightColor(equalsOuter)).toBe('yellow')
    equalsOuter = runHighlight(equalsOuter, 'yellow')
    expect(serializeState(equalsOuter)).toBe('[hello]')

    let markOuter = createEditorState('[<mark data-color="red">hello</mark>]')
    expect(getActiveHighlightColor(markOuter)).toBe('red')
    markOuter = runHighlight(markOuter, 'green')
    expect(serializeState(markOuter)).toBe('<mark data-color="green">[hello]</mark>')
    markOuter = runHighlight(markOuter, 'green')
    expect(serializeState(markOuter)).toBe('[hello]')
  })

  it('guards multi-span selections from corrupting inner markers', () => {
    const multiEquals = createEditorState('[==a== and ==b==]')
    expect(getActiveHighlightColor(multiEquals)).toBeNull()
    expect(computeHighlightChange(multiEquals, 'clear')).toBeNull()
    expect(serializeState(runHighlight(multiEquals, 'red'))).toBe(
      '<mark data-color="red">[==a== and ==b==]</mark>',
    )
    // Yellow wrap on edge '=' falls back to semantic <mark data-color="yellow"> instead of '===='
    const yellowWrapped = runHighlight(multiEquals, 'yellow')
    expect(serializeState(yellowWrapped)).toBe(
      '<mark data-color="yellow">[==a== and ==b==]</mark>',
    )
    expect(serializeState(runHighlight(yellowWrapped, 'yellow'))).toBe('[==a== and ==b==]')

    const multiMarks = createEditorState(
      '[<mark data-color="red">a</mark> and <mark data-color="blue">b</mark>]',
    )
    expect(getActiveHighlightColor(multiMarks)).toBeNull()
    expect(computeHighlightChange(multiMarks, 'clear')).toBeNull()
    const wrappedMarks = runHighlight(multiMarks, 'purple')
    expect(serializeState(wrappedMarks)).toBe(
      '<mark data-color="purple">[<mark data-color="red">a</mark> and <mark data-color="blue">b</mark>]</mark>',
    )
    expect(serializeState(runHighlight(wrappedMarks, 'purple'))).toBe(
      '[<mark data-color="red">a</mark> and <mark data-color="blue">b</mark>]',
    )
  })

  it('toggles and switches colors with collapsed cursor preserving exact offset', () => {
    let yellowCursor = createEditorState('==he|llo==')
    expect(getActiveHighlightColor(yellowCursor)).toBe('yellow')
    yellowCursor = runHighlight(yellowCursor, 'red')
    expect(serializeState(yellowCursor)).toBe('<mark data-color="red">he|llo</mark>')
    yellowCursor = runHighlight(yellowCursor, 'red')
    expect(serializeState(yellowCursor)).toBe('he|llo')

    let blueCursor = createEditorState('<mark data-color="blue">he|llo</mark>')
    expect(getActiveHighlightColor(blueCursor)).toBe('blue')
    blueCursor = runHighlight(blueCursor, 'yellow')
    expect(serializeState(blueCursor)).toBe('==he|llo==')
    blueCursor = runHighlight(blueCursor, 'clear')
    expect(serializeState(blueCursor)).toBe('he|llo')
  })

  it('inserts placeholder on collapsed plain cursor and cleanly toggles off', () => {
    let yellowState = createEditorState('前 |后')
    yellowState = runHighlight(yellowState, 'yellow')
    expect(serializeState(yellowState)).toBe('前 ==[高亮文本]==后')
    yellowState = runHighlight(yellowState, 'yellow')
    expect(serializeState(yellowState)).toBe('前 [高亮文本]后')

    let redState = createEditorState('前 |后')
    redState = runHighlight(redState, 'red')
    expect(serializeState(redState)).toBe('前 <mark data-color="red">[高亮文本]</mark>后')
    redState = runHighlight(redState, 'red')
    expect(serializeState(redState)).toBe('前 [高亮文本]后')

    expect(computeHighlightChange(createEditorState('plain|text'), 'clear')).toBeNull()
    expect(computeHighlightChange(createEditorState('[hello]', true), 'yellow')).toBeNull()
  })

  it('preserves reversed selection direction and handles partial inner selections cleanly', () => {
    const reversed = EditorState.create({
      doc: 'hello',
      selection: { anchor: 5, head: 0 },
    })
    const wrapped = reversed.update(computeHighlightChange(reversed, 'green')!).state
    expect(wrapped.doc.toString()).toBe('<mark data-color="green">hello</mark>')
    expect(wrapped.selection.main.anchor).toBeGreaterThan(wrapped.selection.main.head)
    expect(wrapped.doc.sliceString(wrapped.selection.main.from, wrapped.selection.main.to)).toBe('hello')

    const partial = createEditorState('==foo [bar] baz==')
    expect(getActiveHighlightColor(partial)).toBe('yellow')
    expect(serializeState(runHighlight(partial, 'blue'))).toBe(
      '<mark data-color="blue">[foo bar baz]</mark>',
    )

    const multiLine = createEditorState('[line1\nline2]')
    expect(serializeState(runHighlight(multiLine, 'yellow'))).toBe(
      '<mark data-color="yellow">[line1\nline2]</mark>',
    )
    expect(computeHighlightChange(multiLine, 'clear')).toBeNull()
  })
})

describe('CodeMirror 6 live preview highlights', () => {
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
      extensions: [markdown({ base: markdownLanguage }), createLivePreviewExtension(true)],
    })
    view = new EditorView({ state, parent: container })
    return container
  }

  it('renders ==重点== and <mark data-color="red">警示</mark> with hidden delimiters and reveals them on cursor entry', () => {
    const doc = '==重点== 与 <mark data-color="red">警示</mark>\ntail'
    const el = mount(doc)

    const yellowEl = el.querySelector('.cm-md-hl-yellow')
    const redEl = el.querySelector('.cm-md-hl-red')
    expect(yellowEl?.textContent).toBe('重点')
    expect(redEl?.textContent).toBe('警示')
    expect(el.querySelectorAll('.cm-md-hl-delim')).toHaveLength(0)

    const firstLine = el.querySelector('.cm-line')
    expect(firstLine?.textContent).toBe('重点 与 警示')

    // Move cursor into `==重点==`
    view?.dispatch({ selection: { anchor: 3 } })
    const yellowDelims = Array.from(el.querySelectorAll('.cm-md-hl-delim')).map((n) => n.textContent)
    expect(yellowDelims).toEqual(['==', '=='])

    // Move cursor into `<mark data-color="red">警示</mark>`
    view?.dispatch({ selection: { anchor: doc.indexOf('警示') + 1 } })
    const redDelims = Array.from(el.querySelectorAll('.cm-md-hl-delim')).map((n) => n.textContent)
    expect(redDelims).toEqual(['<mark data-color="red">', '</mark>'])
  })

  it('renders ==$ a $== with both .cm-md-hl-yellow and .cm-md-math-inline cleanly', () => {
    const doc = '==$ a $==\ntail'
    expect(() => mount(doc)).not.toThrow()
    const el = container!

    const hlMath = el.querySelector('.cm-md-hl-yellow .cm-md-math-inline')
    expect(hlMath).not.toBeNull()
    expect(hlMath?.querySelector('.katex')).not.toBeNull()

    // Entering the combined span reveals both highlight and math delimiters cleanly
    view?.dispatch({ selection: { anchor: 4 } })
    expect(el.querySelectorAll('.cm-md-hl-delim')).toHaveLength(2)
    expect(el.querySelectorAll('.cm-md-math-delim')).toHaveLength(2)
    expect(el.querySelector('.cm-md-math-source')?.textContent).toBe(' a ')
  })

  it('coexists cleanly with emphasis, strong, and ignores code/escaped/invalid syntax', () => {
    const doc = [
      '==**加粗**== 与 **==嵌套==**',
      '`==code==`',
      '```md',
      '==fenced==',
      '<mark data-color="blue">fenced-mark</mark>',
      '```',
      '\\==escaped== === ====',
      '<mark data-color="invalid">nope</mark>',
      'tail',
    ].join('\n')
    expect(() => mount(doc)).not.toThrow()
    const el = container!

    const hlEls = Array.from(el.querySelectorAll('.cm-md-hl'))
    expect(hlEls.map((n) => n.textContent)).toEqual(['加粗', '嵌套'])
    expect(el.querySelector('.cm-md-strong')).not.toBeNull()
    expect(el.querySelector('.cm-md-inline-code')?.textContent).toContain('==code==')
  })

  it('handles Image alt, LinkTitle, boundary inline math, and lone backtick in ~~~ fence without overlap errors', () => {
    const doc = [
      '![==alt==](https://example.com/a.png)',
      '[label](https://example.com "==title==")',
      '==$a$ + $b$==',
      '~~~md',
      'const s = "it\'s `unclosed"',
      '~~~',
      '==after==',
      'tail',
    ].join('\n')
    expect(() => mount(doc)).not.toThrow()
    const el = container!

    const hlEls = Array.from(el.querySelectorAll('.cm-md-hl'))
    expect(hlEls).toHaveLength(2)
    expect(hlEls[0].querySelectorAll('.cm-md-math-inline')).toHaveLength(2)
    expect(hlEls[1].textContent).toBe('after')
  })
})

describe('EditorToolbar highlight color picker', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
  })

  it('opens color popover with 6 swatches + clear button, preserves selection, invokes callbacks, and closes', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const onFormat = vi.fn()
    const onHighlight = vi.fn()
    const onPickImage = vi.fn()

    act(() => {
      root?.render(
        createElement(EditorToolbar, {
          activeHighlightColor: 'blue',
          lastHighlightColor: 'yellow',
          onFormat,
          onHighlight,
          onPickImage,
        }),
      )
    })

    const trigger = container.querySelector('button[aria-label="高亮颜色"]') as HTMLButtonElement | null
    expect(trigger).not.toBeNull()
    expect(trigger?.getAttribute('aria-expanded')).toBe('false')

    const triggerDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => {
      trigger?.dispatchEvent(triggerDown)
    })
    expect(triggerDown.defaultPrevented).toBe(true)

    act(() => {
      trigger?.click()
    })
    expect(trigger?.getAttribute('aria-expanded')).toBe('true')

    const dialog = container.querySelector('[role="dialog"][aria-label="选择高亮颜色"]')
    expect(dialog).not.toBeNull()

    for (const item of HIGHLIGHT_PALETTE) {
      const swatch = dialog?.querySelector(`button[aria-label="高亮 ${item.label}"]`) as HTMLButtonElement | null
      expect(swatch).not.toBeNull()
      expect(swatch?.getAttribute('title')).toBe(`${item.label} · ${item.hint}`)
      expect(swatch?.getAttribute('aria-pressed')).toBe(item.id === 'blue' ? 'true' : 'false')
    }

    const clearBtn = dialog?.querySelector('button[aria-label="清除高亮"]') as HTMLButtonElement | null
    expect(clearBtn).not.toBeNull()

    // Select red swatch -> invokes onHighlight('red') and closes popover
    const redBtn = dialog?.querySelector('button[aria-label="高亮 珊瑚红"]') as HTMLButtonElement | null
    const swatchDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => {
      redBtn?.dispatchEvent(swatchDown)
    })
    expect(swatchDown.defaultPrevented).toBe(true)
    act(() => {
      redBtn?.click()
    })
    expect(onHighlight).toHaveBeenCalledWith('red')
    expect(container.querySelector('[role="dialog"][aria-label="选择高亮颜色"]')).toBeNull()

    // Reopen and click clear -> invokes onHighlight('clear') and closes
    act(() => {
      trigger?.click()
    })
    const clearBtnAgain = container.querySelector('button[aria-label="清除高亮"]') as HTMLButtonElement | null
    act(() => {
      clearBtnAgain?.click()
    })
    expect(onHighlight).toHaveBeenCalledWith('clear')
    expect(container.querySelector('[role="dialog"][aria-label="选择高亮颜色"]')).toBeNull()

    // Reopen and dismiss via Escape
    act(() => {
      trigger?.click()
    })
    expect(container.querySelector('[role="dialog"][aria-label="选择高亮颜色"]')).not.toBeNull()
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(container.querySelector('[role="dialog"][aria-label="选择高亮颜色"]')).toBeNull()
  })
})
