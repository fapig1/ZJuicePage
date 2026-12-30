import { BlockKeys } from './blockKeys'
import { wikiAt, wikiSyntax, insideLiteral } from '../wikilinks'
import { changeIndent } from './changeIndent'
import { Code } from '@tiptap/extension-code'
import Bold from '@tiptap/extension-bold'
import Italic from '@tiptap/extension-italic'
import Strike from '@tiptap/extension-strike'
import { callouts, type Callout } from '../callouts'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { TextSelection } from '@tiptap/pm/state'
import { canJoin, ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode, ResolvedPos, Schema } from '@tiptap/pm/model'
import { DOMSerializer, Fragment, Slice } from '@tiptap/pm/model'
import {
  getChangedRanges,
  Extension,
  InputRule,
  Mark,
  Node,
  PasteRule,
  markInputRule,
  type Editor,
  type NodeViewRenderer,
} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BulletList, TaskItem, TaskList } from '@tiptap/extension-list'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import Link from '@tiptap/extension-link'
import { Plugin } from '@tiptap/pm/state'
import { HIGHLIGHT_PALETTE, isHighlightColor, type Badge, type HighlightColor } from '../highlight'
import {
  findInlineMathMatches,
  matchBlockMathAt,
  renderKatexHtml,
  scanInlineMathAt,
} from '../math'
import { CodeDecorations } from './codeDecorations'

export const safeLink = (url: string) =>
  !url.startsWith('//') &&
  !/["\s\\\u0000-\u001f]/.test(url) &&
  /^(?:https?:\/\/|mailto:|tel:|[./#?]|[^:/?#]+(?:[/?#]|$))/i.test(url)

function attributes(defaults: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(defaults).map(([key, value]) => [key, { default: value, rendered: false }]),
  )
}

export const MildlinerHighlight = Mark.create({
  name: 'mildlinerHighlight',
  inclusive: false,
  keepOnSplit: false,
  addAttributes: () => attributes({ color: 'yellow', explicitColor: false }),
  renderHTML({ mark }) {
    const color = HIGHLIGHT_PALETTE.find((c) => c.id === mark.attrs.color) ?? HIGHLIGHT_PALETTE[0]
    return ['mark', { 'data-color': color.id }, 0]
  },
})

const badge = { id: null, shape: 'dot', body: '', color: null }
export const GlossBadge = Mark.create({
  name: 'glossBadge',
  inclusive: false,
  excludes: 'glossBadge',
  // Presentation-only metadata must never trigger DOM reparsing of the mark.
  addMarkView:
    () =>
    ({ mark }) => {
      const { dom } = DOMSerializer.renderSpec(document, mark.type.spec.toDOM!(mark, true))
      return {
        dom: dom as HTMLElement,
        contentDOM: dom as HTMLElement,
        ignoreMutation: (mutation) =>
          mutation.type === 'attributes' &&
          mutation.target === dom &&
          mutation.attributeName === 'data-short-gloss',
      }
    },
  addAttributes: () => attributes(badge),
  renderHTML: ({ mark }) => [
    'span',
    {
      class: 'ink-gloss',
      role: 'button',
      tabindex: '0',
      'data-badge-mode': 'gloss',
      'data-badge-id': mark.attrs.id ?? '',
      'data-badge-from': 'gloss',
    },
    0,
  ],
})

export const WikiLinkNode = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => attributes({ raw: '' }),
  renderText: ({ node }) => node.attrs.raw,
  renderHTML({ node }) {
    const link = wikiAt(node.attrs.raw)
    return ['span', {
      class: 'wiki-chip', 'data-wiki': link?.target, 'data-wiki-raw': node.attrs.raw,
      title: link?.target, role: 'link', tabindex: '0',
    }, link?.label ?? node.attrs.raw]
  },
  parseHTML: () => [{
    tag: 'span[data-wiki-raw]',
    getAttrs(el) {
      const raw = el.getAttribute('data-wiki-raw') ?? ''
      return wikiAt(raw)?.raw === raw ? { raw } : false
    },
  }],
  addInputRules() {
    return [new InputRule({
      find: new RegExp('(?<!\\\\)' + wikiSyntax.source + '$'),
      handler: ({state, range, match}) => {
        if (!wikiAt(match[0]) || this.editor.isActive('code') || this.editor.isActive('codeBlock')) return null
        const start = state.doc.resolve(range.from)
        if (insideLiteral(start.parent.textBetween(0, start.parentOffset))) return null
        state.tr.replaceWith(range.from, range.to, this.type.create({raw:match[0]}))
      },
    })]
  },
})

