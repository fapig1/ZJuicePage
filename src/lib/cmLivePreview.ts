import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import {
  EditorState,
  type Extension,
  type Range,
  Prec, StateEffect,
  StateField,
} from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { InlineContext, type MarkdownConfig } from '@lezer/markdown'
import { computeEmphasisFlanking } from './emphasisFlanking'
import { normalizeCodeLanguage, tokenizeCode } from './codeHighlight'
import { badgeButton, type BadgeMatch } from './badges'
import { computeBadgeChange } from './editorFormatting'
import { findHighlightRanges } from './highlight'
import { renderMarkdown } from './markdown'
import {
  type MathMatch,
  type TextRange,
  findMathRanges,
  renderKatexHtml,
} from './math'

export const setImageMapEffect = StateEffect.define<Map<string, string>>()

export const imageMapField = StateField.define<Map<string, string>>({
  create: () => new Map(),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setImageMapEffect)) {
        return effect.value
      }
    }
    return value
  },
})

export const inkHighlightStyle = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.heading1, fontWeight: '750', color: 'var(--text-primary)' },
    { tag: tags.heading2, fontWeight: '700', color: 'var(--text-primary)' },
    { tag: tags.heading3, fontWeight: '650', color: 'var(--text-primary)' },
    { tag: tags.strong, fontWeight: '700', color: 'var(--text-primary)' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--text-muted)' },
    { tag: tags.quote, color: 'var(--text-secondary)' },
    { tag: tags.link, color: 'var(--accent)', textDecoration: 'underline' },
    { tag: tags.url, color: 'var(--text-muted)' },
    { tag: tags.monospace, fontFamily: 'var(--font-mono)', color: 'var(--accent)' },
    { tag: tags.meta, color: 'var(--text-muted)' },
    { tag: tags.processingInstruction, color: 'var(--text-muted)' },
    { tag: tags.keyword, color: 'var(--accent)' },
    { tag: tags.string, color: 'var(--text-secondary)' },
    { tag: tags.comment, color: 'var(--text-muted)', fontStyle: 'italic' },
  ]),
)

function selectionTouchesRange(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true
    }
  }
  return false
}

function selectionTouchesLines(state: EditorState, from: number, to: number): boolean {
  const startLine = state.doc.lineAt(from).number
  const endLine = state.doc.lineAt(to).number
  for (const range of state.selection.ranges) {
    const selStart = state.doc.lineAt(range.from).number
    const selEnd = state.doc.lineAt(range.to).number
    if (selStart <= endLine && selEnd >= startLine) {
      return true
    }
  }
  return false
}

function isSafeDisplayImageUrl(url: string): boolean {
  if (!url) return false
  if (/^https?:\/\//i.test(url)) return true
  if (/^blob:/i.test(url)) return true
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(url)) return true
  return false
}

class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly from: number,
    private readonly to: number,
  ) {
    super()
  }

  eq(other: CheckboxWidget): boolean {
    return (
      other.checked === this.checked &&
      other.from === this.from &&
      other.to === this.to
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.className = 'cm-md-checkbox'
    input.checked = this.checked
    input.setAttribute('aria-label', '切换任务完成状态')
    input.addEventListener('mousedown', (e) => {
      e.preventDefault()
    })
    input.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const current = view.state.doc.sliceString(this.from, this.to)
      const next = /^\[[xX]\]$/.test(current) ? '[ ]' : '[x]'
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: next },
      })
    })
    return input
  }

  ignoreEvent(): boolean {
    return false
  }
}

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']

function getListDepth(listMarkNode: SyntaxNode): number {
  let depth = 0
  let cur: SyntaxNode | null = listMarkNode.parent
  while (cur) {
    if (cur.name === 'BulletList' || cur.name === 'OrderedList') {
      depth += 1
    }
    cur = cur.parent
  }
  return Math.max(1, depth)
}

function hasBlockquoteAncestor(node: SyntaxNode): boolean {
  let cur: SyntaxNode | null = node.parent
  while (cur) {
    if (cur.name === 'Blockquote') {
      return true
    }
    cur = cur.parent
  }
  return false
}

class BulletWidget extends WidgetType {
  constructor(private readonly depth: number = 1) {
    super()
  }

  eq(other: BulletWidget): boolean {
    return other.depth === this.depth
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    const level = Math.min(Math.max(this.depth, 1), 3) - 1
    span.className = `cm-md-bullet cm-md-bullet-${level}`
    span.textContent = level === 0 ? '•' : level === 1 ? '◦' : '▪'
    return span
  }
}

class HrWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const div = document.createElement('div')
    div.className = 'cm-md-hr'
    return div
  }
}

