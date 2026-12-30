import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLivePreviewExtension } from '../lib/cmLivePreview'

describe('live preview LaTeX math', () => {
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
      extensions: [
        markdown({ base: markdownLanguage }),
        createLivePreviewExtension(true),
      ],
    })
    view = new EditorView({ state, parent: container })
    return container
  }

  it('renders formulas in nested list items and Chinese asides', () => {
    const el = mount(
      '- parent\n  - child\n    - \\(N=1024\\)\n    - $E=mc^2$\n\n数组 a[0](注意 \\(x > 0\\))\ntail',
    )
    expect(el.querySelectorAll('.cm-md-math-inline')).toHaveLength(3)
  })

  it('previews bracket pairs and parenthesized TeX', () => {
    const el = mount('\\[\na\n\\]\n$$b$$\n\\[ordinary\\]\nx \\(c\\)\n<div>\\(skip\\)</div>\ntail')
    expect(el.querySelectorAll('.cm-md-math-block')).toHaveLength(2)
    expect(el.querySelectorAll('.cm-md-math-inline')).toHaveLength(1)
  })

  it('renders inline math ($ a $) when cursor is outside and reveals source when cursor enters', () => {
    const doc = '公式 $ a $ 结束\ntail'
    const el = mount(doc)

    const widget = el.querySelector('.cm-md-math-inline')
    expect(widget).not.toBeNull()
    expect(widget?.querySelector('.katex')).not.toBeNull()

    // Move cursor inside `$ a $`
    const start = doc.indexOf('$ a $')
    view?.dispatch({ selection: { anchor: start + 2 } })
    expect(el.querySelector('.cm-md-math-inline')).toBeNull()
    const delims = el.querySelectorAll('.cm-md-math-delim')
    expect(delims).toHaveLength(2)
    expect(el.querySelector('.cm-md-math-source')?.textContent).toBe(' a ')
    expect(el.querySelector('.cm-line')?.textContent).toBe('公式 $ a $ 结束')
  })

  it('renders $a_1 + b_2$ and $x * y * z$ cleanly without .cm-md-em conflicts', () => {
    const doc = '$a_1 + b_2$ and $x * y * z$\ntail'
    const el = mount(doc)

    const widgets = el.querySelectorAll('.cm-md-math-inline')
    expect(widgets).toHaveLength(2)
    expect(el.querySelectorAll('.cm-md-em')).toHaveLength(0)
  })

  it('renders single-line and multi-line $$ blocks and reveals source + preview when cursor enters', () => {
    const doc = [
      '$$',
      'a^2 + b^2 = c^2',
      '$$',
      '',
      '$$ E = mc^2 $$',
      '',
      '> $$ y = kx + b $$',
      '',
      'tail',
    ].join('\n')
    const el = mount(doc)

    expect(el.querySelectorAll('.cm-md-math-block')).toHaveLength(3)
    expect(el.querySelectorAll('.cm-md-math-block-preview')).toHaveLength(0)

    // Move cursor onto the multi-line block's body line
    view?.dispatch({ selection: { anchor: doc.indexOf('a^2') } })
    expect(el.querySelectorAll('.cm-md-math-block')).toHaveLength(2)
    expect(el.querySelectorAll('.cm-md-math-block-source')).toHaveLength(3)
    expect(el.querySelector('.cm-md-math-block-source-start')).not.toBeNull()
    expect(el.querySelector('.cm-md-math-block-source-end')).not.toBeNull()
    expect(el.querySelectorAll('.cm-md-math-block-preview')).toHaveLength(1)

    // Move cursor into the single-line block
    view?.dispatch({ selection: { anchor: doc.indexOf('E = mc^2') } })
    expect(el.querySelectorAll('.cm-md-math-block-source')).toHaveLength(1)
    expect(el.querySelectorAll('.cm-md-math-block-preview')).toHaveLength(1)
  })

  it('moves cursor into the formula and focuses the editor when clicking math widgets', () => {
    const doc = ['前 $ a $ 后', '$$', 'x + y', '$$', '$$ E = mc^2 $$', 'tail'].join('\n')
    const el = mount(doc)
    const focusSpy = vi.spyOn(view!, 'focus')

    const inlineWidget = el.querySelector('.cm-md-math-inline') as HTMLElement
    inlineWidget.click()
    expect(view?.state.selection.main.anchor).toBe(doc.indexOf('$ a $') + 1)
    expect(focusSpy).toHaveBeenCalledTimes(1)

    // Move cursor back out to tail and click multi-line block math
    view?.dispatch({ selection: { anchor: doc.length } })
    const blocks = el.querySelectorAll('.cm-md-math-block') as NodeListOf<HTMLElement>
    expect(blocks).toHaveLength(2)
    blocks[0].click()
    expect(view?.state.selection.main.anchor).toBe(doc.indexOf('x + y'))
    expect(focusSpy).toHaveBeenCalledTimes(2)

    // Move cursor back out and click single-line block math
    view?.dispatch({ selection: { anchor: doc.length } })
    const blocksAgain = el.querySelectorAll('.cm-md-math-block') as NodeListOf<HTMLElement>
    blocksAgain[1].click()
    expect(view?.state.selection.main.anchor).toBe(doc.indexOf('$$ E = mc^2 $$') + 2)
    expect(focusSpy).toHaveBeenCalledTimes(3)
  })

  it('does not render math inside inline code, fenced code blocks, indented code, or currency', () => {
    const doc = [
      '`$ a $`',
      '',
      '```md',
      '$ a $',
      '$$',
      'x^2',
      '$$',
      '```',
      '',
      '~~~md',
      '$$',
      'y^2',
      '$$',
      '~~~',
      '',
      '    $ z $',
      '',
      '$5 and $10',
      '$3.50 - $4.00',
      '$5 and $10, formula $ a $',
      '',
      'tail',
    ].join('\n')
    const el = mount(doc)

    expect(el.querySelectorAll('.cm-md-math-block')).toHaveLength(0)
    // Only the final real formula `$ a $` after `$5 and $10, formula ` should render
    const inlineWidgets = el.querySelectorAll('.cm-md-math-inline')
    expect(inlineWidgets).toHaveLength(1)
    expect(inlineWidgets[0].textContent).toContain('a')
  })

  it('renders inline math inside inactive GFM tables via RenderedTableWidget', () => {
    const doc = ['| 项 | 公式 |', '| --- | --- |', '| A | $ a + b $ |', '', 'tail'].join('\n')
    const el = mount(doc)

    expect(el.querySelector('.cm-md-table-widget .ink-math-inline .katex')).not.toBeNull()
  })

  it('preserves outer emphasis, strikethrough, and link formatting enclosing inline math', () => {
    const doc = [
      '**公式 $ a $ 重点**',
      '*结果 $x$*',
      '~~旧式 $x$~~',
      '[$E=mc^2$](https://example.com)',
      '$a_1 + b_2$',
      'tail',
    ].join('\n')
    const el = mount(doc)

    expect(el.querySelector('.cm-md-strong .cm-md-math-inline')).not.toBeNull()
    expect(el.querySelector('.cm-md-em .cm-md-math-inline')).not.toBeNull()
    expect(el.querySelector('.cm-md-strike .cm-md-math-inline')).not.toBeNull()
    expect(el.querySelector('.cm-md-link .cm-md-math-inline')).not.toBeNull()
    expect(el.querySelectorAll('.cm-md-math-inline')).toHaveLength(5)
    // Only `*结果 $x$*` gets `.cm-md-em`; `$a_1 + b_2$` does not
    expect(el.querySelectorAll('.cm-md-em')).toHaveLength(1)
  })

  it('does not create HorizontalRule decorations inside block math containing ---', () => {
    const doc = ['$$', 'a + b', '---', 'c + d', '$$', '', 'tail'].join('\n')
    expect(() => mount(doc)).not.toThrow()
    expect(container?.querySelectorAll('.cm-md-math-block')).toHaveLength(1)
    expect(container?.querySelectorAll('.cm-md-hr')).toHaveLength(0)
  })

  it('does not swallow currency before inline math in Live Preview', () => {
    const doc = 'It costs $5. Formula: $a$.\ntail'
    const el = mount(doc)

    const inlineWidgets = el.querySelectorAll('.cm-md-math-inline')
    expect(inlineWidgets).toHaveLength(1)
    expect(el.querySelector('.cm-line')?.textContent).toContain('It costs $5. Formula: ')
  })
})
