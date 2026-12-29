import {noteDrag} from './NoteTabs'
import { publicMarkdown } from '../lib/wikilinks'
import { Actions, Worktree, type TreeActions } from './Worktree'
import {
  AlertTriangle,
  List,
  ListTree,
  Download,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  FileText,
  Folder,
  FolderOpen,
  Hash,
  Loader2,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useVirtualList } from '../lib/useVirtualList'
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { defaultSort, readListSort, saveListSort, sortList, type ListSort } from '../lib/sidebarSort'
import { extractExcerpt } from '../lib/markdown'
import { formatRelativeTime } from '../lib/utils'
import type {
  Note,
  SidebarFilter,
  SyncStatusSummary,
  ThemeMode,
  TypographySettings,
} from '../types/note'
import { TypographyPopover } from './TypographyPopover'

// Notes are immutable snapshots. Avoid rescanning large manuscripts on each UI update.
const excerpts = new WeakMap<Note, string>()
function noteExcerpt(note: Note) {
  const cached = excerpts.get(note)
  if (cached !== undefined) return cached
  const text = extractExcerpt(publicMarkdown(note.content), 90)
  excerpts.set(note, text)
  return text
}

interface SidebarProps extends TreeActions {
  onSearchAll?: () => void
  tree?: boolean
  changeView?: (tree: boolean) => void
  isOpen: boolean
  width: number
  notes: Note[]
  allActiveNotesCount: number
  ungroupedCount: number
  folderCounts: Record<string, number>
  selectedFolder: string | null
  activeNoteId: string | null
  searchQuery: string
  filter: SidebarFilter
  selectedTag: string | null
  allTags: string[]
  theme: ThemeMode
  typography: TypographySettings
  syncSummary: SyncStatusSummary
  onCloseMobile: () => void
  onCollapseDesktop: () => void
  onImport?: (files:File[])=>void
  onCreateNote: () => void
  onSelectNote: (id: string) => void
  onChangeSearch: (q: string) => void
  onChangeFilter: (f: SidebarFilter) => void
  onSelectFolder: (folder: string | null) => void
  onSelectTag: (tag: string | null) => void
  onEmptyTrash: () => void
  onChangeTheme: (theme: ThemeMode) => void
  onChangeTypography: (next: TypographySettings) => void
  onOpenSyncModal: () => void
}

export const THEME_SWATCHES: Array<{
  id: ThemeMode
  label: string
  bg: string
  accent: string
}> = [
  { id: 'light', label: '纸白', bg: '#faf9f5', accent: '#c4503b' },
  { id: 'clean', label: '纯白', bg: '#ffffff', accent: '#2563eb' },
  { id: 'nord', label: '北极蓝', bg: '#2e3440', accent: '#88c0d0' },
  { id: 'dark', label: '墨炭', bg: '#181715', accent: '#da702c' },
]

const desktopQuery = typeof window !== 'undefined' && window.matchMedia?.('(min-width: 768px)')
function observeDesktop(change: () => void) {
  if (!desktopQuery) return () => {}
  desktopQuery.addEventListener?.('change', change)
  return () => desktopQuery.removeEventListener?.('change', change)
}

