import {History,Archive,BookOpen,Keyboard} from 'lucide-react'
import { SplitActions } from './SplitActions'
import { Home, Crumbs } from './NoteTabs'
import {
  Check,
  ChevronDown,
  Columns2,
  ChevronRight,
  FileSearch,
  Scissors,
  Eye,
  FileCode,
  FileText,
  Folder,
  FolderPlus,
  ListTree,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelLeftOpen,
  Pin,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useContext, useEffect, useRef, useState } from 'react'
import type { Note, ViewMode } from '../types/note'

interface TopBarProps {
  note: Note | null
  historyButtons?:React.ReactNode
  readVolume?:()=>void
  shortcuts?:()=>void
  onLibrary?: (path?: string) => void
  folders: string[]
  headingCount: number
  sidebarOpen: boolean
  outlineOpen: boolean
  focusMode: boolean
  viewMode: ViewMode
  isCloudSignedIn: boolean
  isSyncing: boolean
  onCreateNote: () => void
  onToggleSidebar: () => void
  onToggleOutline: () => void
  onChangeViewMode: (mode: ViewMode) => void
  onToggleFocusMode: () => void
  onTogglePin: () => void
  onSplit?: () => void
  onMoveNoteToFolder: (folder: string) => void
  onMoveToTrash: () => void
  onRestoreFromTrash: () => void
  onPermanentDelete: () => void
  onSyncNow: () => void
  onVault?:(mode:'backup'|'history')=>void
  onReadSource?:()=>boolean
  onOpenShare: () => void
  onExport: (format: 'md' | 'html' | 'pdf') => void
}

