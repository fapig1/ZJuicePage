import { wikiAt } from '../wikilinks'
import type { Editor } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import type { HeadingItem } from '../../types/note'
import type { BadgeMatch } from '../badges'
import type { Badge } from '../highlight'
import { countWords } from '../markdown'

export interface DocumentIndex {
  id: string
  headings: HeadingItem[]
  badges: (BadgeMatch & { label?: string })[]
  stats: ReturnType<typeof countWords>
}
export interface EditorBridge {
  id: string
  flush: () => boolean
  searchTarget?: (badgeIndex?: number, term?: string) => HTMLElement | null
  jump: (pos: number) => void
  replace: (from: string, to: string) => void
  dirty: () => boolean
  transferFocus?: (copyId: string) => void
}

export function textWithWikiLabels(node: Node) {
  return node.textBetween(0, node.content.size, '', (n) =>
    n.type.name === 'wikiLink' ? (wikiAt(n.attrs.raw)?.label ?? '') : '',
  )
}

// All offsets are PM positions. Annotation bodies never enter the plain text index.
export function indexDocument(editor: Editor, id: string): DocumentIndex {
  const { doc } = editor.state
  const headings: HeadingItem[] = []
  const badges: DocumentIndex['badges'] = []
  const text: string[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock) text.push('\n')
    if (node.isText) text.push(node.text!)
    const wikiLabel = node.type.name === 'wikiLink' ? wikiAt(node.attrs.raw)?.label : undefined
    if (wikiLabel) text.push(wikiLabel)
    if (node.type.name === 'heading')
      headings.push({
        id: 'h-' + pos,
        level: node.attrs.level,
        text: textWithWikiLabels(node),
        line: pos,
      })
    const gloss = node.marks.find((m) => m.type.name === 'glossBadge')
    if (!gloss && node.type.name !== 'anchorBadge') return
    const label = wikiLabel ?? node.textContent
    const a = gloss?.attrs ?? node.attrs
    const color = gloss
      ? node.marks.find((m) => m.type.name === 'mildlinerHighlight')?.attrs.color
      : a.color
    const prev = badges.at(-1)
    const to = pos + node.nodeSize
    if (
      gloss &&
      prev?.badge.mode === 'gloss' &&
      prev.to === pos &&
      prev.badge.id === (a.id ?? undefined) &&
      prev.badge.body === a.body
    ) {
      prev.to = prev.innerTo = to
      prev.label += label
      return
    }
    badges.push({
      from: pos,
      to,
      innerFrom: pos,
      innerTo: gloss ? to : pos,
      syntax: 'mark',
      color: color ?? 'yellow',
      explicitColor: !!color,
      label: gloss ? label : doc.textBetween(Math.max(0, pos - 20), pos, ' ').trim(),
      badge: {
        id: a.id ?? undefined,
        shape: a.shape,
        body: a.body,
        mode: gloss ? 'gloss' : a.mode,
      } as Badge,
    })
  })
  return { id, headings, badges, stats: countWords(text.join('')) }
}
