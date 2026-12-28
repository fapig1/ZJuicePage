import type { Note } from '../types/note'

export type ListSort = { by: 'updated' | 'title'; dir: 'asc' | 'desc' }
const key = 'foliotip.sidebar_list_sort'
const natural = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function defaultSort(by: ListSort['by']): ListSort {
  return { by, dir: by === 'title' ? 'asc' : 'desc' }
}

export function readListSort(): ListSort {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    if ((value?.by === 'title' || value?.by === 'updated') &&
        (value.dir === 'asc' || value.dir === 'desc')) return value
  } catch {
    // Storage may be unavailable or malformed.
  }
  return defaultSort('updated')
}

export function saveListSort(sort: ListSort) {
  try {
    localStorage.setItem(key, JSON.stringify(sort))
  } catch {
    // Keep the in-memory selection when storage is unavailable.
  }
}

export function sortList<T extends Pick<Note, 'title' | 'updatedAt' | 'isPinned'>>(
  notes: readonly T[], { by, dir }: ListSort, trash = false,
) {
  const sign = dir === 'asc' ? 1 : -1
  return [...notes].sort((a, b) => {
    const pinned = Number(b.isPinned === true) - Number(a.isPinned === true)
    if (!trash && pinned) return pinned
    const time = a.updatedAt.localeCompare(b.updatedAt)
    if (by === 'updated' && time) return sign * time
    const title = natural.compare(a.title.trim() || '无标题笔记', b.title.trim() || '无标题笔记')
    return by === 'title' ? sign * title || -time : title
  })
}
