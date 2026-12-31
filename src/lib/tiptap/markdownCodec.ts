import { rowTokenizer, writeRow, rowWeights } from '../imageRow'
import { wikiExtension } from '../wikilinks'
import { calloutPrefix } from '../callouts'
import { emphasisTokenizer } from '../markdown'
import { figureLayout as layout, normalizeCaption } from '../imageMarkdown'
import { getSchema, type JSONContent } from '@tiptap/core'
import { Marked, type Token, type Tokens } from 'marked'
import { collectBadges, dedupePastedBadges } from '../badges'
import {
  uniqueBadgeId,
  markPrefix,
  mergeGlossHighlight,
  scanEqualsHighlightAt,
  scanMarkHighlightAt,
  type HighlightMatch,
  type Badge,
} from '../highlight'
import { matchBlockMathAt, scanInlineMathAt, findNextBlockMathStart, isEscaped } from '../math'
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

const createLexer = (input: boolean) => new Marked({
  gfm: true,
  tokenizer: emphasisTokenizer,
  extensions: [
    rowTokenizer,
    wikiExtension,
    {
      name: 'blockMath',
      level: 'block',
      start: (src) => findNextBlockMathStart(src, true, input),
      tokenizer(src) {
        const m = matchBlockMathAt(src, 0, { allowBlockquote: false, input })
        if (m) return { type: 'blockMath', raw: src.slice(0, m.rawEnd), tex: m.tex }
      },
    },
    {
      name: 'folioInline',
      level: 'inline',
      start: (src) => src.search(/==|<mark\b|\$|\\[\[(]/i),
      tokenizer(src, tokens) {
        if (
          src[0] === '$' ||
          (src[0] === '\\' && !tokens.at(-1)?.raw.endsWith('\\') && !this.lexer.state.inRawBlock)
        ) {
          const m = scanInlineMathAt(src, 0, input).match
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

const lexer = createLexer(false)
const pasteLexer = createLexer(true)

function hasUnsafeMathPipe(row: string, input = false) {
  for (let i = 0; i < row.length; i++) {
    if (row[i] !== '$' && row[i] !== '\\') continue
    const math = scanInlineMathAt(row, i, input).match
    if (!math) continue
    if (/(?:^|[^\\])(?:\\\\)*\|/.test(math.tex)) return true
    i = math.to - 1
  }
  return false
}

function hasExtraTableCells(row: string, columns: number) {
  // Skip the optional opening pipe. Marked ignores cells beyond the header width.
  const start = /^\s*\|/.exec(row)?.[0].length ?? 0
  for (let i = start; i < row.length; i++) {
    if (row[i] !== '|' || isEscaped(row, i)) continue
    if (--columns === 0) return /[^\s|]/.test(row.slice(i + 1))
  }
  return false
}

function imageAttrs(image: Tokens.Image) {
  if (
    !/^(?:https?:\/\/|(?:sb|local)-img:\/\/|[./])/i.test(image.href) ||
    /^\/\//.test(image.href) ||
    /[\\\u0000-\u001f]/.test(image.href)
  )
    unsafe('Image protocol')
  return { src: image.href, alt: image.text, title: image.title || null }
}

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
      case 'image':
        return [{ type: 'inlineImage', attrs: imageAttrs(t as Tokens.Image), marks }]
      case 'br':
        return [{ type: 'hardBreak', marks }]
      case 'wikiLink':
        return [{ type: 'wikiLink', attrs: { raw: t.raw }, marks }]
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
          if (!b.body.trim()) unsafe('Empty mark')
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
        if (!result.length || (b && !result.some((n) => n.text?.trim() || n.type === 'wikiLink'))) unsafe('Empty mark')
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
  const content: J[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'space') continue
    const { node, last } = readBlock(tokens, i)
    content.push(node)
    i = last
  }
  return content
}

// Layout and caption tokens belong to the same block, including inside lists and quotes.
function readBlock(tokens: Token[], i: number, consume?: (raw: string) => void) {
  const n = block(tokens[i])
  if (n.type === 'figureImage') {
    const m = layout.exec(tokens[i + 1]?.raw.trim() ?? '')
    if (m) {
      consume?.(tokens[i + 1].raw)
      i++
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
        if (tokens[i + 1]?.type === 'space') {
          i++
          consume?.(tokens[i].raw)
        }
        const caption = tokens[++i]
        const match = /^\*([\s\S]+)\*$/.exec(caption?.raw.trim() ?? '')
        if (!match) unsafe('Missing caption')
        a.caption = match[1].replace(/\\([\\*_$<>\x60\[\]~|])/g, '$1')
        consume?.(caption.raw)
      }
    }
  }
  return { node: n, last: i }
}

function block(t: Token): J {
  switch (t.type) {
    case 'imageRow': {
      const content = t.cells.map((cell: string) => {
        const items = blocks(lexer.lexer(cell))
        if (items.length !== 1 || items[0].type !== 'figureImage') unsafe('Invalid image row')
        return items[0]
      })
      return content.length === 1 ? content[0] : { type: 'imageRow', attrs: { mode: t.mode }, content }
    }
    case 'html':
      if (/^<br\s*\/?>$/i.test(t.raw.trim())) return paragraph([{ type: 'hardBreak' }])
      if (t.raw.trim() === '<!--foliotip-empty:v1-->') return paragraph()
      return unsafe('Unrecognized HTML')
    case 'heading':
      return { type: 'heading', attrs: { level: t.depth }, content: inline(t.tokens!) }
    case 'hr':
      return { type: 'horizontalRule' }
    case 'blockquote': {
      const match = calloutPrefix.exec(t.text)
      if (!match) {
        const content = blocks(t.tokens!)
        return { type: 'blockquote', content: content.length ? content : [paragraph()] }
      }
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
      const table = t as Tokens.Table
      for (const [i, line] of t.raw.split('\n').entries()) {
        if (hasUnsafeMathPipe(line)) unsafe('Unescaped math pipe in table')
        if (i >= 2 && hasExtraTableCells(line, table.header.length)) unsafe('Extra table cells')
      }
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
      const task = list.items.every((item) => item.task)
      if (list.ordered && list.items.some((item) => item.task)) unsafe('Mixed task list')
      return {
        type: task ? 'taskList' : list.ordered ? 'orderedList' : 'bulletList',
        attrs: list.ordered ? { start: list.start } : {},
        content: list.items.map((item) => {
          const content = blocks(item.tokens)
          if (content[0]?.type !== 'paragraph') content.unshift(paragraph())
          return {
            type: item.task ? 'taskItem' : 'listItem',
            attrs: item.task ? { checked: !!item.checked } : {},
            content,
          }
        }),
      }
    }
    case 'paragraph':
    case 'text': {
      const image = t.tokens?.[0]
      if (image?.type === 'image' && t.tokens?.length === 1) {
        return { type: 'figureImage', attrs: imageAttrs(image as Tokens.Image) }
      }
      const children = inline(t.tokens ?? [])
      if (children[0]?.text && t.raw.startsWith('&#9;'))
        children[0].text = children[0].text.replace(/^&#9;/, '\t')
      return paragraph(children)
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
  return readMarkdown(markdown, lexer)
}

function readMarkdown(markdown: string, parser: Marked): J {
  const source: Snapshot = { markdown, parts: [] }
  try {
    const normalized = markdown.replace(/\r\n?/g, '\n')
    const tokens = parser.lexer(normalized)
    if (
      parser === pasteLexer &&
      tokens.some(
        (t) => t.type === 'table' && t.raw.split('\n').some((row) => hasUnsafeMathPipe(row, true)),
      )
    )
      unsafe('Unescaped math pipe in table')
    const content: J[] = []
    const unwrapped = new Set<number>()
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
      // Marked appends LF for any single trailing whitespace token after a list.
      const raw = token.raw
      const listTail =
        token.type === 'list' &&
        offset + raw.length === normalized.length &&
        raw.endsWith('\n') &&
        normalized.startsWith(raw.slice(0, -1), offset) &&
        /[ \t]/.test(normalized.at(-1)!)
      consume(listTail ? normalized.slice(offset) : raw)
      if (token.type === 'space') continue
      const { node: n, last } = readBlock(tokens, i, consume)
      i = last
      if (token.type === 'imageRow' && n.type === 'figureImage') unwrapped.add(content.length)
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
      if (!unwrapped.has(i)) source.parts[i].fingerprint = fingerprint(node)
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
      if (ids.has(badge.id)) {
        const reserved = new Set(allBadges.map((m) => m.badge.id || ''))
        const seen = new Set<string>()
        let repaired = markdown
        let shift = 0
        for (const m of allBadges) {
          const id = m.badge.id
          if (!id) continue
          if (seen.has(id)) {
            const prefix = markdown.slice(m.from, m.innerFrom)
            const next = prefix.replace(
              /(data-id\s*=\s*["']?)[\w-]+/i,
              (_, key) => key + uniqueBadgeId(reserved),
            )
            if (next === prefix) unsafe('Duplicate badge id')
            repaired =
              repaired.slice(0, m.from + shift) + next + repaired.slice(m.innerFrom + shift)
            shift += next.length - prefix.length
          }
          seen.add(id)
        }
        return readMarkdown(repaired, parser)
      }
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
  const parsed = readMarkdown(dedupePastedBadges(markdown, original), pasteLexer)
  // Clipboard-only delimiters must never be reused as persisted source.
  return fallbackReason(parsed) ? parsed : { type: 'doc', content: parsed.content }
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

function writeInline(nodes: J[], heading = false): string {
  let text = ''
  for (let i = 0; i < nodes.length;) {
    const n = nodes[i]
    const marks = n.marks ?? []
    const gloss = marks.find((m) => m.type === 'glossBadge')
    const color = marks.find((m) => m.type === 'mildlinerHighlight')
    const first = gloss ?? color ?? marks.find((m) => m.type !== 'code') ?? marks[0]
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
      const inner = writeInline(group, heading)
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
        text +=
          heading ||
          !i ||
          i === nodes.length - 1 ||
          nodes[i - 1].type === 'hardBreak' ||
          nodes[i + 1].type === 'hardBreak'
            ? '<br>'
            : '  \n'
        break
      case 'inlineImage':
        text += writeFigure({ ...a, width: 'full', align: 'center' })
        break
      case 'wikiLink':
        text += a.raw
        break
      case 'inlineMath': {
        // Probe the same scanner used on reload, including escape and currency context.
        const next = nodes[i + 1]
        const suffix = next?.type === 'inlineMath' ? '$' : (next?.text?.[0] ?? '')
        const candidate = '$' + a.tex + '$'
        const dollar = scanInlineMathAt(text + candidate + suffix, text.length).match
        if (
          dollar?.delimLen === 1 &&
          dollar.to === text.length + candidate.length &&
          dollar.tex === a.tex &&
          !text.endsWith('$')
        ) {
          text += candidate
          break
        }
        const wrapped = '\\(' + a.tex + '\\)'
        const parens = scanInlineMathAt(wrapped, 0).match
        text +=
          !text.endsWith('\\') && parens?.to === wrapped.length && parens.tex === a.tex
            ? wrapped
            : '$$' + a.tex + '$$'
        break
      }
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
      // A raw initial tab would turn the paragraph into an indented code block.
      return writeInline(children).replace(/^\t/, '&#9;') || '<!--foliotip-empty:v1-->'
    case 'heading':
      return (
        '#'.repeat(a.level) + ' ' + writeInline(children, true).replace(/(^|\s)(#+)$/, '$1\\$2')
      )
    case 'horizontalRule':
      return '---'
    case 'blockquote':
      if (
        !a.callout &&
        children.length === 1 &&
        children[0].type === 'paragraph' &&
        !children[0].content?.length
      )
        return '>'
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
    case 'imageRow':
      return writeRow(a.mode, children.map(writeBlock))
    case 'figureImage':
      return writeFigure(a)
    case 'orderedList':
    case 'bulletList':
    case 'taskList':
      return children
        .map((item, i) => {
          const prefix = n.type === 'orderedList' ? a.start + i + '. ' : '- '
          const task = item.type === 'taskItem' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : ''
          return (
            prefix +
            task +
            item
              .content!.map((child) => {
                const indent = '\n' + ' '.repeat(prefix.length)
                // Marked expands tabs on indented list lines. Keep literal bracket
                // continuations lazy so a trailing tab survives re-parsing.
                return child.type === 'paragraph'
                  ? writeBlock(child).replace(/\n(?!\\\[\t\n)/g, indent)
                  : writeBlock(child).replaceAll('\n', indent)
              })
              .join('\n\n' + ' '.repeat(prefix.length))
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

function isUnorderedList(type?: string) {
  return type === 'bulletList' || type === 'taskList'
}

// Losslessly merge adjacent lists that Markdown always parses as one list.
// Never merge bulletList with orderedList, nor any blockquotes/callouts.
function mergeAdjacentLists(items: J[]): J[] {
  const merged: J[] = []
  for (const raw of items) {
    const node = raw.content ? { ...raw, content: mergeAdjacentLists(raw.content) } : raw
    const prev = merged.at(-1)
    if (
      prev &&
      ((prev.type === 'orderedList' && node.type === 'orderedList') ||
        (isUnorderedList(prev.type) && isUnorderedList(node.type)))
    ) {
      merged[merged.length - 1] = {
        ...prev,
        type: prev.type === node.type ? prev.type : 'bulletList',
        content: [...(prev.content ?? []), ...(node.content ?? [])],
      }
      continue
    }
    merged.push(node)
  }
  return merged
}

// Normalize only the whitespace that Markdown cannot represent in its original context.
function normalizeWhitespace(node: J): J {
  if (node.text) return { ...node, text: node.text.replace(/\r\n?/g, '\n') }
  if (!node.content) return node
  let content = node.content.map(normalizeWhitespace)
  if (node.type === 'heading') {
    for (const item of content) if (item.text) item.text = item.text.replace(/[\u2028\u2029]/g, ' ')
    for (const side of ['start', 'end']) {
      while (content.length) {
        const edge = side === 'start' ? content[0] : content.at(-1)!
        if (!edge.text) break
        edge.text = side === 'start' ? edge.text.trimStart() : edge.text.trimEnd()
        if (edge.text) break
        if (side === 'start') content.shift()
        else content.pop()
      }
    }
  }
  if (node.type === 'paragraph' && content.every((n) => n.text && /^[ \t]+$/.test(n.text)))
    return paragraph()
  // Inspect both ends of each continuous mark, including runs split by other marks.
  for (const type of ['bold', 'italic', 'strike']) {
    for (const reverse of [false, true]) {
      if (reverse) content.reverse()
      let inside = false
      content = content.flatMap((item) => {
        const marked = !!item.marks?.some((m) => m.type === type)
        const edge = marked && !inside && item.text
        inside = marked
        if (!edge) return [item]
        const text = reverse ? edge.trimEnd() : edge.trimStart()
        if (text === edge) return [item]
        const space = reverse ? edge.slice(text.length) : edge.slice(0, edge.length - text.length)
        inside = !!text
        const outside = { ...item, text: space, marks: item.marks?.filter((m) => m.type !== type) }
        return text ? [outside, { ...item, text }] : [outside]
      })
      if (reverse) content.reverse()
    }
  }
  const joined: J[] = []
  for (const item of content) {
    const last = joined.at(-1)
    if (last?.text && item.text && fingerprint(last.marks ?? []) === fingerprint(item.marks ?? []))
      last.text += item.text
    else joined.push(item)
  }
  return { ...node, content: joined }
}

// Never persist a candidate until its parsed ProseMirror document is equivalent.
export function tiptapToMarkdown(doc: J, verified?: (snapshot: J) => void): string {
  const source: Snapshot | undefined = doc.attrs?.source
  function prune(nodes: J[]): J[] {
    return nodes.flatMap((node): J[] => {
      if (node.type === 'imageRow') {
        const content = node.content?.filter(child => child.attrs?.src) ?? []
        if (content.length < 2) return content
        const mode = content.length === node.content?.length ? node.attrs?.mode : 'auto'
        const ratio = mode && mode !== 'auto' ? rowWeights(mode, content.map(() => 1)).join(':') : 'auto'
        return [{ ...node, content, attrs: { mode: ratio } }]
      }
      return [node.content ? { ...node, content: prune(node.content) } : node]
    })
  }
  const saved = prune(doc.content ?? [])
  if (!saved.length && doc.content?.length) {
    verified?.(markdownToTiptap(''))
    return ''
  }
  const rawNodes = canonical({ content: saved.length ? saved : [paragraph()] }).content!
  function normalizeFigure(node: J) {
    if (node.type === 'figureImage' && node.attrs?.caption)
      node.attrs = { ...node.attrs, caption: normalizeCaption(node.attrs.caption) }
    node.content?.forEach(normalizeFigure)
  }
  rawNodes.forEach(normalizeFigure)
  const parts = source?.parts ?? []
  const rawKeys = rawNodes.map(fingerprint)
  if (
    source &&
    rawKeys.length === parts.length &&
    rawKeys.every((k, i) => k === parts[i].fingerprint)
  )
    return source.markdown
  if (source?.fallback) unsafe(source.fallback)
  const nodes = canonical({
    content: mergeAdjacentLists(rawNodes).map(normalizeWhitespace),
  }).content!
  const keys = nodes.map(fingerprint)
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
        p &&
        index > 0 &&
        indices[i - 1] === index - 1 &&
        (original.slice(parts[index - 1].to, p.from).includes('\n') ||
          (keys[i] === p.fingerprint && keys[i - 1] === parts[index - 1].fingerprint))
          ? original.slice(parts[index - 1].to, p.from)
          : eol + eol
    result +=
      p && p.to > p.from && keys[i] === p.fingerprint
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

const explanations: Record<string, string> = {
  'Unsupported inline HTML': '暂不支持这种行内 HTML',
  'Unrecognized HTML': '原始 HTML 或注释需保留原文',
  'Unsafe link': '链接地址不安全',
  'Overlapping badges': '批注范围重叠',
  'Legacy ranged annotation': '旧版选词留言或答案',
  'Empty mark': '批注缺少正文',
  'Unescaped math pipe in table': '表格公式中的竖线未转义',
  'Extra table cells': '表格行的内容超出表头列数',
  'Mixed task list': '有序任务列表',
  'Image protocol': '图片地址格式暂不支持',
  'Missing caption': '图片缺少对应图注',
  'Non-contiguous source': '引用定义或原文位置无法匹配',
  'Unmapped source': '引用定义尚未还原',
  'Static badge scanner mismatch': '批注范围无法安全确认',
  'Duplicate badge id': '批注编号重复',
}

export function diagnoseMarkdown(source: string) {
  const text = source.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const issues: { line: number; reason: string; snippet: string }[] = []
  function add(line: number, key: string) {
    const reason = explanations[key] || '此处结构暂时无法安全转换'
    if (issues.some((x) => x.line === line && x.reason === reason)) return
    // Never put private answer payloads in a diagnostic preview.
    const snippet = (lines[line - 1] || '')
      .replace(/<mark\b[^>]*>/gi, '<mark>')
      .replace(/data-body\s*=.*/i, '…')
      .trim()
      .slice(0, 72)
    issues.push({ line, reason, snippet })
  }
  const reason = fallbackReason(markdownToTiptap(source))
  if (!reason) return issues
  let cursor = 0,
    line = 1
  try {
    for (const token of lexer.lexer(text)) {
      const start = text.indexOf(token.raw, cursor)
      if (start < 0) {
        add(line, 'Non-contiguous source')
        break
      }
      for (const gap of text.slice(cursor, start).split('\n').slice(0, -1)) {
        if (gap.trim()) add(line, 'Non-contiguous source')
        line++
      }
      const figure = layout.exec(token.raw.trim())
      if (
        figure?.[5] === 'next' &&
        !/^\*[^\n]+\*$/m.test(
          text
            .slice(start + token.raw.length)
            .trimStart()
            .split('\n')[0],
        )
      )
        add(line, 'Missing caption')
      if (token.type !== 'space' && !figure) {
        let failure = ''
        try {
          canonical({ content: [block(token)] })
        } catch (e) {
          failure = e instanceof Error ? e.message : 'unknown'
        }
        const before = issues.length
        const rawLines = token.raw.split('\n')
        if (failure && token.type !== 'code')
          rawLines.forEach((raw, i) => {
            if (token.type === 'table' && hasUnsafeMathPipe(raw))
              add(line + i, 'Unescaped math pipe in table')
            else if (token.type === 'table' && i >= 2 && hasExtraTableCells(raw, token.header.length))
              add(line + i, 'Extra table cells')
            if (!/[<!\[]/.test(raw)) return
            const error = fallbackReason(markdownToTiptap(raw))
            if (error && !(token.type === 'html' && raw.trim() === '<!--foliotip-empty:v1-->'))
              add(line + i, error)
          })
        if (failure && before === issues.length) add(line, failure)
      }
      cursor = start + token.raw.length
      line += token.raw.split('\n').length - 1
    }
    for (const rest of text.slice(cursor).split('\n')) {
      if (rest.trim()) add(line, 'Unmapped source')
      line++
    }
  } catch {
    add(line, reason)
  }
  if (!issues.length) add(1, reason)
  return issues
}
