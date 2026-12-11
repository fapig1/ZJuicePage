import {
  Check,
  ChevronDown,
  Code2,
  Columns2,
  Download,
  Eye,
  FileCode,
  FileText,
  Folder,
  FolderPlus,
  ListTree,
  Maximize2,
  Minimize2,
  PanelLeftOpen,
  Pin,
  Printer,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Note, ViewMode } from '../types/note'

interface TopBarProps {
  note: Note | null
  folders: string[]
  headingCount: number
  sidebarOpen: boolean
  outlineOpen: boolean
  focusMode: boolean
  viewMode: ViewMode
  isCloudSignedIn: boolean
  isSyncing: boolean
  onToggleSidebar: () => void
  onToggleOutline: () => void
  onChangeViewMode: (mode: ViewMode) => void
  onToggleFocusMode: () => void
  onTogglePin: () => void
  onMoveNoteToFolder: (folder: string) => void
  onMoveToTrash: () => void
  onRestoreFromTrash: () => void
  onPermanentDelete: () => void
  onSyncNow: () => void
  onExport: (format: 'md' | 'html' | 'pdf') => void
}

export function TopBar({
  note,
  folders,
  headingCount,
  sidebarOpen,
  outlineOpen,
  focusMode,
  viewMode,
  isCloudSignedIn,
  isSyncing,
  onToggleSidebar,
  onToggleOutline,
  onChangeViewMode,
  onToggleFocusMode,
  onTogglePin,
  onMoveNoteToFolder,
  onMoveToTrash,
  onRestoreFromTrash,
  onPermanentDelete,
  onSyncNow,
  onExport,
}: TopBarProps) {
  const [exportOpen, setExportOpen] = useState(false)
  const [folderOpen, setFolderOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const exportRef = useRef<HTMLDivElement>(null)
  const folderRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!exportOpen && !folderOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false)
      }
      if (folderRef.current && !folderRef.current.contains(e.target as Node)) {
        setFolderOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [exportOpen, folderOpen])

  const viewModes: Array<{
    id: ViewMode
    label: string
    icon: React.ReactNode
    desktopOnly?: boolean
  }> = [
    { id: 'live', label: '实时', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'source', label: '源码', icon: <Code2 className="w-3.5 h-3.5" /> },
    {
      id: 'split',
      label: '分屏',
      icon: <Columns2 className="w-3.5 h-3.5" />,
      desktopOnly: true,
    },
    { id: 'preview', label: '阅读', icon: <Eye className="w-3.5 h-3.5" /> },
  ]

  const handleQuickCreateAndMove = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newFolderName.trim()
    if (!trimmed) return
    onMoveNoteToFolder(trimmed)
    setNewFolderName('')
    setFolderOpen(false)
  }

  return (
    <div className="shrink-0 z-20">
      <header className="h-12 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-glass)] backdrop-blur-md flex items-center justify-between gap-2 select-none">
        {/* Left controls: Sidebar + Pin + Folder */}
        <div className="flex items-center gap-1 min-w-0">
          {(!sidebarOpen || focusMode) && (
            <button
              type="button"
              onClick={onToggleSidebar}
              title="展开侧边栏 (Ctrl/Cmd+\)"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}

          {note && !note.isDeleted && (
            <>
              <button
                type="button"
                onClick={onTogglePin}
                title={note.isPinned ? '取消置顶' : '置顶笔记'}
                className={`p-1.5 rounded-lg transition-all duration-150 cursor-pointer ${
                  note.isPinned
                    ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Pin className="w-4 h-4" />
              </button>

              {/* Folder picker dropdown */}
              <div ref={folderRef} className="relative">
                <button
                  type="button"
                  onClick={() => setFolderOpen((v) => !v)}
                  title="移动至分组"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent hover:border-[var(--border-subtle)] transition-all cursor-pointer max-w-[140px]"
                >
                  <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                  <span className="truncate">{note.folder || '未分组'}</span>
                  <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
                </button>

                {folderOpen && (
                  <div className="absolute left-0 mt-1.5 w-52 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl z-40 ink-dropdown-in">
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
                        className="p-1 rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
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

        {/* Center 4-mode View Segmented Control */}
        <div className="inline-flex items-center p-0.5 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] shadow-2xs">
          {viewModes.map((m) => {
            const active = viewMode === m.id
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeViewMode(m.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs scale-[1.01]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } ${m.desktopOnly ? 'hidden md:inline-flex' : ''}`}
              >
                {m.icon}
                <span>{m.label}</span>
              </button>
            )
          })}
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-1">
          {isCloudSignedIn && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              title="立即双向同步"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 transition-colors cursor-pointer"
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
              className={`relative p-1.5 rounded-lg transition-colors cursor-pointer ${
                outlineOpen
                  ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <ListTree className="w-4 h-4" />
              {headingCount > 0 && !outlineOpen && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--accent)] text-white text-[9px] leading-[14px] text-center font-medium">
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
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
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

          {note && (
            <div ref={exportRef} className="relative">
              <button
                type="button"
                onClick={() => setExportOpen((v) => !v)}
                title="导出笔记"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">导出</span>
              </button>

              {exportOpen && (
                <div className="absolute right-0 mt-1.5 w-48 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl z-40 ink-dropdown-in">
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false)
                      onExport('md')
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    导出 Markdown (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false)
                      onExport('html')
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5 cursor-pointer"
                  >
                    <FileCode className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    导出独立网页 (.html)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false)
                      onExport('pdf')
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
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
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-rose-500 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {note?.isDeleted && (
        <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-between gap-3 text-xs">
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
