import { badgeEditor } from './badgeEditorHelper'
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
  dictionaryAction, extractDictionaryLead, appendDictionaryNote,
} from '../lib/dictionary'
import { searchNotes } from '../lib/globalSearch'
import { BadgeEditorModal } from '../components/BadgeEditorModal'
import { encodeLocalSharePayload, decodeLocalSharePayload } from '../lib/share'
import { hydrateDictionaryGlosses, markdownFile } from '../lib/export'
import { collectBadges, staticBadges } from '../lib/badges'
import { resolveSplit, promote, extractEntry } from '../lib/split'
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
      <Library permanentDelete={vi.fn()}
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
          onExpand={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onToggleReveal={vi.fn()}
          badge={{ mode: 'gloss', shape: 'dot', body: '速记' }}
        />
      </SplitActions.Provider>,
    ),
  )
  const button = host.querySelector<HTMLButtonElement>('.dict-link')!
  expect(button.textContent).toContain(exists ? '词典详情' : '建入词典')
  const header = button.parentElement!
  expect(header.firstElementChild?.textContent).toBe(word)
  expect(button.matches('.btn.btn-compact:not(.btn-micro)')).toBe(true)
  expect([...header.querySelectorAll('button.btn.btn-micro')].map(b => b.getAttribute('aria-label')))
    .toEqual(['右侧分栏展开', '编辑', '删除'])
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
    expect(host.querySelector('.ink-more')?.textContent).toContain('行内代码')
  }
  expect(host.querySelector('[aria-label="查/记入词典"]')).toBeNull()
  expect(host.textContent).not.toContain('查/记入词典')
})

