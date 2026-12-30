import type { TokenizerAndRendererExtension } from 'marked'
import { escapeHtml } from './utils'
import { parser } from '@lezer/markdown'
import { findMathRanges, isEscaped, plainTextWithMath } from './math'
import type { Note } from '../types/note'

export interface WikiLink {
  raw: string
  target: string
  label: string
  from: number
  to: number
}
export const wikiSyntax = /\[\[([^[\]|\r\n<>]+)(?:\|([^[\]|\r\n<>]+))?\]\]/
export function wikiAt(src: string): WikiLink | undefined {
  if (!src.startsWith('[[')) return
  const m = wikiSyntax.exec(src)
  if (!m || m.index || !m[1].trim() || (m[2] !== undefined && !m[2].trim())) return
  return { raw: m[0], target: m[1].trim(), label: (m[2] || m[1]).trim(), from: 0, to: m[0].length }
}

// Never allow quoted payloads (including a literal >) to become link syntax or snippets.
const privateBody = /\bdata-body\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi
export function publicMarkdown(source: string) {
  return source.replace(privateBody, '').replace(/<!--[\s\S]*?-->/g, ' ')
}

export function wikiLinks(source: string): WikiLink[] {
  if (!source.includes('[[')) return []
  const blocked: { from: number; to: number }[] = []
  for (const m of source.matchAll(privateBody))
    blocked.push({ from: m.index!, to: m.index! + m[0].length })
  parser.parse(source).iterate({
    enter(n) {
      if (
        /^(FencedCode|CodeBlock|InlineCode|URL|Image|HTMLTag|HTMLBlock|CommentBlock|LinkTitle)$/.test(
          n.name,
        )
      ) {
        blocked.push({ from: n.from, to: n.to })
        return false
      }
    },
  })
  const ranges = blocked.concat(findMathRanges(source, blocked)).sort((a, b) => a.from - b.from)
  let i = 0
  const links: WikiLink[] = []
  for (const match of source.matchAll(new RegExp(wikiSyntax, 'g'))) {
    const from = match.index!
    while (i < ranges.length && ranges[i].to <= from) i++
    if (isEscaped(source, from) || ranges[i]?.from < from + match[0].length) continue
    const link = wikiAt(match[0])
    if (link) links.push({ ...link, from, to: from + link.raw.length })
  }
  return links
}

// Strip attributes before clipping, even if the snippet begins inside a long payload.
export function visibleText(source: string) {
  return plainTextWithMath(publicMarkdown(source), (text) =>
    text
      .replace(/<\/?[a-z](?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(new RegExp(wikiSyntax, 'g'), (_, target, label) => label || target)
      .replace(/[*_~\x60=#]+/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim()
}
export const titleKey = (s: string) => s.trim().toLowerCase()
const cache = new WeakMap<Note, WikiLink[]>()
export function backlinks(notes: Note[], current: Note) {
  const key = titleKey(current.title)
  if (!key || current.isDeleted) return []
  return notes.flatMap((n) => {
    if (n.isDeleted || n.id === current.id) return []
    let links = cache.get(n)
    if (!links) {
      links = wikiLinks(n.content)
      cache.set(n, links)
    }
    const link = links.find((l) => titleKey(l.target) === key)
    if (!link) return []
    const left = visibleText(n.content.slice(0, link.from)).slice(-42)
    const right = visibleText(n.content.slice(link.to)).slice(0, 56)
    return [
      {
        id: n.id,
        title: n.title || '无标题笔记',
        folder: n.folder,
        context: left + ' ' + link.label + ' ' + right,
      },
    ]
  })
}

export const wikiExtension: TokenizerAndRendererExtension = {
  name: 'wikiLink',
  level: 'inline',
  start(src) {
    const index = src.indexOf('[[')
    return index < 0 ? undefined : index
  },
  tokenizer(src) {
    const link = wikiAt(src)
    if (link) return { type: 'wikiLink', ...link }
  },
  renderer(token) {
    return (
      '<span class="wiki-chip" data-wiki="' +
      escapeHtml(token.target) +
      '" title="' +
      escapeHtml(token.target) +
      '">' +
      escapeHtml(token.label) +
      '</span>'
    )
  },
}

// While entering a code span or formula the closing delimiter has not been typed yet.
export function insideLiteral(prefix: string) {
  let ticks = 0,
    dollars = 0
  for (const match of prefix.matchAll(/\x60+|\$+/g)) {
    if (isEscaped(prefix, match.index!)) continue
    const length = match[0].length
    if (match[0][0] === '\x60' && !dollars) ticks = ticks === length ? 0 : ticks || length
    else if (match[0][0] === '$' && !ticks) dollars = dollars === length ? 0 : dollars || length
  }
  return !!(ticks || dollars)
}