class CodeLangWidget extends WidgetType {
  constructor(private readonly lang: string) {
    super()
  }

  eq(other: CodeLangWidget): boolean {
    return other.lang === this.lang
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-md-code-lang'
    span.textContent = this.lang || 'code'
    return span
  }
}

class InlineImageWidget extends WidgetType {
  constructor(
    private readonly resolvedUrl: string | null,
    private readonly alt: string,
    private readonly rawUrl: string,
    private readonly pos: number,
    private readonly isBlock: boolean = true,
  ) {
    super()
  }

  eq(other: InlineImageWidget): boolean {
    return (
      other.resolvedUrl === this.resolvedUrl &&
      other.alt === this.alt &&
      other.rawUrl === this.rawUrl &&
      other.pos === this.pos &&
      other.isBlock === this.isBlock
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = this.isBlock
      ? 'cm-md-image-wrap'
      : 'cm-md-image-wrap cm-md-image-inline'
    wrap.addEventListener('click', (e) => {
      e.preventDefault()
      view.dispatch({
        selection: { anchor: this.pos },
        scrollIntoView: true,
      })
      view.focus()
    })

    if (this.resolvedUrl && isSafeDisplayImageUrl(this.resolvedUrl)) {
      const card = document.createElement('div')
      card.className = 'cm-md-image-card'

      const img = document.createElement('img')
      img.src = this.resolvedUrl
      img.alt = this.alt || '图片'
      img.loading = 'lazy'
      const remeasure = () => view.requestMeasure()
      img.addEventListener('load', remeasure)
      img.addEventListener('error', remeasure)
      card.appendChild(img)

      if (this.alt && this.alt !== '图片') {
        const cap = document.createElement('div')
        cap.className = 'cm-md-image-caption'
        cap.textContent = this.alt
        card.appendChild(cap)
      }
      wrap.appendChild(card)
    } else {
      const placeholder = document.createElement('div')
      placeholder.className = 'cm-md-image-placeholder'
      const isPendingScheme =
        this.rawUrl.startsWith('local-img://') || this.rawUrl.startsWith('sb-img://')
      placeholder.textContent = isPendingScheme
        ? `🖼 ${this.alt || '图片'}（加载中或离线未缓存）`
        : `🖼 ${this.alt || '图片'}（点击编辑图片链接）`
      wrap.appendChild(placeholder)
    }

    return wrap
  }
}

class RenderedTableWidget extends WidgetType {
  constructor(
    private readonly rawMarkdown: string,
    private readonly from: number,
  ) {
    super()
  }

  eq(other: RenderedTableWidget): boolean {
    return other.rawMarkdown === this.rawMarkdown && other.from === this.from
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-md-table-widget'
    const inner = document.createElement('div')
    inner.className = 'cm-md-table-inner markdown-prose'
    inner.title = '点击表格可展开 Markdown 源码编辑'
    inner.innerHTML = renderMarkdown(this.rawMarkdown, { interactiveCheckboxes: false })
    inner.addEventListener('click', (e) => {
      e.preventDefault()
      view.dispatch({
        selection: { anchor: this.from },
        scrollIntoView: true,
      })
      view.focus()
    })
    const remeasure = () => view.requestMeasure()
    for (const img of inner.querySelectorAll('img')) {
      img.addEventListener('load', remeasure)
      img.addEventListener('error', remeasure)
    }
    wrapper.appendChild(inner)
    return wrapper
  }
}

class InlineMathWidget extends WidgetType {
  constructor(
    private readonly tex: string,
    private readonly from: number,
    private readonly delimLen: 1 | 2,
    private readonly displayMode: boolean,
  ) {
    super()
  }

  eq(other: InlineMathWidget): boolean {
    return (
      other.tex === this.tex &&
      other.from === this.from &&
      other.delimLen === this.delimLen &&
      other.displayMode === this.displayMode
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-md-math-inline'
    span.title = '点击编辑公式'
    span.innerHTML = renderKatexHtml(this.tex, this.displayMode)
    span.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({
        selection: { anchor: this.from + this.delimLen },
        scrollIntoView: true,
      })
      view.focus()
    })
    return span
  }
}

class BlockMathWidget extends WidgetType {
  constructor(
    private readonly tex: string,
    private readonly editPos: number,
    private readonly isPreview: boolean,
  ) {
    super()
  }