export const AnchorBadge = Node.create({
  name: 'anchorBadge',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => attributes({ ...badge, mode: 'note' }),
  renderHTML: ({ node }) => [
    'span',
    {
      class: 'ink-anchor',
      'data-mode': node.attrs.mode,
      'aria-label': node.attrs.mode === 'answer' ? '答案已折叠' : '留言',
    },
  ],
})

function mathNode(block: boolean) {
  return Node.create({
    name: block ? 'blockMath' : 'inlineMath',
    group: block ? 'block' : 'inline',
    inline: !block,
    atom: true,
    addAttributes: () => attributes({ tex: '' }),
    parseHTML() {
      return [
        {
          tag: (block ? 'div' : 'span') + '[data-folio-tex]',
          getAttrs: (el) => ({ tex: el.getAttribute('data-folio-tex') }),
        },
      ]
    },
    renderHTML({ node }) {
      const el = document.createElement(block ? 'div' : 'span')
      el.className = block ? 'ink-math-block' : 'ink-math-inline'
      el.innerHTML = renderKatexHtml(node.attrs.tex, block)
      return el
    },
  })
}
export const InlineMath = mathNode(false)
export const BlockMath = mathNode(true)

const InlineImage = Node.create({
  name: 'inlineImage',
  inline: true,
  group: 'inline',
  atom: true,
  addAttributes: () => attributes({ src: '', alt: '', title: null }),
  renderHTML: ({ node }) => [
    'span',
    { 'data-inline-image': '', role: 'img', 'aria-label': node.attrs.alt },
  ],
})

const ImageRow = Node.create({
  name: 'imageRow',
  group: 'block',
  content: 'figureImage{2,3}',
  isolating: true,
  addAttributes: () => attributes({ mode: 'auto' }),
  renderHTML: () => ['div', { class: 'folio-row' }, 0],
})

export const FigureImage = Node.create({
  name: 'figureImage',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () =>
    attributes({
      src: '',
      alt: '',
      title: null,
      caption: '',
      width: 'full',
      align: 'center',
      naturalWidth: null,
      naturalHeight: null,
    }),
  renderHTML({ node }) {
    const a = node.attrs
    return [
      'figure',
      { 'data-align': a.align, 'data-width': a.width },
      [
        'div',
        {
          role: 'img',
          'aria-label': a.alt,
          style:
            'aspect-ratio:' +
            (a.naturalWidth && a.naturalHeight ? a.naturalWidth + '/' + a.naturalHeight : '16/9'),
        },
      ],
      ['figcaption', {}, a.caption],
    ]
  },
})

// A source snapshot belongs to the session, never to rendered HTML.
// Mutating a PM paragraph's style directly causes DOMObserver to reparse it.
// Recalculate only text blocks touched by the transaction.
function orbSpace(doc: PMNode, set: DecorationSet, from: number, to: number) {
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return
    const end = pos + node.nodeSize
    const old = set.find(pos, end).filter((d) => d.from === pos)
    if (old.length) set = set.remove(old)
    let count = 0
    node.forEach((child) => {
      if (child.type.name === 'anchorBadge') count++
    })
    if (count)
      set = set.add(doc, [
        Decoration.node(pos, end, { style: '--orb-space: ' + (5 + 29 * count) + 'px' }),
      ])
    return false
  })
  return set
}

