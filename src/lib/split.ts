import type { Badge } from './highlight'
import type { Note } from '../types/note'
import { collectBadges, withBadgeBody } from './badges'
import { wikiAt, wikiLinks, visibleText } from './wikilinks'
import { fallbackReason, markdownToTiptap, tiptapToMarkdown } from './tiptap/markdownCodec'

export const splitKey = 'inkflow_split_state_v1'
export const blockDrag = 'application/x-inkflow-block'
export function splitWidth(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(28, Math.min(62, value))
    : 42
}
export function readWidth() {
  try {
    return splitWidth(JSON.parse(localStorage.getItem(splitKey) || '{}').width)
  } catch {
    return 42
  }
}
export type Gloss = { mode: 'gloss'; id: string; badge: Badge; index: number; word: string }
export type Split =
  Gloss | { mode: 'pin'; id: string; index: number } | { mode: 'note'; id: string; edit: boolean }
export function resolveSplit(pane: Split, left: string | null, width: number) {
  if (pane.mode !== 'note') return pane
  if (width < 768) return { mode: 'tab' as const, id: pane.id, edit: pane.edit }
  return { ...pane, edit: pane.edit && pane.id !== left }
}
export function swap(left: string, pane: Split) {
  return { left: pane.id, right: { mode: 'note' as const, id: left, edit: false } }
}
export type Extract = {
  id: string
  source: string
  from: number
  to: number
  body: string
  title: string
  gloss?: Gloss
}
function checked(source: string) {
  const doc = markdownToTiptap(source)
  if (fallbackReason(doc) || tiptapToMarkdown(doc) !== source)
    throw Error('无法无损写回，请检查兼容模式')
  return doc
}
export function blockSlice(note: Note, index: number): Extract {
  const source = note.content,
    doc = checked(source),
    nodes = doc.content!
  const parts: { from: number; to: number }[] = doc.attrs!.source.parts
  if (!parts[index]) throw Error('未找到原文块')
  const level = nodes[index].type === 'heading' ? nodes[index].attrs?.level : 0
  let end = index
  if (level && level <= 3) {
    while (end + 1 < nodes.length) {
      const next = nodes[end + 1]
      if (next.type === 'heading' && next.attrs?.level <= level) break
      end++
    }
  }
  const { from } = parts[index],
    { to } = parts[end]
  const body = source.slice(from, to)
  if (!body.trim()) throw Error('空段落无法抽离')
  const title = visibleText(body.split(/\r?\n/)[0])
    .replace(/[\[\]|<>]/g, '')
    .trim()
    .slice(0, 48)
  return { id: note.id, source, from, to, body, title }
}
export function locateGloss(source: string, g: Gloss) {
  const matches = collectBadges(source)
  const found = g.badge.id ? matches.filter((m) => m.badge.id === g.badge.id) : [matches[g.index]]
  if (
    !g.badge.id &&
    matches.filter(
      (m) => !m.badge.id && m.badge.mode === g.badge.mode && m.badge.body === g.badge.body,
    ).length !== 1
  )
    throw Error('无法唯一定位批注')
  const m = found[0]
  if (
    found.length !== 1 ||
    !m ||
    m.badge.mode === 'answer' ||
    m.badge.mode !== g.badge.mode ||
    m.badge.body !== g.badge.body
  )
    throw Error('批注已变化，请重新打开')
  return m
}
export function glossContext(source: string, g: Gloss) {
  try {
    const m = locateGloss(source, g)
    // Strip private attributes before trimming surrounding prose to a display length.
    const before = visibleText(source.slice(0, m.from).split('\n').at(-1) ?? '')
    const after = visibleText(source.slice(m.to).split('\n')[0])
    return [
      before.slice(-45),
      visibleText(source.slice(m.innerFrom, m.innerTo)),
      after.slice(0, 45),
    ]
      .filter(Boolean)
      .join(' ')
  } catch {
    return '原文锚点已变化，请重新打开批注'
  }
}
export function editGloss(source: string, g: Gloss, body: string) {
  const m = locateGloss(source, g)
  const next =
    source.slice(0, m.from) +
    withBadgeBody(source, m, body) +
    source.slice(m.to)
  checked(next)
  locateGloss(next, { ...g, badge: { ...g.badge, body } })
  return next
}
export function promote(note: Note, g: Gloss): Extract {
  const m = locateGloss(note.content, g)
  return {
    id: note.id,
    source: note.content,
    from: m.from,
    to: m.to,
    body: m.badge.body,
    title: g.word || '批注',
    gloss: g,
  }
}
export function extractEntry(note: Note, part: Extract, title: string, keep: boolean) {
  if (note.id !== part.id || note.isDeleted || note.content !== part.source)
    throw Error('原文已变化，请重新选择')
  const link = '[[' + title + ']]'
  if (!title || wikiAt(link)?.target !== title) throw Error('请输入有效的词条名')
  const s = note.content
  checked(part.body)
  if (part.gloss) {
    const g = part.gloss
    if (g.badge.mode === 'gloss' && title !== g.word.trim()) throw Error('词条名须与原词一致')
    return { content: g.badge.mode === 'gloss' ? editGloss(s, g, '') : s, entry: part.body }
  }
  const newline = s.includes('\r\n') ? '\r\n' : '\n'
  const prefix = keep ? s.slice(0, part.to) + newline.repeat(2) : s.slice(0, part.from)
  const content = prefix + link + s.slice(part.to)
  checked(content)
  if (!wikiLinks(content).some((w) => w.from === prefix.length && w.target === title))
    throw Error('此处无法安全插入双链')
  return { content, entry: part.body }
}
