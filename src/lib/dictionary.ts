import type { Note } from '../types/note'
import { collectBadges, staticBadges } from './badges'
import { titleKey, wikiLinks, publicMarkdown } from './wikilinks'
import type { LibraryMeta } from './libraryMeta'
import { compareNatural } from './worktree'

// Remove private payloads before splitting or truncating, even in literal code examples.
export function extractDictionaryLead(content: string, title?: string) {
  let text = publicMarkdown(staticBadges(content))
    .replace(/\r\n?/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/<\/?mark\b[^>]*>/gi, '')
    .trim()
  const heading = /^#[ \t]+([^\n]+)(?:\n|$)/.exec(text)
  if (heading && (!title || titleKey(heading[1]) === titleKey(title)))
    text = text.slice(heading[0].length).trim()
  text = text.replace(/^(?:〔答案已折叠〕[ \t]*(?:\n|$)\s*)+/, '')
  const fence = /^(\x60{3,}|~{3,})[^\n]*\n/.exec(text)
  if (fence) {
    const code = text.slice(fence[0].length).split('\n' + fence[1])[0]
    return code ? fence[0] + clip(code) + '\n' + fence[1] : ''
  }
  return clip(text.split(/\n[ \t]*\n|\n(?=#{1,6} )/)[0].trim())
}

function clip(text: string) {
  if (text.length <= 220) return text
  let end = 219
  for (const token of text.matchAll(/(\x60+)[^\n]*?\1|\$\$[\s\S]*?\$\$|\$[^\n$]+\$|\*\*.+?\*\*/g)) {
    if (token.index < end && token.index + token[0].length > end) {
      end = token.index || token[0].length
      break
    }
  }
  return text.slice(0, end).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + (end < text.length ? '…' : '')
}

const leads = new WeakMap<Note, string>()
export function dictionaryLead(entry: Note) {
  const cached = leads.get(entry)
  if (cached !== undefined) return cached
  const lead = extractDictionaryLead(entry.content, entry.title)
  leads.set(entry, lead)
  return lead
}

export function appendDictionaryNote(content: string, body: string) {
  return content + (content ? (content.includes('\r\n') ? '\r\n\r\n' : '\n\n') : '') + body
}

function root(folder: string, m: LibraryMeta) {
  return ['词典', ...(m.dictionaryFolders ?? [])]
    .filter((p) => folder === p || folder.startsWith(p + '/'))
    .sort((a, b) => b.length - a.length)[0]
}
export const isDictionaryFolder = (folder: string, m: LibraryMeta) => !!root(folder, m)
export const isDictionaryNote = (note: Note, m: LibraryMeta) => isDictionaryFolder(note.folder, m)
export function getDictionarySubject(folder: string, m: LibraryMeta) {
  const p = root(folder, m)
  return (p && folder.slice(p.length + 1).split('/')[0]) || '未分类'
}
export function resolveDictionaryFolder(folder: string, m: LibraryMeta) {
  return '词典/' + (!folder || isDictionaryFolder(folder, m) ? '未分类' : folder.split('/')[0])
}
export function resolveDictionarySubjectColor(subject: string, m: LibraryMeta) {
  return m.folderColors['词典/' + subject] ?? m.folderColors[subject]
}
export function findDictionaryEntry(
  term: string,
  sourceFolder: string,
  notes: Note[],
  m: LibraryMeta,
) {
  const key = titleKey(term),
    target = resolveDictionaryFolder(sourceFolder, m)
  const matches = notes.filter(
    (n) => key && !n.isDeleted && titleKey(n.title) === key && isDictionaryNote(n, m),
  )
  return (
    matches.find((n) => n.folder === target) ??
    matches.find((n) => getDictionarySubject(n.folder, m) === getDictionarySubject(target, m)) ??
    matches[0] ??
    null
  )
}

type Reference = { note: Note; count: number; badgeIndex?: number; bodyTerm?: string }
const cache = new WeakMap<Note, Map<string, Reference>>()
function mentions(note: Note) {
  const saved = cache.get(note)
  if (saved) return saved
  const map = new Map<string, Reference>()
  function add(term: string, hit: Partial<Reference>) {
    const key = titleKey(term),
      prev = map.get(key)
    if (prev) prev.count++
    else map.set(key, { note, count: 1, ...hit })
  }
  collectBadges(note.content).forEach((b, badgeIndex) => {
    if (b.badge.mode === 'gloss') add(note.content.slice(b.innerFrom, b.innerTo), { badgeIndex })
  })
  for (const link of wikiLinks(note.content)) add(link.target, { bodyTerm: link.label })
  cache.set(note, map)
  return map
}
function referenceIndex(notes: Note[]) {
  const index = new Map<string, Reference[]>()
  for (const note of notes) {
    if (note.isDeleted) continue
    for (const [term, hit] of mentions(note)) {
      const rows = index.get(term)
      if (rows) rows.push(hit)
      else index.set(term, [hit])
    }
  }
  return index
}
function aggregate(entry: Note, index: ReturnType<typeof referenceIndex>) {
  const references = (index.get(titleKey(entry.title)) ?? []).filter(
    (hit) => hit.note.id !== entry.id,
  )
  return { references, total: references.reduce((sum, r) => sum + r.count, 0) }
}
export function findDictionaryReferences(entry: Note, allNotes: Note[], _meta: LibraryMeta) {
  return aggregate(entry, referenceIndex(allNotes))
}
export function reviewEntries(entries: Note[], notes: Note[], m: LibraryMeta) {
  const { field, dir } = m.dictionarySort ?? { field: 'name', dir: 'asc' }
  const index = referenceIndex(entries.length ? notes : [])
  const stats = new Map(entries.map((n) => [n.id, aggregate(n, index)]))
  const subject = (n: Note) => getDictionarySubject(n.folder, m)
  const items = [...entries].sort(
    (a, b) =>
      subject(a).localeCompare(subject(b), 'zh-CN') ||
      (dir === 'asc' ? 1 : -1) *
        (field === 'references'
          ? stats.get(a.id)!.total - stats.get(b.id)!.total
          : field === 'updatedAt'
            ? a.updatedAt.localeCompare(b.updatedAt)
            : compareNatural(a.title, b.title)),
  )
  return { items, stats }
}
export function subjectMarkdown(subject: string, entries: Note[]) {
  return (
    '# ' +
    subject +
    ' · 词典\n\n' +
    entries
      .map((n) => '## ' + n.title + '\n\n' + publicMarkdown(staticBadges(n.content)))
      .join('\n\n')
  )
}

export function dictionaryAction(
  word: string,
  body: string,
  sourceFolder: string,
  notes: Note[],
  meta: LibraryMeta,
) {
  const title = word.trim()
  if (!title) return null
  const found = findDictionaryEntry(title, sourceFolder, notes, meta)
  return found
    ? { id: found.id }
    : { title, content: body, folder: resolveDictionaryFolder(sourceFolder, meta) }
}