const live = '<mark data-shape="dot" data-mode="gloss" data-id="g" data-body="">CPU</mark>'
const actions = {
  picker: vi.fn(), gloss: vi.fn(), note: vi.fn(), block: vi.fn(),
  definition: () => ({ id:cpu.id, title:'CPU', subject:'课', color:'blue', lead:extractDictionaryLead(cpu.content) }),
}
it('skips metadata, repeated titles and later blocks while retaining inline Markdown', () => {
  expect(extractDictionaryLead('\n# CPU\r\n\r\n<!--foliotip-figure:x-->\n<!--foliotip-empty:v1-->\n**处理器** ' + '\x60code\x60 $x$\n\n第二段', 'CPU')).toBe('**处理器** \x60code\x60 $x$')
  expect(extractDictionaryLead('# 另一标题\n\n内容','CPU')).toBe('# 另一标题')
  expect(extractDictionaryLead(' \n<!--foliotip-empty:v1-->')).toBe('')
})
it('clips before an inline formula and closes truncated fences', () => {
  expect(extractDictionaryLead('字'.repeat(217)+'$x^2$')).toBe('字'.repeat(217)+'…')
  expect(extractDictionaryLead('~~~js\n'+'x'.repeat(350)+'\n~~~')).toMatch(/…\n~~~$/)
})
it('hydrates only live glosses using the source subject without exposing answers', () => {
  const original = live + '\n\n' + source.content + '\n\n\x60'+live+'\x60'
  const snapshot = hydrateDictionaryGlosses(original,a.folder,[{...other,content:'other'},cpu],meta)
  expect(collectBadges(snapshot).map(m=>m.badge.body)).toEqual(['处理器〔答案已折叠〕','速记'])
  expect(staticBadges(snapshot)).not.toContain('HIDDEN')
  expect(snapshot.endsWith('\x60'+live+'\x60')).toBe(true)
  expect(collectBadges(original)[0].badge.body).toBe('')
  expect(extractDictionaryLead('~~~\n'+cpu.content+'\n~~~')).not.toContain('HIDDEN')
})
it('migrates a definition and refreshes both open cards when the entry changes', () => {
  const original={...a,content:live.replace('body=""','body="original"')}
  const badge=collectBadges(original.content)[0].badge
  const part=promote(original,{id:a.id,index:0,mode:'gloss',word:'CPU',badge})
  const result=extractEntry(original,part,'CPU',false)
  expect(result).toEqual({content:live,entry:'original'})
  const render=(lead:string)=>act(()=>root.render(
    <SplitActions.Provider value={{...actions,definition:()=>({...actions.definition(),lead})}}>
      {[result.content,live].map((s,i)=><BadgePopover key={i} external word="CPU" badge={collectBadges(s)[0].badge} onToggleReveal={vi.fn()}/>)}
    </SplitActions.Provider>))
  render(result.entry)
  expect(host.textContent).toContain('original')
  render('最新定义')
  expect(host.textContent?.match(/最新定义/g)).toHaveLength(2)
  expect(host.textContent).not.toContain('original')
})
it('saves an empty matched gloss and counts its backlink', () => {
  const save=vi.fn()
  act(()=>root.render(<SplitActions.Provider value={actions}><BadgeEditorModal attached word="CPU" onSave={save} onClose={vi.fn()}/></SplitActions.Provider>))
  expect(host.textContent).toContain('已匹配词典《CPU》')
  expect(host.querySelector('.badge-editor')?.getAttribute('data-placeholder')).toContain('留空跟随词典')
  act(() => { badgeEditor(host).commands.setContent('<p>   </p><p></p>') })
  expect(host.textContent).not.toContain('HIDDEN')
  act(()=>host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  expect(save.mock.calls[0][0]).toMatchObject({mode:'gloss',body:''})
  expect(findDictionaryReferences(cpu,[{...b,content:live}],meta).total).toBe(1)
})
it('blocks an unmatched empty definition', () => {
  act(()=>root.render(<BadgeEditorModal attached word="RAM" onSave={vi.fn()} onClose={vi.fn()}/>))
  expect(host.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true)
})
it('restores live mode from an existing local copy', () => {
  act(()=>root.render(<SplitActions.Provider value={actions}><BadgeEditorModal attached word="CPU" initial={{mode:'gloss',shape:'dot',body:'旧'}} onSave={vi.fn()} onClose={vi.fn()}/></SplitActions.Provider>))
  act(()=>host.querySelector<HTMLButtonElement>('.dict-link')!.click())
  expect(host.querySelector('.badge-editor .tiptap')!.textContent).toBe('')
})
it('appends a local gloss after the intact code, image and long body', () => {
  const original='长文'.repeat(400)+'\n\n~~~js\nfoo()\n~~~\n\n![图](local-img://a)'
  let content=original
  const append=(id:string,body:string)=>{expect(id).toBe(cpu.id);content=appendDictionaryNote(content,body)}
  act(()=>root.render(<SplitActions.Provider value={{...actions,append}}><BadgePopover external word="CPU" badge={{mode:'gloss',shape:'dot',body:'语境'}} onToggleReveal={vi.fn()}/></SplitActions.Provider>))
  act(()=>host.querySelector<HTMLButtonElement>('.dict-link')!.click())
  expect(content).toBe(original+'\n\n语境')
})
it('explains a missing dictionary entry', () => {
  act(()=>root.render(<BadgePopover external word="CPU" badge={collectBadges(live)[0].badge} onToggleReveal={vi.fn()}/>))
  expect(host.textContent).toContain('对应词条暂未创建或已移入回收站')
})

it('hydrates a nested highlight without leaving a mismatched delimiter', () => {
  const snapshot=hydrateDictionaryGlosses('=='+live+'==',a.folder,notes,meta)
  expect(collectBadges(snapshot)).toHaveLength(1)
  expect(snapshot).toMatch(/CPU<\/mark>$/)
  expect(snapshot).not.toContain('==')
})
it('uses readable snapshot placeholders for deleted and blank entries', () => {
  for (const entry of [{...cpu,isDeleted:true}, {...cpu,content:''}]) {
    expect(collectBadges(hydrateDictionaryGlosses(live,a.folder,[entry],meta))[0].badge.body).toBeTruthy()
  }
})

it('keeps the sanitized definition through local sharing and offline Markdown export', async () => {
  const snapshot = {...a,content:hydrateDictionaryGlosses(live,a.folder,notes,meta)}
  const {encoded} = await encodeLocalSharePayload(snapshot)
  const shared = await decodeLocalSharePayload(encoded)
  expect(collectBadges(shared.content)[0].badge.body).toBe('处理器〔答案已折叠〕')
  const {finalMd} = await markdownFile(snapshot,null,false)
  expect(finalMd).toContain('处理器〔答案已折叠〕')
  expect(finalMd).not.toContain('HIDDEN')
})
