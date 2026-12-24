import { collectBadges, dedupePastedBadges, flashBadge, type BadgeMatch } from '../lib/badges'
import { BadgeLayer, type BadgeNavigation } from './BadgeLayer'
import { BadgeEditorModal } from './BadgeEditorModal'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Bold, Eraser, ImageIcon, Italic } from 'lucide-react'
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
import { HIGHLIGHT_PALETTE, type HighlightColor, isHighlightColor } from '../lib/highlight'
import { resolveImageUrlMap } from '../lib/images'
import { extractMarkdownImageRefs } from '../lib/markdown'
import { EditorToolbar, type FormatAction } from './EditorToolbar'
import { TagBar } from './TagBar'

const externalSyncAnnotation = Annotation.define<boolean>()
const LAST_HIGHLIGHT_COLOR_KEY = 'inkflow_last_highlight_color'
const BUBBLE_HALF_WIDTH = 148
const BUBBLE_HEIGHT = 40
const BUBBLE_GAP = 10
const BUBBLE_VIEWPORT_MARGIN = 8

interface SelectionBubblePos {
  top: number
  left: number
  placement: 'above' | 'below'
}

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

function computeSelectionBubblePos(view: EditorView): SelectionBubblePos | null {
  const sel = view.state.selection.main
  if (sel.empty || !view.hasFocus || view.state.readOnly) return null

  const startCoords = view.coordsAtPos(sel.from)
  const endCoords = view.coordsAtPos(sel.to)
  if (!startCoords || !endCoords) return null

  const vw = window.innerWidth || 1024
  const isMultiLine = Math.abs(endCoords.top - startCoords.top) > 4
  const editorRect = view.contentDOM.getBoundingClientRect()
  const rawCenterX = isMultiLine
    ? editorRect.left + editorRect.width / 2
    : (Math.min(startCoords.left, endCoords.left) +
        Math.max(startCoords.right, endCoords.right)) /
      2

  const effectiveHalf = Math.min(BUBBLE_HALF_WIDTH, Math.max(0, vw / 2 - BUBBLE_VIEWPORT_MARGIN))
  const left = Math.min(
    Math.max(effectiveHalf + BUBBLE_VIEWPORT_MARGIN, rawCenterX),
    Math.max(effectiveHalf + BUBBLE_VIEWPORT_MARGIN, vw - effectiveHalf - BUBBLE_VIEWPORT_MARGIN),
  )

  const topEdge = Math.min(startCoords.top, endCoords.top)
  const bottomEdge = Math.max(startCoords.bottom, endCoords.bottom)
  const canPlaceAbove = topEdge - BUBBLE_HEIGHT - BUBBLE_GAP >= BUBBLE_VIEWPORT_MARGIN

  return canPlaceAbove
    ? { top: topEdge - BUBBLE_GAP, left, placement: 'above' }
    : { top: bottomEdge + BUBBLE_GAP, left, placement: 'below' }
}

