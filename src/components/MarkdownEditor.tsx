import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ImageIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createLivePreviewExtension,
  imageMapField,
  inkHighlightStyle,
  setImageMapEffect,
} from '../lib/cmLivePreview'
import { resolveImageUrlMap } from '../lib/images'
import { extractMarkdownImageRefs } from '../lib/markdown'
import { EditorToolbar, type FormatAction } from './EditorToolbar'
import { TagBar } from './TagBar'

const externalSyncAnnotation = Annotation.define<boolean>()

interface MarkdownEditorProps {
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
  registerJumpToLine,
}: MarkdownEditorProps) {
  const editorHostRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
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
  const dragDepthRef = useRef(0)
  const activeObjectUrlsRef = useRef<string[]>([])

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

    const { state } = view
    const sel = state.selection.main
    const selected = state.doc.sliceString(sel.from, sel.to)

    if (action === 'bold') {
      const inner = selected || '加粗文本'
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: `**${inner}**` },
        selection: { anchor: sel.from + 2, head: sel.from + 2 + inner.length },
      })
    } else if (action === 'italic') {
      const inner = selected || '斜体文本'
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: `*${inner}*` },
        selection: { anchor: sel.from + 1, head: sel.from + 1 + inner.length },
      })
    } else if (action === 'code') {
      const inner = selected || 'code'
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: `\`${inner}\`` },
        selection: { anchor: sel.from + 1, head: sel.from + 1 + inner.length },
      })
    } else if (action === 'codeblock') {
      const inner = selected || '// 在此输入代码'
      const block = `\n\`\`\`ts\n${inner}\n\`\`\`\n`
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: block },
        selection: { anchor: sel.from + 7, head: sel.from + 7 + inner.length },
      })
    } else if (action === 'math') {
      const inner = selected || 'a + b'
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: `$${inner}$` },
        selection: { anchor: sel.from + 1, head: sel.from + 1 + inner.length },
      })
    } else if (action === 'mathblock') {
      const inner = selected || 'E = mc^2'
      const block = `\n$$\n${inner}\n$$\n`
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: block },
        selection: { anchor: sel.from + 4, head: sel.from + 4 + inner.length },
      })
    } else if (action === 'link') {
      const label = selected || '链接描述'
      const snippet = `[${label}](https://)`
      const urlStart = sel.from + label.length + 3
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: snippet },
        selection: { anchor: urlStart, head: urlStart + 8 },
      })
    } else {
      const prefixMap: Record<'h1' | 'h2' | 'quote' | 'task', string> = {
        h1: '# ',
        h2: '## ',
        quote: '> ',
        task: '- [ ] ',
      }
      const prefix = prefixMap[action]
      const line = state.doc.lineAt(sel.from)
      view.dispatch({
        changes: { from: line.from, to: line.from, insert: prefix },
        selection: { anchor: sel.from + prefix.length, head: sel.to + prefix.length },
      })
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

    const liveComp = liveCompartmentRef.current
    const readOnlyComp = readOnlyCompartmentRef.current

    const state = EditorState.create({
      doc: contentRef.current,
      extensions: [
        history(),
        markdown({ base: markdownLanguage }),
        inkHighlightStyle,
        imageMapField,
        EditorView.lineWrapping,
        cmPlaceholder('开始写点什么吧… 支持 Typora 实时渲染与直接粘贴图片'),
        liveComp.of(createLivePreviewExtension(editorMode === 'live')),
        readOnlyComp.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        keymap.of([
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
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    })
  }, [readOnly])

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
      <EditorToolbar
        disabled={readOnly}
        onFormat={applyFormat}
        onPickImage={(file) => handleImageFiles([file])}
      />

      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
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
