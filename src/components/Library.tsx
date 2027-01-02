import { useVirtualList } from '../lib/useVirtualList'
import {snapshot} from '../lib/snapshots'
import {Archive as VaultIcon} from 'lucide-react'
import { Fragment, useMemo } from 'react'
import {
  getDictionarySubject,
  isDictionaryNote,
  isDictionaryFolder,
  reviewEntries,
  resolveDictionarySubjectColor,
  subjectMarkdown,
} from '../lib/dictionary'
import { SplitActions } from './SplitActions'
import { noteDrag } from './NoteTabs'
import { ThemePicker } from './ThemePicker'
import type { ThemeMode } from '../types/note'
import { useContext, useState, useRef, useEffect, type DragEvent, type ReactNode } from 'react'
import {
  Archive,
  Columns2,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckSquare,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Ellipsis,
  Folder,
  FolderPlus,
  Image,
  LayoutGrid,
  LibraryBig,
  List,
  PanelLeft,
  Pin,
  Plus,
  Search,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import type { Note } from '../types/note'
import { normalizeTags } from '../lib/markdown'
import { formatRelativeTime } from '../lib/utils'
import { buildTree, containsPath, normalizePath, type Branch } from '../lib/worktree'
import {
  archived,
  archivedFolder,
  colors,
  preview,
  sorted,
  toggle,
  type LibraryMeta,
  type FolderColorId,
} from '../lib/libraryMeta'
import { Crumbs } from './NoteTabs'
import { matchesNote } from '../lib/globalSearch'
import '../styles/library.css'

import {EmptyDictionary} from './DictionaryReview'
const sections = ['全部笔记', '置顶', '未分组', '结课归档', '回收站', '词典']
const icons = [LibraryBig, Pin, Folder, Archive, Trash2, BookOpen]
interface Props {
  help?:()=>void
  restore?:()=>void
  cloud?:()=>void
  backup?:()=>void
  theme?: ThemeMode
  switchTheme?: (theme: ThemeMode) => void
  permanentDelete: (targets: Note[]) => Promise<void>
  notes: Note[]
  folders: string[]
  meta: LibraryMeta
  save: (m: LibraryMeta) => void
  initial: string | null
  current?: Note
  open: (id: string) => void
  create: (folder: string, files?: File[]) => void
  forgetFolder: (p: string) => void
  newFolder: (p: string) => void
  rename: (p: string, dest: string) => void
  edit: (items: Note[], patch: (n: Note) => Partial<Note>, done?: () => void) => void
  shareVolume?:(folder:string)=>void
  canShare?:(folder:string)=>boolean
  readVolume?:(folder:string)=>void
  eligible?:(folder:string)=>boolean
  onSearchAll?: (initialQuery?: string) => void
  exportBook: (path: string, items?: Note[], title?: string) => void
}
function Modal({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      className="lib-modal"
      ref={ref}
      onCancel={(e) => { e.preventDefault(); close() }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <button className="btn btn-micro lib-close" onClick={close} aria-label="关闭">
          <X size={17} />
        </button>
        {children}
      </div>
    </dialog>
  )
}

export function useTrashDeletion(permanentDelete: Props['permanentDelete'], onDeleted?: () => void) {
  const [deletion, confirmDeletion] = useState<{ targets: Note[]; empty?: boolean }>()
  const [deleting, setDeleting] = useState(false)
  const [failed, setFailed] = useState(false)
  function dismissDeletion() {
    if (!deleting) {
      confirmDeletion(undefined)
      setFailed(false)
    }
  }
  async function deleteConfirmed() {
    if (!deletion || deleting) return
    setDeleting(true)
    try {
      await permanentDelete(deletion.targets)
      onDeleted?.()
      confirmDeletion(undefined)
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setDeleting(false)
    }
  }
  const deletionDialog = deletion && (
    <Modal close={dismissDeletion}>
      <h3>{deletion.empty ? '清空回收站？' : '彻底删除？'}</h3>
      <div className="lib-delete">
        <p>永久删除这 {deletion.targets.length} 篇笔记（含云端副本），无法恢复。</p>
        {failed && <p role="alert">删除失败，请刷新后重试。</p>}
        <button className="btn btn-secondary" disabled={deleting} onClick={dismissDeletion}>取消</button>
        <button className="btn btn-danger-solid" data-tone="danger" disabled={deleting} onClick={deleteConfirmed}>
          永久删除
        </button>
      </div>
    </Modal>
  )
  return { confirmDeletion, deletionDialog }
}

export function Library({help,restore:restoreSamples,cloud,
  backup,
  theme,
  switchTheme,
  permanentDelete,
  notes,
  folders,
  meta: m,
  save,
  initial,
  current,
  open,
  create,
  forgetFolder,
  newFolder,
  rename,
  edit,
  shareVolume,canShare,readVolume,eligible,onSearchAll,exportBook,
}: Props) {
  const split = useContext(SplitActions)
  const [section, setSection] = useState(
    initial && isDictionaryFolder(initial, m)
      ? 5
      : initial === ''
        ? 2
        : initial && archivedFolder(m, initial)
          ? 3
          : 0,
  )
  const [path, setPath] = useState(initial && !isDictionaryFolder(initial, m) ? initial : '')
  const [query, search] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [multi, setMulti] = useState(false)
  const [ids, select] = useState<string[]>([])
  const [menu, setMenu] = useState('')
  const { confirmDeletion, deletionDialog } = useTrashDeletion(permanentDelete, () => {
    select([])
    setMulti(false)
  })
  const [action, setAction] = useState('')
  const [value, input] = useState('')
  const [drag, start] = useState('')
  const [over, hover] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const trash = section === 4,
    archive = section === 3
  const dict = section === 5
  const [selectedSubject, filterSubject] = useState(
    initial && isDictionaryFolder(initial, m) && initial !== '词典'
      ? getDictionarySubject(initial, m)
      : '',
  )
  const subjectOf = (n: Note) => getDictionarySubject(n.folder, m)
  const { items: entries, stats } = useMemo(
    () =>
      reviewEntries(
        notes.filter((n) => !n.isDeleted && !archived(m, n) && isDictionaryNote(n, m)),
        dict ? notes : [],
        m,
      ),
    [notes, m, dict],
  )
  const subjects = new Map<string, Note[]>()
  for (const n of entries) {
    const s = subjectOf(n)
    if (!subjects.has(s)) subjects.set(s, [])
    subjects.get(s)!.push(n)
  }
  const subject = subjects.has(selectedSubject) ? selectedSubject : ''
  const colorDot = (s: string) => (
    <i
      style={{ background: colors[resolveDictionarySubjectColor(s, m)] || 'var(--border-strong)' }}
    />
  )
  const book=dict&&subject?'词典/'+subject:path
  function download(s: string, list = subjects.get(s)!) {
    const a = document.createElement('a')
    a.download = s + ' · 词典.md'
    a.href = URL.createObjectURL(
      new Blob([subjectMarkdown(s, list)], { type: 'text/markdown;charset=utf-8' }),
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const normal = notes.filter((n) => !n.isDeleted && !archived(m, n) && !isDictionaryNote(n, m))
  const groups = [
    normal,
    normal.filter((n) => n.isPinned),
    normal.filter((n) => !normalizePath(n.folder)),
    notes.filter((n) => !n.isDeleted && archived(m, n)),
    notes.filter((n) => n.isDeleted),
    entries,
  ]
  const root = buildTree(
    normal,
    folders.filter((p) => !archivedFolder(m, p) && !isDictionaryFolder(p, m)),
  ).root
  const filtered = groups[section].filter(
    (n) =>
      (!dict || !subject || subject === subjectOf(n)) &&
      (!path || containsPath(path, normalizePath(n.folder))) &&
      (!query.trim() || matchesNote(n, query)),
  )
  const items = dict ? filtered : sorted(filtered, m.librarySort)
  const sort = dict ? (m.dictionarySort ?? { field: 'name', dir: 'asc' }) : m.librarySort
  const grid = m.libraryView === 'grid'
  const windowed = useVirtualList({
    resetKey: JSON.stringify([section, path, selectedSubject, query, sort.field, sort.dir, m.libraryView]),
    count: dict ? 0 : items.length, grid, estimateSize: grid ? 204 : 56, overscan: grid ? 3 : 6,
  })
  const first = windowed.start * windowed.cols
  const visible = windowed.virtualized ? items.slice(first, windowed.end * windowed.cols) : items
  const checkedIds = new Set(ids)
  const selected = items.filter((n) => checkedIds.has(n.id))
  useEffect(() => {
    if (!drawer) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setDrawer(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [drawer])
  const pinned = m.pinnedFolders.includes(menu)
  function go(i: number, p = '') {
    filterSubject('')
    setSection(i)
    setPath(p)
    search('')
    select([])
    setDrawer(false)
    setMulti(false)
  }
  function close() {
    setAction('')
    setMenu('')
    input('')
  }
  function ask(label: string, v = '') {
    setAction(label)
    input(v)
  }
  function patch(data: Partial<LibraryMeta>) {
    save({ ...m, ...data })
  }
  function move(from: string, parent: string) {
    const dest = normalizePath(parent + '/' + from.split('/').pop())
    if (containsPath(from, parent)) return alert('不能移入自身或子目录')
    if (folders.includes(dest)) return alert('目标目录已存在')
    rename(from, dest)
    go(0)
    close()
  }
  function target(p: string) {
    const invalid = !!drag && containsPath(drag, p)
    return {
      onDragOver: (e: DragEvent) => {
        if (drag) {
          e.preventDefault()
          e.dataTransfer.dropEffect = invalid ? 'none' : 'move'
          hover(p)
        }
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault()
        if (drag && !invalid) move(drag, p)
        hover(null)
        start('')
      },
      'data-drop': drag && over === p ? (invalid ? 'invalid' : 'ok') : undefined,
    }
  }
  function dot(p: string) {
    return <i style={{ background: colors[m.folderColors[p]] || 'var(--border-strong)' }} />
  }
  function tree(node: Branch, depth = 0): ReactNode {
    return [...node.children]
      .sort(
        (a, b) =>
          Number(m.pinnedFolders.includes(b.path)) - Number(m.pinnedFolders.includes(a.path)),
      )
      .map((child) => {
        const p = child.path,
          fold = m.collapsedFolders.includes(p)
        return (
          <div key={p}>
            <div
              className="lib-row"
              style={{ paddingLeft: Math.min(depth, 5) * 14 }}
              aria-current={path === p}
              draggable
              onDragStart={(e) => {
                start(p)
                e.dataTransfer.setData('application/x-inkflow-folder', p)
              }}
              onDragEnd={() => {
                start('')
                hover(null)
              }}
              {...target(p)}
            >
              <button className="btn btn-micro"
                aria-label={(fold ? '展开' : '折叠') + p}
                disabled={!child.children.length}
                onClick={() => patch({ collapsedFolders: toggle(m.collapsedFolders, p) })}
              >
                <ChevronRight
                  size={13}
                  style={{
                    visibility: child.children.length ? 'visible' : 'hidden',
                    transform: fold ? '' : 'rotate(90deg)',
                  }}
                />
              </button>
              <button className="lib-name" title={p} onClick={() => go(0, p)}>
                {dot(p)}
                <span>{child.name}</span>
                {m.pinnedFolders.includes(p) && <Pin size={12} />}
                <small>{child.count}</small>
              </button>
              <button className="btn btn-micro" title={p + ' · 更多'} onClick={() => setMenu(p)}>
                <Ellipsis size={15} />
              </button>
            </div>
            {!fold && tree(child, depth + 1)}
          </div>
        )
      })
  }
  function recycle(list: Note[], folder = '') {
    if (
      !confirm(
        '将' +
          (folder ? '目录「' + folder + '」及子目录中的' : '所选') +
          list.length +
          ' 篇笔记移入回收站？',
      )
    )
      return
    edit(
      list,
      () => ({ isDeleted: true, isPinned: false }),
      () => {
        if (folder) {
          forgetFolder(folder)
          go(0)
        }
      },
    )
    select([])
    close()
  }
  function store(list: Note[]) {
    const next = new Set(m.archivedNoteIds)
    list.forEach((n) => (archive ? next.delete(n.id) : next.add(n.id)))
    const done = () => {
      patch({ archivedNoteIds: [...next] })
      select([])
    }
    const inherited = list.filter((n) => archivedFolder(m, n.folder))
    if (archive && inherited.length) {
      if (confirm(inherited.length + ' 篇笔记继承目录归档。将它们恢复到未分组？原目录仍归档。'))
        edit(inherited, () => ({ folder: '' }), done)
    } else {list.forEach(n=>void snapshot(n,'before-batch'));done()}
  }
  function submit() {
    const v = normalizePath(value)
    if (value.trim() && !v && action !== '打标签') return alert('无效目录路径')
    if (action === '新建子文件夹' && (!containsPath(menu, v) || menu === v))
      return alert('请输入子目录名称')
    if (action === '移动目录') return move(menu, v)
    if (action === '更改学科')
      edit(selected, () => ({ folder: '词典/' + (v.split('/')[0] || '未分类') }))
    else if (action === '移动笔记') edit(selected, () => ({ folder: v }))
    else if (action === '打标签') {
      const tags = normalizeTags(value.split(/[,，\s]+/))
      if (!tags.length) return
      edit(selected, (n) => ({ tags: normalizeTags([...n.tags, ...tags]) }))
    } else if (action === '重命名') {
      if (!v || containsPath(menu, v) || folders.includes(v)) return alert('目录无效或已存在')
      rename(menu, v)
      go(0)
    } else newFolder(v)
    select([])
    close()
  }
  const quick = (mobile = false) =>
    [0, 1, 2, 5, 3, 4].map((i) => {
      const s = sections[i]
      const Icon = icons[i]
      return (
        <button key={s} aria-label={s} aria-current={!path && section === i} onClick={() => go(i)}>
          <Icon size={16} />
          {mobile ? ['全部', '置顶', '未分组', '归档', '回收站', '词典'][i] : s}
          <small>{groups[i].length}</small>
        </button>
      )
    })
  function changeSort(field: string, dir: 'asc' | 'desc') {
    if (dict)
      patch({
        dictionarySort: {
          field: field as NonNullable<LibraryMeta['dictionarySort']>['field'],
          dir,
        },
      })
    else patch({ librarySort: { field: field as LibraryMeta['librarySort']['field'], dir } })
  }
  const restore = (list: Note[]) => {
    edit(list, () => ({ isDeleted: false }))
    select([])
  }
  return (
    <div className="library">
      {drawer && (
        <button className="lib-mask" aria-label="关闭目录" onClick={() => setDrawer(false)} />
      )}
      <aside className={drawer ? 'shown' : ''}>
        <h2>
          <LibraryBig size={22} />
          叶笺 · 文库
        </h2>
        <div className="lib-links">{quick()}</div>
        <div className="lib-tools">
          <strong>目录</strong>
          <button className="btn btn-micro" title="全部展开" onClick={() => patch({ collapsedFolders: [] })}>
            <ChevronsUpDown size={16} />
          </button>
          <button className="btn btn-micro" title="全部折叠" onClick={() => patch({ collapsedFolders: folders })}>
            <ChevronsDownUp size={16} />
          </button>
          <button className="btn btn-micro" title="新建文件夹" onClick={() => ask('新建文件夹')}>
            <FolderPlus size={17} />
          </button>
          {drag && (
            <div className="lib-drop" {...target('')}>
              {over && containsPath(drag, over) ? '不能移入自身或子目录' : '拖到这里升至根目录'}
            </div>
          )}
        </div>
        {tree(root)}
        {m.archivedFolders.length > 0 && (
          <div className="lib-archives">
            <strong>结课归档</strong>
            {m.archivedFolders.map((p) => (
              <div className="lib-row" key={p}>
                <button className="lib-name" onClick={() => go(3, p)}>
                  {dot(p)}
                  <span>{p}</span>
                </button>
                <button className="btn btn-micro"
                  title="取消归档"
                  onClick={() => {
                    patch({ archivedFolders: toggle(m.archivedFolders, p) })
                    go(3)
                  }}
                >
                  <ArchiveRestore size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        <footer className="guide-actions p-3"><button className="btn btn-pill" onClick={help} aria-label="快捷键与上手指南">?</button><button className="btn btn-pill" onClick={cloud}>云同步</button></footer>
      </aside>
      <main ref={windowed.scrollRef} className={multi && selected.length ? 'lib-batching' : ''}>
        <header className={trash ? "lib-trash-header" : undefined}>
          <button className="lib-mobile" onClick={() => setDrawer(true)}>
            <PanelLeft size={16} />
            目录
          </button>
          {path ? (
            <>
              <button className="btn btn-tool" onClick={() => go(0)}>文库</button>
              <Crumbs path={path} go={(p) => go(archivedFolder(m, p) ? 3 : 0, p)} />
            </>
          ) : (
            <h1>{sections[section]}</h1>
          )}
          <div className="lib-space" />
          {switchTheme && <ThemePicker theme={theme ?? 'light'} change={switchTheme} />}
          {book&&canShare?.(book)&&<button className="btn btn-tool" onClick={()=>shareVolume?.(book)}>分享合卷</button>}
          {book&&eligible?.(book)&&<button className="btn btn-tool" onClick={()=>readVolume?.(book)}><BookOpen size={15}/>合卷连读</button>}
          {trash && !query.trim() && groups[4].length > 0 && (
            <button className="btn btn-secondary" data-tone="danger"
              title="清空回收站" aria-label="清空回收站" onClick={() => confirmDeletion({ targets: groups[4], empty: true })}>
              <Trash2 size={15} />清空
            </button>
          )}
          {current && !current.isDeleted && (
            <button className="btn btn-tool" onClick={() => open(current.id)}>
              <Undo2 size={15} />
              返回笔记
            </button>
          )}
          {!trash && (
            <button
              className="btn btn-primary primary"
              onClick={() => create(dict ? '词典/' + (subject || '未分类') : path)}
            >
              <Plus size={16} />
              {dict ? '新建词条' : '新建笔记'}
            </button>
          )}
        </header>
        <div className="lib-quick">{quick(true)}</div>
        {dict && (
          <>
            <div className="dict-subjects">
              {['', ...subjects.keys()].map((s) => (
                <button
                  key={s}
                  aria-pressed={s === subject}
                  onClick={() => {
                    filterSubject(s)
                    select([])
                  }}
                >
                  {s && colorDot(s)}
                  {s || '全部学科'} <small>{subjects.get(s)?.length ?? entries.length}</small>
                </button>
              ))}
            </div>
            {m.dictionaryFolders?.map((p) => (
              <button key={p} onClick={() => setMenu(p)}>
                {p} · 词典库管理 ⋯
              </button>
            ))}
          </>
        )}
        <div className="lib-actions">
          <label>
            <Search size={16} />
            <input
              placeholder="筛选标题、正文、标签或拼音"
              aria-label="筛选当前列表"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                select([])
              }}
            />
            {query && (
              <button
                type="button"
                className="btn btn-micro lib-clear"
                aria-label="清空筛选"
                onClick={() => {
                  search('')
                  select([])
                }}
              >
                <X size={14} />
              </button>
            )}
          </label>
          {onSearchAll && (
            <button
              type="button"
              className="btn btn-tool lib-global-search"
              title="全局搜索与命令 (Ctrl/Cmd+K)"
              aria-label="全局搜索"
              onClick={() => onSearchAll(query.trim() || undefined)}
            >
              <Search size={15} />
              <span>全局搜索</span>
              <kbd className="search-kbd">
                {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
              </kbd>
            </button>
          )}
          <div className="lib-space" />
          <div className="segmented">
            <button
              title="卡片网格"
              aria-pressed={m.libraryView === 'grid'}
              onClick={() => patch({ libraryView: 'grid' })}
            >
              <LayoutGrid size={16} />
            </button>
            <button
              title="紧凑列表"
              aria-pressed={m.libraryView === 'list'}
              onClick={() => patch({ libraryView: 'list' })}
            >
              <List size={17} />
            </button>
          </div>
          <select
            aria-label="排序"
            value={sort.field}
            onChange={(e) => changeSort(e.target.value, sort.dir)}
          >
            <option value="updatedAt">最近修改</option>
            {dict ? (
              <option value="references">被引用次数</option>
            ) : (
              <option value="createdAt">创建时间</option>
            )}
            <option value="name">名称</option>
          </select>
          <button className="btn btn-tool"
            title={sort.dir === 'asc' ? '升序' : '降序'}
            onClick={() => changeSort(sort.field, sort.dir === 'asc' ? 'desc' : 'asc')}
          >
            {sort.dir === 'asc' ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
          </button>
          <button className="btn btn-tool"
            title="多选管理" aria-label={multi ? "完成多选" : "多选管理"}
            onClick={() => {
              setMulti(!multi)
              select([])
            }}
          >
            <CheckSquare size={15} />
            {multi ? '完成' : '多选'}
          </button>
          <input
            hidden
            type="file"
            accept=".md,.markdown"
            multiple
            ref={file}
            onChange={(e) => {
              if (e.target.files?.length)
                create(dict ? '词典/' + (subject || '未分类') : path, Array.from(e.target.files))
              e.target.value = ''
            }}
          />
          <button className="btn btn-tool" title="备份与导入" aria-label="备份与导入" onClick={backup}><VaultIcon size={16}/>备份</button>
          <button className="btn btn-tool" title="导入 .md" onClick={() => file.current?.click()}>
            <Upload size={16} />
            导入
          </button>
          <button className="btn btn-tool"
            title="导出当前目录"
            disabled={!items.length}
            onClick={() =>
              dict
                ? download(subject || '全部学科', items)
                : exportBook(path, items, path || sections[section])
            }
          >
            <Download size={16} />
            导出
          </button>
        </div>
        {multi && (
          <div className="lib-count">
            已选 {selected.length} 篇
            <button
              title={selected.length === items.length ? "取消全选" : "全选当前"}
              onClick={() => select(selected.length === items.length ? [] : items.map((n) => n.id))}
            >
              {selected.length === items.length ? '取消全选' : '全选'}
            </button>
          </div>
        )}
        <div ref={windowed.listRef}
          style={windowed.virtualized ? { paddingTop: windowed.paddingTop, paddingBottom: windowed.paddingBottom } : undefined}
          className={'lib-files ' + m.libraryView + (dict ? ' dict-files' : '')}>
          {visible.map((n, index) => {
            const s = subjectOf(n)
            const { excerpt, images, gloss } = preview(n)
            const checked = checkedIds.has(n.id)
            return (
              <Fragment key={n.id}>
                {dict && (!index || s !== subjectOf(items[index - 1])) && (
                  <div className="dict-group">
                    {colorDot(s)}
                    <strong>{s}</strong>
                    <small>{subjects.get(s)?.length} 词</small>
                    <button className="btn btn-secondary" onClick={() => download(s)}>导出 .md ↓</button>
                  </div>
                )}
                <article
                  ref={windowed.measure}
                  data-virtual-index={windowed.virtualized ? first + index : undefined}
                  key={n.id}
                  aria-current={checked}
                  draggable={!multi && !trash}
                  onDragStart={(e) => e.dataTransfer.setData(noteDrag, n.id)}
                >
                  <button
                    className="lib-card"
                    aria-pressed={multi ? checked : undefined}
                    onClick={() =>
                      multi ? select(toggle(ids, n.id)) : trash ? restore([n]) : open(n.id)
                    }
                  >
                    {multi && (
                      <input
                        type="checkbox"
                        checked={checked}
                        readOnly
                        tabIndex={-1}
                        aria-hidden="true"
                      />
                    )}
                    <b>
                      {n.isPinned && <Pin size={13} />}
                      {n.title || '无标题笔记'}
                    </b>
                    <p>{excerpt || '暂无正文'}</p>
                    <div className="lib-tags">
                      {dict && <span>被 {stats.get(n.id)?.references.length} 篇引用</span>}
                      {n.tags.slice(0, 3).map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                      {n.tags.length > 3 && '+' + (n.tags.length - 3)}
                    </div>
                    <footer>
                      {dict ? colorDot(s) : dot(n.folder)}
                      <span title={n.folder}>
                        {dict ? s : n.folder.split('/').pop() || '未分组'}
                      </span>
                      {gloss > 0 && (
                        <>
                          <BookOpen size={13} />
                          {gloss}
                        </>
                      )}
                      {images > 0 && (
                        <>
                          <Image size={13} />
                          {images}
                        </>
                      )}
                      <time>{formatRelativeTime(n.updatedAt)}</time>
                    </footer>
                  </button>
                  {!multi && (
                    <div className="lib-short" data-trash={trash || undefined}>
                      {trash ? (
                        <>
                          <button className="btn btn-tool btn-compact" onClick={() => restore([n])}>恢复</button>
                          <button className="btn btn-micro" data-tone="danger" title="彻底删除" aria-label="彻底删除"
                            onClick={() => confirmDeletion({ targets: [n] })}>
                            <Trash2 size={14} />
                          </button>
                        </>
                      ) : (
                        <>
                          {split && (
                            <button className="btn btn-micro" title="在右侧分栏打开" onClick={() => split.note(n.id)}>
                              <Columns2 size={14} />
                            </button>
                          )}
                          <button className="btn btn-micro"
                            title={n.isPinned ? '取消置顶' : '置顶'}
                            onClick={() => edit([n], (v) => ({ isPinned: !v.isPinned }))}
                          >
                            <Pin size={14} />
                          </button>
                          <button className="btn btn-micro" title={archive ? '恢复' : '归档'} onClick={() => store([n])}>
                            {archive ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                          </button>
                          <button className="btn btn-micro" data-tone="danger" title="移入回收站" onClick={() => recycle([n])}>
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              </Fragment>
            )
          })}
        </div>
        {!items.length && (
          <div className="lib-empty">
            {dict && !entries.length && !query.trim() ? (
              <EmptyDictionary restore={restoreSamples} />
            ) : trash ? (
              '回收站为空'
            ) : query.trim() ? (
              '没有匹配的笔记'
            ) : (
              <>
                <p>这里还没有笔记</p>
                <div className="lib-empty-actions">
                  <button className="btn btn-primary" onClick={() => create(path)}>新建笔记</button>
                  <button className="btn btn-secondary" onClick={restoreSamples}>恢复互动示例</button>
                </div>
              </>
            )}
          </div>
        )}
        {multi && selected.length > 0 && (
          <div className="lib-batch">
            <strong>已选 {selected.length}</strong>
            {trash ? (
              <>
                <button className="btn btn-secondary" title="恢复所选笔记" aria-label="恢复所选笔记" onClick={() => restore(selected)}>恢复</button>
                <button className="btn btn-secondary" data-tone="danger" title="彻底删除" aria-label="彻底删除" onClick={() => confirmDeletion({ targets: selected })}>
                  <Trash2 size={15} />删除
                </button>
              </>
            ) : (
              <>
                {dict && <button className="btn btn-secondary" title="更改学科" aria-label="更改学科" onClick={() => ask('更改学科')}>改学科</button>}
                <button className="btn btn-secondary" onClick={() => ask('移动笔记')}>
                  <Folder size={16} />
                  移动
                </button>
                <button className="btn btn-secondary" title="打标签" aria-label="打标签" onClick={() => ask('打标签')}>标签</button>
                <button className="btn btn-secondary" title={archive ? '恢复所选笔记' : '归档所选笔记'} onClick={() => store(selected)}>
                  <Archive size={16} />
                  {archive ? '恢复' : '归档'}
                </button>
                <button className="btn btn-secondary" data-tone="danger" title="移入回收站" aria-label="移入回收站" onClick={() => recycle(selected)}>
                  <Trash2 size={16} />
                  删除
                </button>
              </>
            )}
          </div>
        )}
      </main>
      {deletionDialog}
      {action ? (
        <Modal close={close}>
          <h3>{action}</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <input
              autoFocus
              list="lib-options"
              value={value}
              onChange={(e) => input(e.target.value)}
              placeholder={
                action === '更改学科'
                  ? '选择或输入学科，留空归入未分类'
                  : action === '打标签'
                    ? '选择或输入标签，空格分隔'
                    : action === '移动笔记'
                      ? '留空移至未分组'
                      : action === '移动目录'
                        ? '留空移至根目录'
                        : '输入目录路径'
              }
            />
            <datalist id="lib-options">
              {(action === '更改学科'
                ? [...subjects.keys()]
                : action === '打标签'
                  ? [...new Set(notes.flatMap((n) => n.tags))]
                  : folders
              ).map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            {action.startsWith('移动') && (
              <button type="button" onClick={() => input('')}>
                {action === '移动笔记' ? '未分组' : '根目录'}
              </button>
            )}
            <button className="btn btn-primary primary">确认</button>
          </form>
        </Modal>
      ) : (
        menu && (
          <Modal close={close}>
            <h3>{menu}</h3>
            {eligible?.(menu)&&<button onClick={()=>readVolume?.(menu)}>合卷连读</button>}
            <button onClick={() => ask('新建子文件夹', menu + '/')}>新建子文件夹</button>
            <div className="lib-colors">
              {(Object.keys(colors) as FolderColorId[]).map((c) => (
                <button
                  key={c}
                  title={'设置颜色圆点 ' + c}
                  aria-pressed={m.folderColors[menu] === c}
                  onClick={() => patch({ folderColors: { ...m.folderColors, [menu]: c } })}
                >
                  <i style={{ background: colors[c] }} />
                </button>
              ))}
              <button
                title="清除颜色"
                onClick={() => {
                  const next = { ...m.folderColors }
                  delete next[menu]
                  patch({ folderColors: next })
                }}
              >
                <X size={14} />
              </button>
            </div>
            <button
              onClick={() => {
                patch({ pinnedFolders: toggle(m.pinnedFolders, menu) })
                close()
              }}
            >
              {pinned ? '取消置顶' : '置顶'}
            </button>
            <button
              onClick={() => {
                patch({ dictionaryFolders: toggle(m.dictionaryFolders ?? [], menu) })
                close()
                go(dict ? 0 : 5)
              }}
            >
              {m.dictionaryFolders?.includes(menu) ? '取消词典库' : '标记为词典库'}
            </button>
            <button onClick={() => ask('重命名', menu)}>重命名</button>
            <button onClick={() => ask('移动目录')}>移动到目录…</button>
            <button
              onClick={() => {
                patch({ archivedFolders: toggle(m.archivedFolders, menu) })
                go(0)
                close()
              }}
            >
              归档
            </button>
            <button
              onClick={() => {
                exportBook(menu)
                close()
              }}
            >
              整目录导出 .md
            </button>
            <button className="btn btn-tool" data-tone="danger"
              onClick={() =>
                recycle(
                  notes.filter((n) => !n.isDeleted && containsPath(menu, normalizePath(n.folder))),
                  menu,
                )
              }
            >
              移入回收站
            </button>
          </Modal>
        )
      )}
    </div>
  )
}
