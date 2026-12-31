import { tabId } from '../lib/utils'
import { BlockGrip } from './SplitActions'
import { findMathRanges } from '../lib/math'
import { hasMathSource, sanitizeHTML, sanitizeText } from '../lib/tiptap/pasteSanitize'
import { matchAt } from '../lib/globalSearch'
import { WikiSuggest } from './WikiTools'
import { alignHeading } from '../lib/alignHeading'
import { ScrollTools } from './ScrollTools'
import { BlockTools, jumpEnd } from './BlockTools'
import { AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform'
import { Editor, Extension, type JSONContent } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type MutableRefObject,
} from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Note, ImageDimensions } from '../types/note'
import { flashBadge } from '../lib/badges'
import { folioExtensions, safeLink, type FigureAttrs } from '../lib/tiptap/extensions'
import { chapterExtension, reveal } from '../lib/tiptap/chapters'
import { pasteIntoRow, createMedia, replaceFigure, type LightboxImage } from '../lib/tiptap/mediaViews'
import {
  diagnoseMarkdown,
  fallbackReason,
  markdownToTiptap,
  parsePastedMarkdown,
  tiptapToMarkdown,
  UnsafeMarkdownError,
} from '../lib/tiptap/markdownCodec'
import { indexDocument, textWithWikiLabels, type DocumentIndex, type EditorBridge } from '../lib/tiptap/documentIndex'
import { TagBar } from './TagBar'
import { TiptapTools, type Field } from './TiptapTools'
import './tiptap.css'

interface Props {
  pinIndex?: number
  wikiNotes?: Note[]
  onWikiCreate?: (title:string) => void
  chapterNav?: React.ReactNode
  onDiagnosticLine?: (line: number) => void
  note: Note
  readOnly: boolean
  supabase: SupabaseClient | null
  isOnline: boolean
  allTags: string[]
  onAddTag: (s: string) => void
  onRemoveTag: (s: string) => void
  onTitleChange: (s: string) => void
  onContentChange: (s: string) => void
  onDirty: () => void
  onIndex: (value?: DocumentIndex) => void
  upload: (
    file: File,
    insert: (token: string, dimensions: ImageDimensions) => void,
  ) => Promise<void>
  bridge: MutableRefObject<EditorBridge | null>
  children: ReactNode
}

// Bound the cache to the two most recent notes and require an exact source match.
const recent = new Map<string, JSONContent>()
function initialDocument(note: Note) {
  const key = note.ownerId + ':' + note.id
  const cached = recent.get(key)
  const doc =
    cached?.attrs?.source?.markdown === note.content ? cached : markdownToTiptap(note.content)
  recent.delete(key)
  recent.set(key, doc)
  if (recent.size > 2) recent.delete(recent.keys().next().value!)
  return doc
}

// The parent echoes our saved Markdown. Only an external revision starts a new session.
export default function TiptapEditor(props: Props) {
  const [initial, setInitial] = useState(() => initialDocument(props.note))
  const source = useRef(props.note.content)
  const [conflict, setConflict] = useState(false)
  const [legacy, setLegacy] = useState(false)
  const [panel, setPanel] = useState(false)
  const [checked, setChecked] = useState(false)
  const fallback = legacy || !!fallbackReason(initial)
  useLayoutEffect(() => {
    if (fallback || source.current === props.note.content) return
    if (props.bridge.current?.dirty()) {
      setConflict(true)
      return
    }
    source.current = props.note.content
    setInitial(initialDocument(props.note))
  }, [props.note.content, fallback])
  useLayoutEffect(() => {
    if (fallback) props.onIndex()
  }, [fallback])
  if (fallback)
    return (
      <div className="relative flex w-full min-h-0">
        <div className="compat-tools">
          <button
            className="compat-trigger"
            aria-expanded={panel}
            onClick={() => {
              setPanel(!panel)
              setChecked(false)
            }}
          >
            兼容模式
          </button>
          {panel && (
            <Diagnostics
              source={props.note.content}
              checked={checked}
              jump={(line) => {
                setPanel(false)
                props.onDiagnosticLine?.(line)
              }}
              retry={() => {
                const next = markdownToTiptap(props.note.content)
                if (fallbackReason(next)) {
                  setChecked(true)
                  return
                }
                source.current = props.note.content
                setInitial(next)
                setLegacy(false)
                setConflict(false)
                setPanel(false)
              }}
            />
          )}
        </div>
        {props.children}
      </div>
    )
  return (
    <Session
      {...props}
      initial={initial}
      conflict={conflict}
      recover={() => setLegacy(true)}
      onContentChange={(value) => {
        source.current = value
        props.onContentChange(value)
      }}
    />
  )
}

