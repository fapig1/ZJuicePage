import type { Note } from '../types/note'
import { containsPath, normalizePath, rewritePath } from './worktree'
import { extractExcerpt } from './markdown'
import { publicMarkdown } from './wikilinks'
import { collectBadges } from './badges'

export const colors = {
  terracotta: '#cc806b',
  sage: '#80a38b',
  lake: '#689db9',
  amber: '#d6a655',
  plum: '#a18bb6',
  slate: '#8592a4',
}
export type FolderColorId = keyof typeof colors
export interface LibraryMeta {
  dictionaryFolders?: string[]
  dictionarySort?: { field: 'name' | 'updatedAt' | 'references'; dir: 'asc' | 'desc' }
  folderColors: Record<string, FolderColorId>
  pinnedFolders: string[]
  archivedFolders: string[]
  archivedNoteIds: string[]
  collapsedFolders: string[]
  libraryView: 'grid' | 'list'
  librarySort: { field: 'name' | 'updatedAt' | 'createdAt'; dir: 'asc' | 'desc' }
}
export const metaKey = 'inkflow_library_meta_v1',
  tabsKey = 'inkflow_open_tabs_v1'
function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') ?? {}
  } catch {
    return {}
  }
}
export function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
function strings(raw: unknown): string[] {
  return Array.isArray(raw)
    ? Array.from(new Set(raw.filter((v) => typeof v === 'string' && v)))
    : []
}
export function loadLibrary(): LibraryMeta {
  const m = read(metaKey),
    f = m.librarySort?.field
  return {
    folderColors: Object.fromEntries(
      Object.entries(m.folderColors ?? {}).filter(
        ([, v]) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(colors, v),
      ),
    ) as LibraryMeta['folderColors'],
    dictionaryFolders: strings(m.dictionaryFolders),
    dictionarySort: {
      field: ['references', 'updatedAt'].includes(m.dictionarySort?.field)
        ? m.dictionarySort.field
        : 'name',
      dir: m.dictionarySort?.dir === 'desc' ? 'desc' : 'asc',
    },
    pinnedFolders: strings(m.pinnedFolders),
    archivedFolders: strings(m.archivedFolders),
    archivedNoteIds: strings(m.archivedNoteIds),
    collapsedFolders: strings(m.collapsedFolders),
    libraryView: m.libraryView === 'list' ? 'list' : 'grid',
    librarySort: {
      field: f === 'name' || f === 'createdAt' ? f : 'updatedAt',
      dir: m.librarySort?.dir === 'asc' ? 'asc' : 'desc',
    },
  }
}
export function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((v) => v !== id) : [...list, id]
}
export function archivedFolder(m: LibraryMeta, path: string) {
  return m.archivedFolders.some((p) => containsPath(p, normalizePath(path)))
}
export function archived(m: LibraryMeta, n: Note) {
  return m.archivedNoteIds.includes(n.id) || archivedFolder(m, n.folder)
}
export function moveFolderPath(m: LibraryMeta, from: string, to: string | null) {
  const dest = normalizePath(to ?? '')
  if (!from || (to !== null && (!dest || containsPath(from, dest))))
    throw new Error('不能移入自身或子目录')
  const rewrite = (p: string) => rewritePath(p, from, dest)
  const paths = (a: string[]) => strings(a.map(rewrite))
  return {
    ...m,
    folderColors: Object.fromEntries(
      Object.entries(m.folderColors)
        .map(([k, v]) => [rewrite(k), v])
        .filter(([p]) => p),
    ),
    dictionaryFolders: paths(m.dictionaryFolders ?? []),
    pinnedFolders: paths(m.pinnedFolders),
    archivedFolders: paths(m.archivedFolders),
    collapsedFolders: paths(m.collapsedFolders),
  }
}
export function sorted(notes: Note[], { field, dir }: LibraryMeta['librarySort']) {
  return [...notes].sort(
    (a, b) =>
      (dir === 'asc' ? 1 : -1) *
      (field === 'name'
        ? a.title.localeCompare(b.title, 'zh-CN', { numeric: true })
        : a[field].localeCompare(b[field])),
  )
}
const cache = new WeakMap<Note, { excerpt: string; images: number; gloss: number }>()
export function preview(n: Note) {
  let item = cache.get(n)
  if (!item) {
    const source = publicMarkdown(n.content)
    item = {
      excerpt: extractExcerpt(source).replace(
        /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
        (_, target, label) => label || target,
      ),
      images: source.match(/!\[[^\]]*\]\(/g)?.length ?? 0,
      gloss: collectBadges(n.content).filter((b) => b.badge.mode === 'gloss').length,
    }
    cache.set(n, item)
  }
  return item
}
export function openTabs(ids: string[], notes: Note[], active: string | null) {
  const valid = new Set(notes.filter((n) => !n.isDeleted).map((n) => n.id))
  return strings([...ids, active]).filter((id) => valid.has(id))
}
export function restoreTabs(notes: Note[], meta: LibraryMeta) {
  const { ids, active } = read(tabsKey)
  const tabs = openTabs(strings(ids), notes, null)
  return {
    ids: tabs,
    active: tabs.includes(active)
      ? (active as string)
      : (recent(notes, meta)?.id ?? notes.find((n) => !n.isDeleted)?.id ?? null),
  }
}
export function recent(notes: Note[], meta: LibraryMeta, except?: string) {
  return sorted(
    notes.filter((n) => !n.isDeleted && n.id !== except && !archived(meta, n)),
    { field: 'updatedAt', dir: 'desc' },
  )[0]
}
export function reorder(ids: string[], from: string, to: string) {
  const i = ids.indexOf(from),
    j = ids.indexOf(to)
  if (i < 0 || j < 0) return ids
  const next = [...ids]
  next.splice(i, 1)
  next.splice(j, 0, from)
  return next
}
