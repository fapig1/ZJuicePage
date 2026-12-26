import { EditorToolbar } from '../components/EditorToolbar'
import { Backlinks } from '../components/WikiTools'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Library } from '../components/Library'
import { loadLibrary, preview, moveFolderPath } from '../lib/libraryMeta'
import {
  isDictionaryFolder,
  isDictionaryNote,
  getDictionarySubject,
  resolveDictionaryFolder,
  resolveDictionarySubjectColor,
  findDictionaryEntry,
  findDictionaryReferences,
  reviewEntries,
  subjectMarkdown,
  dictionaryAction,
} from '../lib/dictionary'
import { searchNotes } from '../lib/globalSearch'
import { resolveSplit } from '../lib/split'
import { BadgePopover } from '../components/BadgePopover'
import { SplitActions } from '../components/SplitActions'
import {
  dictionaryReview,
  DictionaryBar,
  DictionaryReferences,
} from '../components/DictionaryReview'
import type { Note } from '../types/note'
const a: Note = {
  id: 'a',
  title: '第10章',
  content: '内容',
  folder: '课/一',
  tags: ['教材'],
  isDeleted: false,
  isPinned: false,
  updatedAt: '2026-01-01',
  createdAt: '2025-01-10',
  localRevision: 1,
  serverVersion: null,
  serverUpdatedAt: null,
  ownerId: null,
  syncStatus: 'pending',
  lastSyncedAt: null,
}
const b = {
  ...a,
  id: 'b',
  title: '第2章',
  folder: '课/二',
  updatedAt: '2026-01-02',
  createdAt: '2025-01-01',
}
const originalShowModal = HTMLDialogElement.prototype.showModal
const host = document.createElement('div')
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
  })
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  HTMLDialogElement.prototype.showModal = originalShowModal
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const meta = {
  ...loadLibrary(),
  dictionaryFolders: ['术语库'],
  folderColors: { 课: 'lake' as const },
}
const cpu = {
  ...a,
  id: 'cpu',
  title: 'CPU',
  folder: '词典/课',
  content: '处理器<mark data-mode="answer" data-shape="dot" data-body="HIDDEN"></mark>',
}
const other = { ...cpu, id: 'other', folder: '术语库/科学' }
const source = {
  ...a,
  content: '[[cpu]] [[CPU|中央处理器]] <mark data-mode="gloss" data-body="速记"> CPU </mark>',
}
const notes = [source, other, cpu]
it.each(['词典', '词典/课', '术语库', '术语库/科学'])('recognizes %s', (p) =>
  expect(isDictionaryFolder(p, meta)).toBe(true),
)
it('respects path boundaries and renames', () => {
  expect(isDictionaryFolder('词典学', meta)).toBe(false)
  expect(isDictionaryNote(other, moveFolderPath(meta, '术语库', '术语'))).toBe(false)
  expect(getDictionarySubject('词典', meta)).toBe('未分类')
  expect(getDictionarySubject('术语库/科学/一', meta)).toBe('科学')
})
it.each([
  ['课', '课'],
  ['课/一/二', '课'],
  ['', '未分类'],
  ['词典/课', '未分类'],
  ['术语库', '未分类'],
])('maps %s to %s', (p, s) => expect(resolveDictionaryFolder(p, meta)).toBe('词典/' + s))
it('inherits course colors unless explicitly set', () => {
  expect(resolveDictionarySubjectColor('课', meta)).toBe('lake')
  expect(
    resolveDictionarySubjectColor('课', { ...meta, folderColors: { '词典/课': 'sage' } }),
  ).toBe('sage')
})
it('prefers the matching course before falling back', () => {
  expect(findDictionaryEntry(' Cpu ', '课/实验', notes, meta)).toBe(cpu)
  expect(findDictionaryEntry('CPU', '课', [other, { ...cpu, isDeleted: true }], meta)).toBe(other)
  expect(
    findDictionaryEntry(
      'CPU',
      '课',
      [
        { ...cpu, isDeleted: true },
        { ...a, title: 'CPU' },
      ],
      meta,
    ),
  ).toBeNull()
})
it('counts occurrences separately from distinct lectures', () => {
  const result = findDictionaryReferences(
    cpu,
    [source, { ...b, content: '[[cpu]]', isDeleted: true }, { ...cpu, content: '[[cpu]]' }],
    meta,
  )
  expect(result.total).toBe(3)
  expect(result.references).toMatchObject([{ note: source, badgeIndex: 0, count: 3 }])
})
it('keeps answers private in search, export and excerpt', () => {
  expect(subjectMarkdown('课', [cpu])).not.toContain('HIDDEN')
  expect(preview(cpu).excerpt).toBe('处理器')
  expect(searchNotes([cpu], 'HIDDEN')).toHaveLength(0)
})
it.each(['name', 'references', 'updatedAt'] as const)('sorts %s in both directions', (field) => {
  const z = { ...cpu, title: '词10' },
    y = { ...b, folder: cpu.folder, title: '词2' }
  const rows = [z, y, { ...source, content: '[[词10]]' }]
  for (const dir of ['asc', 'desc'] as const) {
    const sorted = reviewEntries([z, y], rows, { ...meta, dictionarySort: { field, dir } })
    expect(sorted.items[0]).toBe((dir === 'asc') === (field === 'updatedAt') ? z : y)
  }
})
it('groups entries outside the main library and filters by subject', () => {
  const create = vi.fn()
  function Harness() {
    const [m, save] = useState<ReturnType<typeof loadLibrary>>(meta)
    return (
      <Library
        notes={notes}
        folders={['课', '术语库', '词典']}
        meta={m}
        save={save}
        initial={null}
        current={source}
        open={vi.fn()}
        create={create}
        newFolder={vi.fn()}
        forgetFolder={vi.fn()}
        rename={vi.fn()}
        edit={vi.fn()}
        exportBook={vi.fn()}
      />
    )
  }
  act(() => root.render(<Harness />))
  expect(host.querySelectorAll('article')).toHaveLength(1)
  const click = (s: string, t: string) =>
    act(() =>
      Array.from(host.querySelectorAll<HTMLButtonElement>(s))
        .find((el) => el.textContent?.startsWith(t))!
        .click(),
    )
  click('.lib-links button', '词典')
  expect(host.querySelectorAll('.dict-group')).toHaveLength(2)
  expect(host.textContent).not.toContain('HIDDEN')
  click('.dict-subjects button', '科学')
  expect(host.querySelectorAll('article')).toHaveLength(1)
  click('header button', '新建词条')
  expect(create).toHaveBeenCalledWith('词典/科学')
})
it.each([true, false])('opens or creates from an intact gloss, exists=%s', (exists) => {
  const word = exists ? 'CPU' : 'RAM',
    before = source.content
  const run = vi.fn((w: string, body = '') => dictionaryAction(w, body, source.folder, notes, meta))
  act(() =>
    root.render(
      <SplitActions.Provider
        value={{
          dictionary: run,
          hasEntry: () => exists,
          picker: vi.fn(),
          gloss: vi.fn(),
          note: vi.fn(),
          block: vi.fn(),
        }}
      >
        <BadgePopover
          external
          word={word}
          onToggleReveal={vi.fn()}
          badge={{ mode: 'gloss', shape: 'dot', body: '速记' }}
        />
      </SplitActions.Provider>,
    ),
  )
  const button = host.querySelector<HTMLButtonElement>('.dict-link')!
  expect(button.textContent).toContain(exists ? '词典详情' : '建入词典')
  act(() => button.click())
  expect(run.mock.results[0].value).toEqual(
    exists ? { id: 'cpu' } : { title: 'RAM', folder: '词典/课', content: '速记' },
  )
  expect(source.content).toBe(before)
})
it('cycles within a subject and locates the original gloss', () => {
  const ram = { ...b, folder: cpu.folder, title: 'RAM' },
    open = vi.fn(),
    navigate = vi.fn()
  const review = dictionaryReview(
    { mode: 'note', id: cpu.id, edit: false },
    cpu,
    [...notes, ram],
    meta,
  )!
  act(() =>
    root.render(
      <>
        <DictionaryBar review={review} meta={meta} openReference={open} />
        <DictionaryReferences review={review} navigate={navigate} />
      </>,
    ),
  )
  act(() => host.querySelectorAll('button').forEach((el) => el.click()))
  expect(open.mock.calls).toEqual([[ram.id], [ram.id]])
  expect(navigate).toHaveBeenCalledWith(source.id, expect.objectContaining({ badgeIndex: 0 }))
})
it.each([360, 767, 768, 1440])('routes successive lookups at %ipx', (width) => {
  for (const entry of [cpu, other]) {
    const target = dictionaryAction(
      'CPU',
      '',
      getDictionarySubject(entry.folder, meta),
      notes,
      meta,
    )!
    expect(
      resolveSplit({ mode: 'note', id: target.id!, edit: false }, source.id, width),
    ).toMatchObject({ mode: width < 768 ? 'tab' : 'note', id: entry.id })
  }
})