// A conflict remounts the editor under a new note id. Restore its selection
// only once the matching pane has mounted the copy.
const transferredFocus = new WeakMap<MutableRefObject<EditorBridge | null>, {
  id: string
  title: boolean
  from: number
  to: number
}>()

function Session(props: Props & { initial: JSONContent; conflict: boolean; recover: () => void }) {
  const titleClass = 'w-full bg-transparent outline-none text-2xl sm:text-3xl font-bold tracking-tight mb-2 font-writing text-[var(--text-primary)] placeholder:text-[var(--text-muted)]'
  const { note, initial, readOnly, bridge } = props
  const latest = useRef(props)
  latest.current = props
  const root = useRef<HTMLDivElement>(null),
    host = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<Editor>()
  const pinLocated = useRef(false)
  const [badges, setBadges] = useState<DocumentIndex['badges']>([])
  const [field, setField] = useState<Field>()
  const [lightbox, setLightbox] = useState<LightboxImage>()
  const [failed, setFailed] = useState(false)
  const media = useRef<ReturnType<typeof createMedia> | null>(null)
  const insert = useRef<(file: File, pos?: number) => void>(() => {})
  const prefix = 'folio:unsaved:' + note.ownerId + ':' + note.id
  const draftKey = prefix + ':' + tabId
  const backupKey = useRef(draftKey)
  const [backup, setBackup] = useState(() => {
    try {
      backupKey.current = localStorage.getItem(draftKey) === null ? prefix : draftKey
      return localStorage.getItem(backupKey.current)
    } catch {
      return null
    }
  })
  const preserved = useRef(backup)
  useEffect(() => {
    const cleared = (event: Event) => {
      if ((event as CustomEvent).detail !== prefix) return
      preserved.current = null
      setBackup(null)
    }
    window.addEventListener('folio:draft-cleared', cleared)
    return () => window.removeEventListener('folio:draft-cleared', cleared)
  }, [prefix])
  function download(json: string) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    a.download = note.id + '-private-draft.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  useLayoutEffect(() => {
    let dirty = false,
      disposed = false,
      timer = 0,
      maximum = 0,
      indexTimer = 0
    let previous = note.content
    const scroller = root.current!
    let stopJump: (() => void) | undefined
    function upload(file: File, done: (attrs: FigureAttrs) => void) {
      void latest.current.upload(file, (token, d) => {
        if (disposed || !e.isEditable) return
        const src = /\]\((.+)\)$/.exec(token)?.[1]
        if (src) done({ src, alt: '图片', naturalWidth: d.width, naturalHeight: d.height })
      })
    }
    const manager = createMedia(scroller, () => ({
      supabase: latest.current.supabase,
      isOnline: latest.current.isOnline,
      lightbox: setLightbox,
      upload,
      math: (value, block, pos) => setField({ kind: block ? 'mathblock' : 'math', value, pos }),
    }))
    media.current = manager
    function flush() {
      if (!dirty) return true
      clearTimeout(timer)
      clearTimeout(maximum)
      maximum = 0
      try {
        if (
          latest.current.conflict ||
          (latest.current.note.content !== previous && latest.current.note.content !== note.content)
        )
          throw new UnsafeMarkdownError('Concurrent revision')
        const md = tiptapToMarkdown(e.getJSON(), (parsed) =>
          recent.set(note.ownerId + ':' + note.id, parsed),
        )
        latest.current.onContentChange(md)
        dirty = false
        previous = md
        setFailed(false)
        return true
      } catch {
        try {
          if (!preserved.current) localStorage.setItem(draftKey, JSON.stringify(e.getJSON()))
        } catch {
          /* keep in memory */
        }
        setFailed(true)
        return false
      }
    }
    function index() {
      indexTimer = 0
      if (disposed) return
      const value = indexDocument(e, note.id)
      setBadges(value.badges)
      latest.current.onIndex(value)
    }
    const readonlyGuard = Extension.create({
      name: 'folioReadOnly',
      addProseMirrorPlugins() {
        return [
          new Plugin({
            filterTransaction: (tr) =>
              !tr.docChanged ||
              !latest.current.readOnly ||
              !!tr.getMeta('upload') ||
              (latest.current.pinIndex === undefined && !latest.current.note.isDeleted &&
                tr.getMeta('folioReadOnlyAnnotation') === true &&
                tr.steps.every(
                  (step) =>
                    (step instanceof AddMarkStep || step instanceof RemoveMarkStep) &&
                    ['bold', 'mildlinerHighlight', 'glossBadge'].includes(step.mark.type.name),
                )),
          }),
        ]
      },
    })
    let pastePlain = false
    const e: Editor = new Editor({
      element: host.current!,
      editable: !readOnly,
      content: initial,
      extensions: [
        ...folioExtensions(manager.views),
        chapterExtension('folio:fold:' + note.ownerId + ':' + note.id, manager.refresh, props.pinIndex !== undefined),
        readonlyGuard,
      ],
      editorProps: {
        transformPastedHTML: sanitizeHTML,
        transformPastedText: (text, _, view) =>
          sanitizeText(text, !!view.state.selection.$from.parent.type.spec.code),
        attributes: ({ doc }) => ({
          tabindex: latest.current.readOnly ? '-1' : '0',
          class:
            doc.childCount === 1 &&
            doc.firstChild?.type.name === 'paragraph' &&
            doc.firstChild.content.size === 0
              ? 'markdown-prose font-writing writing-empty'
              : 'markdown-prose font-writing',
          'aria-label': '笔记正文',
          spellcheck: 'false',
        }),
        // ProseMirror skips editing keymaps when the document is read-only.
        handleDOMEvents: {
          keydown(view, event) {
            if (
              view.editable ||
              event.target !== view.dom ||
              event.key !== 'Tab' ||
              event.ctrlKey ||
              event.altKey ||
              event.metaKey
            ) return false
            event.preventDefault()
            return true
          },
        },
        handleKeyDown(_view, event) {
          pastePlain =
            event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v'
          return false
        },
        handlePaste(view, event) {
          const literal = pastePlain
          pastePlain = false
          if (!e.isEditable) return true
          if (pasteIntoRow(view, event)) return true
          const data = event.clipboardData
          const files = Array.from(data?.files ?? []).filter((f) => f.type.startsWith('image/'))
          if (files.length) {
            files.forEach((file) => insert.current(file))
            return true
          }
          const plain = sanitizeText(data?.getData('text/plain') ?? '')
          if (!plain || e.isActive('codeBlock') || e.isActive('code')) return false
          function pasteText(text: string) {
            const lines = text.split('\n')
            if (lines.length === 1) {
              view.dispatch(view.state.tr.insertText(text))
              return true
            }
            return e.commands.insertContent(
              lines.map((line) => ({
                type: 'paragraph',
                content: line ? [{ type: 'text', text: line }] : [],
              })),
            )
          }
          if (literal) return pasteText(plain)
          if (!view.state.selection.empty && /^https?:\/\//i.test(plain) && safeLink(plain))
            return e.commands.setLink({ href: plain })
          const html = data?.getData('text/html')
          const math =
            /\\[\[(]|\$\$/.test(plain) &&
            findMathRanges(plain, [], true).some((m) => m.isBlock || plain[m.from] === '\\')
          if (math && (e.isActive('tableCell') || e.isActive('tableHeader'))) return false
          if (
            html &&
            !/data-mode|\[\[/i.test(plain) &&
            (!math ||
              hasMathSource(html) ||
              (plain.includes('\\[') && /<br\b/i.test(html)) ||
              /data-folio-tex\s*=/i.test(html) ||
              /<(?:pre|code|table|strong|em|ul|ol|h[1-6]|blockquote|a|img|b|i)\b/i.test(html))
          )
            return false
          if (
            !math &&
            !/(?:^|\n)(?:#{1,6} |[-*+] |\d+\. |> |\x60{3}|~~~|\||\$\$)|\*\*|~~|\$[^$\n]+\$|==|<mark\b|\[\[|\]\(/.test(
              plain,
            )
          )
            return false
          let original = ''
          if (/data-mode/i.test(plain)) {
            try {
              original = tiptapToMarkdown(e.getJSON())
            } catch {
              setFailed(true)
              return true
            }
          }
          const parsed = parsePastedMarkdown(plain, original)
          if (fallbackReason(parsed)) {
            return pasteText(plain)
          }
          const nodes = parsed.content!
          if (nodes.length === 1 && nodes[0].type === 'paragraph')
            return e.commands.insertContent(nodes[0].content ?? [])
          return e.commands.insertContent(nodes)
        },
        handleDrop(view, event) {
          if (!e.isEditable) return true
          const files = Array.from(event.dataTransfer?.files ?? [])
          if (!files.length) return false
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
          files.forEach((f) => insert.current(f, pos))
          return true
        },
        handleClick(view, pos, event) {
          const link = (event.target as Element).closest('a')
          if (!link) return false
          event.preventDefault()
          const href = link.getAttribute('href') ?? ''
          if (!safeLink(href)) return true
          if (!view.editable || event.metaKey || event.ctrlKey)
            window.open(href, '_blank', 'noopener,noreferrer')
          else {
            e.commands.setTextSelection(pos)
            e.commands.extendMarkRange('link')
            const range = e.state.selection
            e.commands.setTextSelection(pos)
            setField({
              kind: 'link',
              value: href,
              selection: range,
              anchor: link,
              label: e.state.doc.textBetween(range.from, range.to),
            })
          }
          return true
        },
      },
      onUpdate({ transaction }) {
        if (disposed) return
        if (!dirty) {
          dirty = true
          latest.current.onDirty()
        }
        clearTimeout(timer)
        timer = window.setTimeout(flush, 850)
        if (!maximum) maximum = window.setTimeout(flush, 4500)
        if (transaction.getMeta('folioBadgeChange')) {
          clearTimeout(indexTimer)
          index()
        } else if (!indexTimer) indexTimer = window.setTimeout(index, 350)
      },
    })
    insert.current = (file, pos) => {
      if (!e.isEditable) return
      let anchor = pos ?? e.state.selection.from
      const map = ({ transaction }: { transaction: typeof e.state.tr }) => {
        anchor = transaction.mapping.map(anchor)
      }
      e.on('transaction', map)
      void latest.current
        .upload(file, (token, d) => {
          if (disposed || !e.isEditable) return
          const src = /\]\((.+)\)$/.exec(token)?.[1]
          if (src)
            e.commands.insertContentAt(anchor, {
              type: 'figureImage',
              attrs: { src, alt: '图片', naturalWidth: d.width, naturalHeight: d.height },
            })
        })
        .finally(() => e.off('transaction', map))
    }
    bridge.current = {
      id: note.id,
      flush,
      dirty: () => dirty,
      transferFocus: id => {
        const input = document.activeElement
        if (input instanceof HTMLInputElement && root.current?.contains(input) && input.placeholder === '无标题笔记') {
          transferredFocus.set(bridge, { id, title: true, from: input.selectionStart ?? 0, to: input.selectionEnd ?? 0 })
        } else if (e.isFocused) {
          const { from, to } = e.state.selection
          transferredFocus.set(bridge, { id, title: false, from, to })
        }
      },
      replace: (a, b) => {
        replaceFigure(e, a, b)
        if (!flush()) throw new UnsafeMarkdownError('Upload conflict')
      },
      searchTarget: (index, term) => {
        let pos = -1
        if (index !== undefined) pos = indexDocument(e, note.id).badges[index]?.from ?? -1
        else if (term) e.state.doc.descendants((node, offset) => {
          if (pos >= 0) return false
          if (node.isTextblock && matchAt(textWithWikiLabels(node), term) >= 0) pos = offset
        })
        if (pos < 0) return null
        reveal(e.view, pos)
        const target = index === undefined ? e.view.nodeDOM(pos) :
          Array.from(e.view.dom.querySelectorAll<HTMLElement>('[data-badge-from]')).find(
            el => e.view.posAtDOM(el, 0) === pos,
          ) ?? e.view.nodeDOM(pos)
        return target instanceof HTMLElement ? target : target?.parentElement ?? null
      },
      jump: (pos) => {
        if (pos > e.state.doc.content.size) return
        stopJump?.()
        reveal(e.view, pos)
        if (e.state.doc.nodeAt(pos)?.type.name === 'heading') {
          const heading = e.view.nodeDOM(pos)
          if (heading instanceof HTMLElement) {
            stopJump = alignHeading(scroller, () =>
              heading.isConnected ? heading.getBoundingClientRect().top : undefined,
            )
            flashBadge(heading)
          }
          return
        }
        requestAnimationFrame(() => {
          if (disposed) return
          const target =
            Array.from(host.current?.querySelectorAll<HTMLElement>('[data-badge-from]') ?? []).find(
              (el) => e.view.posAtDOM(el, 0) === pos,
            ) ?? e.view.nodeDOM(pos)
          if (target instanceof HTMLElement) {
            target.scrollIntoView({ block: 'center', behavior: 'smooth' })
            flashBadge(target)
          }
        })
      },
    }
    const focus = transferredFocus.get(bridge)
    transferredFocus.delete(bridge)
    if (focus?.id === note.id) {
      if (focus.title) {
        const title = root.current?.querySelector<HTMLInputElement>('input[placeholder="无标题笔记"]')
        title?.focus()
        title?.setSelectionRange(focus.from, focus.to)
      } else {
        e.chain().setTextSelection({ from: focus.from, to: focus.to }).focus().run()
      }
    }
    index()
    if (props.pinIndex !== undefined && !pinLocated.current) {
      const i = props.pinIndex
      const frame = requestAnimationFrame(() => {
        if (disposed || i >= e.state.doc.childCount) return
        let pos = 0
        for (let j = 0; j < i; j++) pos += e.state.doc.child(j).nodeSize
        reveal(e.view, pos)
        const node = e.view.nodeDOM(pos)
        if (node instanceof HTMLElement) {
          pinLocated.current = true
          stopJump = alignHeading(scroller, () =>
            node.isConnected ? node.getBoundingClientRect().top : undefined,
          )
          flashBadge(node)
        }
      })
      stopJump = () => cancelAnimationFrame(frame)
    }
    setEditor(e)
    return () => {
      if (dirty) flush()
      stopJump?.()
      disposed = true
      clearTimeout(indexTimer)
      clearTimeout(timer)
      clearTimeout(maximum)
      bridge.current = null
      e.destroy()
      manager.destroy()
      media.current = null
    }
  }, [initial])
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.view.dom.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((box) => {
      box.disabled = readOnly
    })
    if (editor.isEditable === !readOnly) return
    const top = root.current!.scrollTop
    editor.setEditable(!readOnly, false)
    media.current?.refresh(editor.view)
    root.current!.scrollTop = top
  }, [editor, readOnly])
  useEffect(() => {
    if (props.isOnline) media.current?.retry()
  }, [props.isOnline, props.supabase])
  return (
    <div
      className={
        'folio-scroll flex-1 overflow-y-auto px-4 sm:px-10 py-4 sm:py-6 ' +
        (readOnly ? 'folio-reading' : props.wikiNotes ? 'split-source' : '')
      }
      data-note-scroll="" ref={root}
      onClick={(ev) => {
        if (readOnly || !editor || editor.isDestroyed) return
        const last = editor.view.dom.lastElementChild
        if (
          last &&
          ev.clientY > last.getBoundingClientRect().bottom &&
          [editor.view.dom, host.current, host.current?.parentElement, root.current].includes(
            ev.target as HTMLElement,
          )
        )
          jumpEnd(editor)
      }}
    >
      <div className="mx-auto max-w-[var(--editor-content-max-width,760px)] min-h-full">
        {readOnly ? (
          <h1 className={titleClass} style={{ overflowWrap: 'anywhere' }}>
            {note.title || '无标题笔记'}
          </h1>
        ) : (
          <input
            aria-label="笔记标题"
            className={titleClass}
            value={note.title}
            placeholder="无标题笔记"
            onChange={(ev) => props.onTitleChange(ev.target.value)}
          />
        )}
        <div className="folio-tags">
          <TagBar
            tags={note.tags}
            allTags={props.allTags}
            readOnly={readOnly}
            onAddTag={props.onAddTag}
            onRemoveTag={props.onRemoveTag}
          />
        </div>
        <ScrollTools
          root={root}
          reading={readOnly}
          jump={() => {
            if (editor && !readOnly) jumpEnd(editor)
          }}
        />
        {editor && !editor.isDestroyed && !readOnly && (
          <>
            <BlockTools e={editor} />
            {props.wikiNotes && <BlockGrip editor={editor} />}
          </>
        )}
        <div ref={host} className="folio-host" />
        {editor && !editor.isDestroyed && !readOnly && props.wikiNotes && props.onWikiCreate && (
          <WikiSuggest editor={editor} notes={props.wikiNotes} id={note.id} create={props.onWikiCreate} />
        )}
        {props.chapterNav}
        {editor && !editor.isDestroyed && (
          <TiptapTools
            editor={editor}
            host={host}
            id={note.id}
            readOnly={readOnly}
            archived={!!note.isDeleted || props.pinIndex !== undefined}
            badges={badges}
            image={(file) => insert.current(file)}
            field={field}
            setField={setField}
          />
        )}
      </div>
      {lightbox && <Lightbox image={lightbox} close={() => setLightbox(undefined)} />}
      {backup && !failed && !props.conflict && (
        <div className="folio-alert" role="alert">
          上次有未能写回的草稿。
          <button onClick={() => download(backup)}>下载私密草稿</button>
          <button
            onClick={() => {
              if (confirm('删除上次未写回的本地草稿？')) {
                localStorage.removeItem(backupKey.current)
                preserved.current = null
                setBackup(null)
              }
            }}
          >
            删除草稿
          </button>
        </div>
      )}
      {(failed || props.conflict) && editor && (
        <div className="folio-alert" role="alert">
          无法安全写回，原文未覆盖。
          <button onClick={() => download(JSON.stringify(editor.getJSON()))}>下载私密草稿</button>
          <button
            onClick={() => {
              if (confirm('请先下载草稿。打开兼容模式后将显示上次保存的原文，继续吗？'))
                props.recover()
            }}
          >
            兼容模式
          </button>
        </div>
      )}
    </div>
  )
}