interface MarkdownEditorProps extends BadgeNavigation {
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
  registerJumpToLine?: (handler: (lineNumber: number) => void) => void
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
  answers, registerBadgeJump, registerJumpToLine,
}: MarkdownEditorProps) {
  const editorHostRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const matches = useMemo(() => editorMode === 'live' ? collectBadges(content) : [], [content, editorMode])
  const [modal, setModal] = useState<{ match?: BadgeMatch; state: EditorState }>()
  const [warning, setWarning] = useState(false)
  useEffect(() => { setModal(undefined); setWarning(false) }, [noteId])
  useEffect(() => {
    if (!warning) return
    const timer = window.setTimeout(() => setWarning(false), 3200)
    return () => clearTimeout(timer)
  }, [warning])
  const openBadge = useCallback((match?: BadgeMatch) => {
    const state = viewRef.current?.state
    if (!state || state.readOnly) return
    const { from, to } = state.selection.main
    const existing = match ?? collectBadges(state.doc.toString()).find(m =>
      from !== to && ((m.innerFrom === from && m.innerTo === to) || (m.from === from && m.to === to)))
    setModal({ match: existing, state })
  }, [])
  function applyBadge(action: Parameters<typeof computeBadgeChange>[1]) {
    const view = viewRef.current
    if (!view) return
    const spec = modal && (!modal.state.doc.eq(view.state.doc) ||
      !modal.state.selection.eq(view.state.selection)) ? null : computeBadgeChange(view.state, action)
    setModal(undefined)
    if (!spec) setWarning(true)
    else view.dispatch({ ...spec, scrollIntoView: true, userEvent: 'input.badge' })
    view.focus()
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

  const syncSelectionUi = useCallback((view: EditorView) => {
    setActiveHighlightColor(getActiveHighlightColor(view.state))
    if (readOnlyRef.current) {
      setSelectionBubble(null)
      return
    }
    const nextPos = computeSelectionBubblePos(view)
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

    const tr = computeFormatChange(view.state, action)
    if (tr) {
      view.dispatch(tr)
    }
    view.focus()
  }, [])

  const applyHighlight = useCallback((color: HighlightColor | 'clear') => {
    const view = viewRef.current
    if (!view || readOnlyRef.current) return

    if (color !== 'clear') {
      lastHighlightColorRef.current = color
      setLastHighlightColor(color)
      persistLastHighlightColor(color)
    }

    const tr = computeHighlightChange(view.state, color)
    if (tr) {
      view.dispatch(tr)
    }
    view.focus()
  }, [])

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
            key: 'Mod-k',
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
            syncSelectionUi(update.view)
          }
        }),
      ],
    })

    const view = new EditorView({
      state,
      parent: host,
    })
    viewRef.current = view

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
      setSelectionBubble(null)
    }
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    })
  }, [readOnly])

  useEffect(() => {
    const handleResize = () => setSelectionBubble(null)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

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
    if (!registerJumpToLine) return
    registerJumpToLine((lineNumber: number) => {
      const view = viewRef.current
      if (!view) return
      const clampedLine = Math.min(Math.max(1, lineNumber), view.state.doc.lines)
      const line = view.state.doc.line(clampedLine)
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 48 }),
      })
      view.focus()
    })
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
      <BadgeLayer host={editorHostRef} matches={matches} noteId={noteId} answers={answers}
        onEdit={readOnly ? undefined : openBadge}
        onDelete={readOnly ? undefined : m => applyBadge({ type: 'delete', from: m.from })} />
      {warning && <div role="status" className="fixed top-16 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-[var(--bg-surface)] p-3 shadow-lg text-sm">
        请在同一行选择完整文字或标记，避开代码和跨界选区。
      </div>}
      {modal && <BadgeEditorModal attached={modal.match ? modal.match.innerFrom !== modal.match.innerTo : !modal.state.selection.main.empty}
        initial={modal.match?.badge}
        color={modal.match ? (modal.match.explicitColor ? modal.match.color : undefined)
          : getActiveHighlightColor(modal.state) ?? undefined}
        onClose={() => { setModal(undefined); viewRef.current?.focus() }}
        onDelete={modal.match && (() => applyBadge({ type: 'delete', from: modal.match!.from }))}
        onSave={(badge, color) => applyBadge(modal.match
          ? { type: 'edit', from: modal.match.from, badge, color: color ?? null }
          : { type: modal.state.selection.main.empty ? 'anchor' : 'attach', badge, color: color ?? null })} />}
      <EditorToolbar
        onBadge={() => openBadge()}
        disabled={readOnly}
        activeHighlightColor={activeHighlightColor}
        lastHighlightColor={lastHighlightColor}
        onFormat={applyFormat}
        onHighlight={applyHighlight}
        onPickImage={(file) => handleImageFiles([file])}
      />

      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          setSelectionBubble(null)
          if (!onScrollRatioChange) return
          const target = e.currentTarget
          const maxScroll = target.scrollHeight - target.clientHeight
          if (maxScroll > 0) {
            onScrollRatioChange(target.scrollTop / maxScroll)
          }
        }}
        className="flex-1 overflow-y-auto px-4 sm:px-10 py-4 sm:py-6"
      >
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
              if (e.button !== 0 || readOnlyRef.current) return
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
      </div>

      {!readOnly && selectionBubble && (
        <div
          style={{
            position: 'fixed',
            top: `${selectionBubble.top}px`,
            left: `${selectionBubble.left}px`,
            transform:
              selectionBubble.placement === 'above'
                ? 'translate(-50%, -100%)'
                : 'translate(-50%, 0)',
            zIndex: 50,
          }}
        >
          <div
            role="toolbar"
            aria-label="选区快捷高亮"
            className={`flex items-center gap-1 px-2 py-1.5 max-w-[calc(100vw-16px)] overflow-x-auto ink-no-scrollbar rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-soft)] select-none ${
              selectionBubble.placement === 'above'
                ? 'ink-popover-up-in'
                : 'ink-dropdown-in'
            }`}
          >
            <button type="button" className="shrink-0 text-xs px-1" onMouseDown={e => e.preventDefault()}
              onClick={() => openBadge()}>插标记</button>
            <button
              type="button"
              title="加粗 (Ctrl/Cmd+B)"
              aria-label="加粗"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyFormat('bold')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="斜体 (Ctrl/Cmd+I)"
              aria-label="斜体"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyFormat('italic')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>

            <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5 shrink-0" />

            {HIGHLIGHT_PALETTE.map((item) => {
              const isActive = activeHighlightColor === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  title={`${item.label} · ${item.hint}`}
                  aria-label={`高亮 ${item.label}`}
                  aria-pressed={isActive}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyHighlight(item.id)}
                  style={{ backgroundColor: item.swatch }}
                  className={`w-4 h-4 mx-0.5 rounded-full transition-transform hover:scale-110 cursor-pointer shrink-0 ${
                    isActive
                      ? 'ring-2 ring-offset-2 ring-[var(--text-primary)] ring-offset-[var(--bg-surface)]'
                      : 'ring-1 ring-black/15'
                  }`}
                />
              )
            })}

            {activeHighlightColor && (
              <>
                <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5 shrink-0" />
                <button
                  type="button"
                  title="清除高亮"
                  aria-label="清除高亮"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyHighlight('clear')}
                  className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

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
