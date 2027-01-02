import type { Note } from '../types/note'

export function normalizePath(raw = '') {
  const parts = raw
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.some((s) => s === '.' || s === '..') ? '' : parts.join('/')
}

export function containsPath(root: string, path: string) {
  return path === root || path.startsWith(root + '/')
}

export function rewritePath(raw: string, root: string, dest: string) {
  const path = normalizePath(raw)
  return containsPath(root, path) ? dest && dest + path.slice(root.length) : raw
}

export const compareNatural = new Intl.Collator('zh-CN', { numeric: true }).compare
function ordinal(title: string) {
  const digits = title.match(/^\s*(?:第\s*)?(\d+|[零〇一二三四五六七八九十百千]+)/)?.[1]
  if (!digits) return Infinity
  if (/^\d/.test(digits)) return Number(digits)
  let result = 0,
    n = 0
  for (const c of digits) {
    const unit = ({ 十: 10, 百: 100, 千: 1000 } as Record<string, number>)[c]
    if (unit) {
      result += (n || 1) * unit
      n = 0
    } else n = n * 10 + Math.max(0, '零一二三四五六七八九'.indexOf(c))
  }
  return result + n
}
export function compareNotes(a: Note, b: Note) {
  return (
    Number(b.isPinned) - Number(a.isPinned) ||
    ordinal(a.title) - ordinal(b.title) ||
    compareNatural(a.title, b.title) ||
    a.id.localeCompare(b.id)
  )
}
export interface Branch {
  path: string
  name: string
  notes: Note[]
  children: Branch[]
  count: number
}
export function buildTree(notes: Note[], folders: string[] = []) {
  const root: Branch = { path: '', name: '未分组', notes: [], children: [], count: 0 }
  const index = new Map([['', root]])
  function ensure(raw: string) {
    let node = root
    for (const name of normalizePath(raw).split('/').filter(Boolean)) {
      const path = node.path ? node.path + '/' + name : name
      let child = index.get(path)
      if (!child) {
        child = { path, name, children: [], notes: [], count: 0 }
        index.set(path, child)
        node.children.push(child)
      }
      node = child
    }
    return node
  }
  folders.forEach(ensure)
  for (const note of notes) if (!note.isDeleted) ensure(note.folder).notes.push(note)
  function sort(node: Branch) {
    node.notes.sort(compareNotes)
    node.children.sort((a, b) => compareNatural(a.name, b.name))
    node.count = node.children.reduce((sum, child) => sum + sort(child), node.notes.length)
    return node.count
  }
  sort(root)
  return { root, index }
}
export function readingOrder(node: Branch): Note[] {
  return [...node.notes, ...node.children.flatMap(readingOrder)]
}