it('merges gloss and wiki sources on the main canvas and locates each lecture', () => {
  const open = vi.fn()
  const gloss = { ...a, content: '<mark data-mode="gloss"> Cpu </mark>' + cpu.content }
  const wiki = { ...b, content: '[[cpu|处理器]] [[CPU]]' }
  const rows = [gloss, wiki, cpu]
  act(() => root.render(<Backlinks meta={meta} note={cpu} notes={rows} open={open} />))
  const details = host.querySelector('details')!
  expect(details.open).toBe(false)
  expect(details.querySelector('summary')!.textContent).toContain('被 2 篇笔记引用')
  expect(details.textContent).not.toContain('HIDDEN')
  act(() => {
    details.querySelector('summary')!.click()
    details.querySelectorAll('button').forEach(button => button.click())
  })
  expect(open.mock.calls).toEqual([
    [gloss.id, expect.objectContaining({ badgeIndex: 0 })],
    [wiki.id, expect.objectContaining({ bodyTerm: '处理器' })],
  ])
})
it('keeps ordinary canvas backlinks limited to wiki links', () => {
  const note = { ...cpu, folder: '课' }
  const gloss = { ...a, content: '<mark data-mode="gloss">CPU</mark>' }
  act(() => root.render(<Backlinks meta={meta} note={note} notes={[gloss,note]} open={vi.fn()} />))
  expect(host.querySelector('details')).toBeNull()
})

it.each([false, true])('omits direct dictionary lookup from selection tools, reading=%s', (reading) => {
  act(() => root.render(
    <SplitActions.Provider value={{ dictionary: vi.fn(), note: vi.fn(), picker: vi.fn(), gloss: vi.fn(), block: vi.fn() }}>
      <EditorToolbar
        reading={reading}
        mobile={reading}
        activeHighlightColor={null}
        lastHighlightColor="blue"
        onFormat={vi.fn()}
        onHighlight={vi.fn()}
        onPickImage={vi.fn()}
        onBadge={vi.fn()}
      />
    </SplitActions.Provider>,
  ))
  if (reading) expect(host.querySelector('[aria-label="精读批注"]')).toBeTruthy()
  else {
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="更多格式"]')!.click())
    expect(host.textContent).toContain('清除格式')
  }
  expect(host.querySelector('[aria-label="查/记入词典"]')).toBeNull()
  expect(host.textContent).not.toContain('查/记入词典')
})