function Lightbox({ image, close }: { image: LightboxImage; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(false)
  useLayoutEffect(() => {
    const before = document.activeElement
    const dialog = ref.current!
    dialog.showModal?.()
    return () => {
      dialog.close?.()
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => () => image.release(), [image])
  return (
    <dialog
      ref={ref}
      className="folio-lightbox"
      aria-label="图片预览"
      onKeyDown={ev => {
        if (ev.key === 'ArrowLeft') image.step?.(-1)
        if (ev.key === 'ArrowRight') image.step?.(1)
      }}
      onCancel={close}
      onClick={(ev) => {
        if (ev.target === ref.current) close()
      }}
    >
      <button aria-label="关闭预览" onClick={close}>
        ×
      </button>
      {image.step && <>
        <button aria-label="上一张" className="folio-prev" onClick={() => image.step?.(-1)}>‹</button>
        <button aria-label="下一张" className="folio-next" onClick={() => image.step?.(1)}>›</button>
      </>}
      <img
        decoding="async"
        alt={image.alt}
        src={image.url}
        onClick={() => setZoom(!zoom)}
        className={zoom ? 'zoom' : ''}
      />
      {image.caption && <p>{image.caption}</p>}
    </dialog>
  )
}

function Diagnostics({
  source,
  checked,
  jump,
  retry,
}: {
  source: string
  checked: boolean
  jump: (line: number) => void
  retry: () => void
}) {
  const issues = diagnoseMarkdown(source)
  return (
    <section className="compat-panel" aria-label="兼容模式诊断">
      <strong>兼容模式诊断 · {issues.length} 处</strong>
      <p>
        {checked && issues.length
          ? '仍有以下内容需要处理。'
          : '原文已保留。点击条目定位，调整后可重新检测。'}
      </p>
      <div>
        {issues.slice(0, 20).map((i) => (
          <button key={i.line + i.reason} onClick={() => jump(i.line)}>
            第 {i.line} 行 · {i.reason}
            <code>{i.snippet}</code>
          </button>
        ))}
      </div>
      <button className="compat-retry" onClick={retry}>
        重新检测并切回新版
      </button>
    </section>
  )
}
