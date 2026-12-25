import { calloutPrefix } from '../callouts'
import { emphasisTokenizer } from '../markdown'
import { figureLayout as layout, normalizeCaption } from '../imageMarkdown'
import { getSchema, type JSONContent } from '@tiptap/core'
import { Marked, type Token, type Tokens } from 'marked'
import { collectBadges, dedupePastedBadges } from '../badges'
import {
  markPrefix,
  mergeGlossHighlight,
  scanEqualsHighlightAt,
  scanMarkHighlightAt,
  type HighlightMatch,
  type Badge,
} from '../highlight'
import { matchBlockMathAt, scanInlineMathAt, findNextBlockMathStart } from '../math'
import { folioExtensions, safeLink } from './extensions'

type J = JSONContent
type M = NonNullable<J['marks']>[number]
interface Part {
  from: number
  to: number
  fingerprint: string
}
interface Snapshot {
  markdown: string
  parts: Part[]
  fallback?: string
}

export class UnsafeMarkdownError extends Error {}
function unsafe(reason: string): never {
  throw new UnsafeMarkdownError(reason)
}
const schema = getSchema(folioExtensions())

const lexer = new Marked({
  gfm: true,
  tokenizer: emphasisTokenizer,
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start: findNextBlockMathStart,
      tokenizer(src) {
        const m = matchBlockMathAt(src, 0, { allowBlockquote: false })
        if (m) return { type: 'blockMath', raw: src.slice(0, m.rawEnd), tex: m.tex }
      },
    },
    {
      name: 'folioInline',
      level: 'inline',
      start: (src) => src.search(/==|<mark\b|\$/i),
      tokenizer(src, tokens) {
        if (src[0] === '$') {
          const m = scanInlineMathAt(src, 0).match
          if (m) return { type: 'inlineMath', raw: src.slice(0, m.to), tex: m.tex }
          return
        }
        if (src.startsWith('==') && tokens.at(-1)?.raw.endsWith('=')) return
        const outer = src[0] === '<' ? scanMarkHighlightAt(src, 0) : scanEqualsHighlightAt(src, 0)
        if (!outer) return
        const m = mergeGlossHighlight(src, outer)
        return {
          type: 'folioInline',
          raw: src.slice(0, m.to),
          match: m,
          tokens: this.lexer.inlineTokens(src.slice(m.innerFrom, m.innerTo)),
        }
      },
    },
  ],
})

function inline(tokens: Token[], marks: M[] = []): J[] {
  return tokens.flatMap((t): J[] => {
    switch (t.type) {
      case 'text':
      case 'escape':
      case 'codespan':
        if ('tokens' in t && t.tokens?.length) return inline(t.tokens!, marks)
        return t.text
          ? [
              {
                type: 'text',
                text: t.text,
                marks: t.type === 'codespan' ? [...marks, { type: 'code' }] : marks,
              },
            ]
          : []
      case 'html':
        if (!/^<br\s*\/?>$/i.test(t.raw)) unsafe('Unsupported inline HTML')
        return [{ type: 'hardBreak', marks }]
      case 'br':
        return [{ type: 'hardBreak', marks }]
      case 'inlineMath':
        return [{ type: 'inlineMath', attrs: { tex: t.tex }, marks }]
      case 'strong':
      case 'em':
      case 'del':
        return inline(t.tokens!, [
          ...marks,
          { type: t.type === 'strong' ? 'bold' : t.type === 'em' ? 'italic' : 'strike' },
        ])
      case 'link':
        if (!safeLink(t.href)) unsafe('Unsafe link')
        return inline(t.tokens!, [
          ...marks,
          { type: 'link', attrs: { href: t.href, title: t.title || null } },
        ])
      case 'folioInline': {
        const m: HighlightMatch = t.match
        const b = m.badge
        if (marks.some((mark) => ['mildlinerHighlight', 'glossBadge'].includes(mark.type)))
          unsafe('Overlapping badges')
        if (b && b.mode !== 'gloss') {
          if (m.innerFrom !== m.innerTo) unsafe('Legacy ranged annotation')
          return [
            {
              type: 'anchorBadge',
              attrs: { ...b, color: m.explicitColor ? m.color : null },
              marks,
            },
          ]
        }
        const next = [...marks]
        if (b) next.push({ type: 'glossBadge', attrs: { ...b } })
        if (!b || m.explicitColor)
          next.push({
            type: 'mildlinerHighlight',
            // Plain <mark data-color> matches expose their syntax, while
            // badge matches carry an independent optional tint flag.
            attrs: { color: m.color, explicitColor: b ? !!m.explicitColor : m.syntax === 'mark' },
          })
        const result = inline(t.tokens!, next)
        if (!result.length || (b && !result.some((n) => n.text?.trim()))) unsafe('Empty mark')
        return result
      }
      default:
        return unsafe('Unsupported inline ' + t.type)
    }
  })
}

