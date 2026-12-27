import { buildTree, containsPath, readingOrder } from './worktree'
import { archived, type LibraryMeta } from './libraryMeta'
import { getDictionarySubject, isDictionaryNote } from './dictionary'
import type { Note } from '../types/note'
function included(n: Note, meta: LibraryMeta, folder: string) {
  return (
    !n.isDeleted &&
    !archived(meta, n) &&
    (folder.startsWith('词典/')
      ? isDictionaryNote(n, meta) && getDictionarySubject(n.folder, meta) === folder.slice(3)
      : folder
        ? containsPath(folder, n.folder)
        : !n.folder)
  )
}
export function hasVolume(all: Note[], meta: LibraryMeta, folder: string, count: number) {
  for (const note of all) {
    if (included(note, meta, folder) && --count === 0) return true
  }
  return false
}
export function volumeNotes(all: Note[], meta: LibraryMeta, folder: string) {
  const notes = all.filter((n) => included(n, meta, folder))
  return readingOrder(buildTree(notes).root)
}