export function insertParagraph(editor: Editor, pos: number) {
  if (!editor.isEditable) return false
  const { tr, schema } = editor.state
  tr.insert(pos, schema.nodes.paragraph.create())
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
  editor.view.focus()
  return true
}
export function exitBlock(editor: Editor) {
  const { $from, node } = editor.state.selection as typeof editor.state.selection & {
    node?: PMNode
  }
  if (node?.isBlock) return insertParagraph(editor, editor.state.selection.to)
  for (let i = $from.depth; i > 0; i--)
    if (['codeBlock', 'table', 'blockquote'].includes($from.node(i).type.name))
      return insertParagraph(editor, $from.after(i))
  return false
}
function handleTab(editor: Editor, backwards: boolean) {
  if (!editor.isEditable) return true
  const { selection, tr } = editor.state
  const { $from, $to, empty } = selection
  // A failed command (especially sink on the first item) must still suppress browser focus traversal.
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name
    if (name === 'table') {
      if (backwards) editor.commands.goToPreviousCell()
      else if (!editor.commands.goToNextCell() && editor.can().addRowAfter())
        editor.chain().addRowAfter().goToNextCell().run()
      return true
    }
    if (name === 'codeBlock' && $from.sameParent($to)) {
      if (empty && !backwards) {
        editor.view.dispatch(tr.insertText('  ').scrollIntoView())
        return true
      }
      const text = $from.parent.textContent
      const start = $from.start()
      // Work backwards so edits do not change the remaining line offsets.
      let end = empty ? $to.parentOffset : $to.parentOffset - 1
      while (end >= 0) {
        const line = text.slice(0, end).lastIndexOf('\n') + 1
        if (backwards) {
          const width = text.slice(line, line + 2).match(/^(?: {1,2}|\t)/)?.[0].length
          if (width) tr.delete(start + line, start + line + width)
        } else tr.insertText('  ', start + line)
        if (line <= $from.parentOffset) break
        end = line - 1
      }
      if (tr.docChanged) editor.view.dispatch(tr.scrollIntoView())
      return true
    }
  }
  changeIndent(editor, backwards, true)
  return true
}

function isMergeableListPair(prev: PMNode, curr: PMNode) {
  const a = prev.type.name
  const b = curr.type.name
  if (a === 'orderedList' && b === 'orderedList') return true
  const unordered = (name: string) => name === 'bulletList' || name === 'taskList'
  return unordered(a) && unordered(b)
}

function insideTableCell(pos: ResolvedPos) {
  for (let depth = pos.depth; depth > 0; depth--) {
    if (['tableCell', 'tableHeader'].includes(pos.node(depth).type.name)) return true
  }
  return false
}

const mathContainers = new Set([
  'orderedList', 'bulletList', 'taskList', 'listItem', 'taskItem', 'blockquote',
])

// Only split a paragraph where a complete formula was consumed. Untouched
// ranges retain their original breaks, marks, inline atoms and paragraph attrs.
function pastedMath(content: Fragment, schema: Schema): Fragment {
  const result: PMNode[] = []
  const pending: PMNode[] = []
  function flush() {
    if (!pending.length) return
    const lines: { parent: PMNode; from: number; to: number; text: string | null }[] = []
    for (const parent of pending) {
      let from = 0
      let parts: PMNode[] = []
      function line(to: number) {
        const text = parts.map((n) => n.text ?? '').join('')
        const delimiter = ['\\[', '\\]'].includes(text.trim())
        const safe = parts.every((n) => n.isText && n.marks.every(
          (mark) => delimiter && ['bold', 'italic'].includes(mark.type.name),
        ))
        lines.push({ parent, from, to, text: safe ? text : null })
      }
      parent.forEach((n, offset) => {
        if (n.type.name === 'hardBreak') {
          line(offset)
          from = offset + n.nodeSize
          parts = []
        } else parts.push(n)
      })
      line(parent.content.size)
    }
    let cursor = 0
    function preserve(end: number) {
      while (cursor < end) {
        const { parent, from } = lines[cursor++]
        while (cursor < end && lines[cursor].from !== 0) cursor++
        result.push(parent.cut(from, lines[cursor - 1].to))
      }
    }
    let open = -1
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i].text
      if (text === null) {
        open = -1
        continue
      }
      if (text.trim() === '\\[') {
        open = i
        continue
      }
      if (open >= 0 && text.trim() !== '\\]') continue
      if (open < 0 && !text.trimStart().startsWith('\\[')) continue
      const start = open < 0 ? i : open
      open = -1
      const source = lines.slice(start, i + 1).map((l) => l.text).join('\n')
      const blocks: PMNode[] = []
      let pos = 0
      while (pos < source.length) {
        const match = matchBlockMathAt(source, pos, { input: true, allowBlockquote: false })
        if (!match || match.tex.includes('\ufffc')) break
        blocks.push(schema.nodes.blockMath.create({ tex: match.tex }))
        pos = match.rawEnd
      }
      if (blocks.length && pos === source.length) {
        preserve(start)
        result.push(...blocks)
        cursor = i + 1
      }
    }
    preserve(lines.length)
    pending.length = 0
  }
  content.forEach((node) => {
    if (node.type.name === 'paragraph') {
      pending.push(node)
      return
    }
    flush()
    if (mathContainers.has(node.type.name)) {
      let inner = pastedMath(node.content, schema)
      if (inner !== node.content) {
        if (['listItem', 'taskItem'].includes(node.type.name) &&
            inner.firstChild?.type.name === 'blockMath')
          inner = inner.addToStart(schema.nodes.paragraph.create())
        if (node.type.validContent(inner)) node = node.copy(inner)
      }
    }
    result.push(node)
  })
  flush()
  return result.every((node, i) => node === content.content[i]) && result.length === content.childCount
    ? content
    : Fragment.fromArray(result)
}