function paragraph(content: J[] = []): J {
  return { type: 'paragraph', content }
}
function blocks(tokens: Token[]): J[] {
  return tokens.filter((t) => t.type !== 'space').map(block)
}

function block(t: Token): J {
  switch (t.type) {
    case 'html':
      if (t.raw.trim() === '<!--foliotip-empty:v1-->') return paragraph()
      return unsafe('Unrecognized HTML')
    case 'heading':
      return { type: 'heading', attrs: { level: t.depth }, content: inline(t.tokens!) }
    case 'hr':
      return { type: 'horizontalRule' }
    case 'blockquote': {
      const match = calloutPrefix.exec(t.text)
      if (!match) return { type: 'blockquote', content: blocks(t.tokens!) }
      const content = blocks(lexer.lexer(t.text.slice(match[0].length)))
      return {
        type: 'blockquote',
        attrs: { callout: match[1].toUpperCase() },
        content: content.length ? content : [paragraph()],
      }
    }
    case 'blockMath':
      return { type: 'blockMath', attrs: { tex: t.tex } }
    case 'code':
      return {
        type: 'codeBlock',
        attrs: { language: t.lang || null },
        content: t.text ? [{ type: 'text', text: t.text }] : [],
      }
    case 'table': {
      // Marked silently drops excess cells. Inspect raw rows before using its tokens.
      for (const line of t.raw.split('\n')) {
        for (let i = line.indexOf('$'); i >= 0; i = line.indexOf('$', i + 1)) {
          const math = scanInlineMathAt(line, i).match
          if (math && /(?:^|[^\\])(?:\\\\)*\|/.test(math.tex))
            unsafe('Unescaped math pipe in table')
          if (math) i = math.to - 1
        }
      }
      const table = t as Tokens.Table
      return {
        type: 'table',
        content: [table.header, ...table.rows].map((row, r) => ({
          type: 'tableRow',
          content: row.map((cell, i) => ({
            type: r ? 'tableCell' : 'tableHeader',
            attrs: { align: table.align[i] },
            content: [paragraph(inline(cell.tokens))],
          })),
        })),
      }
    }
    case 'list': {
      const list = t as Tokens.List
      const task = !!list.items[0].task
      if (list.items.some((item) => !!item.task !== task) || (task && list.ordered))
        unsafe('Mixed task list')
      return {
        type: task ? 'taskList' : list.ordered ? 'orderedList' : 'bulletList',
        attrs: list.ordered ? { start: list.start } : {},
        content: list.items.map((item) => {
          const content = blocks(item.tokens)
          if (content[0]?.type !== 'paragraph') content.unshift(paragraph())
          return {
            type: task ? 'taskItem' : 'listItem',
            attrs: task ? { checked: !!item.checked } : {},
            content,
          }
        }),
      }
    }
    case 'paragraph':
    case 'text': {
      const image = t.tokens?.[0]
      if (image?.type === 'image' && t.tokens?.length === 1) {
        if (!/^(?:https?:\/\/|(?:sb|local)-img:\/\/|[./])/i.test(image.href))
          unsafe('Image protocol')
        return {
          type: 'figureImage',
          attrs: { src: image.href, alt: image.text, title: image.title || null },
        }
      }
      return paragraph(inline(t.tokens ?? []))
    }
    default:
      return unsafe('Unsupported block ' + t.type)
  }
}