export function TopBar({
  note,
  onLibrary,historyButtons,readVolume,shortcuts,
  folders,
  headingCount,
  sidebarOpen,
  outlineOpen,
  focusMode,
  viewMode,
  isCloudSignedIn,
  isSyncing,
  onCreateNote,
  onToggleSidebar,
  onToggleOutline,
  onChangeViewMode,
  onToggleFocusMode,
  onTogglePin,
  onSplit,
  onMoveNoteToFolder,
  onMoveToTrash,
  onRestoreFromTrash,
  onPermanentDelete,
  onSyncNow,
  onReadSource,onVault,
  onOpenShare,
  onExport,
}: TopBarProps) {
  const [exportOpen, setExportOpen] = useState(false)
  const split = useContext(SplitActions)
  const [folderOpen, setFolderOpen] = useState(false)
  const [raw, setRaw] = useState(false)
  const restore = useRef<HTMLButtonElement | null>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [mobileFolderExpanded, setMobileFolderExpanded] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const exportRef = useRef<HTMLDivElement>(null)
  const folderRef = useRef<HTMLDivElement>(null)
  const mobileMenuRef = useRef<HTMLDivElement>(null)

  const closeMobileMenu = () => {
    setMobileMenuOpen(false)
    setMobileFolderExpanded(false)
  }

  useEffect(() => {
    if (!exportOpen && !folderOpen && !mobileMenuOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false)
      }
      if (folderRef.current && !folderRef.current.contains(e.target as Node)) {
        setFolderOpen(false)
      }
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false)
        setMobileFolderExpanded(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportOpen(false)
        setFolderOpen(false)
        setMobileMenuOpen(false)
        setMobileFolderExpanded(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [exportOpen, folderOpen, mobileMenuOpen])

  const viewModes: Array<{
    id: ViewMode
    label: string
    icon: React.ReactNode
  }> = [
    { id: 'live', label: '实时编辑', icon: <Sparkles size={14} /> },
    { id: 'preview', label: '纯净阅读', icon: <Eye size={14} /> },
  ]

  const menuActionClass =
    'w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5 cursor-pointer'
  const menuIconClass = 'size-[15px] shrink-0 text-[var(--text-secondary)]'
  const vaultActions = onVault && <>
    {readVolume&&<button className={menuActionClass+' h-8'} onClick={()=>{closeMobileMenu();setExportOpen(false);readVolume()}}><BookOpen size={15} className={menuIconClass}/>合卷连读本目录</button>}
    {shortcuts&&<button className={menuActionClass} onClick={()=>{closeMobileMenu();setExportOpen(false);shortcuts()}}><Keyboard size={15} className={menuIconClass}/>快捷键速查</button>}
    {note&&!note.isDeleted&&<button className={menuActionClass} onClick={()=>{closeMobileMenu();setExportOpen(false);onVault?.('history')}}><History size={15} className={menuIconClass}/>历史快照</button>}
    <button className={menuActionClass} onClick={()=>{closeMobileMenu();setExportOpen(false);onVault?.('backup')}}><Archive size={15} className={menuIconClass}/>备份与导入</button>
  </>
  const rawAction = note && <button type="button" className={menuActionClass}
    onClick={() => {
      restore.current = (mobileMenuOpen ? mobileMenuRef : exportRef).current?.querySelector('button') ?? null
      closeMobileMenu()
      setExportOpen(false)
      if(onReadSource?.()!==false)setRaw(true)
    }}><FileSearch className={menuIconClass} />查看/复制原始 Markdown</button>

  const handleQuickCreateAndMove = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newFolderName.trim()
    if (!trimmed) return
    onMoveNoteToFolder(trimmed)
    setNewFolderName('')
    setFolderOpen(false)
    closeMobileMenu()
  }

  return (
    <div className="shrink-0 z-20 pt-[env(safe-area-inset-top)] bg-[var(--bg-glass)] backdrop-blur-md">
      {raw && note && <RawMarkdown title={note.title} content={note.content} close={() => {
        setRaw(false)
        requestAnimationFrame(() => restore.current?.focus({preventScroll:true}))
      }}/>}
      {/* Mobile Header (< md) */}
      <header className="grid md:hidden h-12 px-2 grid-cols-[1fr_auto_1fr] items-center gap-1 border-b border-[var(--border-subtle)] select-none">
        {/* Left cell: Sidebar + Quick Create */}
        <div className="justify-self-start flex items-center gap-0.5 min-w-0">
          {onLibrary && <Home go={() => onLibrary()} />}{historyButtons}
          {(!sidebarOpen || focusMode) && (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label="展开侧边栏"
              title="展开侧边栏"
              className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onCreateNote}
            aria-label="新建笔记"
            title="新建笔记"
            className="mobile-quick-create p-2 rounded-lg text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Center cell: Compact switcher */}
        <div className="justify-self-center">
          <div className="inline-flex items-center p-0.5 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] shadow-2xs shrink-0">
            {viewModes.map((m) => {
              const active = viewMode === m.id
              return (
                <button
                  key={m.id} aria-pressed={active}
                  type="button"
                  onClick={() => onChangeViewMode(m.id)}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="hidden sm:inline-flex">{m.icon}</span>
                  <span>{m.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Right cell: Sync + More Actions */}
        <div className="justify-self-end flex items-center gap-0.5 min-w-0">
          {isCloudSignedIn && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              aria-label="立即双向同步"
              title="立即双向同步"
              className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[var(--accent)]' : ''}`}
              />
            </button>
          )}

          {split && (
            <button className="split-trigger" onClick={split.picker} title="双栏对照">
              <Columns2 size={16} />
            </button>
          )}
          {(note || focusMode) && (
            <div ref={mobileMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() =>
                  setMobileMenuOpen((v) => {
                    if (v) setMobileFolderExpanded(false)
                    return !v
                  })
                }
                aria-label="更多操作"
                aria-expanded={mobileMenuOpen}
                title="更多操作"
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  mobileMenuOpen
                    ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {mobileMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 max-w-[calc(100vw-1rem)] max-view-75 overflow-y-auto py-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl z-40 ink-dropdown-in">
                  {rawAction}{vaultActions}
                  {note && !note.isDeleted && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onTogglePin()
                          closeMobileMenu()
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Pin
                            className={`w-3.5 h-3.5 ${
                              note.isPinned ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                            }`}
                          />
                          <span>{note.isPinned ? '取消置顶' : '置顶笔记'}</span>
                        </span>
                        {note.isPinned && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                      </button>

                      {/* Inline expandable folder selector */}
                      <div>
                        <button
                          type="button"
                          aria-label="移动到目录…"
                          onClick={() => setMobileFolderExpanded((v) => !v)}
                          className="w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                            <span>所属分组</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] max-w-[100px]">
                            <span className="truncate">{note.folder || '未分组'}</span>
                            {mobileFolderExpanded ? (
                              <ChevronDown className="w-3 h-3 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3 h-3 shrink-0" />
                            )}
                          </span>
                        </button>

                        {mobileFolderExpanded && (
                          <div className="mx-2 my-1 py-1 rounded-xl bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                            <button
                              type="button"
                              onClick={() => {
                                onMoveNoteToFolder('')
                                closeMobileMenu()
                              }}
                              className="w-full px-3 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between cursor-pointer"
                            >
                              <span>未分组</span>
                              {!note.folder && (
                                <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
                              )}
                            </button>

                            {folders.map((f) => (
                              <button
                                key={f}
                                type="button"
                                onClick={() => {
                                  onMoveNoteToFolder(f)
                                  closeMobileMenu()
                                }}
                                className="w-full px-3 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="truncate">{f}</span>
                                {note.folder === f && (
                                  <Check className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                                )}
                              </button>
                            ))}

                            <form
                              onSubmit={handleQuickCreateAndMove}
                              className="mt-1 pt-1.5 px-2 border-t border-[var(--border-subtle)] flex items-center gap-1"
                            >
                              <input
                                type="text"
                                value={newFolderName}
                                onChange={(e) => setNewFolderName(e.target.value)}
                                placeholder="新分组名称…"
                                className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-xs"
                              />
                              <button
                                type="submit"
                                title="新建并移入"
                                aria-label="新建并移入"
                                className="p-1.5 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer shrink-0"
                              >
                                <FolderPlus className="w-3.5 h-3.5" />
                              </button>
                            </form>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {note && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleOutline()
                        closeMobileMenu()
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <ListTree
                          className={`w-3.5 h-3.5 ${
                            outlineOpen ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                          }`}
                        />
                        <span>文档大纲</span>
                      </span>
                      {headingCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-medium">
                          {headingCount > 9 ? '9+' : headingCount}
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onToggleFocusMode()
                      closeMobileMenu()
                    }}
                    className={menuActionClass}
                  >
                    {focusMode ? (
                      <Minimize2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    )}
                    <span>{focusMode ? '退出专注模式' : '专注模式'}</span>
                  </button>

                  {note && !note.isDeleted && (
                    <>
                      <div className="my-1 border-t border-[var(--border-subtle)]" />
                      <button
                        type="button"
                        onClick={() => {
                          closeMobileMenu()
                          onOpenShare()
                        }}
                        className={menuActionClass}
                      >
                        <Share2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>分享笔记</span>
                      </button>
                    </>
                  )}

                  {note && (
                    <>
                      <div className="my-1 border-t border-[var(--border-subtle)]" />
                      <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        导出笔记
                      </div>
                      {!note.isDeleted && (
                        <button type="button" className={menuActionClass} onClick={() => { closeMobileMenu(); onSplit?.() }}>
                          <Scissors className={menuIconClass} />按一级标题拆章
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          closeMobileMenu()
                          onExport('md')
                        }}
                        className={menuActionClass}
                      >
                        <FileText className={menuIconClass} />
                        <span>导出 Markdown (.md)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeMobileMenu()
                          onExport('html')
                        }}
                        className={menuActionClass}
                      >
                        <FileCode className={menuIconClass} />
                        <span>导出独立网页 (.html)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeMobileMenu()
                          onExport('pdf')
                        }}
                        className={menuActionClass}
                      >
                        <Printer className={menuIconClass} />
                        <span>导出 PDF（打印）</span>
                      </button>
                    </>
                  )}

                  {note && !note.isDeleted && (
                    <>
                      <div className="my-1 border-t border-[var(--border-subtle)]" />
                      <button
                        type="button"
                        onClick={() => {
                          closeMobileMenu()
                          onMoveToTrash()
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-rose-500 hover:bg-[var(--bg-hover)] flex items-center gap-2.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>移入回收站</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </header>
      {onLibrary && <div className="md:hidden flex items-center justify-between">{note&&<Crumbs path={note.folder} go={onLibrary} />}{shortcuts&&<button className="h-8 w-8 shrink-0 cursor-pointer" aria-label="快捷键与上手指南" onClick={shortcuts}>?</button>}</div>}

      {/* Desktop Header (>= md) */}
      <header className="hidden md:flex h-12 px-3 lg:px-4 border-b border-[var(--border-subtle)] items-center justify-between gap-2 select-none">
        {/* Left controls: Sidebar + Pin + Folder */}
        <div className="flex items-center gap-1 min-w-0">
          {onLibrary && <Home go={() => onLibrary()} />}{historyButtons}{shortcuts&&<button className="h-8 w-8 shrink-0 cursor-pointer" aria-label="快捷键与上手指南" onClick={shortcuts}>?</button>}
          <button
              type="button"
              onClick={onToggleSidebar}
              title={sidebarOpen?"收起常驻左栏":"展开侧边栏 (Ctrl/Cmd+\\)"}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>

          {note && !note.isDeleted && (
            <>
              <button
                type="button"
                onClick={onTogglePin}
                title={note.isPinned ? '取消置顶' : '置顶笔记'}
                className={`p-1.5 rounded-lg transition-all duration-150 cursor-pointer shrink-0 ${
                  note.isPinned
                    ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Pin className="w-4 h-4" />
              </button>

              {onLibrary && <Crumbs path={note.folder} go={onLibrary} />}
              {/* Folder picker dropdown */}
              <div ref={folderRef} className="relative min-w-0">
                <button
                  type="button"
                  onClick={() => setFolderOpen((v) => !v)}
                  title="移动到目录…"
                  className="inline-flex items-center gap-1.5 px-2 lg:px-2.5 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent hover:border-[var(--border-subtle)] transition-all cursor-pointer max-w-[100px] lg:max-w-[140px]"
                >
                  <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />

                  <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
                </button>

                {folderOpen && (
                  <div className="absolute left-0 mt-1.5 w-52 max-w-[calc(100vw-1.5rem)] py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl z-40 ink-dropdown-in">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      选择分组
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onMoveNoteToFolder('')
                        setFolderOpen(false)
                      }}
                      className="w-full px-3 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between cursor-pointer"
                    >
                      <span>未分组</span>
                      {!note.folder && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                    </button>

                    {folders.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => {
                          onMoveNoteToFolder(f)
                          setFolderOpen(false)
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate">{f}</span>
                        {note.folder === f && (
                          <Check className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                        )}
                      </button>
                    ))}

                    <form
                      onSubmit={handleQuickCreateAndMove}
                      className="mt-1.5 pt-1.5 px-2 border-t border-[var(--border-subtle)] flex items-center gap-1"
                    >
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="新分组名称…"
                        className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-[11px]"
                      />
                      <button
                        type="submit"
                        title="新建并移入"
                        className="p-1 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Center View Segmented Control */}
        <div className="inline-flex items-center p-0.5 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] shadow-2xs shrink-0">
          {viewModes.map((m) => {
            const active = viewMode === m.id
            return (
              <button
                key={m.id} aria-pressed={active}
                type="button"
                onClick={() => onChangeViewMode(m.id)}
                className={`inline-flex items-center gap-1 px-2 lg:px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs scale-[1.01]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="hidden lg:inline-flex">{m.icon}</span>
                <span>{m.label}</span>
              </button>
            )
          })}
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-1 shrink-0">
          {split && (
            <button className="split-trigger" onClick={split.picker} title="双栏对照">
              <Columns2 size={16} />
            </button>
          )}
          {isCloudSignedIn && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              title="立即双向同步"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[var(--accent)]' : ''}`}
              />
            </button>
          )}

          {note && (
            <button
              type="button"
              onClick={onToggleOutline}
              title="文档大纲"
              className={`relative p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                outlineOpen
                  ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <ListTree className="w-4 h-4" />
              {headingCount > 0 && !outlineOpen && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-[9px] leading-[14px] text-center font-medium">
                  {headingCount > 9 ? '9+' : headingCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleFocusMode}
            title={
              focusMode
                ? '退出专注模式 (Ctrl/Cmd+Shift+F)'
                : '专注模式 (Ctrl/Cmd+Shift+F)'
            }
            className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
              focusMode
                ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {focusMode ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          {note && !note.isDeleted && (
            <button
              type="button"
              onClick={onOpenShare}
              title="分享笔记"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <Share2 className="w-4 h-4" />
              <span className="hidden lg:inline">分享</span>
            </button>
          )}

          {note && (
            <div ref={exportRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setExportOpen((v) => !v)}
                title="更多操作" aria-label="更多操作"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <MoreHorizontal size={16}/> 更多
              </button>

              {exportOpen && (
                <div className="absolute right-0 mt-1.5 w-52 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl z-40 ink-dropdown-in">
                  {rawAction}{vaultActions}
                  {note && !note.isDeleted && (
                    <button type="button" className={menuActionClass} onClick={() => { setExportOpen(false); onSplit?.() }}>
                      <Scissors className={menuIconClass} />按一级标题拆章
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false)
                      onExport('md')
                    }}
                    className={menuActionClass}
                  >
                    <FileText className={menuIconClass} />
                    导出 Markdown (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false)
                      onExport('html')
                    }}
                    className={menuActionClass}
                  >
                    <FileCode className={menuIconClass} />
                    导出独立网页 (.html)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false)
                      onExport('pdf')
                    }}
                    className={menuActionClass}
                  >
                    <Printer className={menuIconClass} />
                    导出 PDF（打印）
                  </button>
                </div>
              )}
            </div>
          )}

          {note && !note.isDeleted && (
            <button
              type="button"
              onClick={onMoveToTrash}
              title="移入回收站"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-rose-500 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {note?.isDeleted && (
        <div className="px-3 sm:px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--text-primary)]">
            该笔记当前位于回收站（只读预览）
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRestoreFromTrash}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              恢复笔记
            </button>
            <button
              type="button"
              onClick={onPermanentDelete}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              彻底删除
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function RawMarkdown({content, close,title}: {title?:string;content: string; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [status, setStatus] = useState('')
  useEffect(() => { dialog.current?.showModal?.() }, [])
  function select() {
    area.current?.focus()
    area.current?.select()
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(content)
      setStatus('已复制')
    } catch {
      select()
      setStatus('已全选，请手动复制')
    }
  }
  return <dialog ref={dialog} aria-label="原始 Markdown" onCancel={close}
    className="ink-raw-modal z-50 m-auto rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] p-5 w-[min(92vw,720px)] backdrop:bg-black/30">
    <header className="flex justify-between items-center flex-wrap"><h2 className="font-semibold">原始 Markdown</h2><small className="raw-stats">{content.replace(/\s/g,'').length} 字 · {content.split('\n').length} 行 · {new Blob([content]).size} B</small></header>
    <p className="text-sm my-3">原文可能含折叠答案、批注与私图引用。复制不会触发保存或发布。</p>
    <textarea ref={area} readOnly value={content} aria-label="原文" className="w-full view-50 resize-none outline-none border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:ring-2 focus:ring-[var(--accent-soft)] font-mono text-sm p-3 rounded-lg bg-[var(--bg-app)]"/>
    <div className="flex justify-end items-center gap-4 mt-3 text-sm">
      <span role="status">{status}</span><button onClick={select}>全选</button>
      <button onClick={()=>{const a=document.createElement('a');a.download=(title||'笔记').replace(/[\\/:*?"<>|]/g,'_')+'.md';a.href=URL.createObjectURL(new Blob([content],{type:'text/markdown'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}}>下载 .md</button><button onClick={copy} className="raw-copy">{status==='已复制'?'✓ 已复制':'复制全部 Markdown'}</button><button onClick={close}>关闭</button>
    </div>
  </dialog>
}