const Protocol = Extension.create({
  name: 'folioProtocol',
  priority: 1100,

  addKeyboardShortcuts() {
    return {
      Tab: () => handleTab(this.editor, false),
      'Shift-Tab': () => handleTab(this.editor, true),
      'Mod-Enter': () => exitBlock(this.editor),
      Enter: () => {
        const { selection } = this.editor.state
        if (selection instanceof GapCursor) return insertParagraph(this.editor, selection.from)
        const p = selection.$from
        if (
          !selection.empty ||
          p.parent.type.name !== 'codeBlock' ||
          p.parentOffset !== p.parent.content.size ||
          !p.parent.textContent.endsWith('\n')
        )
          return false
        this.editor.commands.deleteRange({ from: p.pos - 1, to: p.pos })
        return exitBlock(this.editor)
      },
    }
  },
  addGlobalAttributes: () => [
    {
      types: ['blockquote'],
      attributes: {
        callout: {
          default: null,
          renderHTML: (a) =>
            a.callout && Object.hasOwn(callouts, a.callout)
              ? {
                  class: 'callout callout-' + a.callout,
                  'data-callout': a.callout,
                  'data-label': callouts[a.callout as Callout],
                }
              : {},
        },
      },
    },
    { types: ['doc'], attributes: attributes({ source: null }) },
  ],
  addInputRules() {
    const marks = this.editor.schema.marks
    const badgeBody = this.name === 'badgeProtocol'
    const rules = [
      markInputRule({ type: marks.bold, find: /(?<![\\*])\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*$/ }),
      markInputRule({ type: marks.italic, find: /(?<![\\*])\*([^\s*](?:[^*\n]*[^\s*])?)\*$/ }),
      markInputRule({ type: marks.strike, find: /(?<![\\~])~~([^\s~](?:[^~\n]*[^\s~])?)~~$/ }),
      markInputRule({ type: marks.code, find: /(?<![\\\x60])\x60([^\x60\n]+)\x60$/ }),
      new InputRule({
        find: (text) => {
          if (!text.endsWith('\\)') && !text.endsWith('\\]')) return null
          const m = findInlineMathMatches(text, true).at(-1)
          if (!m || m.to !== text.length || text[m.from] !== '\\') return null
          const block = matchBlockMathAt(text, 0, { allowBlockquote: false, input: true })
          return {
            index: block ? 0 : m.from,
            text: text.slice(block ? 0 : m.from),
            data: { tex: m.tex, block: !!block },
          }
        },
        handler({ match, range, commands, state }) {
          const { $from } = state.selection
          const block =
            match.data?.block && $from.parent.type.name === 'paragraph' && !insideTableCell($from)
          commands.insertContentAt(range, {
            type: block ? 'blockMath' : 'inlineMath',
            attrs: { tex: match.data?.tex },
          })
        },
      }),
      new InputRule({
        find: /(?<![\\$])\$([^$\n]+)\$$/,
        handler({ match, range, commands }) {
          const math = scanInlineMathAt(match[0], 0).match
          if (!math || (!badgeBody && /^\d+(?:[.,]\d+)?$/.test(math.tex))) return null
          commands.insertContentAt(range, { type: 'inlineMath', attrs: { tex: math.tex } })
        },
      }),
      badgeBody
        ? new InputRule({
            find: /^\$\$([^$\n]+)\$\$$/,
            handler({ match, range, commands }) {
              if (!match[1].trim()) return null
              commands.insertContentAt(range, { type: 'blockMath', attrs: { tex: match[1] } })
            },
          })
        : new InputRule({
            find: /^\$\$\n$/,
            handler({ range, commands }) {
              commands.insertContentAt(range, { type: 'blockMath' })
            },
          }),
      new InputRule({
        find: /^ *[-*] $/,
        handler({ state, range, match, chain }) {
          const p = state.doc.resolve(range.from)
          if (p.parent.type.name !== 'paragraph' || p.parentOffset !== 0) return null
          const item = p.node(-1)
          if (['listItem', 'taskItem'].includes(item.type.name) && p.index(-1) === 0) {
            if (p.index(-2) > 0) {
              if (!chain().deleteRange(range).sinkListItem(item.type.name).run()) return null
              return
            }
            // A repeated marker in the very first empty item has no sibling to sink under.
            if (p.parent.content.size !== range.to - range.from || item.childCount !== 1)
              return null
            const list = p.node(-2)
            const nested = list.type.create(null, item.type.createAndFill())
            const tr = state.tr.delete(range.from, range.to)
            const start = p.start()
            tr.insert(start + 1, nested)
            tr.setSelection(TextSelection.create(tr.doc, start + 4))
            return
          }
          if (
            !match[0].startsWith('  ') ||
            p.depth !== 1 ||
            p.doc.resolve(p.before()).nodeBefore?.type.name !== 'bulletList'
          )
            return null
          chain().deleteRange(range).toggleBulletList().sinkListItem('listItem').run()
        },
      }),
    ]
    if (badgeBody) return rules
    return [
      ...rules,
      markInputRule({
        type: marks.mildlinerHighlight,
        find: /(?<![\\=])==([^=\n]*[^\s=\\][^=\n]*)==$/,
      }),
      // "- " has already wrapped the paragraph when the checkbox closes.
      new InputRule({
        find: /^\[([ xX])\] $/,
        handler({ state, match, range, chain }) {
          const p = state.doc.resolve(range.from)
          if (p.depth < 3 || p.node(-1).type.name !== 'listItem') return null
          chain()
            .deleteRange(range)
            .liftListItem('listItem')
            .toggleTaskList()
            .updateAttributes('taskItem', { checked: match[1] !== ' ' })
            .run()
        },
      }),
    ]
  },
  addPasteRules() {
    return [
      new PasteRule({
        find: (text) => {
          const formulas: string[] = []
          let pos = 0
          while (pos < text.length) {
            const m = matchBlockMathAt(text, pos, { allowBlockquote: false, input: true })
            if (!m || m.tex.includes('\ufffc')) return null
            formulas.push(m.tex)
            pos = m.rawEnd
          }
          return formulas.length ? [{ index: 0, text, data: { formulas } }] : null
        },
        handler({ state, range, match }) {
          const $from = state.doc.resolve(range.from)
          if (
            $from.parent.type.name !== 'paragraph' ||
            insideTableCell($from) ||
            $from.parentOffset !== 0 ||
            range.to !== $from.end() ||
            $from.parent.type.spec.code ||
            state.doc.rangeHasMark(range.from, range.to, state.schema.marks.code) ||
            (state.schema.marks.link && state.doc.rangeHasMark(range.from, range.to, state.schema.marks.link))
          )
            return
          const parent = $from.depth > 1 ? $from.node($from.depth - 1).type.name : 'doc'
          if (!['doc', 'blockquote', 'listItem', 'taskItem'].includes(parent)) return
          const formulas: string[] = match.data?.formulas ?? []
          if (formulas.length)
            state.tr.replaceWith(
              $from.before(),
              $from.after(),
              formulas.map((tex) => state.schema.nodes.blockMath.create({ tex })),
            )
        },
      }),
      new PasteRule({
        find: (text) => {
          if (!text.includes('$') && !text.includes('\\')) return null
          const matches = findInlineMathMatches(text, true).filter((m) => !m.displayMode)
          if (!matches.length) return null
          return matches.map((m) => ({
            index: m.from,
            text: text.slice(m.from, m.to),
            data: { tex: m.tex },
          }))
        },
        handler({ state, range, match }) {
          const $from = state.doc.resolve(range.from)
          if (
            $from.parent.type.spec.code ||
            state.doc.rangeHasMark(range.from, range.to, state.schema.marks.code) ||
            (state.schema.marks.link && state.doc.rangeHasMark(range.from, range.to, state.schema.marks.link))
          )
            return
          const tex = String(match.data?.tex ?? '')
          if (!tex.trim() || tex.includes('\ufffc')) return
          if (insideTableCell($from) && tex.includes('|')) return
          const marks = state.doc.nodeAt(range.from)?.marks?.filter((m) => m.type.name !== 'code')
          state.tr.replaceWith(
            range.from,
            range.to,
            state.schema.nodes.inlineMath.create({ tex }, undefined, marks),
          )
        },
      }),
    ]
  },
  addProseMirrorPlugins() {
    const typingMarks = (marks: Editor['state']['storedMarks']) =>
      marks?.filter(m => ['bold', 'italic', 'strike', 'code', 'mildlinerHighlight'].includes(m.type.name))
    let composition: { from: number; marks: NonNullable<ReturnType<typeof typingMarks>> } | undefined
    return [
      new Plugin({
        props: {
          // Only join siblings from this clipboard slice, never existing document text.
          transformPasted(slice, view) {
            if (
              view.state.selection.$from.parent.type.spec.code ||
              view.state.selection.$from.marks().some((mark) => mark.type.name === 'code') ||
              insideTableCell(view.state.selection.$from)
            )
              return slice
            const content = pastedMath(slice.content, view.state.schema)
            if (content === slice.content) return slice
            const open = Slice.maxOpen(content)
            return new Slice(
              content,
              Math.min(open.openStart, slice.openStart),
              Math.min(open.openEnd, slice.openEnd),
            )
          },
          handleDOMEvents: {
            compositionstart(view) {
              const marks = typingMarks(view.state.storedMarks)
              composition = marks?.length ? { from: view.state.selection.from, marks } : undefined
            },
            compositionend(view) {
              // Setting storedMarks while composing makes PM terminate the IME.
              // Let its compositionend handler finish before resuming typing.
              queueMicrotask(() => {
                if (!composition || view.isDestroyed || view.composing) return
                const { from, marks } = composition
                composition = undefined
                const { selection, tr, storedMarks } = view.state
                if (storedMarks || !selection.empty || from < selection.$from.start() || from > selection.from) return
                // IME replacements can lose non-inclusive marks in the document
                // even while the browser still displays them on the candidate.
                for (const mark of marks) tr.addMark(from, selection.from, mark)
                view.dispatch(tr.setStoredMarks(marks))
              })
            },
          },
        },
        // A cursor toggle sets storedMarks. Each text insertion consumes them,
        // so carry only explicit formatting through typing and IME replacements.
        appendTransaction(transactions, old, state) {
          if (!old.storedMarks?.length || !old.selection.empty || !state.selection.empty ||
              state.storedMarks || old.selection.$from.start() !== state.selection.$from.start())
            return null
          const marks = typingMarks(old.storedMarks)
          if (composition || !marks?.length || transactions.some(tr =>
            tr.storedMarksSet || tr.getMeta('paste') || (!tr.docChanged && tr.selectionSet),
          )) return null
          const steps = transactions.flatMap(tr => tr.steps)
          if (!steps.length || !steps.every(step =>
            step instanceof ReplaceStep && step.slice.content.childCount === 1 &&
            step.slice.content.firstChild?.isText,
          )) return null
          return state.tr.setStoredMarks(marks)
        },
      }),
      new Plugin({
        props: {
          handleKeyDown(view, event) {
            if (
              !view.editable ||
              event.isComposing ||
              event.shiftKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey
            )
              return false
            const { selection, doc, tr } = view.state
            const dir = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
            if (!dir || selection instanceof GapCursor) return false
            const point = selection.$from
            if (!point.depth || !selection.empty) return false
            const pos = dir > 0 ? point.after(1) : point.before(1)
            if (!pos || pos >= doc.content.size) return false
            const edge = TextSelection.findFrom(doc.resolve(pos), -dir, true)
            if (edge?.head !== point.pos) return false
            const gap = doc.resolve(pos)
            if (
              ![gap.nodeBefore, gap.nodeAfter].every(
                (n) =>
                  n &&
                  ['table', 'codeBlock', 'blockMath', 'figureImage', 'imageRow', 'blockquote'].includes(
                    n.type.name,
                  ),
              )
            )
              return false
            view.dispatch(tr.setSelection(new GapCursor(gap)).scrollIntoView())
            return true
          },
          handleTextInput(view, from, _to, text) {
            if (!view.editable || !(view.state.selection instanceof GapCursor)) return false
            const { schema, tr } = view.state
            tr.insert(from, schema.nodes.paragraph.create(null, schema.text(text)))
            view.dispatch(
              tr
                .setSelection(TextSelection.create(tr.doc, from + 1 + text.length))
                .scrollIntoView(),
            )
            return true
          },
        },
      }),
      new Plugin<DecorationSet>({
        state: {
          init: (_, { doc }) => orbSpace(doc, DecorationSet.empty, 0, doc.content.size),
          apply(tr, previous) {
            if (!tr.docChanged) return previous
            let set = previous.map(tr.mapping, tr.doc)
            for (const {
              newRange: { from, to },
            } of getChangedRanges(tr))
              set = orbSpace(tr.doc, set, from, to)
            return set
          },
        },
        props: {
          decorations(state) {
            return this.getState(state)
          },
        },
      }),
      new Plugin({
        // Markdown merges adjacent lists sharing a marker class (ordered or
        // unordered `-`), so join them immediately to keep round-tripping lossless.
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((tr) => tr.docChanged)) return null
          const { bulletList, taskList } = state.schema.nodes
          const seen = new Set<number>()
          const joins: number[] = []
          for (let i = 0; i < transactions.length; i++) {
            const tr = transactions[i]
            if (!tr.docChanged) continue
            for (const { newRange } of getChangedRanges(tr)) {
              let from = newRange.from
              let to = newRange.to
              for (let j = i + 1; j < transactions.length; j++) {
                from = transactions[j].mapping.map(from, -1)
                to = transactions[j].mapping.map(to, 1)
              }
              const start = Math.max(0, from - 1)
              const end = Math.min(state.doc.content.size, to + 1)
              if (start > end) continue
              state.doc.nodesBetween(start, end, (node, pos, parent, index) => {
                if (
                  index > 0 &&
                  parent &&
                  !seen.has(pos) &&
                  isMergeableListPair(parent.child(index - 1), node)
                ) {
                  seen.add(pos)
                  joins.push(pos)
                }
              })
            }
          }
          if (!joins.length) return null
          joins.sort((a, b) => b - a)
          const tr = state.tr
          for (const pos of joins) {
            const { nodeBefore, nodeAfter } = tr.doc.resolve(pos)
            if (!nodeBefore || !nodeAfter || !isMergeableListPair(nodeBefore, nodeAfter)) continue
            if (nodeBefore.type === taskList && nodeAfter.type === bulletList)
              tr.setNodeMarkup(pos - nodeBefore.nodeSize, bulletList)
            if (canJoin(tr.doc, pos)) tr.join(pos)
          }
          return tr.docChanged ? tr : null
        },
      }),
      new Plugin({
        // GFM has exactly one header and one alignment per column. PM can
        // create plain cells when adding rows or deleting the first row.
        appendTransaction(transactions, _old, state) {
          const changed = new Set<number>()
          for (const tr of transactions)
            if (tr.docChanged)
              for (const {
                newRange: { from, to },
              } of getChangedRanges(tr)) {
                const end = Math.min(to, state.doc.content.size)
                if (from <= end)
                  state.doc.nodesBetween(from, end, (n, pos) => {
                    if (n.type.name === 'table') {
                      changed.add(pos)
                      return false
                    }
                  })
              }
          const tr = state.tr
          for (const pos of changed) {
            const table = state.doc.nodeAt(pos)!
            const align = Array.from({ length: table.firstChild!.childCount }, (_, col) => {
              let value = null
              table.forEach((row) => {
                value ??= row.child(col).attrs.align
              })
              return value
            })
            table.forEach((row, y, r) =>
              row.forEach((cell, x, col) => {
                const type = r === 0 ? state.schema.nodes.tableHeader : state.schema.nodes.tableCell
                if (cell.type !== type || cell.attrs.align !== align[col])
                  tr.setNodeMarkup(pos + 2 + y + x, type, { ...cell.attrs, align: align[col] })
              }),
            )
          }
          return tr.docChanged ? tr : null
        },
        filterTransaction(tr) {
          if (!tr.docChanged) return true
          let valid = true
          for (const {
            newRange: { from, to },
          } of getChangedRanges(tr)) {
            tr.doc.nodesBetween(from, to, (node) => {
              if (node.type.name !== 'table') return
              const columns = node.firstChild?.childCount
              node.forEach((row) => {
                if (row.childCount !== columns) valid = false
                row.forEach((cell) => {
                  if (cell.attrs.rowspan !== 1 || cell.attrs.colspan !== 1) valid = false
                })
              })
              return false
            })
          }
          return valid
        },
      }),
    ]
  },
})

