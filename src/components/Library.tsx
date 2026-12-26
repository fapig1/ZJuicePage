import { SplitActions } from './SplitActions'
import { noteDrag } from './NoteTabs'
import { THEME_SWATCHES } from './Sidebar'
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
import '../styles/library.css'

const sections = ['全部笔记', '置顶', '未分组', '结课归档', '回收站']
const icons = [LibraryBig, Pin, Folder, Archive, Trash2]
interface Props {
  theme?: ThemeMode
  switchTheme?: (theme: ThemeMode) => void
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
  exportBook: (p: string, items?: Note[]) => void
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
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <button className="lib-close" onClick={close} aria-label="关闭">
          <X size={17} />
        </button>
        {children}
      </div>
    </dialog>
  )
}
export function Library({
  theme,
  switchTheme,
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
  exportBook,
}: Props) {
  const split = useContext(SplitActions)
  const [section, setSection] = useState(
    initial === '' ? 2 : initial && archivedFolder(m, initial) ? 3 : 0,
  )
  const [path, setPath] = useState(initial || '')
  const [query, search] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [multi, setMulti] = useState(false)
  const [ids, select] = useState<string[]>([])
  const [menu, setMenu] = useState('')
  const [action, setAction] = useState('')
  const [value, input] = useState('')
  const [drag, start] = useState('')
  const [over, hover] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const trash = section === 4,
    archive = section === 3
  const normal = notes.filter((n) => !n.isDeleted && !archived(m, n))
  const groups = [
    normal,
    normal.filter((n) => n.isPinned),
    normal.filter((n) => !normalizePath(n.folder)),
    notes.filter((n) => !n.isDeleted && archived(m, n)),
    notes.filter((n) => n.isDeleted),
  ]
  const root = buildTree(
    normal,
    folders.filter((p) => !archivedFolder(m, p)),
  ).root
  const items = sorted(
    groups[section].filter(
      (n) =>
        (!path || containsPath(path, normalizePath(n.folder))) &&
        (!query.trim() ||
          [n.title, ...n.tags, preview(n).excerpt]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase())),
    ),
    m.librarySort,
  )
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
              <button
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
              <button title={p + ' · 更多'} onClick={() => setMenu(p)}>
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
    } else done()
  }
  function submit() {
    const v = normalizePath(value)
    if (value.trim() && !v && action !== '打标签') return alert('无效目录路径')
    if (action === '新建子文件夹' && (!containsPath(menu, v) || menu === v))
      return alert('请输入子目录名称')
    if (action === '移动目录') return move(menu, v)
    if (action === '移动笔记') edit(selected, () => ({ folder: v }))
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
    sections.map((s, i) => {
      const Icon = icons[i]
      return (
        <button key={s} aria-current={!path && section === i} onClick={() => go(i)}>
          <Icon size={16} />
          {mobile ? ['全部', '置顶', '未分组', '归档', '回收站'][i] : s}
          <small>{groups[i].length}</small>
        </button>
      )
    })
  const sort = m.librarySort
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
          <button title="全部展开" onClick={() => patch({ collapsedFolders: [] })}>
            <ChevronsUpDown size={16} />
          </button>
          <button title="全部折叠" onClick={() => patch({ collapsedFolders: folders })}>
            <ChevronsDownUp size={16} />
          </button>
          <button title="新建文件夹" onClick={() => ask('新建文件夹')}>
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
                <button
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
        {switchTheme && (
          <div className="lib-themes">
            {THEME_SWATCHES.map((sw) => (
              <button
                title={sw.label + '主题'}
                key={sw.id}
                aria-pressed={theme === sw.id}
                onClick={() => switchTheme(sw.id)}
              >
                <i
                  style={{
                    background: 'linear-gradient(135deg,' + sw.bg + ' 55%,' + sw.accent + ' 55%)',
                  }}
                />
              </button>
            ))}
          </div>
        )}
      </aside>
      <main className={multi && selected.length ? 'lib-batching' : ''}>
        <header>
          <button className="lib-mobile" onClick={() => setDrawer(true)}>
            <PanelLeft size={16} />
            目录
          </button>
          {path ? (
            <>
              <button onClick={() => go(0)}>文库</button>
              <Crumbs path={path} go={(p) => go(archivedFolder(m, p) ? 3 : 0, p)} />
            </>
          ) : (
            <h1>{sections[section]}</h1>
          )}
          <div className="lib-space" />
          {current && !current.isDeleted && (
            <button onClick={() => open(current.id)}>
              <Undo2 size={15} />
              返回笔记
            </button>
          )}
          <button className="primary" onClick={() => create(path)}>
            <Plus size={16} />
            新建笔记
          </button>
        </header>
        <div className="lib-quick">{quick(true)}</div>
        <div className="lib-actions">
          <label>
            <Search size={16} />
            <input
              placeholder="筛选标题、摘要或标签"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                select([])
              }}
            />
          </label>
          <div className="lib-space" />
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
          <select
            aria-label="排序"
            value={sort.field}
            onChange={(e) =>
              patch({ librarySort: { ...sort, field: e.target.value as typeof sort.field } })
            }
          >
            <option value="updatedAt">最近修改</option>
            <option value="createdAt">创建时间</option>
            <option value="name">名称</option>
          </select>
          <button
            title={sort.dir === 'asc' ? '升序' : '降序'}
            onClick={() =>
              patch({ librarySort: { ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' } })
            }
          >
            {sort.dir === 'asc' ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
          </button>
          <button
            onClick={() => {
              setMulti(!multi)
              select([])
            }}
          >
            <CheckSquare size={15} />
            {multi ? '退出多选' : '批量管理'}
          </button>
          <input
            hidden
            type="file"
            accept=".md,.markdown"
            multiple
            ref={file}
            onChange={(e) => {
              if (e.target.files?.length) create(path, Array.from(e.target.files))
              e.target.value = ''
            }}
          />
          <button title="导入 .md" onClick={() => file.current?.click()}>
            <Upload size={16} />
            导入
          </button>
          <button
            title="导出当前目录"
            disabled={!items.length}
            onClick={() => exportBook(path || sections[section], items)}
          >
            <Download size={16} />
            导出
          </button>
        </div>
        {multi && (
          <div className="lib-count">
            已选 {selected.length} 篇
            <button
              onClick={() => select(selected.length === items.length ? [] : items.map((n) => n.id))}
            >
              {selected.length === items.length ? '取消全选' : '全选当前'}
            </button>
          </div>
        )}
        <div className={'lib-files ' + m.libraryView}>
          {items.map((n) => {
            const { excerpt, images, gloss } = preview(n)
            const checked = checkedIds.has(n.id)
            return (
              <article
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
                    {n.tags.slice(0, 3).map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                    {n.tags.length > 3 && '+' + (n.tags.length - 3)}
                  </div>
                  <footer>
                    {dot(n.folder)}
                    <span title={n.folder}>{n.folder.split('/').pop() || '未分组'}</span>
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
                  <div className="lib-short">
                    {trash ? (
                      <button onClick={() => restore([n])}>恢复</button>
                    ) : (
                      <>
                        {split && (
                          <button title="在右侧分栏打开" onClick={() => split.note(n.id)}>
                            <Columns2 size={14} />
                          </button>
                        )}
                        <button
                          title={n.isPinned ? '取消置顶' : '置顶'}
                          onClick={() => edit([n], (v) => ({ isPinned: !v.isPinned }))}
                        >
                          <Pin size={14} />
                        </button>
                        <button title={archive ? '恢复' : '归档'} onClick={() => store([n])}>
                          {archive ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                        </button>
                        <button title="移入回收站" onClick={() => recycle([n])}>
                          <Trash2 size={14} />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
        {!items.length && <div className="lib-empty">这里还没有匹配的笔记</div>}
        {multi && selected.length > 0 && (
          <div className="lib-batch">
            <strong>已选 {selected.length}</strong>
            {trash ? (
              <button onClick={() => restore(selected)}>批量恢复</button>
            ) : (
              <>
                <button onClick={() => ask('移动笔记')}>
                  <Folder size={16} />
                  移动
                </button>
                <button onClick={() => ask('打标签')}>打标签</button>
                <button onClick={() => store(selected)}>
                  <Archive size={16} />
                  {archive ? '批量恢复' : '批量归档'}
                </button>
                <button onClick={() => recycle(selected)}>
                  <Trash2 size={16} />
                  移入回收站
                </button>
              </>
            )}
          </div>
        )}
      </main>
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
                action === '打标签'
                  ? '选择或输入标签，空格分隔'
                  : action === '移动笔记'
                    ? '留空移至未分组'
                    : action === '移动目录'
                      ? '留空移至根目录'
                      : '输入目录路径'
              }
            />
            <datalist id="lib-options">
              {(action === '打标签' ? [...new Set(notes.flatMap((n) => n.tags))] : folders).map(
                (v) => (
                  <option key={v} value={v} />
                ),
              )}
            </datalist>
            {action.startsWith('移动') && (
              <button type="button" onClick={() => input('')}>
                {action === '移动笔记' ? '未分组' : '根目录'}
              </button>
            )}
            <button className="primary">确认</button>
          </form>
        </Modal>
      ) : (
        menu && (
          <Modal close={close}>
            <h3>{menu}</h3>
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
            <button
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
