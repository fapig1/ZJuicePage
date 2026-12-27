import type { Note, LocalImageRecord, SharedNoteSnapshot } from '../types/note'
import { collectBadges } from './badges'
import { getCustomFolders, insertCollection } from './db'
import { isDictionaryNote, getDictionarySubject, findDictionaryEntry } from './dictionary'
import { hydrateDictionaryGlosses } from './export'
import { volumeNotes } from './gluedVolume'
import { colors, type LibraryMeta, type FolderColorId } from './libraryMeta'
import { extractMarkdownImageRefs } from './markdown'
import { forkSharedNoteToLocalNote } from './share'
import { wikiLinks, titleKey } from './wikilinks'
import { containsPath, normalizePath } from './worktree'

const prefix = '<!-- foliotip-collection-v1 -->\n'
type Page = Pick<Note, 'title' | 'content' | 'tags' | 'isPinned'> & { path: string }
export interface Collection {
  folder: string
  color?: FolderColorId
  chapters: Page[]
  entries: Page[]
}

export async function collectionId(folder: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode('foliotip-collection:' + folder),
    ),
  )
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-8$3-8$4-$5')
}

function hasPrivateImages(content: string) {
  const { localIds, sbPaths } = extractMarkdownImageRefs(content)
  return localIds.length > 0 || sbPaths.length > 0
}

export function prepareCollection(folder: string, notes: Note[], meta: LibraryMeta) {
  const subject = folder.split('/')[0]
  const dictionaries = notes.filter(
    (n) =>
      isDictionaryNote(n, meta) &&
      [subject, '未分类'].includes(getDictionarySubject(n.folder, meta)),
  )
  const source = volumeNotes(notes, meta, folder).filter((n) => !isDictionaryNote(n, meta))
  const selected = new Set<Note>()
  function page(n: Note, path: string): Page {
    return { title: n.title, tags: n.tags, content: n.content, path, isPinned: n.isPinned }
  }
  const chapters = source.map((n) => {
    const terms = wikiLinks(n.content).map((link) => link.target)
    for (const b of collectBadges(n.content))
      if (b.badge.mode === 'gloss') terms.push(n.content.slice(b.innerFrom, b.innerTo))
    for (const term of terms) {
      const entry = findDictionaryEntry(term, n.folder, dictionaries, meta)
      if (entry) selected.add(entry)
    }
    return {
      ...page(n, n.folder.slice(folder.length + 1)),
      content: hydrateDictionaryGlosses(n.content, n.folder, dictionaries, meta),
    }
  })
  const entries = [...selected].map((n) => page(n, ''))
  const book: Collection = {
    folder,
    color: meta.folderColors[folder] ?? meta.folderColors[subject],
    chapters,
    entries,
  }
  const bodies = [...chapters, ...entries].map((p) => p.content)
  const refs = bodies.map(extractMarkdownImageRefs)
  const count =
    new Set(refs.flatMap((r) => r.localIds)).size + new Set(refs.flatMap((r) => r.sbPaths)).size
  function encode(contents: string[]) {
    let i = 0
    const replace = (p: Page) => ({ ...p, content: contents[i++] })
    if (contents.some(hasPrivateImages)) throw Error('仍包含私有图片地址，请检查图片上传状态')
    return (
      prefix +
      JSON.stringify({ ...book, chapters: chapters.map(replace), entries: entries.map(replace) })
    )
  }
  return { book, source: source[0], count, bodies, encode }
}

export function parseCollection(text: string): Collection | null {
  if (!text.startsWith(prefix)) return null
  try {
    const b = JSON.parse(text.slice(prefix.length))
    function valid(p: Page) {
      return (
        typeof p?.title === 'string' &&
        typeof p.content === 'string' &&
        !hasPrivateImages(p.content) &&
        typeof p.path === 'string' &&
        normalizePath(p.path) === p.path &&
        typeof p.isPinned === 'boolean' &&
        Array.isArray(p.tags) &&
        p.tags.every((t) => typeof t === 'string')
      )
    }
    if (
      typeof b.folder !== 'string' ||
      !b.folder ||
      normalizePath(b.folder) !== b.folder ||
      !Array.isArray(b.chapters) ||
      !b.chapters.length ||
      !b.chapters.every(valid) ||
      !Array.isArray(b.entries) ||
      !b.entries.every(valid)
    )
      return null
    if (typeof b.color !== 'string' || !Object.hasOwn(colors, b.color)) delete b.color
    return b
  } catch {
    return null
  }
}

export async function forkCollection(
  book: Collection,
  snapshot: SharedNoteSnapshot,
  ownerId: string | null,
  allowedOrigin: string,
  meta: LibraryMeta,
) {
  const images: LocalImageRecord[] = []
  const rows: Note[] = []
  for (const page of [...book.chapters, ...book.entries]) {
    const { note, failedImages } = await forkSharedNoteToLocalNote({
      snapshot: { ...snapshot, ...page },
      ownerId,
      isOnline: true,
      allowedOrigin,
      stageImage: async (image) => {
        images.push(image)
      },
    })
    if (failedImages) throw Error('图片下载失败，未写入合卷，请重试')
    rows.push({ ...note, isPinned: page.isPinned })
  }
  const base = book.folder.split('/').at(-1)!
  const notes = await insertCollection((existing) => {
    const paths = [
      ...existing.map((n) => n.folder),
      ...getCustomFolders(),
      ...(meta.dictionaryFolders ?? []),
      ...meta.archivedFolders,
      '词典',
    ]
    const terms = new Set(book.entries.map((e) => titleKey(e.title)))
    let folder = base,
      i = 2
    while (
      paths.some((p) => containsPath(folder, p) || containsPath('词典/' + folder, p)) ||
      existing.some(
        (n) =>
          isDictionaryNote(n, meta) &&
          getDictionarySubject(n.folder, meta) === folder &&
          terms.has(titleKey(n.title)),
      )
    )
      folder = base + ' (' + i++ + ')'
    return rows.map((n, i) => {
      const chapter = book.chapters[i]
      return {
        ...n,
        folder: chapter ? folder + (chapter.path ? '/' + chapter.path : '') : '词典/' + folder,
      }
    })
  }, images)
  return notes
}
