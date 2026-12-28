import { afterEach, expect, it } from 'vitest'
import { defaultSort, readListSort, saveListSort, sortList } from '../lib/sidebarSort'

const notes = ['10', '02', '06', '01'].map((title, i) => ({
  title, updatedAt: '2026-01-0' + (i + 1), isPinned: false,
}))
const titles = (list: typeof notes) => list.map(n => n.title)

it('orders numeric titles and edit dates in both directions', () => {
  expect(titles(sortList(notes, defaultSort('title')))).toEqual(['01', '02', '06', '10'])
  expect(titles(sortList(notes, { by: 'title', dir: 'desc' }))).toEqual(['10', '06', '02', '01'])
  expect(titles(sortList(notes, defaultSort('updated')))).toEqual(['01', '06', '02', '10'])
  expect(titles(sortList(notes, { by: 'updated', dir: 'asc' }))).toEqual(['10', '02', '06', '01'])
})

it('keeps pins first except in trash and resolves ties independently of direction', () => {
  const list = notes.map((n, i) => ({ ...n, isPinned: i < 2 }))
  expect(titles(sortList(list, defaultSort('title')))).toEqual(['02', '10', '01', '06'])
  expect(titles(sortList(list, defaultSort('updated')))).toEqual(['02', '10', '01', '06'])
  expect(titles(sortList(list, defaultSort('updated'), true))).toEqual(['01', '06', '02', '10'])
  const same = notes.map(n => ({ ...n, updatedAt: '2026-01-01' }))
  expect(titles(sortList(same, defaultSort('updated')))).toEqual(['01', '02', '06', '10'])
  const blank = [{ ...notes[0], title: '' }, { ...notes[1], title: '无标题笔记' }]
  expect(sortList(blank, defaultSort('title'))[0]).toBe(blank[1])
})

const key = 'foliotip.sidebar_list_sort'
afterEach(() => localStorage.removeItem(key))
it('restores preferences and rejects malformed or unknown options', () => {
  const sort = { by: 'title', dir: 'desc' } as const
  saveListSort(sort)
  expect(readListSort()).toEqual(sort)
  for (const raw of ['{', 'null', '{"by":"bad","dir":"asc"}', '{"by":"title","dir":"bad"}']) {
    localStorage.setItem(key, raw)
    expect(readListSort()).toEqual({ by: 'updated', dir: 'desc' })
  }
})