  eq(other: BlockMathWidget): boolean {
    return (
      other.tex === this.tex &&
      other.editPos === this.editPos &&
      other.isPreview === this.isPreview
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const div = document.createElement('div')
    div.className = this.isPreview ? 'cm-md-math-block-preview' : 'cm-md-math-block'
    div.title = '点击编辑公式'
    div.innerHTML = renderKatexHtml(this.tex, true)
    div.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({
        selection: { anchor: this.editPos },
        scrollIntoView: true,
      })
      view.focus()
    })
    return div
  }
}

function overlapsAnyMathRange(from: number, to: number, mathRanges: MathMatch[]): boolean {
  for (const r of mathRanges) {
    if (from < r.to && to > r.from) return true
  }
  return false
}

function conflictsWithMath(
  from: number,
  to: number,
  innerFrom: number,
  innerTo: number,
  mathRanges: MathMatch[],
): boolean {
  for (const r of mathRanges) {
    if (from < r.to && to > r.from) {
      if (r.isBlock || r.from < innerFrom || r.to > innerTo) {
        return true
      }
    }
  }
  return false
}

export class BadgeWidget extends WidgetType {
  constructor(readonly match: BadgeMatch) { super() }
  eq(other: BadgeWidget) {
    return this.match.from === other.match.from && this.match.to === other.match.to &&
      this.match.innerFrom === other.match.innerFrom && this.match.color === other.match.color &&
      this.match.explicitColor === other.match.explicitColor &&
      JSON.stringify(this.match.badge) === JSON.stringify(other.match.badge)
  }
  toDOM() {
    const m = this.match
    return badgeButton(m.badge, m.explicitColor ? m.color : undefined, m.from)
  }
}