const GfmTable = Table.extend({
  addCommands() {
    return { ...this.parent?.(), mergeCells: () => () => false, mergeOrSplit: () => () => false }
  },
})

// Reuse Markdown rules without document indexing, tables or global shortcuts.
export function badgeExtensions() {
  return [
    StarterKit.configure({
      heading: false, horizontalRule: false, link: false, underline: false,
      trailingNode: false,
    }),
    InlineMath,
    BlockMath,
    Protocol.extend({
      name: 'badgeProtocol',
      addKeyboardShortcuts: () => ({}),
      addProseMirrorPlugins: () => [],
    }),
  ]
}

export function folioExtensions(views?: Record<string, NodeViewRenderer>) {
  return [
    Bold.extend({ inclusive: false, keepOnSplit: false }),
    Italic.extend({ inclusive: false, keepOnSplit: false }),
    Strike.extend({ inclusive: false, keepOnSplit: false }),
    Code.extend({ excludes: '', inclusive: false, keepOnSplit: false }),
    BulletList.extend({ content: '(listItem | taskItem)+' }),
    StarterKit.configure({
      code: false,
      bold: false,
      italic: false,
      strike: false,
      bulletList: false,
      link: false,
      underline: false,
      trailingNode: false,
    }),
    Link.configure({ openOnClick: false, autolink: false, isAllowedUri: safeLink }),
    TaskList,
    TaskItem.configure({ nested: true }),
    GfmTable,
    TableRow,
    TableHeader.extend({ content: 'paragraph' }),
    TableCell.extend({ content: 'paragraph' }),
    WikiLinkNode,
    MildlinerHighlight,
    GlossBadge,
    views ? AnchorBadge.extend({ addNodeView: () => views.anchorBadge }) : AnchorBadge,
    views ? InlineMath.extend({ addNodeView: () => views.inlineMath }) : InlineMath,
    views ? BlockMath.extend({ addNodeView: () => views.blockMath }) : BlockMath,
    views ? InlineImage.extend({ addNodeView: () => views.inlineImage }) : InlineImage,
    views ? ImageRow.extend({ addNodeView: () => views.imageRow }) : ImageRow,
    views ? FigureImage.extend({ addNodeView: () => views.figureImage }) : FigureImage,
    BlockKeys,
    Protocol,
    CodeDecorations,
  ]
}

