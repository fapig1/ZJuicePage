import { parser } from '@lezer/markdown'
import { extractExcerpt, extractOutlineHeadings } from './markdown'

export interface Chapter {
  title: string
  content: string
}
export function splitChapters(source: string, separate = true): Chapter[] {
  const headings = extractOutlineHeadings(source).filter((h) => h.level === 1)
  const starts = new Set<number>()
  const definitions: string[] = []
  for (let node = parser.parse(source).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === 'ATXHeading1') starts.add(node.from)
    if (node.name === 'LinkReference') definitions.push(source.slice(node.from, node.to))
  }
  const offsets = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') offsets.push(i + 1)
  const cuts = headings
    .filter((h) => starts.has(offsets[h.line - 1]))
    .map((h, i) => ({
      title: String(i + 1).padStart(2, '0') + ' ' + (extractExcerpt(h.text, 120) || '无标题'),
      start: offsets[h.line - 1],
    }))
  if (cuts.length < 2) return []
  if (separate && source.slice(0, cuts[0].start).trim())
    cuts.unshift({ title: '00 · 前言', start: 0 })
  cuts[0].start = 0
  return cuts.map(({ title, start }, i) => {
    let content = source.slice(start, cuts[i + 1]?.start)
    for (const def of definitions) {
      const label = def.split(']:')[0] + ']'
      if (!content.includes(def) && content.toLowerCase().includes(label.toLowerCase()))
        content += '\n\n' + def + '\n'
    }
    return { title, content }
  })
}