function buildLiveDecorations(state: EditorState): DecorationSet {
  const decos: Range<Decoration>[] = []
  const imageMap = state.field(imageMapField, false) || new Map<string, string>()

  const pushHidden = (from: number, to: number) => {
    if (from < to) {
      decos.push(Decoration.replace({}).range(from, to))
    }
  }

  // Pass 1: collect excluded AST ranges before matching LaTeX formulas and highlights
  const excludedRanges: TextRange[] = []
  const highlightOnlyExcludedRanges: TextRange[] = []
  syntaxTree(state).iterate({
    enter(node) {
      const { from, to, name } = node
      if (
        name === 'FencedCode' ||
        name === 'CodeBlock' ||
        name === 'InlineCode' ||
        name === 'URL'
      ) {
        excludedRanges.push({ from, to })
        return false
      }
      if (name === 'Table' && !selectionTouchesLines(state, from, to)) {
        excludedRanges.push({ from, to })
        return false
      }
      if (name === 'Image' || name === 'LinkTitle') {
        highlightOnlyExcludedRanges.push({ from, to })
      }
    },
  })

  const docText = state.doc.toString()
  const mathRanges = findMathRanges(docText, excludedRanges)
  const highlightExcludedRanges =
    highlightOnlyExcludedRanges.length > 0
      ? excludedRanges.concat(highlightOnlyExcludedRanges)
      : excludedRanges
  const highlightRanges = findHighlightRanges(docText, highlightExcludedRanges).filter(
    (h) => !conflictsWithMath(h.from, h.to, h.innerFrom, h.innerTo, mathRanges),
  )

  // Pass 2: math decorations
  for (const match of mathRanges) {
    if (!match.isBlock) {
      if (!selectionTouchesRange(state, match.from, match.to)) {
        decos.push(
          Decoration.replace({
            widget: new InlineMathWidget(
              match.tex,
              match.from,
              match.delimLen,
              match.displayMode,
            ),
          }).range(match.from, match.to),
        )
      } else {
        const innerFrom = match.from + match.delimLen
        const innerTo = match.to - match.delimLen
        decos.push(
          Decoration.mark({ class: 'cm-md-math-delim' }).range(match.from, innerFrom),
        )
        if (innerFrom < innerTo) {
          decos.push(
            Decoration.mark({ class: 'cm-md-math-source' }).range(innerFrom, innerTo),
          )
        }
        decos.push(
          Decoration.mark({ class: 'cm-md-math-delim' }).range(innerTo, match.to),
        )
      }
    } else {
      const startLine = state.doc.lineAt(match.from)
      const endLine = state.doc.lineAt(match.to)
      const editPos =
        endLine.number > startLine.number
          ? state.doc.line(startLine.number + 1).from
          : match.from +
            Math.max(0, state.doc.sliceString(match.from, match.to).search(/\$\$|\\\[/)) +
            2

      if (!selectionTouchesLines(state, match.from, match.to)) {
        decos.push(
          Decoration.replace({
            widget: new BlockMathWidget(match.tex, editPos, false),
            block: true,
          }).range(match.from, match.to),
        )
      } else {
        for (let ln = startLine.number; ln <= endLine.number; ln += 1) {
          const lineObj = state.doc.line(ln)
          const classes = ['cm-md-math-block-source']
          if (ln === startLine.number) classes.push('cm-md-math-block-source-start')
          if (ln === endLine.number) classes.push('cm-md-math-block-source-end')
          decos.push(Decoration.line({ class: classes.join(' ') }).range(lineObj.from))
        }
        decos.push(
          Decoration.widget({
            widget: new BlockMathWidget(match.tex, editPos, true),
            side: 1,
            block: true,
          }).range(endLine.to),
        )
      }
    }
  }

  // Pass 2.5: multi-color highlight decorations
  for (const match of highlightRanges) {
    if (match.badge) {
      const attached = match.innerFrom < match.innerTo
      if (attached) {
        decos.push(Decoration.replace({ badgeAtom: match }).range(match.from, match.innerFrom))
        const tint = match.explicitColor ? ' cm-md-hl cm-md-hl-' + match.color : ''
        decos.push(Decoration.mark({ class: 'ink-badge-word' + tint,
          attributes: match.badge.mode === 'gloss' ? {
            'data-badge-from': String(match.from), 'data-badge-mode': 'gloss',
            'data-badge-id': match.badge.id ?? String(match.from), role: 'button', tabindex: '0',
          } : undefined }).range(match.innerFrom, match.innerTo))
      }
      decos.push(Decoration.replace({ widget: attached && match.badge.mode === 'gloss' ? undefined : new BadgeWidget(match as BadgeMatch), badgeAtom: match })
        .range(attached ? match.innerTo : match.from, match.to))
      continue
    }
    const inclusiveStart = mathRanges.some((m) => !m.isBlock && m.from === match.innerFrom)
    const inclusiveEnd = mathRanges.some((m) => !m.isBlock && m.to === match.innerTo)
    decos.push(
      Decoration.mark({
        class: `cm-md-hl cm-md-hl-${match.color}`,
        inclusiveStart,
        inclusiveEnd,
      }).range(match.innerFrom, match.innerTo),
    )
    if (!selectionTouchesRange(state, match.from, match.to)) {
      pushHidden(match.from, match.innerFrom)
      pushHidden(match.innerTo, match.to)
    } else {
      if (match.from < match.innerFrom) {
        decos.push(
          Decoration.mark({ class: 'cm-md-hl-delim' }).range(match.from, match.innerFrom),
        )
      }
      if (match.innerTo < match.to) {
        decos.push(
          Decoration.mark({ class: 'cm-md-hl-delim' }).range(match.innerTo, match.to),
        )
      }
    }
  }

  // Pass 3: Markdown syntax decorations (skipping ranges overlapping math)
  syntaxTree(state).iterate({
    enter(node) {
      const { from, to, name } = node

      // Headings
      if (
        name === 'ATXHeading1' ||
        name === 'ATXHeading2' ||
        name === 'ATXHeading3' ||
        name === 'ATXHeading4' ||
        name === 'ATXHeading5' ||
        name === 'ATXHeading6'
      ) {
        if (overlapsAnyMathRange(from, to, mathRanges.filter((m) => m.isBlock))) {
          return false
        }
        const level = Number(name.slice(-1))
        const line = state.doc.lineAt(from)
        decos.push(Decoration.line({ class: `cm-md-h${level}` }).range(line.from))
        return
      }

      if (name === 'HeaderMark') {
        if (overlapsAnyMathRange(from, to, mathRanges)) return false
        const line = state.doc.lineAt(from)
        if (!selectionTouchesLines(state, line.from, line.to)) {
          const after = state.doc.sliceString(to, to + 1)
          const hideEnd = after === ' ' ? to + 1 : to
          pushHidden(from, hideEnd)
        }
        return false
      }

      // Inline formatting
      if (name === 'StrongEmphasis') {
        const text = state.doc.sliceString(from, to)
        const markerLen = text.startsWith('**') || text.startsWith('__') ? 2 : 0
        if (
          markerLen > 0 && to - from > markerLen * 2
            ? conflictsWithMath(from, to, from + markerLen, to - markerLen, mathRanges)
            : overlapsAnyMathRange(from, to, mathRanges)
        ) {
          return
        }
        decos.push(Decoration.mark({ class: 'cm-md-strong' }).range(from, to))
        const active = selectionTouchesRange(state, from, to)
        if (!active && markerLen > 0 && to - from > markerLen * 2) {
          pushHidden(from, from + markerLen)
          pushHidden(to - markerLen, to)
        }
        return
      }

      if (name === 'Emphasis') {
        if (
          to - from > 2
            ? conflictsWithMath(from, to, from + 1, to - 1, mathRanges)
            : overlapsAnyMathRange(from, to, mathRanges)
        ) {
          return
        }
        decos.push(Decoration.mark({ class: 'cm-md-em' }).range(from, to))
        const active = selectionTouchesRange(state, from, to)
        if (!active && to - from > 2) {
          pushHidden(from, from + 1)
          pushHidden(to - 1, to)
        }
        return
      }

      if (name === 'Strikethrough') {
        if (
          to - from > 4
            ? conflictsWithMath(from, to, from + 2, to - 2, mathRanges)
            : overlapsAnyMathRange(from, to, mathRanges)
        ) {
          return
        }
        decos.push(Decoration.mark({ class: 'cm-md-strike' }).range(from, to))
        const active = selectionTouchesRange(state, from, to)
        if (!active && to - from > 4) {
          pushHidden(from, from + 2)
          pushHidden(to - 2, to)
        }
        return
      }

      if (name === 'InlineCode') {
        decos.push(Decoration.mark({ class: 'cm-md-inline-code' }).range(from, to))
        const active = selectionTouchesRange(state, from, to)
        if (!active) {
          const text = state.doc.sliceString(from, to)
          const openMatch = text.match(/^(`+)/)
          const closeMatch = text.match(/(`+)$/)
          if (openMatch && closeMatch && openMatch[1].length === closeMatch[1].length) {
            const len = openMatch[1].length
            if (to - from > len * 2) {
              pushHidden(from, from + len)
              pushHidden(to - len, to)
            }
          }
        }
        return false
      }

      // Blockquote
      if (name === 'Blockquote') {
        const startLine = state.doc.lineAt(from).number
        const endLine = state.doc.lineAt(to).number
        for (let ln = startLine; ln <= endLine; ln += 1) {
          const lineObj = state.doc.line(ln)
          decos.push(Decoration.line({ class: 'cm-md-blockquote' }).range(lineObj.from))
        }
        return
      }

      if (name === 'QuoteMark') {
        if (overlapsAnyMathRange(from, to, mathRanges)) return false
        const line = state.doc.lineAt(from)
        if (!selectionTouchesLines(state, line.from, line.to)) {
          const after = state.doc.sliceString(to, to + 1)
          const hideEnd = after === ' ' ? to + 1 : to
          pushHidden(from, hideEnd)
        }
        return false
      }

      // Horizontal Rule
      if (name === 'HorizontalRule') {
        if (overlapsAnyMathRange(from, to, mathRanges)) return false
        const line = state.doc.lineAt(from)
        if (!selectionTouchesLines(state, line.from, line.to)) {
          decos.push(Decoration.replace({ widget: new HrWidget() }).range(from, to))
        }
        return false
      }

      // Task list checkbox
      if (name === 'TaskMarker') {
        if (overlapsAnyMathRange(from, to, mathRanges)) return false
        const line = state.doc.lineAt(from)
        const markerText = state.doc.sliceString(from, to)
        const checked = /^\[[xX]\]$/.test(markerText)

        if (checked && to + 1 < line.to) {
          decos.push(Decoration.mark({ class: 'cm-md-task-done' }).range(to + 1, line.to))
        }

        if (!selectionTouchesRange(state, Math.max(line.from, from - 2), to + 1)) {
          // Hide the immediately preceding list marker (`- ` / `* ` / `1. `),
          // including nested same-line forms like `- - [ ] task`.
          const beforeText = state.doc.sliceString(line.from, from)
          const listPrefixMatch = beforeText.match(
            /^(?:\s*(?:[-*+]|\d+[.)])\s+)*\s*((?:[-*+]|\d+[.)])\s+)$/,
          )
          const inBlockquote = hasBlockquoteAncestor(node.node)
          const lineInactive = !selectionTouchesLines(state, line.from, line.to)
          const depth = getListDepth(node.node)
          let replaceFrom = listPrefixMatch
            ? from - listPrefixMatch[1].length
            : from
          if (lineInactive && !inBlockquote && depth >= 2) {
            if (/^[ \t]*(?:[-*+]|\d+[.)])\s+$/.test(beforeText)) {
              replaceFrom = line.from
            }
            decos.push(
              Decoration.line({
                class: 'cm-md-list-line',
                attributes: {
                  style: `--list-depth: ${Math.min(depth, 6)};`,
                },
              }).range(line.from),
            )
          }
          decos.push(
            Decoration.replace({
              widget: new CheckboxWidget(checked, from, to),
            }).range(replaceFrom, to),
          )
        }
        return false
      }

      // Unordered bullet mark (non-task)
      if (name === 'ListMark') {
        if (overlapsAnyMathRange(from, to, mathRanges)) return false
        const line = state.doc.lineAt(from)
        if (!selectionTouchesLines(state, line.from, line.to)) {
          const markText = state.doc.sliceString(from, to)
          const afterText = state.doc.sliceString(to, line.to)
          const isTask = /^\s+\[[ xX]\]/.test(afterText)
          const isBullet = markText === '-' || markText === '*' || markText === '+'

          if (isBullet) {
            const nextSib = node.node.nextSibling
            const isChainedSameLineList =
              nextSib !== null &&
              (nextSib.name === 'BulletList' || nextSib.name === 'OrderedList') &&
              state.doc.lineAt(nextSib.from).number === line.number

            if (isChainedSameLineList) {
              // Hide redundant outer marker + spacing (e.g. `- - item` -> single level-2 `◦`)
              pushHidden(from, nextSib.from)
              return false
            }

            if (!isTask) {
              const depth = getListDepth(node.node)
              const beforeText = state.doc.sliceString(line.from, from)
              const inBlockquote = hasBlockquoteAncestor(node.node)
              const replaceFrom =
                !inBlockquote && /^[ \t]+$/.test(beforeText) ? line.from : from
              const afterSpace = state.doc.sliceString(to, to + 1)
              const replaceTo = afterSpace === ' ' ? to + 1 : to

              if (!inBlockquote) {
                decos.push(
                  Decoration.line({
                    class: 'cm-md-list-line',
                    attributes: {
                      style: `--list-depth: ${Math.min(depth, 6)};`,
                    },
                  }).range(line.from),
                )
              }

              decos.push(
                Decoration.replace({ widget: new BulletWidget(depth) }).range(
                  replaceFrom,
                  replaceTo,
                ),
              )
            }
          }
        }
        return false
      }

      // Image: Typora inline rendering
      if (name === 'Image') {
        if (overlapsAnyMathRange(from, to, mathRanges)) return false
        const raw = state.doc.sliceString(from, to)
        const match = raw.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/)
        if (!match) return false

        const alt = match[1]
        const rawUrl = match[2]
        const resolvedUrl =
          rawUrl.startsWith('local-img://') || rawUrl.startsWith('sb-img://')
            ? imageMap.get(rawUrl) ?? null
            : rawUrl

        const line = state.doc.lineAt(from)
        const active = selectionTouchesLines(state, line.from, line.to)
        const beforeText = state.doc.sliceString(line.from, from)
        const afterText = state.doc.sliceString(to, line.to)
        const isStandalone = beforeText.trim() === '' && afterText.trim() === ''

        if (!active) {
          if (isStandalone) {
            decos.push(
              Decoration.replace({
                widget: new InlineImageWidget(resolvedUrl, alt, rawUrl, from, true),
                block: true,
              }).range(line.from, line.to),
            )
          } else {
            decos.push(
              Decoration.replace({
                widget: new InlineImageWidget(resolvedUrl, alt, rawUrl, from, false),
              }).range(from, to),
            )
          }
        } else {
          decos.push(
            Decoration.widget({
              widget: new InlineImageWidget(resolvedUrl, alt, rawUrl, from, true),
              side: 1,
              block: true,
            }).range(line.to),
          )
        }
        return false
      }

      // Link
      if (name === 'Link') {
        const raw = state.doc.sliceString(from, to)
        const match = raw.match(/^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/)
        if (!match) return false

        const label = match[1]
        const href = match[2]
        const labelFrom = from + 1
        const labelTo = labelFrom + label.length
        if (conflictsWithMath(from, to, labelFrom, labelTo, mathRanges)) return false
        const isSafeHref = /^(?:https?:\/\/|mailto:|#)/i.test(href)

        decos.push(
          Decoration.mark({
            class: 'cm-md-link',
            inclusive: true,
            attributes: isSafeHref ? { 'data-href': href, title: `${href} (点击打开)` } : {},
          }).range(labelFrom, labelTo),
        )

        if (!selectionTouchesRange(state, from, to)) {
          pushHidden(from, labelFrom)
          pushHidden(labelTo, to)
        }
        return false
      }

      // Fenced Code Blocks
      if (name === 'FencedCode') {
        const startLine = state.doc.lineAt(from)
        const endLine = state.doc.lineAt(to)
        const active = selectionTouchesLines(state, from, to)

        for (let ln = startLine.number; ln <= endLine.number; ln += 1) {
          const lineObj = state.doc.line(ln)
          const classes = ['cm-md-codeblock']
          if (ln === startLine.number) classes.push('cm-md-codeblock-start')
          if (ln === endLine.number) classes.push('cm-md-codeblock-end')
          decos.push(Decoration.line({ class: classes.join(' ') }).range(lineObj.from))
        }

        // Syntax-highlight C / Python code block body lines (excluding fence lines)
        if (endLine.number > startLine.number) {
          const fenceMatch = startLine.text.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*)/)
          const rawLang = fenceMatch ? fenceMatch[2] : ''
          const normalizedLang = normalizeCodeLanguage(rawLang)
          if (normalizedLang) {
            const fenceChar = fenceMatch ? fenceMatch[1][0] : '`'
            const fenceLen = fenceMatch ? fenceMatch[1].length : 3
            const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`)
            let innerEndLineNumber = endLine.number
            for (let ln = startLine.number + 1; ln <= endLine.number; ln += 1) {
              if (closeRe.test(state.doc.line(ln).text)) {
                innerEndLineNumber = ln - 1
                break
              }
            }

            const innerStartLineNumber = startLine.number + 1
            if (innerEndLineNumber >= innerStartLineNumber) {
              const innerFrom = state.doc.line(innerStartLineNumber).from
              const innerTo = state.doc.line(innerEndLineNumber).to
              if (innerFrom < innerTo) {
                const codeText = state.doc.sliceString(innerFrom, innerTo)
                const tokens = tokenizeCode(codeText, normalizedLang)
                const lineInfos: Array<{
                  docFrom: number
                  docTo: number
                  relFrom: number
                  relTo: number
                }> = []
                for (let ln = innerStartLineNumber; ln <= innerEndLineNumber; ln += 1) {
                  const lineObj = state.doc.line(ln)
                  lineInfos.push({
                    docFrom: lineObj.from,
                    docTo: lineObj.to,
                    relFrom: lineObj.from - innerFrom,
                    relTo: lineObj.to - innerFrom,
                  })
                }
                let lineIdx = 0
                for (const token of tokens) {
                  while (
                    lineIdx < lineInfos.length &&
                    lineInfos[lineIdx].relTo <= token.from
                  ) {
                    lineIdx += 1
                  }
                  let idx = lineIdx
                  while (idx < lineInfos.length && lineInfos[idx].relFrom < token.to) {
                    const info = lineInfos[idx]
                    const segFrom = Math.max(token.from, info.relFrom)
                    const segTo = Math.min(token.to, info.relTo)
                    if (segFrom < segTo) {
                      const docFrom = innerFrom + segFrom
                      const docTo = innerFrom + segTo
                      if (
                        docFrom >= info.docFrom &&
                        docTo <= info.docTo &&
                        docFrom >= 0 &&
                        docTo <= state.doc.length
                      ) {
                        decos.push(
                          Decoration.mark({ class: `ink-code-${token.kind}` }).range(
                            docFrom,
                            docTo,
                          ),
                        )
                      }
                    }
                    if (info.relTo >= token.to) break
                    idx += 1
                  }
                  lineIdx = idx
                }
              }
            }
          }
        }

        if (!active && endLine.number > startLine.number) {
          const langMatch = startLine.text.match(/^\s*(?:```|~~~)\s*([^\s`~]*)/)
          const lang = langMatch ? langMatch[1] : ''
          decos.push(
            Decoration.replace({ widget: new CodeLangWidget(lang) }).range(
              startLine.from,
              startLine.to,
            ),
          )
          if (endLine.from < endLine.to) {
            pushHidden(endLine.from, endLine.to)
          }
        }
        return false
      }

      // GFM Tables
      if (name === 'Table') {
        if (!selectionTouchesLines(state, from, to)) {
          const rawTable = state.doc.sliceString(from, to)
          decos.push(
            Decoration.replace({
              widget: new RenderedTableWidget(rawTable, from),
              block: true,
            }).range(from, to),
          )
        }
        return false
      }
    },
  })

  return Decoration.set(decos, true)
}

export const livePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildLiveDecorations(state)
  },
  update(decos, tr) {
    const imageChanged = tr.effects.some((e) => e.is(setImageMapEffect))
    const treeChanged = syntaxTree(tr.startState) !== syntaxTree(tr.state)
    if (tr.docChanged || tr.selection || imageChanged || treeChanged) {
      return buildLiveDecorations(tr.state)
    }
    return decos
  },
  provide(field) {
    return EditorView.decorations.from(field)
  },
})

export const livePreviewLinkClickHandler = EditorView.domEventHandlers({
  click(event, view) {
    const target = event.target as HTMLElement | null
    if (!target) return false
    const linkEl = target.closest('.cm-md-link') as HTMLElement | null
    if (!linkEl) return false
    const href = linkEl.getAttribute('data-href')
    if (!href) return false

    if (event.ctrlKey || event.metaKey || !view.hasFocus) {
      event.preventDefault()
      window.open(href, '_blank', 'noopener,noreferrer')
      return true
    }
    return false
  },
})

const InkStrikethroughDelim = { resolve: 'Strikethrough', mark: 'StrikethroughMark' }

/**
 * Lezer Markdown extension overriding Emphasis (`*`/`_`) and GFM Strikethrough (`~~`)
 * delimiter flanking with CJK-friendly and highlight/inline-markup-aware rules so
 * Live Preview matches rendered Markdown without requiring surrounding spaces.
 */
export const inkMarkdownExtension: MarkdownConfig = {
  parseInline: [
    {
      name: 'Emphasis',
      parse(cx, next, start) {
        if (next !== 95 /* _ */ && next !== 42 /* * */) return -1
        let pos = start + 1
        while (cx.char(pos) === next) {
          pos += 1
        }
        const marker = next === 95 ? '_' : '*'
        const { canOpen, canClose } = computeEmphasisFlanking(
          cx.text,
          start - cx.offset,
          pos - cx.offset,
          marker,
        )
        return cx.addDelimiter(
          next === 95 ? InlineContext.emphasisUnderscore : InlineContext.emphasisAsterisk,
          start,
          pos,
          canOpen,
          canClose,
        )
      },
    },
    {
      name: 'Strikethrough',
      parse(cx, next, pos) {
        if (
          next !== 126 /* ~ */ ||
          (pos > cx.offset && cx.char(pos - 1) === 126) ||
          cx.char(pos + 1) !== 126 ||
          cx.char(pos + 2) === 126
        ) {
          return -1
        }
        const { canOpen, canClose } = computeEmphasisFlanking(
          cx.text,
          pos - cx.offset,
          pos + 2 - cx.offset,
          '~',
        )
        return cx.addDelimiter(InkStrikethroughDelim, pos, pos + 2, canOpen, canClose)
      },
      after: 'Emphasis',
    },
  ],
}

export function createInkMarkdownLanguage() {
  return markdown({ base: markdownLanguage, extensions: [inkMarkdownExtension] })
}

// Delete either hidden delimiter through the same transaction as the popover.
// Leaving the editable word behind must never leave an unmatched opening tag.
const badgeDelete = EditorView.domEventHandlers({
  keydown(event, view) {
    if (view.state.readOnly || event.isComposing || !['Backspace', 'Delete'].includes(event.key)) return false
    const sel = view.state.selection.main
    if (!sel.empty) return false
    let hit: BadgeMatch | undefined
    view.state.field(livePreviewField).between(sel.head, sel.head, (from, to, deco) => {
      if (deco.spec.badgeAtom && (event.key === 'Backspace' ? to : from) === sel.head)
        hit = deco.spec.badgeAtom
    })
    if (!hit) return false
    const spec = computeBadgeChange(view.state, { type: 'delete', from: hit.from })
    if (spec) view.dispatch({ ...spec, userEvent: 'delete.badge' })
    return true
  },
})

// Atomic ranges guide cursor motion, but a drag selection can still include
// just one delimiter. Reject partial replacement instead of corrupting markup.
const protectBadgeEdges = EditorState.changeFilter.of(tr => {
  if (!tr.docChanged || !(tr.isUserEvent('input') || tr.isUserEvent('delete'))) return true
  const decorations = tr.startState.field(livePreviewField)
  let safe = true
  tr.changes.iterChanges((from, to, _a, _b, inserted) => {
    decorations.between(from, to, (a, b, deco) => {
      const m: BadgeMatch | undefined = deco.spec.badgeAtom
      if (!m || (from <= m.from && to >= m.to)) return
      if (from < b && to > a) safe = false
    })
    if (inserted.lines > 1 || /<mark\b/i.test(inserted.toString())) {
      decorations.between(from, to, (a, b, deco) => {
        if (deco.spec.class?.startsWith('ink-badge-word') &&
          from <= b && to >= a && !(from < a && to > b)) safe = false
      })
    }
  })
  return safe
})

export function createLivePreviewExtension(liveEnabled: boolean): Extension {
  if (!liveEnabled) {
    return []
  }
  return [imageMapField, livePreviewField, protectBadgeEdges, Prec.highest(badgeDelete), livePreviewLinkClickHandler,
    EditorView.atomicRanges.of(view => view.state.field(livePreviewField).update({
      filter: (_from, _to, d) => !!d.spec.badgeAtom,
    })),
  ]
}