function canonical(doc: J): J {
  const node = schema.nodeFromJSON({ type: 'doc', content: doc.content })
  node.check()
  return node.toJSON()
}
function fingerprint(n: J) {
  return JSON.stringify(n)
}
export function fallbackReason(doc: J): string | undefined {
  return doc.attrs?.source?.fallback
}

export function markdownToTiptap(markdown: string): J {
  const source: Snapshot = { markdown, parts: [] }
  try {
    const normalized = markdown.replace(/\r\n?/g, '\n')
    const tokens = lexer.lexer(normalized)
    const content: J[] = []
    let offset = 0
    let rawOffset = 0
    function consume(raw: string) {
      if (!normalized.startsWith(raw, offset)) unsafe('Non-contiguous source')
      offset += raw.length
      for (let i = 0; i < raw.length; i++, rawOffset++) {
        if (markdown.startsWith('\r\n', rawOffset)) rawOffset++
      }
    }
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      const from = rawOffset
      consume(token.raw)
      if (token.type === 'space') continue
      const n = block(token)
      if (n.type === 'figureImage') {
        const m = layout.exec(tokens[i + 1]?.raw.trim() ?? '')
        if (m) {
          consume(tokens[++i].raw)
          const a = n.attrs!
          a.width = m[1] === 'mid' ? 'medium' : m[1]
          a.align = m[2]
          if (m[3]) {
            a.naturalWidth = Number(m[3])
            a.naturalHeight = Number(m[4])
          }
          if (m[5] === 'title') {
            a.caption = a.title
            a.title = null
          }
          if (m[5] === 'next') {
            if (tokens[i + 1]?.type === 'space') consume(tokens[++i].raw)
            const caption = tokens[++i]
            const match = /^\*([\s\S]+)\*$/.exec(caption?.raw.trim() ?? '')
            if (!match) unsafe('Missing caption')
            a.caption = match[1].replace(/\\([\\*_$<>\x60\[\]~|])/g, '$1')
            consume(caption.raw)
          }
        }
      }
      content.push(n)
      let to = rawOffset
      while (to > from && /[\r\n]/.test(markdown[to - 1])) to--
      source.parts.push({ from, to, fingerprint: '' })
    }
    if (offset !== normalized.length) unsafe('Unmapped source')
    if (!content.length) {
      content.push(paragraph())
      source.parts.push({ from: 0, to: 0, fingerprint: '' })
    }
    const doc = canonical({ content })
    doc.content!.forEach((node, i) => {
      source.parts[i].fingerprint = fingerprint(node)
    })
    // The static export scanner must recognize every private anchor.
    const anchors: string[] = []
    schema.nodeFromJSON(doc).descendants((n) => {
      if (n.type.name === 'anchorBadge') anchors.push(n.attrs.mode + ':' + n.attrs.body)
    })
    const allBadges = collectBadges(markdown)
    const ids = new Set<string>()
    for (const { badge } of allBadges) {
      if (!badge.id) continue
      if (ids.has(badge.id)) unsafe('Duplicate badge id')
      ids.add(badge.id)
    }
    const visible = allBadges
      .filter((m) => m.badge.mode !== 'gloss')
      .map((m) => m.badge.mode + ':' + m.badge.body)
    if (JSON.stringify(anchors) !== JSON.stringify(visible)) unsafe('Static badge scanner mismatch')
    return { ...doc, attrs: { source } }
  } catch (error) {
    source.fallback = error instanceof Error ? error.message : 'Unsupported Markdown'
    source.parts = [{ from: 0, to: markdown.length, fingerprint: '{"type":"paragraph"}' }]
    return { type: 'doc', attrs: { source }, content: [{ type: 'paragraph' }] }
  }
}

export function parsePastedMarkdown(markdown: string, original: string) {
  return markdownToTiptap(dedupePastedBadges(markdown, original))
}