export function Sidebar(props: SidebarProps) {
  const {
    isOpen,
    width,
    notes,
    allActiveNotesCount,
    ungroupedCount,
    folderCounts,
    folders,
    selectedFolder,
    activeNoteId,
    searchQuery,
    filter,
    selectedTag,
    allTags,
    theme,
    typography,
    syncSummary,
    onCloseMobile,
    onCollapseDesktop,
    onImport,onCreateNote,
    onSelectNote,
    onChangeSearch,
    onChangeFilter,
    onSelectFolder,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onSelectTag,
    onEmptyTrash,
    onChangeTheme,
    onChangeTypography,
    onOpenSyncModal,
  } = props
  const tree = props.tree && filter !== 'trash'
  const [sort, setSort] = useState(readListSort)
  const ordered = useMemo(() => tree ? notes : sortList(notes, sort, filter === 'trash'),
    [tree, notes, sort, filter])
  const desktop = useSyncExternalStore(observeDesktop, () => !desktopQuery || desktopQuery.matches, () => true)
  const mobile = !desktop
  const windowed = useVirtualList({
    count: tree || !isOpen ? 0 : ordered.length,
    resetKey: JSON.stringify([tree, filter, selectedFolder, selectedTag, searchQuery, sort.by, sort.dir]),
    estimateSize: 94, gap: 6, inset: 8, layoutKey: mobile,
  })
  const { scrollToIndex, virtualized } = windowed
  useLayoutEffect(() => {
    if (!isOpen || tree || !activeNoteId) return
    const index = ordered.findIndex(n => n.id === activeNoteId)
    if (virtualized) {
      const frame = requestAnimationFrame(() => scrollToIndex(index))
      return () => cancelAnimationFrame(frame)
    }
    if (index >= 0) windowed.scrollRef.current?.children[index]?.scrollIntoView?.({ block: 'nearest' })
    // Only navigation should move the viewport, never an edit or a manual sort.
  }, [activeNoteId, isOpen, mobile, tree, scrollToIndex])
  function changeSort(next: ListSort) {
    setSort(next)
    saveListSort(next)
  }
  const direction = sort.dir === 'asc' ? '切换为降序' : '切换为升序'
  const [foldersExpanded, setFoldersExpanded] = useState(true)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderInput, setNewFolderInput] = useState('')
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null)
  const [renameInput, setRenameInput] = useState('')

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const name = newFolderInput.trim()
    if (name) {
      onCreateFolder(name)
    }
    setNewFolderInput('')
    setCreatingFolder(false)
  }

  const handleRenameSubmit = (e: React.FormEvent, oldName: string) => {
    e.preventDefault()
    const next = renameInput.trim()
    if (next && next !== oldName) {
      onRenameFolder(oldName, next)
    }
    setRenamingFolder(null)
    setRenameInput('')
  }

  const renderSyncBadge = () => {
    if (syncSummary.mode === 'local') {
      return (
        <>
          <CloudOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <span>本地模式 · 配置云同步</span>
        </>
      )
    }
    if ((syncSummary.state === 'syncing' || syncSummary.state === 'retrying')) {
      return (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
          <span>{syncSummary.state === 'retrying' ? '网络波动，重试中…' : '正在同步云端…'}</span>
        </>
      )
    }
    if (syncSummary.state === 'offline') {
      return (
        <>
          <CloudOff className="w-3.5 h-3.5 text-amber-500" />
          <span>
            离线{syncSummary.pendingCount > 0 ? ` · ${syncSummary.pendingCount} 条待同步` : ''}
          </span>
        </>
      )
    }
    if (syncSummary.state === 'expired') {
      return (
        <>
          <CloudOff className="w-3.5 h-3.5 text-amber-500" />
          <span>登录已过期 · 点此重登</span>
        </>
      )
    }
    if (syncSummary.state === 'error') {
      return (
        <>
          <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
          <span title={syncSummary.errorMessage || undefined} className="truncate text-rose-600 dark:text-rose-400">
            {syncSummary.errorMessage?.startsWith('网络暂不可达') ? '网络暂不可达' : '同步异常 · 点击查看'}
          </span>
        </>
      )
    }
    return (
      <>
        <Cloud className="w-3.5 h-3.5 text-emerald-500" />
        <span className="truncate">
          {syncSummary.pendingCount > 0
            ? `${syncSummary.pendingCount} 条待同步`
            : syncSummary.userEmail || '云端已同步'}
        </span>
      </>
    )
  }

  const wrapNotes = (rows: React.ReactNode) => virtualized ? (
    <div className="space-y-1.5" style={{ paddingTop: windowed.paddingTop, paddingBottom: windowed.paddingBottom }}>
      {rows}
    </div>
  ) : rows

  const renderSidebarBody = (customWidth?: number) => (
    <aside
      onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
      onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();onImport?.(Array.from(e.dataTransfer.files).filter(f=>/\.(md|markdown)$/i.test(f.name)))}}}
      style={customWidth ? { width: `${customWidth}px` } : undefined}
      className="w-[82vw] max-w-[300px] md:w-full h-full flex flex-col bg-[var(--bg-sidebar)] select-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:pt-0 md:pb-0"
    >
      {/* Header */}
      <div className="h-12 px-2.5 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
        <div className="flex items-center min-w-0 gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent)] shadow-xs" />
          <span className="truncate font-semibold text-sm tracking-tight text-[var(--text-primary)]">
            FolioTip · 叶笺
          </span>
        </div>

        <div className="flex items-center gap-1">
          <label title="导入 .md" className="import-md">↥<input hidden type="file" multiple accept=".md,.markdown" aria-label="导入 .md" onChange={e=>{onImport?.(Array.from(e.target.files??[]).filter(f=>/\.(md|markdown)$/i.test(f.name)));e.target.value=''}}/></label>
          <button
            type="button"
            onClick={onCreateNote}
            title="新建笔记"
            className="btn btn-primary quick-note"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onCollapseDesktop()
              onCloseMobile()
            }}
            title="收起侧边栏 (Ctrl/Cmd+\)"
            className="btn btn-tool p-1.5"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search & Main Filters */}
      <div className="p-3 space-y-2.5 border-b border-[var(--border-subtle)] shrink-0">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="搜索标题、正文或标签"
            className="w-full pl-8 pr-14 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] transition-colors"
          />
          <button className="btn btn-tool search-trigger" title="全局搜索" aria-label="全局搜索" onClick={props.onSearchAll}>
            {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
          </button>
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              className="btn btn-micro absolute right-14"
              aria-label="清空搜索"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="segmented">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'pinned', label: '置顶' },
              { id: 'trash', label: '回收站' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeFilter(item.id)}
              aria-pressed={filter === item.id}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Folders Section */}
        {filter !== 'trash' && (
          <div className="pt-0.5">
            <div className="flex items-center justify-between px-1 mb-1">
              <button
                type="button"
                onClick={() => tree ? setCreatingFolder(v => !v) : setFoldersExpanded((v) => !v)}
                className="btn btn-tool gap-1"
              >
                {tree ? <FolderOpen size={13}/> : foldersExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                <span>{tree ? '目录' : '分组'}</span>
              </button>
              <div className="tree-switch segmented">
                {[List, ListTree].map((Icon, i) => (
                  <button key={i} title={i ? '目录树' : '列表'} aria-pressed={!!tree === !!i}
                    onClick={() => props.changeView?.(!!i)}>
                    <Icon size={15} />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setFoldersExpanded(true)
                  setCreatingFolder((v) => !v)
                }}
                title={tree?'新建目录':'新建分组'}
                className="btn btn-micro"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {(tree ? creatingFolder : foldersExpanded) && (
              <div className="space-y-0.5 max-h-40 overflow-y-auto pr-0.5">
                {creatingFolder && (
                  <form
                    onSubmit={handleCreateSubmit}
                    className="flex items-center gap-1 px-1 py-1"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={newFolderInput}
                      onChange={(e) => setNewFolderInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setCreatingFolder(false)
                          setNewFolderInput('')
                        }
                      }}
                      placeholder="例如：日记 / 剧本"
                      className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[var(--bg-app)] border border-[var(--accent)] outline-none text-xs"
                    />
                    <button
                      type="submit"
                      className="p-1 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  </form>
                )}

                {!tree && <>
                <button
                  type="button"
                  onClick={() => onSelectFolder(null)}
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-xs transition-colors cursor-pointer ${
                    selectedFolder === null
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                    全部笔记
                  </span>
                  <span className="text-[10px] opacity-70">{allActiveNotesCount}</span>
                </button>

                {/* Ungrouped item */}
                <button
                  type="button"
                  onClick={() => onSelectFolder('')}
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-xs transition-colors cursor-pointer ${
                    selectedFolder === ''
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Folder className="w-3.5 h-3.5 shrink-0 opacity-65" />
                    未分组
                  </span>
                  <span className="text-[10px] opacity-70">{ungroupedCount}</span>
                </button>

                {/* Custom named folders */}
                {folders.map((folderName) => {
                  const isEditing = renamingFolder === folderName
                  const isSelected = selectedFolder === folderName
                  if (isEditing) {
                    return (
                      <form
                        key={folderName}
                        onSubmit={(e) => handleRenameSubmit(e, folderName)}
                        className="flex items-center gap-1 px-1 py-0.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renameInput}
                          onChange={(e) => setRenameInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setRenamingFolder(null)
                          }}
                          className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[var(--bg-app)] border border-[var(--accent)] outline-none text-xs"
                        />
                        <button
                          type="submit"
                          className="p-1 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      </form>
                    )
                  }

                  return (
                    <div
                      key={folderName}
                      className={`group flex items-center justify-between px-2 py-1.5 md:py-1 rounded-lg text-xs transition-colors ${
                        isSelected
                          ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectFolder(folderName)}
                        className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                      >
                        <Folder className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{folderName}</span>
                      </button>

                      <div className="folder-slot">
                        <div className="folder-actions">
                          <button
                            type="button"
                            className="btn btn-micro"
                            aria-label={`导出整目录 ${folderName}`}
                            title="导出整目录 (.md)"
                            onClick={() => props.onExportFolder?.(folderName)}
                          >
                            <Download size={14} />
                          </button>
                          <button
                            type="button"
                            title="重命名分组"
                            aria-label={`重命名分组 ${folderName}`}
                            onClick={() => {
                              setRenamingFolder(folderName)
                              setRenameInput(folderName)
                            }}
                            className="btn btn-micro"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            title="删除分组（组内笔记保留至未分组）"
                            aria-label={`删除分组 ${folderName}`}
                            onClick={() => onDeleteFolder(folderName)}
                            className="btn btn-micro"
                            data-tone="danger"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        <span className="text-[10px] opacity-70">
                          {folderCounts[folderName] || 0}
                        </span>
                      </div>
                    </div>
                  )
                })}</>}
              </div>
            )}
          </div>
        )}

        {/* Tags strip */}
        {allTags.length > 0 && filter !== 'trash' && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => onSelectTag(null)}
              className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] transition-colors cursor-pointer ${
                selectedTag === null
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'bg-[var(--bg-app)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              全部标签
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
                className={`shrink-0 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] transition-colors cursor-pointer ${
                  selectedTag === tag
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'bg-[var(--bg-app)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Hash className="w-2.5 h-2.5" />
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Trash Action Bar */}
      {filter === 'trash' && notes.length > 0 && (
        <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between text-xs shrink-0">
          <span className="text-[var(--text-muted)]">共 {notes.length} 篇</span>
          <button
            type="button"
            onClick={onEmptyTrash}
            className="btn btn-secondary" data-tone="danger"
          >
            <Trash2 size={14} />
            清空回收站
          </button>
        </div>
      )}

      {!tree && (
        <div className="flex shrink-0 items-center justify-end gap-1 px-3 pt-1" role="group" aria-label="列表排序">
          <div className="segmented">
            {(['updated', 'title'] as const).map(by => {
              const label = by === 'title' ? '按名称自然排序' : '按最近编辑排序'
              return (
                <button key={by} type="button" title={label} aria-label={label}
                  aria-pressed={sort.by === by} onClick={() => by !== sort.by && changeSort(defaultSort(by))}>
                  {by === 'title' ? '名称' : '编辑'}
                </button>
              )
            })}
          </div>
          <button type="button" className="btn btn-micro" title={direction} aria-label={direction}
            onClick={() => changeSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}>
            {sort.dir === 'asc' ? '↑' : '↓'}
          </button>
        </div>
      )}

      {/* Note List */}
      <div ref={windowed.scrollRef} className="flex-1 overflow-y-auto p-2 space-y-1.5"
        style={virtualized ? { overflowAnchor: 'none' } : undefined}>
        {tree ? (
          <Worktree key={props.owner || 'local'} notes={notes} active={activeNoteId}
            actions={props} open={(id) => { onSelectNote(id); onCloseMobile() }} />
        ) : notes.length === 0 ? (
          <div className="h-44 flex flex-col items-center justify-center text-center px-4 text-[var(--text-muted)] text-xs gap-2">
            <FileText className="w-7 h-7 opacity-40" />
            <p>{filter === 'trash' ? '回收站空空如也' : '没有匹配的笔记'}</p>
          </div>
        ) : (
          wrapNotes((virtualized ? ordered.slice(windowed.start, windowed.end) : ordered).map((n, index) => {
            const isActive = n.id === activeNoteId
            return (
              <div ref={windowed.measure} data-virtual-index={virtualized ? windowed.start + index : undefined}
                className="relative group sidebar-note" key={n.id} draggable={!n.isDeleted} onDragStart={e=>e.dataTransfer.setData(noteDrag,n.id)}>
              <button
                type="button"
                onClick={() => {
                  onSelectNote(n.id)
                  onCloseMobile()
                }}
                className={`relative w-full text-left p-2.5 pl-3 rounded-xl transition-all duration-150 cursor-pointer border ${
                  isActive
                    ? 'bg-[var(--bg-surface)] border-[var(--accent)]/30 shadow-[var(--shadow-card)]'
                    : 'bg-transparent border-transparent hover:bg-[var(--bg-hover)]'
                }`}
              >
                {isActive && (
                  <span className="absolute left-1 top-2.5 bottom-2.5 w-0.5 rounded-full bg-[var(--accent)]" />
                )}

                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                    {n.title.trim() || '无标题笔记'}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {n.syncStatus === 'pending' && syncSummary.mode === 'cloud' && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-amber-500"
                        title="本地有未同步更改"
                      />
                    )}
                    {n.isPinned && !n.isDeleted && (
                      <Pin className="w-3 h-3 text-[var(--accent)]" />
                    )}
                  </div>
                </div>

                <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed mb-1.5">
                  {noteExcerpt(n)}
                </p>

                <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="shrink-0">{formatRelativeTime(n.updatedAt)}</span>
                    {n.folder && selectedFolder === null && (
                      <span className="px-1.5 py-0.2 rounded bg-[var(--bg-hover)] text-[var(--text-secondary)] truncate max-w-[80px]">
                        {n.folder}
                      </span>
                    )}
                  </div>
                  {n.tags.length > 0 && (
                    <span className="truncate max-w-[110px]">
                      {n.tags.slice(0, 2).map((t) => `#${t}`).join(' ')}
                    </span>
                  )}
                </div>
              </button>
                {!n.isDeleted && (
                  <div className="absolute right-0 top-1"><Actions item={n} actions={props} /></div>
                )}
              </div>
            )
          }))
        )}
      </div>

      {/* Footer: Color swatches + Typography + Sync */}
      <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-2 shrink-0">
        <div className="relative flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 px-1.5 py-1 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)]">
            {THEME_SWATCHES.map((sw) => {
              const active = theme === sw.id
              return (
                <button
                  key={sw.id}
                  type="button"
                  title={`${sw.label}主题`}
                  onClick={() => onChangeTheme(sw.id)}
                  style={{
                    background: `linear-gradient(135deg, ${sw.bg} 55%, ${sw.accent} 55%)`,
                  }}
                  aria-pressed={active}
                  className="theme-dot"
                />
              )
            })}
          </div>

          <TypographyPopover typography={typography} onChange={onChangeTypography} />
        </div>

        <button
          type="button"
          onClick={onOpenSyncModal}
          className="btn btn-secondary w-full"
        >
          {renderSyncBadge()}
        </button>
      </div>
    </aside>
  )

  return (
    <>
      {isOpen && desktop && (
        <div className="hidden md:block h-full shrink-0" style={{ width: `${width}px` }}>
          {renderSidebarBody(width)}
        </div>
      )}

      {isOpen && mobile && (
        <div className="md:hidden fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full shadow-2xl ink-drawer-in">
            {renderSidebarBody()}
          </div>
        </div>
      )}
    </>
  )
}