export function applyBadge(editor: Editor, value: Badge, color?: HighlightColor) {
  if (value.mode !== 'gloss' && !value.body.trim()) return false
  if (!editor.isEditable || (color && !isHighlightColor(color))) return false
  const { from, to, $from, $to } = editor.state.selection
  if (value.mode !== 'gloss')
    return editor.commands.insertContentAt(from, {
      type: 'anchorBadge',
      attrs: { ...value, color: color ?? null },
    })
  if (
    from === to ||
    !$from.sameParent($to) ||
    !editor.state.doc.textBetween(from, to).trim() ||
    editor.state.doc.rangeHasMark(from, to, editor.schema.marks.glossBadge)
  )
    return false
  const chain = editor.chain().setMark('glossBadge', value)
  if (color) chain.setMark('mildlinerHighlight', { color, explicitColor: true })
  return chain.run()
}

export function applyHighlight(editor: Editor, color?: HighlightColor) {
  const { from, to, empty } = editor.state.selection
  if (!editor.isEditable || empty || (color && !isHighlightColor(color))) return false
  for (const pos of [from, to]) {
    const p = editor.state.doc.resolve(pos)
    if (p.marks().some((mark) => mark.type.name === 'glossBadge')) return false
  }
  return color
    ? editor.commands.setMark('mildlinerHighlight', { color, explicitColor: true })
    : editor.commands.unsetMark('mildlinerHighlight')
}

export interface FigureAttrs {
  src: string
  alt: string
  caption?: string
  title?: string | null
  width?: 'narrow' | 'medium' | 'full'
  align?: 'left' | 'center' | 'right'
  naturalWidth?: number
  naturalHeight?: number
}

export function insertFigure(editor: Editor, attrs: FigureAttrs) {
  if (!editor.isEditable || !/^(?:https?:|sb-img:|local-img:)\/\//i.test(attrs.src)) return false
  return editor.commands.insertContent({ type: 'figureImage', attrs })
}

export function insertMath(editor: Editor, tex: string, block = false) {
  if (!editor.isEditable || !tex.trim()) return false
  return editor.commands.insertContent({ type: block ? 'blockMath' : 'inlineMath', attrs: { tex } })
}
