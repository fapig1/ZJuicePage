import { alignHeading } from '../lib/alignHeading'
import { ScrollTools } from './ScrollTools'
import { collectBadges, dedupePastedBadges, flashBadge, type BadgeMatch } from '../lib/badges'
import { BadgeLayer, type BadgeNavigation } from './BadgeLayer'
import { BadgeEditorModal } from './BadgeEditorModal'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ImageIcon } from 'lucide-react'
import { undo } from '@codemirror/commands'
import { BlockMenu, type MenuBridge } from './BlockMenu'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createInkMarkdownLanguage,
  createLivePreviewExtension,
  imageMapField,
  inkHighlightStyle,
  setImageMapEffect,
} from '../lib/cmLivePreview'
import {
  computeBadgeChange, computeFormatChange,
  computeHighlightChange,
  getActiveHighlightColor,
} from '../lib/editorFormatting'
import { type HighlightColor, isHighlightColor } from '../lib/highlight'
import { resolveImageUrlMap } from '../lib/images'
import { extractMarkdownImageRefs } from '../lib/markdown'
import {
  BUBBLE_HALF_WIDTH,
  calculateSelectionBubblePos,
  getViewportBounds,
  isTouchOrPenInput,
  type SelectionBubblePos,
} from '../lib/overlayPosition'
import { EditorToolbar, type FormatAction } from './EditorToolbar'
import { TagBar } from './TagBar'

const externalSyncAnnotation = Annotation.define<boolean>()
const toolbarActionAnnotation = Annotation.define<boolean>()
const LAST_HIGHLIGHT_COLOR_KEY = 'inkflow_last_highlight_color'

function loadLastHighlightColor(): HighlightColor {
  try {
    const raw = window.localStorage.getItem(LAST_HIGHLIGHT_COLOR_KEY)
    if (raw && isHighlightColor(raw)) return raw
  } catch {
    // Ignore storage errors in restricted environments
  }
  return 'yellow'
}

function persistLastHighlightColor(color: HighlightColor): void {
  try {
    window.localStorage.setItem(LAST_HIGHLIGHT_COLOR_KEY, color)
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function computeSelectionBubblePos(
  view: EditorView,
  lastPointerType: string | null,
): SelectionBubblePos | null {
  const sel = view.state.selection.main
  if (sel.empty || !view.hasFocus || view.state.readOnly) return null

  const startCoords = view.coordsAtPos(sel.from)
  const endCoords = view.coordsAtPos(sel.to)
  if (!startCoords || !endCoords) return null

  return calculateSelectionBubblePos({
    startCoords,
    endCoords,
    editorRect: view.contentDOM.getBoundingClientRect(),
    viewport: getViewportBounds(),
    touch: isTouchOrPenInput(lastPointerType),
  })
}

interface MarkdownEditorProps extends BadgeNavigation {
  chapterNav?: React.ReactNode
  noteId: string
  title: string
  content: string
  tags: string[]
  allTags: string[]
  editorMode: 'live' | 'source'
  readOnly?: boolean
  supabase: SupabaseClient | null
  userId?: string | null
  isOnline: boolean
  onTitleChange: (nextTitle: string) => void
  onContentChange: (nextContent: string) => void
  onAddTag: (tag: string) => void
  onRemoveTag: (tag: string) => void
  onUploadImageFile: (
    file: File,
    insertAtSelection: (markdownToken: string) => void,
  ) => Promise<void>
  onScrollRatioChange?: (ratio: number) => void
  registerContentReplace?: (
    handler: (fromUrl: string, toUrl: string) => void,
  ) => void
  searchLine?: React.MutableRefObject<((line: number) => HTMLElement | null) | null>
  registerJumpToLine?: (handler: (lineNumber: number, highlight?:boolean) => void) => void
}

function handleSmartEnter(view: EditorView): boolean {
  const { state } = view
  if (state.readOnly) return false
  const sel = state.selection.main
  if (!sel.empty) return false

  const line = state.doc.lineAt(sel.from)
  const beforeCursor = line.text.slice(0, sel.from - line.from)

  const emptyMarker = beforeCursor.match(
    /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)$/,
  )
  if (emptyMarker) {
    view.dispatch({
      changes: { from: line.from, to: sel.from, insert: '' },
      selection: { anchor: line.from },
    })
    return true
  }

  const taskMatch = beforeCursor.match(/^(\s*)([-*+])\s+\[[ xX]\]\s+(.+)$/)
  if (taskMatch) {
    const insert = `\n${taskMatch[1]}${taskMatch[2]} [ ] `
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: { anchor: sel.from + insert.length },
      scrollIntoView: true,
    })
    return true
  }

  const bulletMatch = beforeCursor.match(/^(\s*)([-*+])\s+(.+)$/)
  if (bulletMatch) {
    const insert = `\n${bulletMatch[1]}${bulletMatch[2]} `
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: { anchor: sel.from + insert.length },
      scrollIntoView: true,
    })
    return true
  }

  const orderedMatch = beforeCursor.match(/^(\s*)(\d+)([.)])\s+(.+)$/)
  if (orderedMatch) {
    const nextNum = Number(orderedMatch[2]) + 1
    const insert = `\n${orderedMatch[1]}${nextNum}${orderedMatch[3]} `
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: { anchor: sel.from + insert.length },
      scrollIntoView: true,
    })
    return true
  }

  return false
}