function escapeText(text: string) {
  return text
    .replace(/[\\*\x60~_[\]<>$=]/g, '\\$&')
    .replace(
      /^( {0,3})([#>+-]|\d+[.)])(?=\s)/gm,
      (_, space, marker) => space + marker.slice(0, -1) + '\\' + marker.slice(-1),
    )
}

function badgeOf(attrs: Record<string, unknown>, mode: Badge['mode']): Badge {
  const { id, shape, body } = attrs
  return { id: id || undefined, shape, mode, body } as Badge
}

function writeInline(nodes: J[]): string {
  let text = ''
  for (let i = 0; i < nodes.length; ) {
    const n = nodes[i]
    const marks = n.marks ?? []
    const gloss = marks.find((m) => m.type === 'glossBadge')
    const color = marks.find((m) => m.type === 'mildlinerHighlight')
    const first = gloss ?? color ?? marks[0]
    if (first) {
      const has = (node: J, mark: M) =>
        node.marks?.some((m) => fingerprint(m) === fingerprint(mark))
      const group: J[] = []
      while (i < nodes.length && has(nodes[i], first)) {
        const item = nodes[i]
        if (!gloss && color && item.marks?.some((m) => m.type === 'glossBadge')) break
        if (
          gloss &&
          (color ? !has(item, color) : item.marks?.some((m) => m.type === 'mildlinerHighlight'))
        )
          unsafe('Partial gloss highlight')
        group.push({
          ...item,
          marks: item.marks?.filter((m) => m.type !== first.type && m.type !== color?.type),
        })
        i++
      }
      const a = first.attrs ?? {}
      if (first.type === 'code') {
        const raw = group.map((item) => item.text).join('')
        const fence = '\x60'.repeat(
          1 + Math.max(0, ...(raw.match(/\x60+/g) ?? []).map((s) => s.length)),
        )
        const pad = /^[ \x60]|[ \x60]$/.test(raw) ? ' ' : ''
        text += fence + pad + raw + pad + fence
        continue
      }
      const inner = writeInline(group)
      if (gloss || color) {
        if (!gloss && !a.explicitColor && a.color === 'yellow') text += '==' + inner + '=='
        else
          text +=
            markPrefix(
              color?.attrs?.color ?? a.color ?? undefined,
              gloss ? badgeOf(a, 'gloss') : undefined,
            ) +
            inner +
            '</mark>'
      } else if (first.type === 'link') {
        if (!safeLink(a.href)) unsafe('Unsafe link')
        text +=
          '[' +
          inner +
          '](' +
          a.href +
          (a.title ? ' "' + a.title.replace(/["\\]/g, '\\$&') + '"' : '') +
          ')'
      } else {
        const delim = first.type === 'bold' ? '**' : first.type === 'italic' ? '*' : '~~'
        text += delim + inner + delim
      }
      continue
    }
    const a = n.attrs ?? {}
    switch (n.type) {
      case 'text':
        text += escapeText(n.text!)
        break
      case 'hardBreak':
        text += '  \n'
        break
      case 'inlineMath':
        text += '$' + a.tex + '$'
        break
      case 'anchorBadge':
        text += markPrefix(a.color ?? undefined, badgeOf(a, a.mode)) + '</mark>'
        break
      default:
        unsafe('Cannot serialize inline node')
    }
    i++
  }
  return text
}

function writeFigure(a: NonNullable<J['attrs']>) {
  const titleCaption = !a.title && a.caption && !/["\r\n\\]/.test(a.caption)
  const title = (a.title || (titleCaption ? a.caption : '')).replace(/["\\]/g, '\\$&')
  let md = '![' + a.alt + '](' + a.src + (title ? ' "' + title + '"' : '') + ')'
  if (!a.caption && !a.naturalWidth && a.width === 'full' && a.align === 'center') return md
  md +=
    '\n<!--foliotip-figure:v1 width=' +
    (a.width === 'medium' ? 'mid' : a.width) +
    ' align=' +
    a.align
  if (a.naturalWidth && a.naturalHeight) md += ' size=' + a.naturalWidth + 'x' + a.naturalHeight
  if (a.caption) md += titleCaption ? ' caption=title' : ' caption=next'
  md += '-->'
  if (a.caption && !titleCaption)
    md += '\n\n*' + a.caption.replace(/[\\*_$<>\x60\[\]~|]/g, '\\$&') + '*'
  return md
}

function writeBlock(n: J): string {
  const children = n.content ?? []
  const a = n.attrs ?? {}
  switch (n.type) {
    case 'paragraph':
      return writeInline(children) || '<!--foliotip-empty:v1-->'
    case 'heading':
      return '#'.repeat(a.level) + ' ' + writeInline(children)
    case 'horizontalRule':
      return '---'
    case 'blockquote':
      if (
        a.callout &&
        children.length === 1 &&
        children[0].type === 'paragraph' &&
        !children[0].content?.length
      )
        return '> [!' + a.callout + ']'
      return (
        (a.callout ? '> [!' + a.callout + ']\n' : '') +
        children.map(writeBlock).join('\n\n').replace(/^/gm, '> ')
      )
    case 'codeBlock': {
      const raw = children[0]?.text ?? ''
      const fence = '\x60'.repeat(
        Math.max(3, ...(raw.match(/\x60+/g) ?? []).map((s) => s.length + 1)),
      )
      return fence + (a.language || '') + '\n' + raw + '\n' + fence
    }
    case 'blockMath':
      return '$$\n' + a.tex + '\n$$'
    case 'figureImage':
      return writeFigure(a)
    case 'orderedList':
    case 'bulletList':
    case 'taskList':
      return children
        .map((item, i) => {
          const prefix = n.type === 'orderedList' ? a.start + i + '. ' : '- '
          const task = n.type === 'taskList' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : ''
          return (
            prefix +
            task +
            item
              .content!.map(writeBlock)
              .join('\n')
              .replaceAll('\n', '\n' + ' '.repeat(prefix.length))
          )
        })
        .join('\n')
    case 'table': {
      const row = (cells: string[]) => '| ' + cells.join(' | ') + ' |'
      const rows = children.map((r) =>
        row(
          r.content!.map((c) =>
            writeInline(c.content![0].content ?? [])
              .replaceAll('  \n', '<br>')
              .replaceAll('|', '\\|'),
          ),
        ),
      )
      rows.splice(
        1,
        0,
        row(
          children[0].content!.map((c) => {
            const align = c.attrs?.align
            return align === 'left'
              ? ':---'
              : align === 'center'
                ? ':---:'
                : align === 'right'
                  ? '---:'
                  : '---'
          }),
        ),
      )
      return rows.join('\n')
    }
    default:
      return unsafe('Cannot serialize block')
  }
}

// Never persist a candidate until its parsed ProseMirror document is equivalent.
export function tiptapToMarkdown(doc: J, verified?: (snapshot: J) => void): string {
  const source: Snapshot | undefined = doc.attrs?.source
  const nodes = canonical(doc).content!
  for (const node of nodes) {
    if (node.type === 'figureImage' && node.attrs?.caption)
      node.attrs = { ...node.attrs, caption: normalizeCaption(node.attrs.caption) }
  }
  const parts = source?.parts ?? []
  const keys = nodes.map(fingerprint)
  if (source && keys.length === parts.length && keys.every((k, i) => k === parts[i].fingerprint))
    return source.markdown
  if (source?.fallback) unsafe(source.fallback)
  const original = source?.markdown ?? ''
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const lookup = new Map<string, number[]>()
  parts.forEach((p, i) => {
    if (!lookup.has(p.fingerprint)) lookup.set(p.fingerprint, [])
    lookup.get(p.fingerprint)!.push(i)
  })
  const indices = keys.map(
    (k, i) => lookup.get(k)?.shift() ?? (keys.length === parts.length ? i : -1),
  )
  let result = original.slice(0, parts[0]?.from ?? 0)
  for (let i = 0; i < nodes.length; i++) {
    const index = indices[i]
    const p = parts[index]
    if (i)
      result +=
        p && index > 0 && indices[i - 1] === index - 1
          ? original.slice(parts[index - 1].to, p.from)
          : eol + eol
    result +=
      p && keys[i] === p.fingerprint
        ? original.slice(p.from, p.to)
        : writeBlock(nodes[i]).replaceAll('\n', eol)
  }
  if (parts.length) result += original.slice(parts.at(-1)!.to)
  const parsed = markdownToTiptap(result)
  if (fallbackReason(parsed) || fingerprint(parsed.content!) !== fingerprint(nodes))
    unsafe('Markdown round-trip changed the document')
  verified?.(parsed)
  return result
}
