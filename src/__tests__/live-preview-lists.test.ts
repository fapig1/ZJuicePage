import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLivePreviewExtension } from '../lib/cmLivePreview'

describe('live preview nested unordered lists', () => {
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

  function mount(doc: string): HTMLDivElement {
    container = document.createElement('div')
    document.body.appendChild(container)
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [
        markdown({ base: markdownLanguage }),
        createLivePreviewExtension(true),
      ],
    })
    view = new EditorView({ state, parent: container })
    return container
  }

  it('renders -, - -, - - - and indented sublists with single depth-aware bullets', () => {
    const doc = [
      '- level1',
      '  - level2-indent',
      '    - level3-indent',
      '- - level2-inline',
      '- - - level3-inline',
      '- -',
      '- -100',
      'tail',
    ].join('\n')

    const el = mount(doc)
    const lines = Array.from(el.querySelectorAll('.cm-line'))

    const checkLine = (index: number, expectedBullets: string[], expectedDepth: string) => {
      const bullets = Array.from(lines[index].querySelectorAll('.cm-md-bullet')).map(
        (b) => b.textContent,
      )
      expect(bullets).toEqual(expectedBullets)
      expect(lines[index].classList.contains('cm-md-list-line')).toBe(true)
      expect(lines[index].getAttribute('style')).toContain(`--list-depth: ${expectedDepth}`)
    }

    checkLine(0, ['•'], '1')
    checkLine(1, ['◦'], '2')
    checkLine(2, ['▪'], '3')
    checkLine(3, ['◦'], '2')
    expect(lines[3].textContent).toBe('◦level2-inline')
    checkLine(4, ['▪'], '3')
    expect(lines[4].textContent).toBe('▪level3-inline')
    checkLine(5, ['◦'], '2')
    expect(lines[5].textContent).toBe('◦')
    checkLine(6, ['•'], '1')
    expect(lines[6].textContent).toContain('-100')
  })

  it('handles nested same-line task items and leaves blockquote lists unindented', () => {
    const doc = [
      '- - [ ] nested task',
      '  - [x] indented task',
      '> - quoted item',
      'tail',
    ].join('\n')

    const el = mount(doc)
    const lines = Array.from(el.querySelectorAll('.cm-line'))

    expect(lines[0].querySelectorAll('.cm-md-bullet')).toHaveLength(0)
    expect(lines[0].querySelectorAll('.cm-md-checkbox')).toHaveLength(1)
    expect(lines[0].getAttribute('style')).toContain('--list-depth: 2')
    expect(lines[0].textContent).toBe(' nested task')

    expect(lines[1].querySelectorAll('.cm-md-bullet')).toHaveLength(0)
    expect(lines[1].querySelectorAll('.cm-md-checkbox')).toHaveLength(1)
    expect(lines[1].getAttribute('style')).toContain('--list-depth: 2')
    expect(lines[1].textContent).toBe(' indented task')

    expect(lines[2].classList.contains('cm-md-blockquote')).toBe(true)
    expect(lines[2].classList.contains('cm-md-list-line')).toBe(false)
    expect(lines[2].querySelector('.cm-md-bullet')?.textContent).toBe('•')
  })

  it('reveals raw markdown markers when the cursor is on the list line', () => {
    const doc = ['- - editable item', 'tail'].join('\n')
    const el = mount(doc)

    view?.dispatch({ selection: { anchor: 4 } })
    const firstLine = el.querySelector('.cm-line')
    expect(firstLine?.querySelectorAll('.cm-md-bullet')).toHaveLength(0)
    expect(firstLine?.textContent).toBe('- - editable item')
  })
})
