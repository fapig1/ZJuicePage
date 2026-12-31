import { themes, normalizeTheme, effectivePaper, type PaperPattern, type HighlightStyle } from './styles/themes'
import { Appearance } from './components/ThemePicker'
import { collectRefs, protectEditedImages, scheduleStorageCleanup, trySilentPersistence } from './lib/storageHealth'

import { SyncFault, SyncFlight, classify, pendingWork, signOutConfirmation } from './lib/syncResilience'
import { CloudSetupPage } from './components/CloudSetupPage'
import { migrateCollectionShareSources } from './lib/cloudCleanup'
import {BackupModal} from './components/BackupModal'
import {SnapshotModal} from './components/SnapshotModal'
import {snapshot as takeSnapshot,restoredNote} from './lib/snapshots'
import {dictionaryLead,appendDictionaryNote,resolveDictionarySubjectColor,dictionaryAction,isDictionaryFolder,isDictionaryNote,resolveDictionaryFolder,findDictionaryEntry,getDictionarySubject} from './lib/dictionary'
import {dictionaryReview,DictionaryBar,DictionaryReferences} from './components/DictionaryReview'
import { SplitActions, DropEdge, WikiAction } from './components/SplitActions'
import { ChooseReference, ExtractDialog, SplitPane } from './components/SplitPane'
import { blockSlice, editGloss, promote, extractEntry, resolveSplit, swap, type Extract, type Gloss, type Split } from './lib/split'
import { NavHistory, cycle, type Volume, type Destination } from './lib/navHistory'
import {hasVolume,volumeNotes} from './lib/gluedVolume'
import './components/glued.css'
import {ShortcutHelpModal} from './components/ShortcutHelpModal'
import { Library } from './components/Library'
import { NoteTabs } from './components/NoteTabs'
import { colors, archived, loadLibrary, metaKey, moveFolderPath, openTabs, persist, recent, restoreTabs, tabsKey } from './lib/libraryMeta'
import { settleSearch } from './lib/searchScroll'
import { matchAt } from './lib/globalSearch'
import { CommandPalette } from './components/CommandPalette'
import { Backlinks } from './components/WikiTools'
import { titleKey, visibleText } from './lib/wikilinks'
import type { SearchHit } from './lib/globalSearch'
import { buildTree, normalizePath, rewritePath, containsPath } from './lib/worktree'
import { splitChapters, type Chapter } from './lib/chapterSplit'
import { ChapterNav, SplitDialog } from './components/Chapters'
import {restoreMarkdownImages} from './lib/importImages'
import {importTitle} from './lib/callouts'
import { normalizeViewMode, toggleViewMode } from './types/note'
import { collectBadges, type BadgeMatch } from './lib/badges'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  isPausedErrorText,
  isUnreachableSyncFailure,
  probe,
  shouldShowPausedHint,
} from './lib/supabaseHealth'
import { CloudSyncModal } from './components/CloudSyncModal'
import { CloudPausedDialog } from './components/CloudPausedDialog'
import type { EditorBridge, DocumentIndex } from './lib/tiptap/documentIndex'
import type { ImageDimensions } from './types/note'
const MarkdownEditor = lazy(() => import('./components/MarkdownEditor').then(m => ({default:m.MarkdownEditor})))
const GluedReader = lazy(() => import('./components/GluedReader').then(m => ({default:m.GluedReader})))
const MarkdownPreview = lazy(() => import('./components/MarkdownPreview').then(m => ({default:m.MarkdownPreview})))
const TiptapEditor = lazy(() => import('./components/TiptapEditor'))
import { OutlinePanel } from './components/OutlinePanel'
import { ResizeHandle, clampNumber } from './components/ResizeHandle'
import { ScratchpadWidget } from './components/ScratchpadWidget'
import { SharedNoteView } from './components/SharedNoteView'
import { CollectionShare } from './components/CollectionShare'
import { ShareModal } from './components/ShareModal'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { ToastList } from './components/Toast'
import { TopBar } from './components/TopBar'
import { DEFAULT_TYPOGRAPHY } from './components/TypographyPopover'
import {
  clearImageCache,
  clearEditorUnsavedDraft,
  continueOnCopy,
  rebaseEditorNote,
  saveEditorNote,
  deleteMeta,
  flushRecoveryDraftsToDb,
  ownRecoveryBuffer,
  formatLocalDbErrorMessage,
  getAllNotes,
  getCustomFolders,
  getMeta,
  getPendingHardDeletes,
  hardDeleteNotes,
  deleteAndQueueNotes,
  isLocalDbError,
  putNote,
  putNotes,
  updateLibraryNotes,
  removeRecoveryDraft,
  resetDbConnection,
  saveCustomFolders,
  saveRecoveryDrafts,
  manageSamples,sampleIds,seedInitialNotesIfNeeded,
  setMeta,
} from './lib/db'
import { hydrateDictionaryGlosses, directoryBook, exportAsHtml, exportAsMarkdown, exportAsPdf } from './lib/export'
import {
  cleanupUnusedLocalImage,
  cleanupUnusedLocalImages,
  replaceMarkdownImageRef,
  saveImageLocally,
  uploadLocalImageIdempotent,
} from './lib/images'
import {
  extractOutlineHeadings,
  normalizeTag,
} from './lib/markdown'
import {
  forkSharedNoteToLocalNote,
  incrementSharedNoteForkBestEffort,
  parseShareFromLocation,
  stripShareParamsFromUrl,
  type ShareTarget,
} from './lib/share'
import {
  getSupabaseClient,
  getSupabaseConfig,
  resetSupabaseClient,
} from './lib/supabase'
import {
  SyncCoordinator,
  claimSeedOwnership,
  evaluateAccountSwitch,
  mergeReloadedNotesWithDirty,
  purgeAccountLocalCache,
  subscribeToRemoteChanges,
} from './lib/sync'
import { generateId } from './lib/utils'
import type {
  AccountSwitchConflict,
  EditorContentWidth,
  EditorFontSize,
  EditorLineHeight,
  HeadingItem,
  Note,
  SharedNoteSnapshot,
  SidebarFilter,
  SyncConnectionState,
  SyncStatusSummary,
  ThemeMode,
  ToastMessage,
  TypographySettings,
  ViewMode,
} from './types/note'

const THEME_KEY = 'inkflow_theme'
const FONT_KEY = 'inkflow_font'
const TYPOGRAPHY_KEY = 'inkflow_typography'
const VIEW_MODE_KEY = 'inkflow_view_mode'
const SIDEBAR_WIDTH_KEY = 'inkflow_sidebar_width'

const FONT_SIZE_MAP: Record<EditorFontSize, string> = {
  sm: '15px',
  md: '16px',
  lg: '18px',
}

const LINE_HEIGHT_MAP: Record<EditorLineHeight, string> = {
  compact: '1.65',
  normal: '1.85',
  relaxed: '2.05',
}

const CONTENT_WIDTH_MAP: Record<EditorContentWidth, string> = {
  narrow: '640px',
  normal: '760px',
  wide: '920px',
}

function loadInitialTypography(): TypographySettings {
  const legacyFont = localStorage.getItem(FONT_KEY)
  const fallbackFont = legacyFont === 'serif' ? 'serif' : DEFAULT_TYPOGRAPHY.font
  try {
    const raw = localStorage.getItem(TYPOGRAPHY_KEY)
    if (!raw) {
      return { ...DEFAULT_TYPOGRAPHY, font: fallbackFont }
    }
    const parsed = JSON.parse(raw) as Partial<TypographySettings>
    return {
      font: parsed.font === 'serif' || parsed.font === 'sans' ? parsed.font : fallbackFont,
      fontSize:
        parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg'
          ? parsed.fontSize
          : DEFAULT_TYPOGRAPHY.fontSize,
      lineHeight:
        parsed.lineHeight === 'compact' ||
        parsed.lineHeight === 'normal' ||
        parsed.lineHeight === 'relaxed'
          ? parsed.lineHeight
          : DEFAULT_TYPOGRAPHY.lineHeight,
      contentWidth:
        parsed.contentWidth === 'narrow' ||
        parsed.contentWidth === 'normal' ||
        parsed.contentWidth === 'wide'
          ? parsed.contentWidth
          : DEFAULT_TYPOGRAPHY.contentWidth,
    }
  } catch {
    return { ...DEFAULT_TYPOGRAPHY, font: fallbackFont }
  }
}


function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => {
    if (a.isDeleted !== b.isDeleted) return a.isDeleted ? 1 : -1
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
    return b.updatedAt.localeCompare(a.updatedAt)
  })
}