export function MarkdownEditor({
  noteId,
  title,
  content,
  tags,
  allTags,
  editorMode,
  readOnly = false,
  supabase,
  userId = null,
  isOnline,
  onTitleChange,
  onContentChange,
  onAddTag,
  onRemoveTag,
  onUploadImageFile,
  onScrollRatioChange,
  registerContentReplace,
  answers, registerBadgeJump, registerJumpToLine, searchLine,
  chapterNav,
}: MarkdownEditorProps) {
  const editorHostRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const matches = useMemo(() => editorMode === 'live' ? collectBadges(content) : [], [content, editorMode])
  const [modal, setModal] = useState<{ match?: BadgeMatch; state: EditorState; mode?: 'note'|'answer' }>()
  const [ready,setReady] = useState('')
  const bridge = useRef<MenuBridge>({})
  const [focused,setFocused] = useState(false)
  const [phone,setMobile] = useState(false)
  const [touch,setTouch] = useState(()=>isTouchOrPenInput() || !!window.matchMedia?.('(pointer: coarse)').matches)
  const mobile = phone || touch
  const [cursor,setCursor] = useState<number>()
  const showBadge = useRef<((pos:number)=>void)|null>(null)
  const gloss = touch && cursor!==undefined ? matches.find(m=>m.badge.mode==='gloss'&&m.innerFrom<=cursor&&cursor<=m.innerTo) : undefined
  const restoreFocus = useRef(false)
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 639px)')
    const update = () => setMobile(media?.matches ?? window.innerWidth < 640)
    update()
    media?.addEventListener?.('change',update)
    return () => media?.removeEventListener?.('change',update)
  }, [])
  const [warning, setWarning] = useState(false)
  useEffect(() => { setModal(undefined); setWarning(false) }, [noteId])
  useEffect(() => {
    if (!warning) return
    const timer = window.setTimeout(() => setWarning(false), 3200)
    return () => clearTimeout(timer)
  }, [warning])
  const preservedSelRef = useRef<{ from: number; to: number; anchor: number; head: number } | null>(null)
  const toolbarInteractingRef = useRef(false)
  const submenuOpenRef = useRef(false)
  const toolbarReleaseTimerRef = useRef<number | null>(null)

  const clearToolbarReleaseTimer = useCallback(() => {
    if (toolbarReleaseTimerRef.current !== null) {
      window.clearTimeout(toolbarReleaseTimerRef.current)
      toolbarReleaseTimerRef.current = null
    }
  }, [])

  const isToolbarProtected = useCallback(() => {
    return (
      toolbarInteractingRef.current ||
      submenuOpenRef.current ||
      Boolean(document.activeElement?.closest('.ink-tools'))
    )
  }, [])

  const snapshotSelection = useCallback((view: EditorView | null) => {
    if (!view) return
    const sel = view.state.selection.main
    if (!sel.empty) {
      preservedSelRef.current = {
        from: sel.from,
        to: sel.to,
        anchor: sel.anchor,
        head: sel.head,
      }
    }
  }, [])

  const handleToolbarInteractStart = useCallback(() => {
    clearToolbarReleaseTimer()
    toolbarInteractingRef.current = true
    snapshotSelection(viewRef.current)
  }, [clearToolbarReleaseTimer, snapshotSelection])

  const handleToolbarInteractEnd = useCallback(() => {
    clearToolbarReleaseTimer()
    toolbarReleaseTimerRef.current = window.setTimeout(() => {
      toolbarReleaseTimerRef.current = null
      toolbarInteractingRef.current = false
    }, 450)
  }, [clearToolbarReleaseTimer])

  const handleToolbarMenuOpenChange = useCallback((open: boolean) => {
    submenuOpenRef.current = open
  }, [])

  const restorePreservedSelection = useCallback((view: EditorView): boolean => {
    if (!view.state.selection.main.empty) return false
    const snap = preservedSelRef.current
    if (!snap) return false
    const docLen = view.state.doc.length
    if (snap.from < 0 || snap.from >= snap.to || snap.to > docLen) {
      preservedSelRef.current = null
      return false
    }
    const anchor = Math.min(Math.max(0, snap.anchor), docLen)
    const head = Math.min(Math.max(0, snap.head), docLen)
    if (anchor === head) {
      preservedSelRef.current = null
      return false
    }
    // Restore selection via CM6 dispatch only; never call empty view.focus() beforehand
    view.dispatch({
      selection: { anchor, head },
    })
    return true
  }, [])

  const openBadge = useCallback((match?: BadgeMatch, mode?: 'note'|'answer') => {
    const view = viewRef.current
    if (!view || view.state.readOnly) return
    if (!match && !mode) {
      restorePreservedSelection(view)
    }
    const state = view.state
    const { from, to } = state.selection.main
    const existing = match ?? collectBadges(state.doc.toString()).find(m =>
      from !== to && ((m.innerFrom === from && m.innerTo === to) || (m.from === from && m.to === to)))
    setModal({ match: existing, state, mode })
  }, [restorePreservedSelection])
  const hadModal = useRef(false)
  useEffect(() => {
    if (hadModal.current && !modal && !readOnly) viewRef.current?.focus()
    hadModal.current = !!modal
  }, [modal, readOnly])
  function applyBadge(action: Parameters<typeof computeBadgeChange>[1]) {
    const view = viewRef.current
    if (!view) return
    // Guard against doc edits while modal is open, but tolerate mobile focus collapse on dialog textarea focus
    const spec = modal && !modal.state.doc.eq(view.state.doc)
      ? null
      : computeBadgeChange(modal ? modal.state : view.state, action)
    setModal(undefined)
    if (!spec) setWarning(true)
    else view.dispatch({ ...spec, scrollIntoView: true, userEvent: 'input.badge' })
  }
  useEffect(() => {
    registerBadgeJump?.(m => {
      const view = viewRef.current
      if (!view || m.to > view.state.doc.length) return
      const pos = m.innerFrom === m.innerTo ? m.to : m.innerFrom
      view.dispatch({ selection: { anchor: pos, head: Math.max(pos, m.innerTo) },
        effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
      view.focus()
      requestAnimationFrame(() => flashBadge(view.dom.querySelector<HTMLElement>(
        '[data-badge-from="' + m.from + '"]') ?? view.domAtPos(pos).node.parentElement?.closest<HTMLElement>('.cm-line')))
    })
  }, [registerBadgeJump])
  const liveCompartmentRef = useRef(new Compartment())
  const readOnlyCompartmentRef = useRef(new Compartment())
  const contentRef = useRef(content)
  contentRef.current = content

  const onContentChangeRef = useRef(onContentChange)
  onContentChangeRef.current = onContentChange
  const onUploadImageFileRef = useRef(onUploadImageFile)
  onUploadImageFileRef.current = onUploadImageFile
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly

  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const [lastHighlightColor, setLastHighlightColor] = useState<HighlightColor>(
    loadLastHighlightColor,
  )
  const lastHighlightColorRef = useRef<HighlightColor>(lastHighlightColor)
  lastHighlightColorRef.current = lastHighlightColor
  const [activeHighlightColor, setActiveHighlightColor] = useState<HighlightColor | null>(null)
  const [selectionBubble, setSelectionBubble] = useState<SelectionBubblePos | null>(null)
  const dragDepthRef = useRef(0)
  const activeObjectUrlsRef = useRef<string[]>([])
  const lastPointerTypeRef = useRef<string | null>(null)

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen' || e.pointerType === 'mouse') {
        lastPointerTypeRef.current = e.pointerType
        if (e.pointerType !== 'mouse') setTouch(true)
      }
      if (!(e.target instanceof Element && e.target.closest('.ink-tools'))) {
        clearToolbarReleaseTimer()
        toolbarInteractingRef.current = false
      }
    }
    const handleTouchStart = (e: TouchEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.ink-tools'))) {
        clearToolbarReleaseTimer()
        toolbarInteractingRef.current = false
      }
    }
    document.addEventListener('pointerdown', handlePointerDown, { capture: true, passive: true })
    document.addEventListener('touchstart', handleTouchStart, { capture: true, passive: true })
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, { capture: true })
      document.removeEventListener('touchstart', handleTouchStart, { capture: true })
      clearToolbarReleaseTimer()
    }
  }, [clearToolbarReleaseTimer])

  const syncSelectionUi = useCallback((view: EditorView) => {
    setActiveHighlightColor(getActiveHighlightColor(view.state))
    if (readOnlyRef.current) {
      setSelectionBubble(null)
      return
    }
    const nextPos = computeSelectionBubblePos(view, lastPointerTypeRef.current)
    setSelectionBubble((prev) => {
      if (!nextPos) return prev === null ? prev : null
      if (
        prev &&
        prev.placement === nextPos.placement &&
        Math.abs(prev.top - nextPos.top) < 1 &&
        Math.abs(prev.left - nextPos.left) < 1
      ) {
        return prev
      }
      return nextPos
    })
  }, [])

  const insertTokenAtCursor = useCallback((token: string) => {
    const view = viewRef.current
    if (!view) {
      const cur = contentRef.current
      onContentChangeRef.current(
        `${cur}${cur.endsWith('\n') || !cur ? '' : '\n'}${token}\n`,
      )
      return
    }
    const sel = view.state.selection.main
    const prevChar = sel.from > 0 ? view.state.doc.sliceString(sel.from - 1, sel.from) : '\n'
    const leading = sel.from > 0 && prevChar !== '\n' ? '\n' : ''
    const wrapped = `${leading}${token}\n`
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: wrapped },
      selection: { anchor: sel.from + wrapped.length },
      scrollIntoView: true,
    })
    view.focus()
  }, [])

  const applyFormat = useCallback((action: FormatAction) => {
    const view = viewRef.current
    if (!view || readOnlyRef.current) return

    restorePreservedSelection(view)
    const tr = computeFormatChange(view.state, action)
    if (tr) {
      view.dispatch({
        ...tr,
        annotations: toolbarActionAnnotation.of(true),
      })
    }
    view.focus()
  }, [restorePreservedSelection])

  const applyHighlight = useCallback((color: HighlightColor | 'clear') => {
    const view = viewRef.current
    if (!view || readOnlyRef.current) return

    if (color !== 'clear') {
      lastHighlightColorRef.current = color
      setLastHighlightColor(color)
      persistLastHighlightColor(color)
    }

    restorePreservedSelection(view)
    const tr = computeHighlightChange(view.state, color)
    if (tr) {
      view.dispatch({
        ...tr,
        annotations: toolbarActionAnnotation.of(true),
      })
    }
    view.focus()
  }, [restorePreservedSelection])

  const handleImageFiles = useCallback(
    (files: FileList | File[]) => {
      if (readOnlyRef.current) return
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
      for (const file of list) {
        void onUploadImageFileRef.current(file, insertTokenAtCursor)
      }
    },
    [insertTokenAtCursor],
  )

  // Mount / remount CodeMirror 6 per noteId (clean per-note undo history!)
  useEffect(() => {
    const host = editorHostRef.current
    if (!host) return

    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
    preservedSelRef.current = null
    submenuOpenRef.current = false
    toolbarInteractingRef.current = false
    clearToolbarReleaseTimer()
    setActiveHighlightColor(null)
    setSelectionBubble(null)

    const liveComp = liveCompartmentRef.current
    const readOnlyComp = readOnlyCompartmentRef.current

    const state = EditorState.create({
      doc: contentRef.current,
      extensions: [
        history(),
        createInkMarkdownLanguage(),
        inkHighlightStyle,
        imageMapField,
        EditorView.lineWrapping,
        cmPlaceholder('开始写点什么吧… 支持 Typora 实时渲染与直接粘贴图片'),
        liveComp.of(createLivePreviewExtension(editorMode === 'live')),
        readOnlyComp.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        EditorView.clipboardInputFilter.of((text, state) =>
          dedupePastedBadges(text, state.doc.toString())),
        keymap.of([
          { key: 'Mod-Shift-m', run: () => { openBadge(); return true } },
          {
            key: 'Mod-b',
            run: () => {
              applyFormat('bold')
              return true
            },
          },
          {
            key: 'Mod-i',
            run: () => {
              applyFormat('italic')
              return true
            },
          },
          {
            key: 'Mod-Shift-k',
            run: () => {
              applyFormat('link')
              return true
            },
          },
          {
            key: 'Mod-Shift-h',
            run: () => {
              if (readOnlyRef.current) return false
              applyHighlight(lastHighlightColorRef.current)
              return true
            },
          },
          {
            key: 'Tab',
            run: (view) => {
              if (view.state.readOnly) return false
              const sel = view.state.selection.main
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: '  ' },
                selection: { anchor: sel.from + 2 },
              })
              return true
            },
          },
          {
            key: 'Enter',
            run: handleSmartEnter,
          },
          ...historyKeymap,
          ...defaultKeymap,
        ]),
        EditorView.domEventHandlers({
          paste(event) {
            if (readOnlyRef.current) return false
            const files = event.clipboardData?.files
            if (files && files.length > 0) {
              const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'))
              if (imgs.length > 0) {
                event.preventDefault()
                handleImageFiles(imgs)
                return true
              }
            }
            return false
          },
        }),
        EditorView.updateListener.of((update) => {
          if (
            update.docChanged &&
            !update.transactions.every((tr) => tr.annotation(externalSyncAnnotation))
          ) {
            onContentChangeRef.current(update.state.doc.toString())
          }
          if (update.docChanged || update.selectionSet || update.focusChanged) {
            const protectedToolbar = isToolbarProtected()
            const mainSel = update.state.selection.main
            const isToolbarAction =
              update.docChanged &&
              update.transactions.some((tr) => tr.annotation(toolbarActionAnnotation))

            if (update.docChanged) {
              if (isToolbarAction && !mainSel.empty) {
                preservedSelRef.current = {
                  from: mainSel.from,
                  to: mainSel.to,
                  anchor: mainSel.anchor,
                  head: mainSel.head,
                }
              } else {
                preservedSelRef.current = null
              }
            } else if (!mainSel.empty) {
              preservedSelRef.current = {
                from: mainSel.from,
                to: mainSel.to,
                anchor: mainSel.anchor,
                head: mainSel.head,
              }
            } else if (update.selectionSet && !protectedToolbar) {
              preservedSelRef.current = null
            }

            if (protectedToolbar && !update.view.hasFocus) {
              if (update.docChanged) {
                setActiveHighlightColor(getActiveHighlightColor(update.state))
                if (!isToolbarAction) setSelectionBubble(null)
              }
              return
            }
            if (protectedToolbar && !update.docChanged && mainSel.empty) return
            if (update.focusChanged && !update.view.hasFocus && !protectedToolbar) {
              preservedSelRef.current = null
            }
            setCursor(update.state.selection.main.empty ? update.state.selection.main.head : undefined)
            setFocused(update.view.hasFocus)
            bridge.current.update?.(update)
            syncSelectionUi(update.view)
            if (update.docChanged) setSelectionBubble(null)
          }
        }),
      ],
    })

    const view = new EditorView({
      state,
      parent: host,
    })
    viewRef.current = view
    setFocused(false)
    setReady(noteId)
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // Only recreate CM6 instance when switching notes so history & scroll remain intact
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  // Instant mode switching (live <-> source) without remounting
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: liveCompartmentRef.current.reconfigure(
        createLivePreviewExtension(editorMode === 'live'),
      ),
    })
  }, [editorMode])

  // Instant readOnly toggling (Trash restore/delete)
  useEffect(() => {
    if (readOnly) {
      preservedSelRef.current = null
      submenuOpenRef.current = false
      toolbarInteractingRef.current = false
      clearToolbarReleaseTimer()
      setSelectionBubble(null)
      restoreFocus.current = true
    }
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    })
    if (!readOnly && restoreFocus.current) {
      restoreFocus.current = false
      view.focus()
    }
  }, [readOnly])

  useEffect(() => {
    const handleResize = () => setSelectionBubble(null)
    const handleViewportResize = () => {
      const view = viewRef.current
      if (!view || readOnlyRef.current) return
      syncSelectionUi(view)
    }
    window.addEventListener('resize', handleResize)
    const vv = window.visualViewport
    vv?.addEventListener('resize', handleViewportResize)
    return () => {
      window.removeEventListener('resize', handleResize)
      vv?.removeEventListener('resize', handleViewportResize)
    }
  }, [syncSelectionUi])

  // Sync external doc updates (preview checkbox toggle, cloud sync, etc.)
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current !== content) {
      const sel = view.state.selection.main
      const clampedAnchor = Math.min(sel.anchor, content.length)
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
        selection: { anchor: clampedAnchor },
        annotations: externalSyncAnnotation.of(true),
      })
    }
  }, [content])

  const imageRefsKey = useMemo(() => {
    const { localIds, sbPaths } = extractMarkdownImageRefs(content)
    return `${localIds.join('\u0000')}\u0001${sbPaths.join('\u0000')}`
  }, [content])

  // Async resolve local-img:// and sb-img:// blobs into CM6 imageMapField
  useEffect(() => {
    let active = true

    void resolveImageUrlMap(contentRef.current, supabase, isOnline).then(
      ({ urlMap, objectUrls }) => {
        if (!active) {
          for (const url of objectUrls) URL.revokeObjectURL(url)
          return
        }
        const prevUrls = activeObjectUrlsRef.current
        activeObjectUrlsRef.current = objectUrls
        viewRef.current?.dispatch({
          effects: setImageMapEffect.of(urlMap),
        })
        for (const url of prevUrls) {
          URL.revokeObjectURL(url)
        }
      },
    )

    return () => {
      active = false
    }
  }, [imageRefsKey, supabase, userId, isOnline, noteId])

  useEffect(() => {
    return () => {
      for (const url of activeObjectUrlsRef.current) {
        URL.revokeObjectURL(url)
      }
      activeObjectUrlsRef.current = []
    }
  }, [])

  // Surgical background URL replacement without clobbering cursor
  useEffect(() => {
    if (!registerContentReplace) return
    registerContentReplace((fromUrl: string, toUrl: string) => {
      const view = viewRef.current
      if (!view) return
      const docStr = view.state.doc.toString()
      const changes: { from: number; to: number; insert: string }[] = []
      let idx = docStr.indexOf(fromUrl)
      while (idx !== -1) {
        changes.push({ from: idx, to: idx + fromUrl.length, insert: toUrl })
        idx = docStr.indexOf(fromUrl, idx + fromUrl.length)
      }
      if (changes.length === 0) return
      const currentMap = view.state.field(imageMapField, false)
      const existingBlobUrl = currentMap?.get(fromUrl)
      const effects = existingBlobUrl
        ? [setImageMapEffect.of(new Map(currentMap).set(toUrl, existingBlobUrl))]
        : undefined
      view.dispatch({
        changes,
        effects,
        annotations: externalSyncAnnotation.of(true),
      })
    })
  }, [registerContentReplace])

  // Outline jump-to-line support
  useEffect(() => {
    if (!searchLine) return
    searchLine.current = number => {
      const view = viewRef.current
      if (!view) return null
      const line = view.state.doc.line(Math.min(number, view.state.doc.lines))
      if (line.from < view.viewport.from || line.from > view.viewport.to) {
        view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
        return null
      }
      const node = view.domAtPos(line.from).node
      return (node instanceof HTMLElement ? node : node.parentElement)?.closest<HTMLElement>('.cm-line') ?? null
    }
    return () => { searchLine.current = null }
  }, [searchLine])

  useEffect(() => {
    if (!registerJumpToLine) return
    let stopJump: (() => void) | undefined
    registerJumpToLine((lineNumber: number, highlight=false) => {
      const view = viewRef.current
      if (!view) return
      const clampedLine = Math.min(Math.max(1, lineNumber), view.state.doc.lines)
      const line = view.state.doc.line(clampedLine)
      view.dispatch({
        selection: { anchor: line.from, head:highlight?line.to:line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 48 }),
      })
      view.focus()
      stopJump?.()
      const root = scrollContainerRef.current
      const doc = view.state.doc
      if (root && !highlight)
        stopJump = alignHeading(root, () =>
          viewRef.current === view && view.state.doc === doc ? view.coordsAtPos(line.from)?.top : undefined,
        )
    })
    return () => stopJump?.()
  }, [registerJumpToLine])

  return (
    <div
      className="relative flex flex-col h-full min-h-0 bg-[var(--bg-app)]"
      onDragEnter={(e) => {
        if (readOnly) return
        if (e.dataTransfer.types.includes('Files')) {
          dragDepthRef.current += 1
          setIsDraggingOver(true)
        }
      }}
      onDragLeave={() => {
        if (dragDepthRef.current > 0) {
          dragDepthRef.current -= 1
          if (dragDepthRef.current === 0) {
            setIsDraggingOver(false)
          }
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
        }
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0
        setIsDraggingOver(false)
        if (readOnly) return
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault()
          handleImageFiles(e.dataTransfer.files)
        }
      }}
    >
      <BadgeLayer touch={touch} showBadge={showBadge} host={editorHostRef} matches={matches} noteId={noteId} answers={answers}
        onEdit={readOnly ? undefined : openBadge}
        onDelete={readOnly ? undefined : m => applyBadge({ type: 'delete', from: m.from })} />
      {warning && <div role="status" className="fixed top-16 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-[var(--bg-surface)] p-3 shadow-[var(--shadow-popover)] text-sm">
        请在同一行选择完整文字或标记，避开代码和跨界选区。
      </div>}
      {modal && <BadgeEditorModal noteId={noteId}
        word={modal.state.sliceDoc(modal.match?.innerFrom ?? modal.state.selection.main.from,
          modal.match?.innerTo ?? modal.state.selection.main.to)}
        attached={modal.match ? modal.match.innerFrom !== modal.match.innerTo : !modal.state.selection.main.empty}
        initial={modal.match?.badge} defaultMode={modal.mode}
        color={modal.match ? (modal.match.explicitColor ? modal.match.color : undefined)
          : getActiveHighlightColor(modal.state) ?? undefined}
        onClose={() => setModal(undefined)}
        onDelete={modal.match && (() => applyBadge({ type: 'delete', from: modal.match!.from }))}
        onSave={(badge, color) => applyBadge(modal.match
          ? { type: 'edit', from: modal.match.from, badge, color: color ?? null }
          : { type: modal.state.selection.main.empty ? 'anchor' : 'attach', badge, color: color ?? null })} />}
      {!readOnly && ready === noteId && <BlockMenu key={noteId} editor={viewRef} bridge={bridge}
        mobile={mobile} format={applyFormat} badge={mode=>openBadge(undefined,mode)}
        image={file=>handleImageFiles([file])}/>}
      {!readOnly && (mobile ? focused : selectionBubble) && <EditorToolbar
        mobile={mobile} tablet={touch&&!phone} hasGloss={!!gloss}
        top={selectionBubble?.top ?? 0}
        left={(selectionBubble?.left ?? BUBBLE_HALF_WIDTH) - BUBBLE_HALF_WIDTH}
        placement={selectionBubble?.placement}
        dismiss={()=>setSelectionBubble(null)}
        focusEditor={()=>viewRef.current?.focus()}
        onInteractStart={handleToolbarInteractStart}
        onInteractEnd={handleToolbarInteractEnd}
        onMenuOpenChange={handleToolbarMenuOpenChange}
        onBadge={()=>gloss ? showBadge.current?.(gloss.from) : openBadge()} onInsert={()=>bridge.current.insert?.()}
        onUndo={()=>{if(viewRef.current) undo(viewRef.current)}}
        activeHighlightColor={activeHighlightColor} lastHighlightColor={lastHighlightColor}
        onFormat={applyFormat} onHighlight={applyHighlight} onPickImage={file=>handleImageFiles([file])}
      />}

      <div
        data-note-scroll="" ref={scrollContainerRef}
        onScroll={(e) => {
          setSelectionBubble(null)
          bridge.current.close?.()
          if (!onScrollRatioChange) return
          const target = e.currentTarget
          const maxScroll = target.scrollHeight - target.clientHeight
          if (maxScroll > 0) {
            onScrollRatioChange(target.scrollTop / maxScroll)
          }
        }}
        style={mobile && focused && !readOnly ? {marginBottom: 'calc(40px + env(safe-area-inset-bottom))'} : undefined}
        className="flex-1 paper-canvas outline-scroll overflow-y-auto px-4 sm:px-10 py-4 sm:py-6"
      >
        <ScrollTools root={scrollContainerRef} reading={false} jump={()=>{
          const view=viewRef.current
          if(!view||readOnly)return
          const end=view.state.doc.length
          view.dispatch({selection:{anchor:end},effects:EditorView.scrollIntoView(end,{y:'end'})})
          view.focus()
        }}/>
        <div className="max-w-[var(--editor-content-max-width,760px)] mx-auto flex flex-col min-h-full">
          <input
            type="text"
            value={title}
            readOnly={readOnly}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="无标题笔记"
            className="w-full bg-transparent border-none outline-none text-2xl sm:text-3xl font-bold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] tracking-tight mb-2 font-writing"
          />

          <TagBar
            key={noteId}
            tags={tags}
            allTags={allTags}
            readOnly={readOnly}
            onAddTag={onAddTag}
            onRemoveTag={onRemoveTag}
          />

          <div
            ref={editorHostRef}
            className="ink-cm-host flex-1 min-h-[60vh]"
            onMouseDown={(e) => {
              if (e.button !== 0 || readOnlyRef.current || toolbarInteractingRef.current) return
              const view = viewRef.current
              if (!view) return
              const target = e.target as Node | null
              if (target && !view.contentDOM.contains(target)) {
                e.preventDefault()
                view.dispatch({
                  selection: { anchor: view.state.doc.length },
                })
                view.focus()
              }
            }}
          />
        </div>
        {chapterNav}
      </div>

      {isDraggingOver && (
        <div className="absolute inset-3 z-20 rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-app)]/90 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none ink-fade-in">
          <ImageIcon className="w-10 h-10 text-[var(--accent)]" />
          <p className="text-sm font-medium text-[var(--text-primary)]">
            松开鼠标即可插入图片
          </p>
        </div>
      )}
    </div>
  )
}