export function App() {
  const [notes, setNotes] = useState<Note[]>([])
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [theme, setTheme] = useState<ThemeMode>(() => normalizeTheme(localStorage.getItem(THEME_KEY)))
  const [paper, setPaper] = useState<PaperPattern>(() => {
    const value = localStorage.getItem('inkflow_paper_pattern')
    return value === 'none' || value === 'grid' || value === 'dots' ? value : 'auto'
  })
  const [highlight, setHighlight] = useState<HighlightStyle>(() =>
    localStorage.getItem('inkflow_hl_style') === 'morandi' ? 'morandi' : 'theme')
  const [typography, setTypography] = useState<TypographySettings>(() =>
    loadInitialTypography(),
  )
  const [scratchpadOpen, setScratchpadOpen] = useState(false)

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    window.innerWidth >= 768 && localStorage.getItem('inkflow_left_pinned') === 'true',
  )
  const [focusMode, setFocusMode] = useState(false)
  // undefined opens the canvas, null the library root, and a string a folder (empty = ungrouped).
  const [library, setLibrary] = useState<string | null | undefined>(undefined)
  const [vault, setVault] = useState<'backup'|'history'>()
  const [meta, setLibraryMeta] = useState(loadLibrary)
  const [volume,setVolume]=useState<Volume>()
  const [help, setHelp] = useState(false)
  const [registered, setRegistered] = useState<string[]>([])
  useEffect(() => {
    if (help)
      void sampleIds()
        .then(setRegistered)
        .catch(() => setRegistered([]))
  }, [help])
  async function updateSamples(clear = false) {
    try {
      await flushAllDirtyNotes()
      const { changed, kept } = await manageSamples(clear ? 'clear' : 'restore')
      await reloadNotesFromDb()
      notifyOtherTabs()
      setHelp(false)
      pushToast(
        (clear ? '已清空 ' + changed + ' 篇未改动示例' : '已补齐 ' + changed + ' 篇示例') +
          (kept ? '，保留了 ' + kept + ' 篇你编辑过或同名的笔记' : ''),
      )
    } catch {
      pushToast('示例操作未完成，请检查本地保存状态', 'error')
    }
  }
  const [,refreshNav]=useState(0)
  const [sideEntry,showEntry]=useState<string>()
  const [tabs, setTabs] = useState<string[]>([])
  useEffect(() => {
    if (window.innerWidth >= 768 && !focusMode) persist('inkflow_left_pinned', sidebarOpen)
  }, [sidebarOpen, focusMode])
  useEffect(() => {
    persist(metaKey, meta)
  }, [meta])
  useEffect(() => {
    if (loading) return
    const ids = openTabs(tabs, notes, activeNoteId)
    if (ids.length !== tabs.length || ids.some((id, i) => tabs[i] !== id)) setTabs(ids)
  }, [tabs, notes, activeNoteId, loading])
  useEffect(() => {
    if (!loading) persist(tabsKey, { ids: tabs, active: activeNoteId })
  }, [tabs, activeNoteId, loading])
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return Number.isFinite(raw) && raw > 0 ? clampNumber(raw, 220, 420) : 276
  })
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    return normalizeViewMode(localStorage.getItem(VIEW_MODE_KEY))
  })

  const [searchQuery, setSearchQuery] = useState('')
  const [filter, setFilter] = useState<SidebarFilter>('all')
  const [tree, setTree] = useState(
    () => localStorage.getItem('inkflow_sidebar_view_mode') === 'tree',
  )
  function changeView(next: boolean) {
    setTree(next)
    try {
      localStorage.setItem('inkflow_sidebar_view_mode', next ? 'tree' : 'list')
    } catch {}
  }
  const [palette, setPalette] = useState(false)
  const importInput = useRef<HTMLInputElement>(null)
  const [locationHit, setLocationHit] = useState<SearchHit>()
  const [splitSource, setSplitSource] = useState<Note | null>(null)

  const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
  const [customFolders, setCustomFolders] = useState<string[]>(() =>
    getCustomFolders(),
  )
  const [selectedTag, setSelectedTag] = useState<string | null>(null)

  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [bootError, setBootError] = useState<string | null>(null)
  const [bootAttempt, setBootAttempt] = useState(0)
  const [isSavingLocally, setIsSavingLocally] = useState(false)
  const [localSaveError, setLocalSaveError] = useState<string | null>(null)
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const scrollRatio = useRef(0)
  useEffect(() => { scrollRatio.current = 0 }, [activeNoteId])

  const [setupOpen, setSetupOpen] = useState(false)
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [collectionFolder,shareVolume]=useState<string>()
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [activeShareTarget, setActiveShareTarget] = useState<ShareTarget | null>(() =>
    typeof window !== 'undefined' ? parseShareFromLocation(window.location.search) : null,
  )
  const [supabaseClient, setSupabaseClient] = useState<SupabaseClient | null>(() =>
    getSupabaseClient(),
  )
  const [userId, setUserId] = useState<string | null>(null)
  const nav = useMemo(() => new NavHistory(), [userId])
  useEffect(() => {
    setVolume(undefined)
    showEntry(undefined)
  }, [userId])
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [syncState, setSyncState] = useState<SyncConnectionState>('local')
  const [syncError, setSyncError] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [pausedHintOpen, setPausedHintOpen] = useState(false)
  const pausedHintShownRef = useRef(false)
  const PAUSED_HINT_SESSION_KEY = 'foliotip:paused-hint-dismissed'
  const hasShownPausedHint = useCallback(() => {
    if (pausedHintShownRef.current) return true
    try {
      return sessionStorage.getItem(PAUSED_HINT_SESSION_KEY) === '1'
    } catch {
      return false
    }
  }, [])
  const maybeShowPausedHint = useCallback(
    async (explicitPaused: boolean, unreachable: boolean, valid: () => boolean = () => true) => {
      const cfg = getSupabaseConfig()
      if (!cfg || !navigator.onLine || hasShownPausedHint()) return
      const last = explicitPaused ? null : await getMeta('lastSyncedAt').catch(() => null)
      if (
        valid() && shouldShowPausedHint({
          hasConfig: Boolean(cfg),
          isOnline: navigator.onLine,
          alreadyShown: hasShownPausedHint(),
          explicitPaused,
          lastSyncedAt: last,
          unreachable,
        })
      ) {
        pausedHintShownRef.current = true
        setPausedHintOpen(true)
      }
    },
    [hasShownPausedHint],
  )
  const dismissPausedHint = useCallback(() => {
    pausedHintShownRef.current = true
    try {
      sessionStorage.setItem(PAUSED_HINT_SESSION_KEY, '1')
    } catch {
      /* ignore storage errors */
    }
    setPausedHintOpen(false)
  }, [])
  const [accountConflict, setAccountConflict] = useState<AccountSwitchConflict | null>(
    null,
  )

  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const notesRef = useRef<Note[]>([])
  notesRef.current = notes
  const activeNoteIdRef = useRef<string | null>(null)
  activeNoteIdRef.current = activeNoteId

  const glossDirty = useRef(false)
  const rightBridge = useRef<EditorBridge|null>(null)
  const [pane, setPane] = useState<Split>()
  const [choosing, choose] = useState(false)
  const [part, extract] = useState<Extract>()
  const bridge = useRef<EditorBridge|null>(null)
  const [docIndex,setDocIndex] = useState<DocumentIndex>()
  const currentIndex=docIndex?.id===activeNoteId?docIndex:undefined
  const [pendingRight, setPendingRight] = useState(false)
  const [pendingEditor, setPendingEditor] = useState(false)
  useEffect(()=>setPendingEditor(false),[activeNoteId])
  const dirtyNotesRef = useRef<Map<string, Note>>(new Map())
  const saveTimersRef = useRef<Map<string, number>>(new Map())
  const pendingWritesRef = useRef<Set<Promise<unknown>>>(new Set())
  const cloudPushTimerRef = useRef<number | null>(null)
  const coordinatorRef = useRef<SyncCoordinator>(new SyncCoordinator())
  const channelRef = useRef<BroadcastChannel | null>(null)
  const userIdRef = useRef<string | null>(null)
  userIdRef.current = userId
  useEffect(()=>setVault(undefined),[userId])
  function openVault(mode:'backup'|'history'){
    void batch(async()=>{if(!accountConflictRef.current)setVault(mode)})
  }
  useEffect(() => {
    setSplitSource(null)
    setPane(undefined)
    setPendingRight(false)
    extract(undefined)
    choose(false)
  }, [userId])
  const accountConflictRef = useRef<AccountSwitchConflict | null>(null)
  accountConflictRef.current = accountConflict
  const lastWakeSyncAtRef = useRef<number>(0)
  const lastLocalSaveToastAtRef = useRef<number>(0)
  const editorReplaceCursorRef = useRef<((fromUrl: string, toUrl: string) => void) | null>(
    null,
  )
  const editorJumpToLineRef = useRef<((line: number,highlight?:boolean) => void) | null>(null)
  const previewJumpToHeadingRef = useRef<((index: number) => void) | null>(null)

  const pushToast = useCallback(
    (text: string, type: ToastMessage['type'] = 'info') => {
      const id = generateId()
      setToasts((prev) => [...prev.slice(-3), { id, type, text }])
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 4200)
    },
    [],
  )

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  // Persist user preferences & sync browser status-bar theme-color
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem(THEME_KEY, theme)
    let metaTheme = document.querySelector('meta[name="theme-color"]')
    if (!metaTheme) {
      metaTheme = document.createElement('meta')
      metaTheme.setAttribute('name', 'theme-color')
      document.head.appendChild(metaTheme)
    }
    metaTheme.setAttribute('content', themes[theme].tokens['--bg-app'])
    document.documentElement.style.backgroundColor = themes[theme].tokens['--bg-app']
    document.documentElement.dataset.paper = effectivePaper(theme, paper)
    document.documentElement.dataset.hlStyle = highlight
    localStorage.setItem('inkflow_paper_pattern', paper)
    localStorage.setItem('inkflow_hl_style', highlight)
  }, [theme, paper, highlight])

  useEffect(() => {
    const rootStyle = document.documentElement.style
    document.documentElement.setAttribute('data-font', typography.font)
    rootStyle.setProperty('--editor-font-size', FONT_SIZE_MAP[typography.fontSize])
    rootStyle.setProperty('--editor-line-height', LINE_HEIGHT_MAP[typography.lineHeight])
    rootStyle.setProperty(
      '--editor-content-max-width',
      CONTENT_WIDTH_MAP[typography.contentWidth],
    )
    localStorage.setItem(FONT_KEY, typography.font)
    try {
      localStorage.setItem(TYPOGRAPHY_KEY, JSON.stringify(typography))
    } catch {
      // Ignore storage quota errors
    }
  }, [typography])

  useEffect(() => {
    localStorage.setItem(VIEW_MODE_KEY, viewMode)
  }, [viewMode])

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth))
  }, [sidebarWidth])

  useEffect(() => {
    saveCustomFolders(customFolders)
  }, [customFolders])

  useEffect(ownRecoveryBuffer, [])
  const editBases = useRef(new Map<string, Note>())
  const writing = useRef(new Map<string, Note>())
  const refreshEditBases = useCallback((fresh: Note[]) => {
    if (!editBases.current.size) return
    const byId = new Map(fresh.map(note => [note.id, note]))
    for (const [id, base] of editBases.current) {
      const dirty = dirtyNotesRef.current.get(id)
      if (!dirty && !writing.current.has(id)) {
        editBases.current.delete(id)
        continue
      }
      const live = byId.get(id)
      if (!live || !dirty) continue
      const next = rebaseEditorNote(dirty, base, live)
      if (next) {
        editBases.current.set(id, live)
        dirtyNotesRef.current.set(id, next)
      }
    }
  }, [])
  const [deletes, setDeletes] = useState<Awaited<ReturnType<typeof getPendingHardDeletes>>>([])
  const queuedDeletes = useRef(deletes)
  const refreshDeletes = useCallback(async () => {
    const queue = await getPendingHardDeletes()
    queuedDeletes.current = queue
    setDeletes(queue)
    return queue
  }, [])
  useEffect(() => { if (userId) void refreshDeletes().catch(console.warn) }, [userId, refreshDeletes])

  useEffect(() => {
    const bc = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('inkflow-sync')
    channelRef.current = bc
    let timer: number | undefined
    let closed = false
    const busy = () => bridge.current?.dirty() || rightBridge.current?.dirty() || writing.current.size
    const reload = () => {
      window.clearTimeout(timer)
      if (closed) return
      if (busy()) {
        timer = window.setTimeout(reload, 300)
        return
      }
      void getAllNotes().then(fresh => {
        if (closed) return
        if (busy()) return reload()
        refreshEditBases(fresh)
        setNotes(sortNotes(mergeReloadedNotesWithDirty(fresh, dirtyNotesRef.current)))
        void refreshDeletes().catch(console.warn)
      }).catch(console.warn)
    }
    if (bc) bc.onmessage = reload
    const storage = (event: StorageEvent) => {
      if (event.key === 'inkflow-sync') reload()
    }
    window.addEventListener('storage', storage)
    return () => {
      closed = true
      window.clearTimeout(timer)
      window.removeEventListener('storage', storage)
      bc?.close()
      channelRef.current = null
    }
  }, [refreshDeletes, refreshEditBases])

  const notifyOtherTabs = useCallback((noteId?: string) => {
    try {
      if (channelRef.current) channelRef.current.postMessage({ type: 'notes-updated', noteId })
      else localStorage.setItem('inkflow-sync', generateId())
    } catch { /* notifications are best effort */ }
  }, [])

  const handleLocalSaveFailure = useCallback(
    (failedNote: Note, err: unknown, opts?: { forceToast?: boolean }) => {
      const currentDirty = dirtyNotesRef.current.get(failedNote.id)
      if (!currentDirty || failedNote.localRevision >= currentDirty.localRevision) {
        dirtyNotesRef.current.set(failedNote.id, failedNote)
      }
      const latestToBackUp = dirtyNotesRef.current.get(failedNote.id) ?? failedNote
      const backedUp = saveRecoveryDrafts([latestToBackUp])

      const msg = backedUp ? formatLocalDbErrorMessage(err, '保存本地笔记')
        : '本地存储空间不足或受限，无法保存，请立即复制或导出当前内容'
      setLocalSaveError(msg)
      setIsSavingLocally(false)

      const now = Date.now()
      if (!backedUp || opts?.forceToast || now - lastLocalSaveToastAtRef.current >= 4000) {
        lastLocalSaveToastAtRef.current = now
        pushToast(backedUp ? `草稿已暂存恢复区：${msg}` : msg, 'error')
      }
    },
    [pushToast],
  )

  const perNoteWrites = useRef(new Map<string, Promise<void>>())
  const flushDirtyNoteNow = useCallback(
    async function flush(noteId: string): Promise<void> {
      if (bridge.current?.id === noteId && !bridge.current.flush()) throw new Error('无法安全写回草稿')
      // Keep later edits in the map until we know which note the first save committed.
      const previous = perNoteWrites.current.get(noteId)
      if (previous) {
        await previous
        if (dirtyNotesRef.current.has(noteId)) return flush(noteId)
        return
      }
      const timers = saveTimersRef.current
      window.clearTimeout(timers.get(noteId))
      timers.delete(noteId)
      const dirty = dirtyNotesRef.current.get(noteId)
      if (!dirty) return
      const base = editBases.current.get(noteId) ?? dirty
      dirtyNotesRef.current.delete(noteId)
      writing.current.set(noteId, dirty)

      const write = async () => {
        const result = await saveEditorNote(dirty, base).catch(err => {
          handleLocalSaveFailure(dirty, err)
          throw err
        })
        const { saved, original } = result
        const editor = bridge.current?.id === noteId ? bridge.current :
          rightBridge.current?.id === noteId ? rightBridge.current : null
        if (original) editor?.flush()
        const pending = dirtyNotesRef.current.get(noteId)
        if (!pending && !editor?.dirty()) {
          clearEditorUnsavedDraft(base.ownerId, noteId)
          removeRecoveryDraft(noteId)
        }
        writing.current.delete(noteId)
        editBases.current.delete(noteId)
        if (original) {
          window.clearTimeout(timers.get(noteId))
          timers.delete(noteId)
          dirtyNotesRef.current.delete(noteId)
          const next = pending ? continueOnCopy(saved, pending) : saved
          editBases.current.set(saved.id, saved)
          if (pending) dirtyNotesRef.current.set(saved.id, next)
          const list = sortNotes([next, ...notesRef.current.map(n => n.id === noteId ? original : n)])
          notesRef.current = list
          setNotes(list)
          editor?.transferFocus?.(saved.id)
          if (activeNoteIdRef.current === noteId) setActiveNoteId(saved.id)
          setPane(prev => prev?.mode === 'note' && prev.id === noteId ? { ...prev, id: saved.id } : prev)
          pushToast('其他窗口已修改原文，本页编辑已另存为多窗口冲突副本', 'warning')
          if (pending) {
            await flush(saved.id)
            removeRecoveryDraft(noteId)
            clearEditorUnsavedDraft(base.ownerId, noteId)
          }
        } else {
          if (pending) editBases.current.set(noteId, saved)
          const next = pending ? rebaseEditorNote(pending, dirty, saved) ?? pending : saved
          if (pending) dirtyNotesRef.current.set(noteId, next)
          notesRef.current = notesRef.current.map(n => n.id === noteId ? next : n)
          setNotes(notesRef.current)
        }
        trySilentPersistence()
        void takeSnapshot(saved, 'auto')
        notifyOtherTabs(saved.id)
        if (!dirtyNotesRef.current.size && !writing.current.size) {
          setIsSavingLocally(false)
          setLocalSaveError(null)
        }
      }
      const promise = write().finally(() => {
        perNoteWrites.current.delete(noteId)
        writing.current.delete(noteId)
        pendingWritesRef.current.delete(promise)
      })
      perNoteWrites.current.set(noteId, promise)
      pendingWritesRef.current.add(promise)
      return promise
    },
    [handleLocalSaveFailure, notifyOtherTabs, pushToast],
  )

  const flushAllDirtyNotes = useCallback(async () => {
    if (rightBridge.current && !rightBridge.current.flush()) throw new Error('无法安全写回对照草稿')
    if (bridge.current && !bridge.current.flush()) throw new Error('无法安全写回草稿')
    const ids = Array.from(dirtyNotesRef.current.keys())
    let firstError: unknown = null
    for (const id of ids) {
      try {
        await flushDirtyNoteNow(id)
      } catch (err) {
        if (firstError === null) firstError = err
      }
    }
    if (pendingWritesRef.current.size > 0) {
      const settled = await Promise.allSettled(Array.from(pendingWritesRef.current))
      if (firstError === null) {
        const rejected = settled.find(
          (res): res is PromiseRejectedResult => res.status === 'rejected',
        )
        if (rejected) firstError = rejected.reason
      }
    }
    if (firstError !== null) {
      throw firstError
    }
  }, [flushDirtyNoteNow])

  const reloadNotesFromDb = useCallback(async (valid: () => boolean = () => true) => {
    const fresh = await getAllNotes()
    if (!valid()) return
    refreshEditBases(fresh)
    const all = sortNotes(mergeReloadedNotesWithDirty(fresh, new Map([...writing.current, ...dirtyNotesRef.current])))
    notesRef.current = all
    setNotes(all)
    setActiveNoteId((prev) => {
      if (prev && all.some((n) => n.id === prev && !n.isDeleted)) return prev
      const firstActive = recent(all, loadLibrary()) ?? all.find(n => !n.isDeleted)
      return firstActive ? firstActive.id : null
    })
  }, [refreshEditBases])

  const intentionalSignOut = useRef(false)
  const flightRef = useRef(new SyncFlight())
  useEffect(() => {
    flightRef.current = new SyncFlight()
    const cancel = () => flightRef.current.cancel()
    const resume = () => {
      if (flightRef.current.cancelled) flightRef.current = new SyncFlight()
    }
    window.addEventListener('pageshow', resume)
    window.addEventListener('online', resume)
    window.addEventListener('pagehide', cancel)
    window.addEventListener('offline', cancel)
    return () => {
      cancel()
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('offline', cancel)
      if (cloudPushTimerRef.current !== null) window.clearTimeout(cloudPushTimerRef.current)
    }
  }, [supabaseClient, userId, accountConflict, isOnline])

  const lastSyncSuccess = useRef<symbol | null>(null)
  const triggerFullSync = useCallback(
    async (opts?: { silent?: boolean }) => {
      const client = supabaseClient
      if (!client || !userId || !isOnline || accountConflict) return
      const flight = flightRef.current
      const valid = () => flight === flightRef.current && !flight.cancelled &&
        client === getSupabaseClient() && userIdRef.current === userId && !accountConflictRef.current
      return flight.request(!!opts?.silent, {
        valid,
        pending: () => pendingWork(userId, notesRef.current, queuedDeletes.current, dirtyNotesRef.current.values()) > 0,
        retrying: () => setSyncState('retrying'),
        run: async (signal, silent) => {
          setSyncError(null)
          lastSyncSuccess.current = null
          setSyncState('syncing')
          await flushAllDirtyNotes()
          if (!valid()) return
          const config = getSupabaseConfig()
          if (!config) { setSyncState('local'); return }
          for (const i of [2, 3]) {
            const core = await probe(i, config, client, signal)
            if (!valid()) return
            if (core.state !== '通过') {
              throw new SyncFault(i === 2 ? '会话校验' : '笔记表校验', {
                code: core.state === '待登录' ? 'EXPIRED' : core.code,
                message: core.hint || '请重新登录',
              })
            }
          }
          const outcome = await coordinatorRef.current.fullSync({
            supabase: client, signal,
            userId,
            onNoteContentReplaced: (committed, fromUrl, toUrl) => {
              if (!valid()) return
              const noteId = committed.id
              const base = editBases.current.get(noteId)
              if (base && base !== committed && rebaseEditorNote(base, base, committed)) editBases.current.set(noteId, committed)
              if (rightBridge.current?.id === noteId && activeNoteIdRef.current !== noteId) rightBridge.current.replace(fromUrl,toUrl)
              if (activeNoteIdRef.current === noteId) {
                if(bridge.current)bridge.current.replace(fromUrl,toUrl)
                else editorReplaceCursorRef.current?.(fromUrl, toUrl)
              }
              const dirty = dirtyNotesRef.current.get(noteId)
              if (dirty) {
                dirtyNotesRef.current.set(noteId, {
                  ...dirty,
                  content: replaceMarkdownImageRef(dirty.content, fromUrl, toUrl),
                  localRevision: Math.max(dirty.localRevision, committed.localRevision + 1),
                })
              }
              setNotes((prev) =>
                prev.map((n) => {
                  if (n.id !== noteId) return n
                  const nextContent = replaceMarkdownImageRef(n.content, fromUrl, toUrl)
                  return {
                    ...n,
                    content: nextContent,
                    localRevision: Math.max(n.localRevision, committed.localRevision),
                  }
                }),
              )
            },
            onNotePushed: (noteId, serverVersion, serverUpdatedAt) => {
              if (!valid()) return
              const base = editBases.current.get(noteId)
              if (base) editBases.current.set(noteId, { ...base, serverVersion, serverUpdatedAt })
              const dirty = dirtyNotesRef.current.get(noteId)
              if (dirty) {
                dirtyNotesRef.current.set(noteId, {
                  ...dirty,
                  serverVersion,
                  serverUpdatedAt,
                })
              }
            },
          }).finally(() => refreshDeletes().catch(console.warn))

          if (!valid()) return
          await reloadNotesFromDb(valid)
          if (!valid()) return
          notifyOtherTabs()
          const syncedTime = await getMeta('lastSyncedAt')
          if (!valid()) return
          if (!outcome.blockedImageNoteIds.length) lastSyncSuccess.current = Symbol()
          setLastSyncedAt(syncedTime)
          setSyncState(outcome.blockedImageNoteIds.length?'error':'synced')

          if (outcome.conflictCopiesCount > 0) {
            pushToast(
              `检测到并发修改，已生成 ${outcome.conflictCopiesCount} 篇「冲突副本」以保护双方内容`,
              'warning',
            )
          }
          if (outcome.blockedImageNoteIds.length > 0) {
            pushToast(
              `有 ${outcome.blockedImageNoteIds.length} 篇笔记的本地图片暂未上传成功，已跳过云端推送并在本地保留`,
              'warning',
            )
          }
          if (
            !silent &&
            outcome.conflictCopiesCount === 0 &&
            outcome.blockedImageNoteIds.length === 0
          ) {
            pushToast('云端同步完成', 'success')
          }
        },
        failed: (err, silent) => {
          const local = isLocalDbError(err)
          const message = err instanceof Error ? err.message : '同步失败，请稍后重试'
          const fault = err instanceof SyncFault ? err : new SyncFault('同步', { message })
          const kind = local ? 'other' : fault.kind
          const detail = local || kind === 'other' && !(err instanceof SyncFault) ? message : fault.detail
          if (local) setLocalSaveError(message)
          setSyncError(detail)
          setSyncState(!navigator.onLine || kind === 'offline' ? 'offline' : kind === 'expired' ? 'expired' : 'error')
          if (!local && (kind === 'network_transient' || kind === 'other')) {
            void maybeShowPausedHint(isPausedErrorText(message), isUnreachableSyncFailure(fault.info), valid)
          }
          if (!silent) pushToast(detail, 'error')
        },
      })
    },
    [
      accountConflict,
      flushAllDirtyNotes,
      isOnline,
      maybeShowPausedHint,
      notifyOtherTabs,
      pushToast,
      reloadNotesFromDb,
      supabaseClient,
      userId,
    ],
  )

  const handleAccountSessionDetected = useCallback(
    async (uid: string, email: string | null) => {
      if (userIdRef.current && uid !== userIdRef.current) flightRef.current.cancel()
      await flushAllDirtyNotes()
      const lastOwner = await getMeta('lastOwnerId')
      const localNotes = await getAllNotes()
      const pendingDeletes = await getPendingHardDeletes()

      const evaluation = evaluateAccountSwitch(lastOwner, uid, localNotes, pendingDeletes)

      if (evaluation.conflict) {
        setAccountConflict({
          ...evaluation.conflict,
          newUserEmail: email,
        })
        setSyncModalOpen(true)
        return
      }

      if (evaluation.previousOwnerToPurge) {
        await purgeAccountLocalCache(evaluation.previousOwnerToPurge)
      }

      if (evaluation.anonymousNotesToAdopt.length > 0) {
        const adopted = evaluation.anonymousNotesToAdopt.map((n) => ({
          ...n,
          ownerId: uid,
          syncStatus: 'pending' as const,
        }))
        await putNotes(adopted)
        pushToast(`已将本地 ${adopted.length} 篇笔记合并至当前账号并同步`, 'info')
      }

      if (evaluation.untouchedSeedIdsToDrop.length > 0) {
        await hardDeleteNotes(evaluation.untouchedSeedIdsToDrop)
      }

      await setMeta('lastOwnerId', uid)
      setAccountConflict(null)
      setUserId(uid)
      setUserEmail(email)
      await reloadNotesFromDb()
    },
    [flushAllDirtyNotes, pushToast, reloadNotesFromDb],
  )

  const retryFromPausedHint = useCallback(async () => {
    dismissPausedHint()
    if (supabaseClient && userId) {
      void triggerFullSync()
      return
    }
    if (supabaseClient) {
      try {
        const { data, error } = await supabaseClient.auth.getSession()
        if (!error && data?.session?.user) {
          await handleAccountSessionDetected(
            data.session.user.id,
            data.session.user.email ?? null,
          )
          setSyncState(navigator.onLine ? 'syncing' : 'offline')
          return
        }
      } catch {
        // Fall through to open CloudSyncModal so the user can sign in or probe manually.
      }
    }
    setSyncModalOpen(true)
  }, [dismissPausedHint, handleAccountSessionDetected, supabaseClient, triggerFullSync, userId])

  // Initial cold-start boot
  useEffect(() => {
    let mounted = true
    const boot = async () => {
      setLoading(true)
      setBootError(null)
      try {
        await flushRecoveryDraftsToDb()
        const initial = sortNotes(await seedInitialNotesIfNeeded())
        if (!mounted) return

        setNotes(initial)
        scheduleStorageCleanup()
        const restored = restoreTabs(initial, loadLibrary())
        setTabs(restored.ids)
        setActiveNoteId(restored.active)

        const lastSynced = await getMeta('lastSyncedAt')
        if (mounted && lastSynced) setLastSyncedAt(lastSynced)

        const client = getSupabaseClient()
        if (client) {
          try {
            const { data, error } = await client.auth.getSession()
            const session = data?.session
            if (error) {
              const lastOwner = await getMeta('lastOwnerId')
              if (!mounted) return
              setSyncState(lastOwner ? 'expired' : navigator.onLine ? 'local' : 'offline')
              if (lastOwner && navigator.onLine && !['expired','schema','limited'].includes(classify(error))) {
                void maybeShowPausedHint(isPausedErrorText(error.message || ''), true)
              }
            } else if (mounted && session?.user) {
              await handleAccountSessionDetected(
                session.user.id,
                session.user.email ?? null,
              )
              setSyncState(navigator.onLine ? 'syncing' : 'offline')
            } else if (mounted) {
              const lastOwner = await getMeta('lastOwnerId')
              setSyncState(lastOwner ? 'expired' : 'local')
              if (lastOwner && navigator.onLine) {
                void maybeShowPausedHint(false, true)
              }
            }
          } catch (err) {
            const lastOwner = await getMeta('lastOwnerId').catch(() => null)
            if (mounted) {
              setSyncState(lastOwner ? 'expired' : navigator.onLine ? 'local' : 'offline')
              if (lastOwner && navigator.onLine && !['expired','schema','limited'].includes(classify(err instanceof Error ? err : {}))) {
                const msg = err instanceof Error ? err.message : String(err ?? '')
                void maybeShowPausedHint(isPausedErrorText(msg), true)
              }
            }
          }
        }
      } catch (err) {
        if (mounted) {
          setBootError(formatLocalDbErrorMessage(err, '打开本地笔记库'))
        }
      } finally {
        if (mounted) setLoading(false)
      }
    }

    void boot()
    return () => {
      mounted = false
    }
  }, [bootAttempt, handleAccountSessionDetected])

  // Subscribe to Supabase Auth state changes
  useEffect(() => {
    if (!supabaseClient) return
    const {
      data: { subscription },
    } = supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        flightRef.current.cancel()
        if (intentionalSignOut.current) return
        setUserId(null)
        setSyncState('expired')
      } else if (event === 'SIGNED_IN' && session?.user) {
        if (userIdRef.current === session.user.id && !accountConflictRef.current) {
          setUserEmail(session.user.email ?? null)
          return
        }
        void handleAccountSessionDetected(session.user.id, session.user.email ?? null)
      } else if (event === 'TOKEN_REFRESHED' && session?.user) {
        setUserId(session.user.id)
        setUserEmail(session.user.email ?? null)
      }
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [handleAccountSessionDetected, supabaseClient])

  // Trigger initial sync once signed in & online
  useEffect(() => {
    if (supabaseClient && userId && isOnline && !loading && !accountConflict) {
      void triggerFullSync({ silent: true })
    }
  }, [supabaseClient, userId, isOnline, loading, accountConflict, triggerFullSync])

  // Subscribe to Supabase Realtime + reconnect wakeup
  useEffect(() => {
    if (!supabaseClient || !userId || accountConflict) return
    return subscribeToRemoteChanges({
      supabase: supabaseClient,
      userId,
      coordinator: coordinatorRef.current,
      onDataChanged: () => {
        void reloadNotesFromDb().catch(() => {})
      },
      onReconnect: () => {
        void triggerFullSync({ silent: true })
      },
    })
  }, [supabaseClient, userId, accountConflict, reloadNotesFromDb, triggerFullSync])

  const protectUnload = pendingEditor || pendingRight || isSavingLocally ||
    dirtyNotesRef.current.size > 0 || writing.current.size > 0

  // Online / offline / focus / blur / mobile visibilitychange listeners
  useEffect(() => {
    const triggerWakeSync = () => {
      if (!navigator.onLine || !supabaseClient || !userId) return
      const now = Date.now()
      if (now - lastWakeSyncAtRef.current < 1500) return
      lastWakeSyncAtRef.current = now
      void triggerFullSync({ silent: true })
    }
    const handleOnline = () => {
      setIsOnline(true)
      // Reconnect must bypass focus throttling even for a delete-only queue.
      lastWakeSyncAtRef.current = 0
      triggerWakeSync()
    }
    const handleOffline = () => {
      setIsOnline(false)
      if (userId) setSyncState('offline')
    }
    const handleFocus = () => {
      triggerWakeSync()
    }
    const handleBlur = () => {
      void flushAllDirtyNotes().catch(() => {})
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerWakeSync()
      } else if (document.visibilityState === 'hidden') {
        bridge.current?.flush()
        rightBridge.current?.flush()
        const dirtyList = [...writing.current.values(), ...dirtyNotesRef.current.values()]
        if (dirtyList.length > 0) {
          saveRecoveryDrafts(dirtyList)
        }
        void flushAllDirtyNotes().catch(() => {})
      }
    }
    const handlePageHide = (event: Event) => {
      bridge.current?.flush()
      rightBridge.current?.flush()
      const dirtyList = [...writing.current.values(), ...dirtyNotesRef.current.values()]
      if (dirtyList.length > 0) {
        saveRecoveryDrafts(dirtyList)
      }
      if (event.type === 'beforeunload' && (dirtyList.length || bridge.current?.dirty() || rightBridge.current?.dirty())) {
        event.preventDefault()
        event.returnValue = false
      }
      void flushAllDirtyNotes().catch(()=>{})
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('focus', handleFocus)
    window.addEventListener('blur', handleBlur)
    window.addEventListener('pagehide', handlePageHide)
    if (protectUnload) window.addEventListener('beforeunload', handlePageHide)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('focus', handleFocus)
      window.removeEventListener('blur', handleBlur)
      window.removeEventListener('pagehide', handlePageHide)
      window.removeEventListener('beforeunload', handlePageHide)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [flushAllDirtyNotes, supabaseClient, userId, triggerFullSync, protectUnload])


  // Keep share view in sync with browser history navigation
  useEffect(() => {
    const handlePopState = () => {
      setActiveShareTarget(parseShareFromLocation(window.location.search))
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  const scheduleCloudPush = useCallback(() => {
    if (!supabaseClient || !userId || !isOnline || accountConflict) return
    if (cloudPushTimerRef.current !== null) {
      window.clearTimeout(cloudPushTimerRef.current)
    }
    cloudPushTimerRef.current = window.setTimeout(() => {
      cloudPushTimerRef.current = null
      void triggerFullSync({ silent: true })
    }, 1200)
  }, [accountConflict, isOnline, supabaseClient, triggerFullSync, userId])

  const updateNoteWithDebounce = useCallback(
    (noteId: string, updater: (prev: Note) => Note) => {
      const baseNote =
        dirtyNotesRef.current.get(noteId) ??
        notesRef.current.find((n) => n.id === noteId)
      if (!baseNote) return

      const snapshot = claimSeedOwnership(baseNote, updater(baseNote), userIdRef.current)
      if (snapshot === baseNote) return

      if (baseNote.content !== snapshot.content) protectEditedImages(baseNote.content)
      if (!editBases.current.has(noteId)) editBases.current.set(noteId, baseNote)
      dirtyNotesRef.current.set(noteId, snapshot)
      notesRef.current = sortNotes(
        notesRef.current.map((n) => (n.id === noteId ? snapshot : n)),
      )
      setNotes((prev) =>
        sortNotes(prev.map((n) => (n.id === noteId ? snapshot : n))),
      )
      setIsSavingLocally(true)

      const existingTimer = saveTimersRef.current.get(noteId)
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer)
      }

      const timer = window.setTimeout(() => {
        void flushDirtyNoteNow(noteId).then(scheduleCloudPush).catch(() => {
          // The write path keeps the latest draft and reports storage failures.
        })
      }, 250)

      saveTimersRef.current.set(noteId, timer)
    },
    [flushDirtyNoteNow, scheduleCloudPush],
  )

  const handleSelectNote = useCallback(
    (nextId: string) => {
      if (rightBridge.current?.id === nextId && !rightBridge.current.flush()) return
      if (activeNoteIdRef.current && activeNoteIdRef.current !== nextId) {
        if (bridge.current && !bridge.current.flush()) return
        void flushDirtyNoteNow(activeNoteIdRef.current).catch(() => {})
      }
      setActiveNoteId(nextId)
    },
    [flushDirtyNoteNow],
  )

  const handleCreateNote = useCallback(async (files?:File[], here?:string, linkedTitle?:string, stay=false, initialBody?:string) => {
    const imported:Note[]=[]
    let missing=0, restored=0
    try {
      if (activeNoteIdRef.current) {
        await flushDirtyNoteNow(activeNoteIdRef.current)
      }
      for(const file of files??[undefined]){
      const result=await restoreMarkdownImages(file?await file.text():"")
      const {source}=result
      missing+=result.missing
      restored+=result.restored
      const now = new Date().toISOString()
      const targetFolder = here ?? selectedFolder ?? ''
      const newNote: Note = {
        id: generateId(),
        title: file?importTitle(file.name,source):linkedTitle ?? '',
        content: initialBody??source,
        folder: targetFolder,
        tags: initialBody===undefined && filter !== 'trash' && selectedTag ? [selectedTag] : [],
        isPinned: initialBody===undefined && filter === 'pinned',
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
        localRevision: 1,
        serverVersion: null,
        serverUpdatedAt: null,
        ownerId: userId,
        isSeed: false,
        syncStatus: 'pending',
        lastSyncedAt: null,
      }
      await putNote(newNote)
      editBases.current.delete(newNote.id)
      notifyOtherTabs(newNote.id)
      notesRef.current = sortNotes([newNote, ...notesRef.current])
      setNotes((prev) => sortNotes([newNote, ...prev]))
      imported.push(newNote)
      }
      if(!imported.length)return
      if (stay) {
        scheduleCloudPush()
        if(initialBody===undefined)pushToast('已新建并链接《' + linkedTitle + '》', 'success')
        return imported[0].id
      }
      if(files){pushToast('已导入 '+imported.length+' 篇笔记'+(restored?'，已还原 '+restored+' 张图片':'')+(missing?'，'+missing+' 处图片暂不可用，已保留原文':''),'success');setSearchQuery('');if(window.innerWidth<768)setSidebarOpen(false)}
      if (filter === 'trash') setFilter('all')
      if (here !== undefined) {
        setSearchQuery('')
        if (window.innerWidth < 768) setSidebarOpen(false)
      }
      setLibrary(undefined)
      setActiveNoteId(imported[0].id)
      if (viewMode === 'preview') setViewMode('live')
      scheduleCloudPush()
    } catch (err) {
      if(imported.length){setLibrary(undefined);setActiveNoteId(imported[0].id);scheduleCloudPush()}
      const msg = formatLocalDbErrorMessage(err, '新建笔记')
      setLocalSaveError(msg)
      pushToast(msg, 'error')
    }
  }, [
    filter,
    flushDirtyNoteNow,
    notifyOtherTabs,
    pushToast,
    scheduleCloudPush,
    selectedFolder,
    selectedTag,
    userId,
    viewMode,
  ])

  const handleCreateNoteFromScratchpad = useCallback(
    async (title: string, content: string) => {
      if (activeNoteIdRef.current) {
        await flushDirtyNoteNow(activeNoteIdRef.current)
      }
      const now = new Date().toISOString()
      const targetFolder = selectedFolder && selectedFolder !== '' ? selectedFolder : ''
      const newNote: Note = {
        id: generateId(),
        title,
        content,
        folder: targetFolder,
        tags: filter !== 'trash' && selectedTag ? [selectedTag] : [],
        isPinned: filter === 'pinned',
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
        localRevision: 1,
        serverVersion: null,
        serverUpdatedAt: null,
        ownerId: userId,
        isSeed: false,
        syncStatus: 'pending',
        lastSyncedAt: null,
      }
      await putNote(newNote)
      editBases.current.delete(newNote.id)
      notifyOtherTabs(newNote.id)
      notesRef.current = sortNotes([newNote, ...notesRef.current])
      setNotes((prev) => sortNotes([newNote, ...prev]))
      if (filter === 'trash') setFilter('all')
      setLibrary(undefined)
      setActiveNoteId(newNote.id)
      if (viewMode === 'preview') setViewMode('live')
      scheduleCloudPush()
      pushToast('已将灵感便签转为正式笔记', 'success')
    },
    [
      filter,
      flushDirtyNoteNow,
      notifyOtherTabs,
      pushToast,
      scheduleCloudPush,
      selectedFolder,
      selectedTag,
      userId,
      viewMode,
    ],
  )

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || null,
    [notes, activeNoteId],
  )

  const answers = useMemo(() => new Set<string>(), [activeNoteId])
  const editorBadgeJump = useRef<(m: BadgeMatch) => void>(null)
  const previewBadgeJump = useRef<(m: BadgeMatch) => void>(null)
  const registerEditorBadge = useCallback((jump: (m: BadgeMatch) => void) => { editorBadgeJump.current = jump }, [])
  const registerPreviewBadge = useCallback((jump: (m: BadgeMatch) => void) => { previewBadgeJump.current = jump }, [])
  const outlineHeadings = useMemo(
    () => currentIndex?.headings ?? extractOutlineHeadings(activeNote?.content || ''),
    [activeNote?.content,currentIndex],
  )

  // Folder lists & counts
  const { allFolders, folderCounts, allActiveNotesCount, ungroupedCount } = useMemo(() => {
    const { root, index } = buildTree(notes, customFolders)
    const allFolders = Array.from(index.keys())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    return {
      allFolders,
      folderCounts: Object.fromEntries(allFolders.map((f) => [f, index.get(f)!.notes.length])),
      allActiveNotesCount: notes.filter(n=>!n.isDeleted&&!isDictionaryNote(n,meta)).length,
      ungroupedCount: root.notes.length,
    }
  }, [notes, customFolders,meta])

  function handleCreateFolder(raw: string) {
    const path = normalizePath(raw)
    if (!path || allFolders.includes(path)) return pushToast('目录路径无效或已存在', 'info')
    setCustomFolders((prev) => [...prev, path])
    if (!tree) setSelectedFolder(path)
    pushToast('已创建目录「' + path + '」', 'success')
  }

  const batchBusy = useRef(false)
  async function batch(run: () => Promise<void>) {
    if (batchBusy.current) return
    batchBusy.current = true
    try {
      await flushAllDirtyNotes()
      if (userId !== userIdRef.current) throw new Error()
      await run()
    } catch (error) {
      pushToast(isLocalDbError(error) ? error.message : '操作未完成，请检查保存状态后重试', 'error')
    } finally {
      batchBusy.current = false
    }
  }

  function changeFolder(from: string, raw?: string) {
    const dest = normalizePath(raw)
    if (dest === from) return
    if (raw !== undefined && (!dest || containsPath(from, dest) || allFolders.includes(dest)))
      return pushToast('目录路径无效或已存在', 'info')
    const rewrite = (path: string) => rewritePath(path, from, dest)
    const affected = notes.filter((n) => rewrite(n.folder) !== n.folder)
    if (
      !dest &&
      !confirm(
        '删除目录「' +
          from +
          '」及全部子目录？其中 ' +
          affected.length +
          ' 篇笔记（含回收站 ' +
          affected.filter((n) => n.isDeleted).length +
          ' 篇）将移至未分组，内容与回收站状态保留。',
      )
    )
      return
    void batch(async () => {
      const before = notesRef.current.filter((n) => rewrite(n.folder) !== n.folder)
      if (accountConflictRef.current) throw new Error()
      const updated = await updateLibraryNotes(before, (n) =>
        claimSeedOwnership(
          n,
          {
            ...n,
            folder: rewrite(n.folder),
            isSeed: false,
            updatedAt: new Date().toISOString(),
            localRevision: n.localRevision + 1,
            syncStatus: 'pending' as const,
          },
          userIdRef.current,
        ),
      )
      before.forEach(n=>void takeSnapshot(n,'before-batch'))
      if (userId !== userIdRef.current) return
      // Preserve edits typed while IndexedDB was committing the folder change.
      const byId = new Map(
        updated.map((n) => {
          const dirty = dirtyNotesRef.current.get(n.id)
          if (!dirty) return [n.id, n] as const
          const merged = { ...dirty, folder: n.folder, localRevision: dirty.localRevision + 1 }
          editBases.current.set(n.id, n)
          dirtyNotesRef.current.set(n.id, merged)
          return [n.id, merged] as const
        }),
      )
      setNotes((prev) => sortNotes(prev.map((n) => byId.get(n.id) ?? n)))
      setLibraryMeta(prev => moveFolderPath(prev, from, dest || null))
      if (dest && supabaseClient && userId && isOnline) {
        const pairs = allFolders.filter(path => rewrite(path) !== path)
          .map(path => ({ from: path, to: rewrite(path) }))
        void migrateCollectionShareSources(supabaseClient, userId, pairs)
      }
      setCustomFolders((prev) => Array.from(new Set(prev.map(rewrite).filter(Boolean))))
      setSelectedFolder((prev) => (prev && containsPath(from, prev) ? rewrite(prev) || null : prev))
      notifyOtherTabs()
      scheduleCloudPush()
      pushToast(dest ? '已重命名目录' : '已删除目录，笔记已移至未分组', 'success')
    })
  }

  function showLibrary(path: string | null = null) {
    if (bridge.current && !bridge.current.flush()) return
    setOutlineOpen(false)
    if (window.innerWidth < 768) setSidebarOpen(false)
    if (!closeSplit()) return
    setVolume(undefined); showEntry(undefined)
    setLibrary(path)
    void flushAllDirtyNotes().catch(() => {})
  }

  function closeTab(id: string) {
    const rest = tabs.filter((t) => t !== id)
    if (activeNoteId === id) {
      if (bridge.current && !bridge.current.flush()) return
      const next = rest[Math.min(tabs.indexOf(id), rest.length - 1)] ?? recent(notes, meta, id)?.id
      if (next) handleSelectNote(next)
      else {
        showLibrary()
        setActiveNoteId(null)
      }
    }
    setTabs(rest)
  }

  function editLibrary(items: Note[], patch: (n: Note) => Partial<Note>, done?: () => void) {
    void batch(async () => {
      if (accountConflictRef.current) throw new Error()
      const ids = new Set(items.map((n) => n.id))
      const before = notesRef.current.filter((n) => ids.has(n.id))
      const updated = await updateLibraryNotes(before, (n) =>
        claimSeedOwnership(
          n,
          {
            ...n,
            ...patch(n),
            isSeed: false,
            updatedAt: new Date().toISOString(),
            localRevision: n.localRevision + 1,
            syncStatus: 'pending' as const,
          },
          userIdRef.current,
        ),
      )
      before.forEach(n=>void takeSnapshot(n,'before-batch'))
      if (userId !== userIdRef.current) return
      const byId = new Map(updated.map((n) => [n.id, n]))
      setNotes((prev) => sortNotes(prev.map((n) => byId.get(n.id) ?? n)))
      if (activeNoteId && byId.get(activeNoteId)?.isDeleted)
        setActiveNoteId(
          recent(
            notesRef.current.filter((n) => !ids.has(n.id)),
            meta,
          )?.id ?? null,
        )
      done?.()
      notifyOtherTabs()
      scheduleCloudPush()
    })
  }

  function previewSplit(id: string) {
    void batch(async () => {
      const note = notesRef.current.find((n) => n.id === id && !n.isDeleted)
      if (!note || !splitChapters(note.content).length)
        return pushToast('拆章需要至少 2 个一级标题（# 标题）', 'info')
      setSplitSource(note)
    })
  }

  function saveSplit(folder: string, parts: Chapter[]) {
    return batch(async () => {
      if (accountConflictRef.current) throw new Error()
      const original = notesRef.current.find((n) => n.id === splitSource?.id)
      if (
        !original ||
        original.isDeleted ||
        original.content !== splitSource?.content ||
        allFolders.includes(folder)
      ) {
        setSplitSource(null)
        return pushToast('原稿或目标目录已变化，请重新预览', 'info')
      }
      const now = new Date().toISOString()
      const copies: Note[] = parts.map((part) => ({
        ...original,
        ...part,
        folder,
        id: generateId(),
        ownerId: userId,
        isPinned: false,
        isSeed: false,
        createdAt: now,
        updatedAt: now,
        localRevision: 1,
        serverVersion: null,
        serverUpdatedAt: null,
        lastSyncedAt: null,
        syncStatus: 'pending',
      }))
      void takeSnapshot(original,'before-split')
      await putNotes(copies, [original])
      if (userId !== userIdRef.current) return
      setNotes((prev) => sortNotes([...copies, ...prev]))
      setSplitSource(null)
      setFilter('all')
      setSelectedFolder(null)
      setSelectedTag(null)
      setSearchQuery('')
      changeView(true)
      setSidebarOpen(window.innerWidth >= 768 && localStorage.getItem('inkflow_left_pinned') === 'true')
      scrollRatio.current = 0
      setLibrary(undefined)
      setActiveNoteId(copies[0].title === '00 · 前言' ? copies[1].id : copies[0].id)
      notifyOtherTabs()
      scheduleCloudPush()
      pushToast('已拆章，原笔记已保留', 'success')
    })
  }

  function exportFolder(path: string, items?: Note[], title = path) {
    void batch(async () => {
      const node = items ? { ...buildTree(items.map(n => ({...n,isDeleted:false}))).root, path, name: title }
        : buildTree(notesRef.current).index.get(path)
      if (!node?.count) return pushToast('目录中没有可导出的笔记', 'info')
      const { missingImages } = await exportAsMarkdown(
        directoryBook(node),
        supabaseClient,
        isOnline,
      )
      pushToast(
        '已导出目录《' +
          node.name +
          '》（共 ' +
          node.count +
          ' 篇笔记）' +
          (missingImages ? '，缺少 ' + missingImages + ' 张图片' : ''),
        'success',
      )
    })
  }

  function navigate(id: string, hit?: SearchHit) {
    void batch(async () => {
      if (!notesRef.current.some(n => n.id === id && !n.isDeleted)) return
      scrollRatio.current = 0
      setFilter('all')
      setSearchQuery('')
      setSelectedFolder(null)
      setSelectedTag(null)
      if (window.innerWidth < 768) setSidebarOpen(false)
      setLibrary(undefined)
      setActiveNoteId(id)
      setVolume(undefined); showEntry(undefined)
      setLocationHit(hit)
    })
  }

  const reference = pane && notes.find((n) => n.id === pane.id && !n.isDeleted)
  function closeSplit() {
    if (glossDirty.current && !confirm('放弃未保存的批注修改？')) return false
    if (rightBridge.current && !rightBridge.current.flush()) return false
    setPane(undefined)
    setPendingRight(false)
    return true
  }

  function openReference(id: string, edit = false) {
    if (!notesRef.current.some((n) => n.id === id && !n.isDeleted)) return
    if (!closeSplit()) return
    choose(false)
    setOutlineOpen(false)
    setLibrary(undefined)
    const next = resolveSplit({ mode: 'note', id, edit }, activeNoteId, innerWidth)
    if (next.mode === 'tab' || !activeNote || activeNote.isDeleted) {
      handleSelectNote(id)
      if (edit) setViewMode('live')
      if (innerWidth < 768) {
        setSidebarOpen(false)
        pushToast('已在顶部标签打开', 'info')
      }
      return
    }
    setPane(next)
  }

  // Mount the read-only view immediately when both IDs coincide, even before effects run.
  useEffect(() => {
    if (!pane) return
    if (!reference || !activeNote || activeNote.isDeleted) {
      setPane(undefined)
      setPendingRight(false)
      return
    }
    if (pane.mode !== 'note') return
    if (pane.edit && pane.id === activeNote.id) setPane({ ...pane, edit: false })
    const resize = () => {
      if (innerWidth < 768) openReference(pane.id, pane.edit)
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [pane, activeNote?.id, activeNote?.isDeleted, reference?.id])

  function patchReference(id: string, change: Partial<Note>) {
    updateNoteWithDebounce(id, (n) =>
      n.isDeleted
        ? n
        : {
            ...n,
            ...change,
            isSeed: false,
            updatedAt: new Date().toISOString(),
            localRevision: n.localRevision + 1,
            syncStatus: 'pending',
          },
    )
  }
  function currentSource(id: string) {
    if (bridge.current?.id === id && !bridge.current.flush()) throw Error('请先保存正文')
    if (rightBridge.current?.id === id && !rightBridge.current.flush())
      throw Error('请先保存对照笔记')
    const n = notesRef.current.find((n) => n.id === id && !n.isDeleted)
    if (!n) throw Error('原文已失效')
    return n
  }
  function splitFailure(e: unknown) {
    pushToast(e instanceof Error ? e.message : '未能安全写回，已保留原文', 'error')
  }
  function handleBlock(index: number, detach: boolean) {
    if (!activeNote) return
    try {
      const n = currentSource(activeNote.id)
      const block = blockSlice(n, index)
      if (detach) {
        if (glossDirty.current && !closeSplit()) return
        extract(block)
      } else if (closeSplit()) {
        setOutlineOpen(false)
        setPane({ mode: 'pin', id: n.id, index })
      }
    } catch (e) {
      splitFailure(e)
    }
  }
  async function saveEntry(title: string, folder: string, keep: boolean, selected = part) {
    const part = selected
    if (!part || batchBusy.current) return
    batchBusy.current = true
    try {
      await flushAllDirtyNotes()
      if (userId !== userIdRef.current || accountConflictRef.current)
        throw Error('请先解决账号冲突')
      if (part.gloss?.badge.mode === 'gloss' && !isDictionaryFolder(folder, meta))
        throw Error('请选择词典目录')
      if (notesRef.current.some((n) => !n.isDeleted && (!part.gloss || n.folder === folder) && titleKey(n.title) === titleKey(title)))
        throw Error('已存在同名笔记，请换一个词条名')
      const original = currentSource(part.id)
      const { content, entry } = extractEntry(original, part, title, keep)
      const now = new Date().toISOString()
      const source: Note | undefined =
        content === original.content
          ? undefined
          : claimSeedOwnership(
              original,
              {
                ...original,
                content,
                isSeed: false,
                updatedAt: now,
                localRevision: original.localRevision + 1,
                syncStatus: 'pending',
              },
              userIdRef.current,
            )
      const created: Note = {
        id: generateId(),
        title,
        folder,
        content: entry,
        tags: [],
        createdAt: now,
        updatedAt: now,
        localRevision: 1,
        isDeleted: false,
        isSeed: false,
        isPinned: false,
        ownerId: userId,
        serverVersion: null,
        serverUpdatedAt: null,
        lastSyncedAt: null,
        syncStatus: 'pending',
      }
      // Validate the original even when promotion only writes the new entry.
      await putNotes(source ? [created, source] : [created], [original])
      if (userId !== userIdRef.current) return
      notesRef.current = sortNotes([
        created,
        ...notesRef.current.map((n) => (source && n.id === source.id ? source : n)),
      ])
      setNotes(notesRef.current)
      extract(undefined)
      notifyOtherTabs()
      scheduleCloudPush()
      openReference(created.id, true)
    } catch (e) {
      splitFailure(e)
      throw e
    } finally {
      batchBusy.current = false
    }
  }

  const sourceFolder=activeNote?.folder??''
  function folderOf(id?: string) {
    return (id && notesRef.current.find(n=>n.id===id)?.folder) ?? sourceFolder
  }
  function lookup(word:string,id?:string){return findDictionaryEntry(word,folderOf(id),notesRef.current,meta)}
  function definition(word:string,id?:string) {
    const entry = lookup(word,id)
    if (!entry) return
    const subject = getDictionarySubject(entry.folder,meta)
    return {id:entry.id,title:entry.title,subject,
      color:colors[resolveDictionarySubjectColor(subject,meta)] || 'var(--accent)',
      lead:dictionaryLead(entry)}
  }
  async function dictionary(word:string,body='',source?:Gloss){
    const target=dictionaryAction(word,body,folderOf(source?.id),notesRef.current,meta)
    if(!target)return
    if('id' in target && target.id)return openReference(target.id)
    if(!source || (glossDirty.current&&!closeSplit()))return
    if(rightBridge.current&&!rightBridge.current.flush())return
    let selected: Extract
    try { selected=promote(currentSource(source.id),source) }
    catch(e){splitFailure(e);return}
    // saveEntry reports transaction failures to both the dialog and the toast.
    if (target.title) await saveEntry(target.title,target.folder,false,selected).catch(()=>{})
  }
  async function append(id:string,body:string) {
    try {
      const entry=currentSource(id)
      if(!isDictionaryNote(entry,meta) || !body.trim())return
      patchReference(id,{content:appendDictionaryNote(entry.content,body)})
      await flushDirtyNoteNow(id)
      if(pane?.mode!=='note'||pane.id!==id)openReference(id)
      pushToast('已追加至词典末尾','success')
    }catch(e){splitFailure(e)}
  }
  const review=useMemo(()=>dictionaryReview(pane,reference,notes,meta),[pane,reference,notes,meta])
  function followWiki(target: string, right = false) {
    const found = (right&&lookup(target))||notesRef.current.find(
      (n) => !n.isDeleted && titleKey(n.title) === titleKey(target),
    )
    if (found) return right ? openReference(found.id) : navigate(found.id)
    if (confirm('尚无《' + target + '》，新建并打开这篇笔记？')) {
      void handleCreateNote(undefined, activeNote?.folder, target)
    }
  }

  const searchLine = useRef<((line: number) => HTMLElement | null) | null>(null)
  useEffect(() => {
    if (!activeNote || locationHit?.id !== activeNote.id) return
    const { badgeIndex, bodyTerm } = locationHit
    if (badgeIndex === undefined && !bodyTerm) return
    const source = activeNote.content
    const badge = badgeIndex === undefined ? undefined : collectBadges(source)[badgeIndex]
    return settleSearch(() => {
      if (bridge.current?.id === activeNote.id)
        return bridge.current.searchTarget?.(badgeIndex, bodyTerm) ?? null
      if (!document.querySelector('.main-document .compat-trigger')) return null
      if (viewMode === 'preview') {
        const article = document.querySelector('.main-document [data-note-scroll] article')
        if (badge) return article?.querySelector<HTMLElement>('[data-badge-from="' + badge.from + '"]') ?? null
        return Array.from(article?.querySelectorAll<HTMLElement>('p,li,td,h1,h2,h3,pre') ?? [])
          .find(el => matchAt(el.textContent ?? '', bodyTerm!) >= 0) ?? null
      }
      const line = badge ? source.slice(0, badge.from).split('\n').length :
        source.split('\n').findIndex(text => matchAt(visibleText(text), bodyTerm!) >= 0) + 1
      return line ? searchLine.current?.(line) ?? null : null
    }, () => setLocationHit(undefined))
  }, [activeNote, locationHit, viewMode])

  const chapterNav = activeNote && (
    <div key={activeNote.id} className="note-end">
      <Backlinks meta={meta} notes={notes} note={activeNote} open={navigate} />
      <ChapterNav note={activeNote} notes={notes} open={navigate} />
    </div>
  )

  const handleMoveNoteToFolder = useCallback(
    (folderName: string, id = activeNote?.id) => {
      if (!id) return
      const cleaned = normalizePath(folderName)
      if (folderName && !cleaned) return pushToast('无效目录路径', 'info')
      if (cleaned) {
        setCustomFolders((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]))
      }
      updateNoteWithDebounce(id, (prev) => ({
        ...prev,
        folder: cleaned,
        isSeed: false,
        updatedAt: new Date().toISOString(),
        localRevision: prev.localRevision + 1,
        syncStatus: 'pending',
      }))
      pushToast(cleaned ? `已移入分组「${cleaned}」` : '已移至未分组', 'success')
    },
    [activeNote, pushToast, updateNoteWithDebounce],
  )

  const handleAddTag = useCallback(
    (rawTag: string) => {
      if (!activeNote || activeNote.isDeleted) return
      const cleaned = normalizeTag(rawTag)
      if (!cleaned) return
      updateNoteWithDebounce(activeNote.id, (prev) => {
        if (prev.tags.includes(cleaned)) return prev
        return {
          ...prev,
          tags: [...prev.tags, cleaned],
          isSeed: false,
          updatedAt: new Date().toISOString(),
          localRevision: prev.localRevision + 1,
          syncStatus: 'pending',
        }
      })
    },
    [activeNote, updateNoteWithDebounce],
  )

  const handleRemoveTag = useCallback(
    (tagToRemove: string) => {
      if (!activeNote || activeNote.isDeleted) return
      updateNoteWithDebounce(activeNote.id, (prev) => {
        if (!prev.tags.includes(tagToRemove)) return prev
        return {
          ...prev,
          tags: prev.tags.filter((t) => t !== tagToRemove),
          isSeed: false,
          updatedAt: new Date().toISOString(),
          localRevision: prev.localRevision + 1,
          syncStatus: 'pending',
        }
      })
    },
    [activeNote, updateNoteWithDebounce],
  )

  const handleTogglePin = useCallback(() => {
    if (!activeNote) return
    updateNoteWithDebounce(activeNote.id, (prev) => ({
      ...prev,
      isPinned: !prev.isPinned,
      isSeed: false,
      updatedAt: new Date().toISOString(),
      localRevision: prev.localRevision + 1,
      syncStatus: 'pending',
    }))
  }, [activeNote, updateNoteWithDebounce])

  const handleMoveToTrash = useCallback(() => {
    if (!activeNote) return
    if (bridge.current && !bridge.current.flush()) return
    const deletingId = activeNote.id
    updateNoteWithDebounce(deletingId, (prev) => ({
      ...prev,
      isDeleted: true,
      isPinned: false,
      isSeed: false,
      updatedAt: new Date().toISOString(),
      localRevision: prev.localRevision + 1,
      syncStatus: 'pending',
    }))
    setActiveNoteId(recent(notesRef.current, meta, deletingId)?.id ?? null)
    pushToast('已移入回收站', 'info')
  }, [activeNote, meta, pushToast, updateNoteWithDebounce])

  const handleRestoreFromTrash = useCallback(() => {
    if (!activeNote) return
    updateNoteWithDebounce(activeNote.id, (prev) => ({
      ...prev,
      isDeleted: false,
      isSeed: false,
      updatedAt: new Date().toISOString(),
      localRevision: prev.localRevision + 1,
      syncStatus: 'pending',
    }))
    pushToast('已恢复笔记', 'success')
  }, [activeNote, meta, pushToast, updateNoteWithDebounce])

  const permanentlyDeleteNotes = useCallback(
    async (targets: Note[]) => {
      if (targets.length === 0) return
      const ids = targets.map((t) => t.id)
      const removal = (async () => {
        for (const id of ids) await flushDirtyNoteNow(id)
        return deleteAndQueueNotes(targets)
      })()
      pendingWritesRef.current.add(removal)
      const localImages = await removal.finally(() => pendingWritesRef.current.delete(removal))
      await refreshDeletes().catch(console.warn)
      const nextList = sortNotes(notesRef.current.filter((n) => !ids.includes(n.id)))
      notesRef.current = nextList
      setNotes(nextList)
      setTabs((prev) => prev.filter((id) => !ids.includes(id)))
      for (const target of targets) collectRefs(target.content, localImages)
      await cleanupUnusedLocalImages(localImages, nextList).catch(console.warn)
      notifyOtherTabs()

      if (activeNoteIdRef.current && ids.includes(activeNoteIdRef.current)) {
        const fallback = nextList.find((n) => !n.isDeleted) || nextList[0] || null
        setActiveNoteId(fallback ? fallback.id : null)
      }

      pushToast(
        `已彻底删除 ${targets.length} 篇笔记`,
        'success',
      )

      if (supabaseClient && userId && isOnline) {
        void triggerFullSync({ silent: true })
      }
    },
    [flushDirtyNoteNow, refreshDeletes, isOnline, notifyOtherTabs, pushToast, supabaseClient, triggerFullSync, userId],
  )

  const handlePermanentDeleteCurrent = useCallback(() => {
    if (!activeNote) return
    void permanentlyDeleteNotes([activeNote]).catch(() => pushToast('删除失败，请重试', 'error'))
  }, [activeNote, permanentlyDeleteNotes, pushToast])

  const handleEmptyTrash = useCallback(() => {
    const trashed = notesRef.current.filter((n) => n.isDeleted)
    void permanentlyDeleteNotes(trashed).catch(() => pushToast('清空失败，请重试', 'error'))
  }, [permanentlyDeleteNotes, pushToast])

  const handleUploadImageFile = useCallback(
    async (file: File, insertAtSelection: (markdownToken: string, dimensions:ImageDimensions) => void, targetNoteId=activeNoteIdRef.current) => {
      if (!targetNoteId) return

      try {
        const localSaved = await saveImageLocally(file)
        insertAtSelection(localSaved.markdownToken,localSaved)

        if (supabaseClient && userId && isOnline) {
          setIsUploadingImage(true)
          try {
            const storagePath = await uploadLocalImageIdempotent(
              localSaved.id,
              userId,
              supabaseClient,
            )
            const fromUrl = `local-img://${localSaved.id}`
            const toUrl = `sb-img://${storagePath}`

            if (rightBridge.current?.id === targetNoteId && activeNoteIdRef.current !== targetNoteId) rightBridge.current.replace(fromUrl,toUrl)
            if (activeNoteIdRef.current === targetNoteId) {
              if(bridge.current)bridge.current.replace(fromUrl,toUrl)
              else editorReplaceCursorRef.current?.(fromUrl, toUrl)
            }

            updateNoteWithDebounce(targetNoteId, (prev) => {
              const nextContent = replaceMarkdownImageRef(prev.content, fromUrl, toUrl)
              if(nextContent===prev.content)return prev
              return {
                ...prev,
                content: nextContent,
                isSeed: false,
                updatedAt: new Date().toISOString(),
                localRevision: prev.localRevision + 1,
                syncStatus: 'pending',
              }
            })

            if (notesRef.current.some(n => n.id === targetNoteId && n.content.includes(toUrl))) {
              await flushDirtyNoteNow(targetNoteId)
              await cleanupUnusedLocalImage(localSaved.id, notesRef.current).catch(console.warn)
            }
          } catch {
            pushToast('图片已暂存本地，将在联网同步时自动上传至私有云端', 'warning')
          } finally {
            setIsUploadingImage(false)
          }
        } else if (userId && !isOnline) {
          pushToast('离线状态：图片已保存本地，联网后将自动上传', 'info')
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '插入图片失败', 'error')
      }
    },
    [flushDirtyNoteNow, isOnline, pushToast, supabaseClient, updateNoteWithDebounce, userId],
  )

  const handleOpenShare = useCallback(() => {
    if (!activeNote || activeNote.isDeleted) return
    void flushAllDirtyNotes().then(() => {
      if(activeNoteIdRef.current===activeNote.id)setShareModalOpen(true)
    }).catch(() => pushToast('保存失败，未打开分享。请保留当前草稿并重试。', 'error'))
  }, [activeNote, flushAllDirtyNotes, pushToast])

  const handleExitShareView = useCallback(() => {
    const cleanUrl = stripShareParamsFromUrl(window.location.href)
    window.history.replaceState({}, '', cleanUrl)
    setActiveShareTarget(null)
  }, [])

  const handleForkSharedNote = useCallback(
    async (snapshot: SharedNoteSnapshot, reader: SupabaseClient | null, allowedOrigin?: string) => {
      try {
        const { note: forkedNote, clonedImages, failedImages } =
          await forkSharedNoteToLocalNote({
            snapshot,
            ownerId: userId,
            isOnline,
            allowedOrigin,
          })

        await putNote(forkedNote)
        notesRef.current = sortNotes([forkedNote, ...notesRef.current])
        setNotes((prev) => sortNotes([forkedNote, ...prev]))
        notifyOtherTabs(forkedNote.id)
        setLibrary(undefined)
        setActiveNoteId(forkedNote.id)
        setFilter('all')
        setSelectedFolder(null)
        setSelectedTag(null)
        setSearchQuery('')
        if (viewMode === 'preview') setViewMode('live')

        window.history.replaceState(
          {},
          '',
          stripShareParamsFromUrl(window.location.href),
        )
        setActiveShareTarget(null)
        scheduleCloudPush()

        if (
          snapshot.mode === 'cloud' &&
          snapshot.shareToken &&
          reader &&
          isOnline
        ) {
          void incrementSharedNoteForkBestEffort(reader, snapshot.shareToken)
        }

        if (failedImages > 0) {
          pushToast(
            `已移植为独立副本（成功转存 ${clonedImages} 张图片，${failedImages} 张图片未能加载）`,
            'warning',
          )
        } else if (clonedImages > 0) {
          pushToast(
            `已移植到${userId ? '你的账号' : '本地笔记'}（已独立转存 ${clonedImages} 张图片）`,
            'success',
          )
        } else {
          pushToast(
            `已移植到${userId ? '你的账号' : '本地笔记'}，可自由修改且不会影响原作者`,
            'success',
          )
        }
      } catch {
        pushToast('移植笔记失败，请稍后重试', 'error')
      }
    },
    [
      isOnline,
      notifyOtherTabs,
      pushToast,
      scheduleCloudPush,
      userId,
      viewMode,
    ],
  )

  const handleExport = useCallback(
    async (format: 'md' | 'html' | 'pdf') => {
      if (!activeNote) return
      try {
        await flushAllDirtyNotes()
        const source=notesRef.current.find(n=>n.id===activeNote.id)
        if(!source)return
        const snapshot={...source,content:hydrateDictionaryGlosses(source.content,source.folder,notesRef.current,meta)}
        const res =
          format === 'md'
            ? await exportAsMarkdown(snapshot, supabaseClient, isOnline)
            : format === 'html'
              ? await exportAsHtml(snapshot, theme, typography.font, supabaseClient, isOnline, paper, highlight)
              : await exportAsPdf(snapshot, typography.font, supabaseClient, isOnline)

        if (res.missingImages > 0) {
          pushToast(
            `导出完成，但有 ${res.missingImages} 张未缓存的云端图片当前离线无法内联`,
            'warning',
          )
        } else if (format !== 'pdf') {
          pushToast('导出成功', 'success')
        }
      } catch (err) {
        pushToast(
          err instanceof Error ? `导出失败：${err.message}` : '导出失败',
          'error',
        )
      }
    },
    [activeNote, flushAllDirtyNotes, isOnline, pushToast, supabaseClient, theme, paper, highlight, typography.font, meta],
  )

  const handleSelectOutlineHeading = useCallback(
    (heading: HeadingItem, index: number) => {
      if(bridge.current)bridge.current.jump(heading.line)
      else if (viewMode === 'preview') {
        previewJumpToHeadingRef.current?.(index)
      } else {
        editorJumpToLineRef.current?.(heading.line)
      }
      if (window.innerWidth < 768) {
        setOutlineOpen(false)
      }
    },
    [viewMode],
  )

  const composing = useRef(false)
  const deferredMode = useRef<ViewMode | 'toggle' | null>(null)
  const changeMode = useCallback((mode: ViewMode | 'toggle') => {
    if (composing.current) deferredMode.current = mode
    else setViewMode(mode === 'toggle' ? toggleViewMode : mode)
  }, [])
  useEffect(() => {
    const start = () => { composing.current = true }
    const end = () => {
      composing.current = false
      const pending = deferredMode.current
      deferredMode.current = null
      if (pending) requestAnimationFrame(() => changeMode(pending))
    }
    document.addEventListener('compositionstart', start, true)
    document.addEventListener('compositionend', end, true)
    return () => {
      document.removeEventListener('compositionstart', start, true)
      document.removeEventListener('compositionend', end, true)
    }
  }, [changeMode])

  const chapters = useMemo(
    () => (volume ? volumeNotes(notes, meta, volume.folder) : []),
    [notes, meta, volume],
  )
  const entry = sideEntry ? notes.find((n) => n.id === sideEntry && !n.isDeleted) : undefined
  useEffect(() => {
    if (volume && !chapters.length && !loading) showLibrary()
  }, [volume, chapters.length, loading])
  const folder =
    activeNote &&
    (isDictionaryNote(activeNote, meta)
      ? '词典/' + getDictionarySubject(activeNote.folder, meta)
      : activeNote.folder)
  function canShare(path:string){
    return !isDictionaryFolder(path,meta)&&hasVolume(notes.filter(n=>!isDictionaryNote(n,meta)),meta,path,1)
  }
  function eligible(path: string) {
    return hasVolume(notes, meta, path, 2)
  }
  function valid(d: Destination) {
    return d.kind === 'note'
      ? notes.some((n) => n.id === d.noteId && !n.isDeleted)
      : hasVolume(notes, meta, d.folder, 1)
  }
  function openDestination(d: Destination, index?: number) {
    if ((bridge.current && !bridge.current.flush()) || !closeSplit()) return
    if (index !== undefined) nav.index = index
    setLibrary(undefined)
    setOutlineOpen(false)
    showEntry(undefined)
    setLocationHit(undefined)
    if (d.kind === 'note') {
      setVolume(undefined)
      handleSelectNote(d.noteId)
      if (index === undefined) setViewMode('live')
    } else {
      if (activeNoteId) void flushDirtyNoteNow(activeNoteId).catch(() => {})
      setVolume({ ...d })
    }
  }
  function readVolume(folder: string, chapterId?: string) {
    openDestination({ kind: 'glued', folder, chapterId })
  }
  function step(dir: number) {
    const i = nav.find(dir, valid)
    if (i >= 0) openDestination(nav.entries[i], i)
  }
  const historyButtons = (
    <nav className="nav-steps">
      {[-1, 1].map((dir) => (
        <button className="btn btn-tool"
          key={dir}
          title={dir < 0 ? '后退 Alt+←' : '前进 Alt+→'}
          disabled={nav.find(dir, valid) < 0}
          onClick={() => step(dir)}
        >
          {dir < 0 ? '‹' : '›'}
        </button>
      ))}
    </nav>
  )
  useEffect(() => {
    if (library !== undefined || loading || activeShareTarget) return
    if (volume) nav.visit({ ...volume })
    else if (activeNoteId) nav.visit({ kind: 'note', noteId: activeNoteId })
    refreshNav((n) => n + 1)
    const d = nav.current
    if (d?.kind !== 'note') return
    const restore = d.scrollTop
    let frame = 0,
      tries = 0
    function settle() {
      const el = document.querySelector<HTMLElement>('.main-document [data-note-scroll]')
      if (el) el.scrollTop = restore ?? 0
      else if (++tries < 60) frame = requestAnimationFrame(settle)
    }
    if (restore !== undefined) frame = requestAnimationFrame(settle)
    function scroll(e: Event) {
      if (
        e.target instanceof HTMLElement &&
        e.target.matches('.main-document [data-note-scroll]') &&
        d
      )
        d.scrollTop = e.target.scrollTop
    }
    document.addEventListener('scroll', scroll, true)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('scroll', scroll, true)
    }
  }, [volume, activeNoteId, library, loading, activeShareTarget, nav])
  useEffect(() => {
    if (activeShareTarget) return
    function keys(e: KeyboardEvent) {
      if (setupOpen) return
      if (e.isComposing) return
      const input = (e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true]')
      if (
        ((e.metaKey || e.ctrlKey) && (e.key === '/' || e.code === 'Slash')) ||
        (!input && e.key === '?')
      ) {
        e.preventDefault()
        e.stopPropagation()
        setHelp(!help)
        return
      }
      if (
        !e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') step(e.key === 'ArrowLeft' ? -1 : 1)
      else if (
        (!input || input.matches('.tiptap,.cm-content')) &&
        tabs.length &&
        (['BracketLeft', 'BracketRight'].includes(e.code) || ['[', ']'].includes(e.key))
      ) {
        const noteId = cycle(tabs, activeNoteId, e.code === 'BracketLeft' || e.key === '[' ? -1 : 1)
        if (volume || library !== undefined) openDestination({ kind: 'note', noteId })
        else handleSelectNote(noteId)
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  function chooseResult(hit: SearchHit) {
    setPalette(false)
    if (hit.id) return navigate(hit.id, hit)
    switch (hit.command) {
      case 'new':
        if (window.innerWidth < 768) setSidebarOpen(false)
        return void handleCreateNote()
      case 'view':
        changeView(!tree)
        setFocusMode(false)
        setSidebarOpen(true)
        return
      case 'mode': return changeMode('toggle')
      case 'split':
        if (activeNote && !activeNote.isDeleted) previewSplit(activeNote.id)
        else pushToast('请先打开一篇笔记', 'info')
        return
      case 'import': return importInput.current?.click()
      case 'export':
        if (activeNote) void handleExport('md')
        else pushToast('请先打开一篇笔记', 'info')
        return
      case 'auto': case 'none': case 'grid': case 'dots': return setPaper(hit.command)
      case 'morandi': case 'theme': return setHighlight(hit.command)
      case 'light': case 'sage': case 'kraft':
      case 'choco': case 'cyber': case 'kanagawa': return setTheme(hit.command)
    }
  }

  function openPalette() {
    if (bridge.current && !bridge.current.flush()) return
    setPalette(true)
  }
  useEffect(() => {
    if (activeShareTarget) return
    function shortcut(event: KeyboardEvent) {
      if (setupOpen) return
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey ||
          event.key.toLowerCase() !== 'k' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (palette) setPalette(false)
      else if (!document.querySelector('dialog[open]')) openPalette()
    }
    window.addEventListener('keydown', shortcut, true)
    return () => window.removeEventListener('keydown', shortcut, true)
  }, [activeShareTarget, palette, setupOpen])

  // Global keyboard shortcuts
  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if (setupOpen) return
      if (activeShareTarget) return
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return

      if (e.key === '\\') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
      } else if (e.key === '.') {
        e.preventDefault()
        setScratchpadOpen((v) => !v)
      } else if (e.shiftKey && e.key.toLowerCase() === 'e' && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        if (e.isComposing || e.keyCode === 229) deferredMode.current = 'toggle'
        else changeMode('toggle')
      } else if (e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setFocusMode((v) => {
          const next = !v
          if (next) {
            setSidebarOpen(false)
            setOutlineOpen(false)
          } else if (window.innerWidth >= 768) {
            setSidebarOpen(localStorage.getItem("inkflow_left_pinned") === "true")
          }
          return next
        })
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault()
        void flushAllDirtyNotes()
          .then(() => {
            if (supabaseClient && userId && isOnline) {
              void triggerFullSync()
            } else {
              pushToast('已保存至本地浏览器', 'success')
            }
          })
          .catch(() => {
            // handleLocalSaveFailure already preserved the draft and notified the user
          })
      }
    }

    window.addEventListener('keydown', handleGlobalKey)
    return () => window.removeEventListener('keydown', handleGlobalKey)
  }, [setupOpen, activeShareTarget, flushAllDirtyNotes, isOnline, pushToast, supabaseClient, triggerFullSync, userId])

  const handleConfigChanged = useCallback(async () => {
    await resetSupabaseClient()
    const nextClient = getSupabaseClient()
    setSupabaseClient(nextClient)
    setUserId(null)
    setUserEmail(null)
    setSyncError(null)
    setSyncState('local')
  }, [])

  const handleAuthSuccess = useCallback(async () => {
    const client = getSupabaseClient()
    if (!client) return
    setSupabaseClient(client)
    const { data } = await client.auth.getSession()
    if (data.session?.user) {
      await handleAccountSessionDetected(
        data.session.user.id,
        data.session.user.email ?? null,
      )
    }
  }, [handleAccountSessionDetected])

  const handleSignOut = useCallback(async (confirmed = false) => {
    const count = await signOutConfirmation(userId, confirmed, flushAllDirtyNotes,
      getAllNotes, refreshDeletes, dirtyNotesRef.current)
    if (count) return count
    flightRef.current.cancel()
    const oldUid = userId
    if (supabaseClient) {
      intentionalSignOut.current = true
      try {
        await supabaseClient.auth.signOut()
      } catch {
        // Ignore network errors during sign-out cleanup
      } finally {
        intentionalSignOut.current = false
      }
      await resetSupabaseClient()
      setSupabaseClient(getSupabaseClient())
    }
    try {
      if (oldUid) {
        await purgeAccountLocalCache(oldUid)
      } else {
        await clearImageCache()
      }
      await deleteMeta('lastOwnerId')
      await deleteMeta('lastSyncedAt')
    } catch (err) {
      const msg = formatLocalDbErrorMessage(err, '清理本地缓存')
      setLocalSaveError(msg)
      pushToast(msg, 'error')
    }
    setUserId(null)
    setUserEmail(null)
    setLastSyncedAt(null)
    setSyncError(null)
    setAccountConflict(null)
    setSyncState('local')
    await reloadNotesFromDb().catch(() => {})
    notifyOtherTabs()
  }, [flushAllDirtyNotes, refreshDeletes, notifyOtherTabs, pushToast, reloadNotesFromDb, supabaseClient, userId])

  const handleResolveAccountConflict = useCallback(
    async (action: 'discard_old' | 'cancel_switch') => {
      if (!accountConflict) return
      if (action === 'cancel_switch') {
        if (supabaseClient) {
          flightRef.current.cancel()
          intentionalSignOut.current = true
          try {
            await supabaseClient.auth.signOut()
          } catch {
            // Keep the previous account's local notes even if sign-out fails.
          } finally {
            intentionalSignOut.current = false
          }
        }
        setAccountConflict(null)
        setUserId(null)
        setUserEmail(null)
        setSyncError(null)
        setSyncState('local')
        pushToast('已退出新账号，原账号本地未同步笔记已保留', 'info')
        return
      }

      await purgeAccountLocalCache(accountConflict.previousOwnerId)
      await setMeta('lastOwnerId', accountConflict.newUserId)
      const nextUid = accountConflict.newUserId
      const nextEmail = accountConflict.newUserEmail
      setAccountConflict(null)
      await handleAccountSessionDetected(nextUid, nextEmail)
    },
    [accountConflict, handleAccountSessionDetected, pushToast, supabaseClient],
  )

  // Filtered sidebar lists & tag pool
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const n of notes) {
      if (n.isDeleted) continue
      for (const t of n.tags) set.add(t)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [notes])

  useEffect(() => {
    if (selectedTag && !allTags.includes(selectedTag)) {
      setSelectedTag(null)
    }
  }, [allTags, selectedTag])

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const tagQuery = q.startsWith('#') ? q.slice(1) : q
    return notes.filter((n) => {
      if (filter === 'trash') {
        if (!n.isDeleted) return false
      } else {
        if (n.isDeleted||(!q&&isDictionaryNote(n,meta))) return false
        if (filter === 'pinned' && !n.isPinned) return false
        if (!tree && selectedFolder !== null) {
          const noteFolder = normalizePath(n.folder)
          if (noteFolder !== selectedFolder) return false
        }
        if (selectedTag && !n.tags.includes(selectedTag)) return false
      }

      if (!q) return true
      return (
        n.title.toLowerCase().includes(q) ||
        visibleText(n.content).toLowerCase().includes(q) ||
        n.folder.toLowerCase().includes(q) ||
        (tagQuery ? n.tags.some((t) => t.toLowerCase().includes(tagQuery)) : false)
      )
    })
  }, [notes, filter, selectedFolder, selectedTag, searchQuery, tree,meta])

  const pendingCount = pendingWork(userId, notes, deletes, [...writing.current.values(), ...dirtyNotesRef.current.values()])

  const syncSummary: SyncStatusSummary = useMemo(() => {
    const configured = Boolean(getSupabaseConfig())
    if (!configured || (!userId && syncState !== 'expired')) {
      return {
        mode: 'local',
        state: 'local',
        pendingCount,
        lastSyncedAt,
        userEmail: null,
        userId: null,
      }
    }
    return {
      mode: 'cloud',
      state: !isOnline ? 'offline' : syncState,
      pendingCount,
      lastSyncedAt,
      errorMessage: syncError ?? undefined,
      userEmail,
      userId,
    }
  }, [isOnline, lastSyncedAt, pendingCount, syncError, syncState, userEmail, userId])

  if (loading) {
    return (
      <div className="app-height w-full flex items-center justify-center bg-[var(--bg-app)] text-[var(--text-muted)] text-sm">
        正在唤醒本地笔记库…
      </div>
    )
  }

  if (bootError) {
    return (
      <div className="app-height w-full flex items-center justify-center p-4 bg-[var(--bg-app)] text-[var(--text-primary)]">
        <div className="max-w-md w-full p-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-popover)] space-y-4">
          <div className="flex items-start gap-2.5 text-[var(--status-danger)]">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h1 className="text-base font-semibold">无法打开本地浏览器数据库</h1>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)] break-words">
                {bootError}
              </p>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            常见原因包括隐私/无痕模式存储受限、站点数据被清理或浏览器存储连接异常。可先点击重试；如仍失败请刷新页面或改用常规浏览器窗口。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                resetDbConnection()
                setBootAttempt((n) => n + 1)
              }}
              className="btn btn-primary"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>重试连接本地库</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn btn-secondary"
            >
              刷新页面
            </button>
          </div>
        </div>
      </div>
    )
  }

  const openSetup = () => {
    if (bridge.current && !bridge.current.flush()) return
    setSyncModalOpen(false)
    setSetupOpen(true)
  }
  const openCloud = () => getSupabaseConfig() ? setSyncModalOpen(true) : openSetup()
  const cloudProps = {
    syncSummary, accountConflict,
    onClose: () => { setSyncModalOpen(false); setSetupOpen(false) },
    onConfigChanged: handleConfigChanged,
    onAuthSuccess: handleAuthSuccess,
    onSyncNow: () => triggerFullSync(),
    onSignOut: handleSignOut,
    onResolveAccountConflict: handleResolveAccountConflict,
    onPausedDetected: () => void maybeShowPausedHint(true, true),
  }
  if (setupOpen) {
    return <CloudSetupPage {...cloudProps} />
  }
  const cloudModal = <CloudSyncModal {...cloudProps} isOpen={syncModalOpen}
    onSetup={openSetup} />

  if (activeShareTarget) {
    return (
      <>
        <SharedNoteView meta={meta} onCollection={(imported,color)=>{
          const folder=imported[0].folder.split('/')[0]
          notesRef.current=sortNotes([...imported,...notesRef.current])
          setNotes(prev=>sortNotes([...imported,...prev]))
          if(color)setLibraryMeta(prev=>({...prev,folderColors:{...prev.folderColors,[folder]:color}}))
          notifyOtherTabs(imported[0].id)
          scheduleCloudPush()
          handleExitShareView()
          showLibrary(folder)
          pushToast('整卷已保存至 '+folder,'success')
        }}
          target={activeShareTarget}
          supabase={supabaseClient}
          isCloudConfigured={Boolean(getSupabaseConfig())}
          userId={userId}
          userEmail={userEmail}
          isOnline={isOnline}
          onBackToNotes={handleExitShareView}
          onOpenCloudSync={openCloud}
          onForkNote={handleForkSharedNote}
        />

        {cloudModal}

        <CloudPausedDialog
          isOpen={pausedHintOpen}
          projectUrl={getSupabaseConfig()?.url || ''}
          onRetrySync={() => void retryFromPausedHint()}
          onDismiss={dismissPausedHint}
        />

        <ToastList toasts={toasts} onDismiss={dismissToast} />
      </>
    )
  }

  return (
    <Appearance.Provider value={{paper, setPaper, highlight, setHighlight}}>
    <SplitActions.Provider value={{
      readingVolume:!!volume,dictionary:volume?(word,_body,source)=>{
        const found=lookup(word,source?.id)
        if(found){if(innerWidth<768)openDestination({kind:'note',noteId:found.id});else showEntry(found.id)}
      }:dictionary,definition,append:volume?undefined:append,picker:()=>choose(true),note:openReference,block:handleBlock,
      gloss:g=>{if(!volume&&g.badge.mode!=='answer'&&closeSplit()){setOutlineOpen(false);setPane(g)}}
    }}>
    <div className="app-height w-full flex overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <DropEdge/>
      {vault==='backup'&&<BackupModal online={isOnline} sync={async () => {
        const previous = lastSyncSuccess.current
        await triggerFullSync({ silent: true })
        return !!lastSyncSuccess.current && lastSyncSuccess.current !== previous && userId === userIdRef.current
      }} key={userId??'local'} serialize={task=>coordinatorRef.current.runSerialized(task)} notes={notes} meta={meta} owner={userId} client={supabaseClient}
        close={()=>setVault(undefined)} changed={(add,remove,settings)=>{
          if(userId!==userIdRef.current)return
          if(settings)setLibraryMeta(settings)
          const ids=new Set(remove)
          notesRef.current=sortNotes([...add,...notesRef.current.filter(n=>!ids.has(n.id))])
          setNotes(notesRef.current)
          notifyOtherTabs()
          scheduleCloudPush()
        }}/>}
      {vault==='history'&&activeNote&&<SnapshotModal key={(userId??'local')+activeNote.id}
        note={activeNote} scope={userId??'local'} close={()=>setVault(undefined)}
        restore={(v,copy)=>void batch(async()=>{
          const current=notesRef.current.find(n=>n.id===v.noteId)
          if(!current||current.isDeleted||accountConflictRef.current)return
          if(v.scope!==(userId??'local'))return
          if(!copy&&!await takeSnapshot(current,'before-restore',v.scope)){
            pushToast('无法保存当前稿快照，已取消覆盖','error')
            return
          }
          if(userId!==userIdRef.current)return
          const next=restoredNote(current,v,copy)
          await putNotes([next],copy?[]:[current])
          if(userId!==userIdRef.current)return
          notesRef.current=sortNotes([next,...notesRef.current.filter(n=>n.id!==next.id)])
          setNotes(notesRef.current)
          setVault(undefined)
          if(copy){setActiveNoteId(next.id);setFilter('all');setLibrary(undefined)}
          notifyOtherTabs(next.id)
          scheduleCloudPush()
        })}/>}

      {choosing&&activeNote&&<ChooseReference current={activeNote.id} notes={notes} open={openReference} close={()=>choose(false)}/>}
      {part&&<ExtractDialog part={part} folder={part.gloss?resolveDictionaryFolder(notes.find(n=>n.id===part.id)?.folder??'',meta):notes.find(n=>n.id===part.id)?.folder??''} save={saveEntry} close={()=>extract(undefined)}/>}
      <input type="file" hidden multiple accept=".md,.markdown" ref={importInput}
        onChange={e => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) void handleCreateNote(files)
        }} />
      {palette && <CommandPalette openRight={openReference} subject={n=>isDictionaryNote(n,meta)?getDictionarySubject(n.folder,meta):""} isArchived={n => archived(meta,n)} notes={notes} close={() => setPalette(false)} select={chooseResult} />}
      {splitSource && (
        <SplitDialog
          note={splitSource}
          folders={allFolders}
          close={() => setSplitSource(null)}
          save={saveSplit}
        />
      )}
      {help&&<ShortcutHelpModal cloud={openCloud} samples={updateSamples} hasSamples={notes.some(n=>!n.isDeleted&&registered.includes(n.id))} close={()=>setHelp(false)}/>}
      {collectionFolder&&<CollectionShare key={collectionFolder+userId} folder={collectionFolder} notes={notes} meta={meta} client={supabaseClient} userId={userId} close={()=>shareVolume(undefined)} cloud={openCloud}/>}
      {volume&&chapters.length?<Suspense fallback={<div>打开合卷…</div>}><GluedReader actions={canShare(volume.folder)&&<button className="btn btn-tool" onClick={()=>shareVolume(volume.folder)}>分享合卷</button>} key={volume.folder} notes={chapters} start={volume} history={historyButtons}
        save={d=>{if(nav.current?.kind==='glued')Object.assign(nav.current,d)}} client={supabaseClient} online={isOnline}
        home={()=>showLibrary(volume.folder)} edit={noteId=>openDestination({kind:'note',noteId})}
        exit={()=>activeNoteId?openDestination({kind:'note',noteId:activeNoteId}):showLibrary()}/>
        {entry&&<aside className="glued-entry"><button className="btn btn-secondary" onClick={()=>showEntry(undefined)}>关闭词典 ×</button>
        <Suspense><MarkdownPreview readOnly noteId={entry.id} title={entry.title} content={entry.content} tags={entry.tags} supabase={supabaseClient} isOnline={isOnline}/></Suspense></aside>}</Suspense>:library !== undefined || !activeNote ? (
        <Library canShare={canShare} shareVolume={shareVolume} cloud={openCloud} help={()=>setHelp(true)} restore={()=>void updateSamples()} eligible={eligible} readVolume={readVolume} backup={()=>openVault('backup')} theme={theme} switchTheme={setTheme} notes={notes} folders={allFolders} meta={meta} save={setLibraryMeta}
          permanentDelete={async (targets) => {
            const requested = new Set(targets.map((note) => note.id))
            const current = notesRef.current.filter((note) => requested.has(note.id) && note.isDeleted)
            if (current.length !== requested.size) throw new Error('回收站已变化')
            await permanentlyDeleteNotes(current)
          }}
          initial={library ?? null} current={activeNote ?? undefined} open={navigate}
          create={(path,files) => void handleCreateNote(files,path)}
          forgetFolder={path => setCustomFolders(prev => prev.filter(p => !containsPath(path,p)))}
          newFolder={handleCreateFolder} rename={changeFolder} edit={editLibrary} exportBook={exportFolder}/>
      ) : <>
      {!focusMode && (
        <>
          <Sidebar
            onSearchAll={openPalette}
            owner={userId}
            tree={tree}
            changeView={changeView}
            onSplit={previewSplit}
            onMove={handleMoveNoteToFolder}
            onCreateHere={(path) => void handleCreateNote(undefined, path)}
            onExportFolder={exportFolder}
            onImport={(files) => void handleCreateNote(files)}
            isOpen={sidebarOpen}
            width={sidebarWidth}
            notes={filteredNotes}
            allActiveNotesCount={allActiveNotesCount}
            ungroupedCount={ungroupedCount}
            folderCounts={folderCounts}
            folders={allFolders.filter(p=>!isDictionaryFolder(p,meta))}
            selectedFolder={selectedFolder}
            activeNoteId={activeNoteId}
            searchQuery={searchQuery}
            filter={filter}
            selectedTag={selectedTag}
            allTags={allTags}
            theme={theme}
            typography={typography}
            syncSummary={syncSummary}
            onCloseMobile={() => {
              if (window.innerWidth < 768) setSidebarOpen(false)
            }}
            onCollapseDesktop={() => setSidebarOpen(false)}
            onCreateNote={() => void handleCreateNote()}
            onSelectNote={handleSelectNote}
            onChangeSearch={setSearchQuery}
            onChangeFilter={setFilter}
            onSelectFolder={setSelectedFolder}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={(o, n) => changeFolder(o, n)}
            onDeleteFolder={(f) => changeFolder(f)}
            onSelectTag={setSelectedTag}
            onEmptyTrash={handleEmptyTrash}
            onChangeTheme={setTheme}
            onChangeTypography={setTypography}
            onOpenSyncModal={openCloud}
          />
          {sidebarOpen && (
            <ResizeHandle
              ariaLabel="拖拽调整侧边栏宽度"
              className="hidden md:flex"
              onDragDelta={(deltaX) =>
                setSidebarWidth((w) => clampNumber(w + deltaX, 220, 420))
              }
              onNudge={(deltaX) =>
                setSidebarWidth((w) => clampNumber(w + deltaX, 220, 420))
              }
              onReset={() => setSidebarWidth(276)}
            />
          )}
        </>
      )}

      <main className="flex-1 flex flex-col min-w-0 h-full">
        <TopBar historyButtons={historyButtons} shortcuts={()=>setHelp(true)}
          readVolume={folder!=null&&eligible(folder)?()=>readVolume(folder,activeNote.id):undefined} onVault={openVault}
          onLibrary={showLibrary}
          onSplit={() => activeNote && previewSplit(activeNote.id)}
          note={activeNote}
          folders={allFolders}
          headingCount={outlineHeadings.length}
          sidebarOpen={sidebarOpen}
          outlineOpen={outlineOpen}
          focusMode={focusMode}
          viewMode={viewMode}
          onCreateNote={() => void handleCreateNote()}
          onToggleSidebar={() => {
            if (focusMode) {
              setFocusMode(false)
              setSidebarOpen(true)
            } else {
              setSidebarOpen((v) => !v)
            }
          }}
          onToggleOutline={() => setOutlineOpen((v) => !v)}
          onReadSource={()=>{
            if(!activeNote||bridge.current&&!bridge.current.flush())return false
            void flushDirtyNoteNow(activeNote.id).catch(()=>{})
            return true
          }}
          onChangeViewMode={changeMode}
          onToggleFocusMode={() => {
            setFocusMode((v) => {
              const next = !v
              if (next) {
                setSidebarOpen(false)
                setOutlineOpen(false)
              } else if (window.innerWidth >= 768) {
                setSidebarOpen(localStorage.getItem("inkflow_left_pinned") === "true")
              }
              return next
            })
          }}
          onTogglePin={handleTogglePin}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onMoveToTrash={handleMoveToTrash}
          onRestoreFromTrash={handleRestoreFromTrash}
          onPermanentDelete={handlePermanentDeleteCurrent}
          onOpenShare={handleOpenShare}
          onExport={(fmt) => void handleExport(fmt)}
        />

        {!focusMode && <NoteTabs notes={notes} ids={tabs} active={activeNoteId}
          select={handleSelectNote} close={closeTab} change={setTabs}
          add={() => { if (!bridge.current || bridge.current.flush()) void handleCreateNote(undefined,activeNote.folder) }} />}
        <div className="flex-1 flex min-h-0">
            <div className="main-document flex-1 flex min-w-0 min-h-0"
              onClickCapture={event => {
                const chip = (event.target as HTMLElement).closest<HTMLElement>('.wiki-chip[data-wiki]')
                if (chip?.dataset.wiki) {
                  event.preventDefault()
                  event.stopPropagation()
                  followWiki(chip.dataset.wiki,event.altKey||event.ctrlKey||event.metaKey)
                }
              }}
              onKeyDownCapture={event => {
                if (event.key === 'Enter' && (event.target as HTMLElement).matches('.wiki-chip'))
                  (event.target as HTMLElement).click()
              }}>
              <Suspense fallback={<div className="m-auto text-sm text-[var(--text-muted)]">打开笔记…</div>}>
              <TiptapEditor wikiNotes={notes} onWikiCreate={title=>void handleCreateNote(undefined,activeNote.folder,title,true)}
                chapterNav={chapterNav} onDiagnosticLine={line=>{
                setViewMode('live')
                requestAnimationFrame(()=>editorJumpToLineRef.current?.(line,true))
              }} key={activeNote.id} note={activeNote} bridge={bridge} onIndex={setDocIndex}
                allTags={allTags} readOnly={activeNote.isDeleted||viewMode==='preview'} supabase={supabaseClient}
                isOnline={isOnline} upload={handleUploadImageFile} onAddTag={handleAddTag} onRemoveTag={handleRemoveTag}
                onDirty={()=>setPendingEditor(true)}
                onTitleChange={title=>updateNoteWithDebounce(activeNote.id,prev=>({...prev,title,isSeed:false,
                  updatedAt:new Date().toISOString(),localRevision:prev.localRevision+1,syncStatus:'pending'}))}
                onContentChange={content=>{
                  setPendingEditor(false)
                  updateNoteWithDebounce(activeNote.id,prev=>prev.content===content?prev:({...prev,content,isSeed:false,
                    updatedAt:new Date().toISOString(),localRevision:prev.localRevision+1,syncStatus:'pending'}))
                }}>
                <div hidden={viewMode !== 'live'} className="w-full h-full min-w-0 min-h-0">
                  <MarkdownEditor searchLine={searchLine} chapterNav={chapterNav}
                    answers={answers} registerBadgeJump={registerEditorBadge}
                    noteId={activeNote.id}
                    title={activeNote.title}
                    content={activeNote.content}
                    tags={activeNote.tags}
                    allTags={allTags}
                    editorMode="live"
                    readOnly={activeNote.isDeleted || viewMode === 'preview'}
                    supabase={supabaseClient}
                    userId={userId}
                    isOnline={isOnline}
                    onTitleChange={(nextTitle) =>
                      updateNoteWithDebounce(activeNote.id, (prev) => ({
                        ...prev,
                        title: nextTitle,
                        isSeed: false,
                        updatedAt: new Date().toISOString(),
                        localRevision: prev.localRevision + 1,
                        syncStatus: 'pending',
                      }))
                    }
                    onContentChange={(nextContent) =>
                      updateNoteWithDebounce(activeNote.id, (prev) => ({
                        ...prev,
                        content: nextContent,
                        isSeed: false,
                        updatedAt: new Date().toISOString(),
                        localRevision: prev.localRevision + 1,
                        syncStatus: 'pending',
                      }))
                    }
                    onAddTag={handleAddTag}
                    onRemoveTag={handleRemoveTag}
                    onUploadImageFile={handleUploadImageFile}
                    onScrollRatioChange={ratio => { scrollRatio.current = ratio }}
                    registerContentReplace={(handler) => {
                      editorReplaceCursorRef.current = handler
                    }}
                    registerJumpToLine={(handler) => {
                      editorJumpToLineRef.current = handler
                    }}
                  />
                </div>
              {viewMode === 'preview' && (
                <div className="w-full h-full min-h-0">
                  <MarkdownPreview chapterNav={chapterNav}
                    answers={answers} registerBadgeJump={registerPreviewBadge}
                    noteId={activeNote.id}
                    title={activeNote.title}
                    content={activeNote.content}
                    tags={activeNote.tags}
                    allTags={allTags}
                    readOnly
                    supabase={supabaseClient}
                    userId={userId}
                    isOnline={isOnline}
                    scrollRatio={scrollRatio.current}
                    registerJumpToHeading={(handler) => {
                      previewJumpToHeadingRef.current = handler
                    }}
                  />
                </div>
              )}
              </TiptapEditor>
              </Suspense>
            </div>

          <WikiAction open={target=>followWiki(target,true)}/>
          {pane&&reference&&<SplitPane
            dictionaryBar={review&&<DictionaryBar review={review} meta={meta} openReference={openReference}/>}
            references={review&&<DictionaryReferences review={review} navigate={navigate}/>}
            pending={setPendingRight} draftDirty={glossDirty} key={pane.mode+pane.id+(pane.mode==='pin'?pane.index:'')} pane={pane} note={reference}
            same={reference.id===activeNote.id} bridge={rightBridge} supabase={supabaseClient} isOnline={isOnline}
            upload={(file,insert)=>handleUploadImageFile(file,insert,reference.id)} allTags={allTags}
            close={closeSplit} left={()=>{if(closeSplit())handleSelectNote(reference.id)}}
            swap={()=>{const next=swap(activeNote.id,pane);if(closeSplit()){handleSelectNote(next.left);setPane(next.right)}}}
            toggle={()=>{if(pane.mode==='note'&&closeSplit())setPane({...pane,edit:!pane.edit})}}
            change={patch=>patchReference(reference.id,patch)}
            saveGloss={body=>{
              if(pane.mode!=='gloss')return false
              try{
                if(!body.trim() && (pane.badge.mode!=='gloss'||!lookup(pane.word,pane.id)))throw Error('请填写正文')
                const original=currentSource(pane.id)
                patchReference(pane.id,{content:editGloss(original.content,pane,body)})
                setPane({...pane,badge:{...pane.badge,body}})
                return true
              }catch(e){splitFailure(e);return false}
            }}
            promote={()=>{if(pane.mode==='gloss')try{
              const found=pane.badge.mode==='gloss' && lookup(pane.word,pane.id)
              if(found)return openReference(found.id,true)
              extract(promote(currentSource(pane.id),pane))}catch(e){splitFailure(e)}}}
            follow={target=>followWiki(target,true)}/>}
          {!focusMode && (
            <OutlinePanel allowPin={!pane}
              isOpen={outlineOpen}
              noteId={activeNote.id}
              content={activeNote.content}
              badges={currentIndex?.badges}
              onSelectBadge={m => {
                if(bridge.current)bridge.current.jump(m.from)
                else if (viewMode !== 'preview') editorBadgeJump.current?.(m)
                else if (viewMode === 'preview') previewBadgeJump.current?.(m)
                if (window.innerWidth < 768) setOutlineOpen(false)
              }}
              headings={outlineHeadings}
              onSelectHeading={handleSelectOutlineHeading}
              onClose={() => setOutlineOpen(false)}
            />
          )}
        </div>

        <StatusBar
          onOpenCloudSync={openCloud}
          note={activeNote}
          isOnline={isOnline}
          documentStats={currentIndex?.stats}
          isSavingLocally={isSavingLocally||pendingEditor||pendingRight}
          localSaveError={localSaveError}
          isUploadingImage={isUploadingImage}
          syncSummary={syncSummary}
        />
      </main></>}

      {cloudModal}

      <CloudPausedDialog
        isOpen={pausedHintOpen}
        projectUrl={getSupabaseConfig()?.url || ''}
        onRetrySync={() => void retryFromPausedHint()}
        onDismiss={dismissPausedHint}
      />

      <ShareModal
        isOpen={shareModalOpen}
        note={shareModalOpen && activeNote ? {...activeNote,content:hydrateDictionaryGlosses(activeNote.content,activeNote.folder,notes,meta)} : activeNote}
        supabase={supabaseClient}
        userId={userId}
        isOnline={isOnline}
        isCloudConfigured={Boolean(getSupabaseConfig())}
        onClose={() => setShareModalOpen(false)}
        onOpenCloudSync={openCloud}
      />

      {!(volume && chapters.length) && (library === undefined || scratchpadOpen) && <ScratchpadWidget
        isOpen={scratchpadOpen}
        onToggle={() => setScratchpadOpen((v) => !v)}
        onClose={() => setScratchpadOpen(false)}
        onConvertToNote={(title, content) =>
          void handleCreateNoteFromScratchpad(title, content)
        }
      />}

      <ToastList toasts={toasts} onDismiss={dismissToast} />
    </div></SplitActions.Provider></Appearance.Provider>
  )
}

export default App
