import { focusSlot, combine, rowAt, imageRow, changeRow, icon } from './imageRowView'
import { tiptapToMarkdown, UnsafeMarkdownError } from './markdownCodec'
import type { Node as PMNode } from '@tiptap/pm/model'
import { normalizeCaption } from '../imageMarkdown'
import type { NodeViewRenderer, Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ImageViewportManager, OffscreenImages } from '../imageViewportManager'
import { resolveNoteImageBlob } from '../images'
import { renderKatexHtml } from '../math'
import { badgeButton } from '../badges'
import type { Badge } from '../highlight'
import { chapters, hiddenAt } from './chapters'
import type { FigureAttrs } from './extensions'

const slotUploads = new WeakMap<Element, (file?: File) => void>()

function pasteSlot(frame: Element, event: ClipboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  const data = event.clipboardData
  const file = data?.files[0]
  slotUploads.get(frame)?.(file?.type.startsWith('image/') ? file :
    Array.from(data?.items ?? []).find(item => item.type.startsWith('image/'))?.getAsFile() ?? undefined)
}

export function pasteIntoRow(view: EditorView, event: ClipboardEvent) {
  const { $from, from, to } = view.state.selection
  const active = view.dom.contains(document.activeElement)
    ? document.activeElement?.closest('.folio-slot')?.querySelector('.folio-frame')
    : null
  const row = to <= $from.end() && rowAt(view.state.doc, from) || undefined
  const selected = $from.nodeAfter
  const start = row?.start ?? (selected?.type.name === 'imageRow' && to === from + selected.nodeSize ? from : undefined)
  const container = start === undefined ? null : view.nodeDOM(start)
  const target = row && view.nodeDOM(from)
  const frame = active ?? (target instanceof HTMLElement && target.matches('.folio-slot')
    ? target.querySelector('.folio-frame')
    : container instanceof HTMLElement && container.querySelector('.folio-slot .folio-frame'))
  if (!frame) return false
  pasteSlot(frame, event)
  return true
}

export interface LightboxImage {
  step?: (direction: number) => void
  url: string
  caption: string
  alt: string
  release: () => void
}
interface Options {
  supabase: SupabaseClient | null
  isOnline: boolean
  lightbox: (image: LightboxImage) => void
  upload: (file: File, insert: (attrs: FigureAttrs) => void) => void
  math: (tex: string, block: boolean, pos: number) => void
}
type Resource = { activate: (near: boolean, visible: boolean) => void; release: () => void }

export function createMedia(root: HTMLElement, options: () => Options) {
  const mobile = innerWidth < 640
  // Evict the URL with the last mounted consumer, including any lightbox pin.
  const pool = new ImageViewportManager(0)
  const offscreen = new OffscreenImages(mobile ? 9 : 48, (mobile ? 48 : 160) * 1024 * 1024)
  let dimensionReads = 0
  const resources = new Map<Element, Resource>()
  const updates = new Set<(view: EditorView) => void>()
  let near: IntersectionObserver | undefined
  const observe = (el: Element) => {
    if (near) {
      near.observe(el)
    } else resources.get(el)?.activate(true, true)
  }
  function resize() {
    if (typeof IntersectionObserver === 'undefined') return
    near?.disconnect()
    const height = root.clientHeight || innerHeight
    const margin = Math.max(mobile ? 900 : 1500, Math.ceil(height * 1.5))
    near = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const box = e.rootBounds ?? root.getBoundingClientRect()
          const visible =
            e.boundingClientRect.top < box.bottom - (e.rootBounds ? margin : 0) &&
            e.boundingClientRect.bottom > box.top + (e.rootBounds ? margin : 0)
          resources.get(e.target)?.activate(e.isIntersecting, visible)
        }
      },
      { root, rootMargin: margin + 'px 0px' },
    )
    resources.forEach((_, el) => observe(el))
  }
  resize()
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
  observer?.observe(root)
  function register(view: EditorView, fn: (view: EditorView) => void) {
    updates.add(fn)
    queueMicrotask(() => {
      if (updates.has(fn)) fn(view)
    })
    return () => updates.delete(fn)
  }
  const math: NodeViewRenderer = ({ node, getPos, view, editor }) => {
    const block = node.type.name === 'blockMath'
    const dom = document.createElement(block ? 'div' : 'span')
    dom.className = block ? 'ink-math-block' : 'ink-math-inline'
    dom.contentEditable = 'false'
    let active = false
    const resource: Resource = {
      activate(inRange) {
        if (active && inRange && !dom.childNodes.length)
          dom.innerHTML = renderKatexHtml(node.attrs.tex, block)
      },
      release() {
        /* Preserve mounted math while scrolling to keep line metrics stable. */
      },
    }
    const unregister = register(view, (v) => {
      const pos = getPos()
      const show = pos !== undefined && !hiddenAt(chapters.getState(v.state), pos)
      if (active === show) return
      active = show
      if (show) {
        resources.set(dom, resource)
        observe(dom)
      } else {
        resources.delete(dom)
        near?.unobserve(dom)
        dom.replaceChildren()
      }
    })
    function destroy() {
      unregister()
      resources.delete(dom)
      near?.unobserve(dom)
    }
    dom.onclick = () => {
      const pos = getPos()
      if (editor.isEditable && pos !== undefined) options().math(node.attrs.tex, block, pos)
    }
    return { dom, destroy, ignoreMutation: () => true }
  }
  const anchor: NodeViewRenderer = ({ node, getPos }) => {
    const dom = badgeButton(node.attrs as Badge, node.attrs.color, getPos() ?? 0)
    dom.contentEditable = 'false'
    return { dom, stopEvent: () => true, ignoreMutation: () => true }
  }
  let drag: (() => number | undefined) | undefined
  const figure: NodeViewRenderer = ({ node, getPos, view, editor }) => {
    const inline = node.type.name === 'inlineImage'
    const dom = document.createElement(inline ? 'span' : 'figure')
    dom.className = inline ? 'folio-inline-image' : 'folio-figure'
    dom.contentEditable = 'false'
    const frame = document.createElement('button')
    frame.type = 'button'
    frame.className = 'folio-frame'
    frame.setAttribute('aria-label', '查看大图')
    const caption = document.createElement('textarea')
    caption.rows = 1
    caption.placeholder = '添加图注'
    caption.setAttribute('aria-label', '图片图注')
    const tools = document.createElement(inline ? 'span' : 'div')
    tools.className = 'folio-figure-tools'
    if (inline) dom.append(frame, tools)
    else dom.append(frame, caption, tools)
    let current = node,
      alive = true,
      active = false,
      generation = 0,
      loading = false
    let lease: ReturnType<typeof pool.acquire> | undefined
    let blob: Blob | undefined
    const img = new Image()
    img.decoding = 'async'
    function patch(attrs: Partial<FigureAttrs>) {
      const pos = getPos()
      if (
        !alive ||
        !editor.isEditable ||
        pos === undefined ||
        view.state.doc.nodeAt(pos) !== current
      )
        return
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }))
    }
    let pending: ReturnType<typeof resolveNoteImageBlob> | undefined
    function release() {
      offscreen.forget(release)
      pending = undefined
      generation++
      loading = false
      img.removeAttribute('src')
      img.remove()
      lease?.release()
      lease = undefined
      blob = undefined
    }
    async function activate(inRange: boolean, visible: boolean) {
      if (!inRange) {
        if (loading) release()
        else if (img.parentElement)
          offscreen.retain(release, img.naturalWidth * img.naturalHeight * 4)
        return
      }
      offscreen.forget(release)
      if (!active || loading || img.hasAttribute('src')) return
      const id = ++generation
      const { src, alt } = current.attrs
      const { supabase, isOnline } = options()
      const valid = () => alive && active && id === generation && src === current.attrs.src
      mountControls()
      if (!src) return
      loading = true
      delete frame.dataset.failed
      try {
        const match = /^(local|sb)-img:\/\/(.+)$/.exec(src)
        let url = src
        if (match) {
          const result = await (pending ?? resolveNoteImageBlob(
            { kind: match[1] === 'local' ? 'local' : 'sb', value: match[2] },
            supabase,
            isOnline,
            visible ? 'viewport' : 'prefetch',
          ))
          if (!valid()) return
          if (!result) throw new Error('missing')
          blob = result.blob
          lease = pool.acquire(src, blob, result.width, result.height)
          url = lease.url
          if (!frame.style.aspectRatio && result.width && result.height) ratio(result.width, result.height)
        } else if (!/^(https?:\/\/|[./])/i.test(url)) throw new Error('scheme')
        img.alt = alt
        img.src = url
        if (img.decode) await img.decode()
        if (!valid()) return
        if (img.naturalWidth) ratio(img.naturalWidth, img.naturalHeight)
        frame.replaceChildren(img)
      } catch {
        if (valid()) {
          release()
          frame.dataset.failed = '图片暂不可用 · 点击重试'
        }
      } finally {
        if (valid()) loading = false
      }
    }
    function ratio(w: number, h: number) {
      const value = w + ' / ' + h
      if (frame.style.aspectRatio !== value) frame.style.aspectRatio = value
    }
    // Imported images already have dimensions in IndexedDB. Read them without
    // decoding or fetching remote images, sharing the initial viewport request.
    function reserve() {
      const src = current.attrs.src
      if (frame.style.aspectRatio || !src.startsWith('local-img://') || dimensionReads >= 50) return
      dimensionReads++
      const request = resolveNoteImageBlob({ kind: 'local', value: src.slice(12) }, null, false)
      pending = request
      void request.then((result) => {
        if (pending !== request) return
        pending = undefined
        if (result?.width && result.height) ratio(result.width, result.height)
      }, () => {
        if (pending === request) pending = undefined
      })
    }
    function chooseFile() {
      const picker = document.createElement('input')
      picker.type = 'file'
      picker.accept = 'image/*'
      picker.onchange = () => upload(picker.files?.[0])
      picker.click()
    }
    function upload(file?: File) {
      const old = current.attrs.src
      if (file?.type.startsWith('image/') && editor.isEditable)
        options().upload(file, a => {
          if (!alive || old !== current.attrs.src) return
          const pos = getPos()
          const row = pos === undefined ? undefined : rowAt(view.state.doc, pos)
          patch(a)
          if (!old && row && a.src) focusSlot(editor, row.start)
        })
    }
    if (!inline) {
      frame.onpaste = e => {
        if (current.attrs.src || !editor.isEditable) return
        pasteSlot(frame, e)
      }
      frame.ondragstart = e => {
        if (!editor.isEditable || !current.attrs.src) { e.preventDefault(); return }
        e.stopPropagation()
        drag = getPos
        e.dataTransfer?.setData('application/x-folio-image', 'figure')
      }
      frame.ondragend = () => {
        drag = undefined
        root.querySelectorAll('.folio-frame[data-edge]').forEach(el => el.removeAttribute('data-edge'))
      }
      frame.ondragleave = e => {
        if (!frame.contains(e.relatedTarget as Node)) delete frame.dataset.edge
      }
      frame.ondragover = e => {
        const pos = getPos(), from = drag?.()
        if (!editor.isEditable || pos === undefined) return
        e.stopPropagation()
        delete frame.dataset.edge
        const empty = !current.attrs.src
        if (from === pos) return
        if (from === undefined && (!empty || !e.dataTransfer?.types.includes('Files'))) return
        const target = rowAt(view.state.doc, pos)
        const source = from === undefined ? undefined : rowAt(view.state.doc, from)
        if (source && source.start !== target?.start) return
        if (empty) frame.dataset.edge = 'fill'
        else {
          if (!source && target?.row.childCount === 3) return
          const box = frame.getBoundingClientRect()
          const x = (e.clientX - box.left) / box.width
          if (!source && x > 0.28 && x < 0.72) return
          frame.dataset.edge = x < 0.5 ? 'left' : 'right'
        }
        e.preventDefault()
      }
      frame.ondrop = e => {
        e.preventDefault()
        e.stopPropagation()
        const pos = getPos(), from = drag?.(), edge = frame.dataset.edge
        delete frame.dataset.edge
        drag = undefined
        if (from !== undefined && pos !== undefined && edge) combine(editor,pos,from,edge==='left')
        else if (!current.attrs.src) upload(e.dataTransfer?.files[0])
      }
    }
    frame.onclick = () => {
      if (!current.attrs.src) {
        if (editor.isEditable) {
          frame.focus()
          if (window.matchMedia?.('(hover: none), (pointer: coarse)').matches) chooseFile()
        }
        return
      }
      if (!img.parentElement) {
        void activate(true, true)
        return
      }
      const pin = blob ? pool.acquire(current.attrs.src, blob) : null
      const group = Array.from(dom.closest('.folio-row')?.querySelectorAll<HTMLButtonElement>('.folio-frame') ?? []).filter(el=>el.querySelector('img'))
      options().lightbox({
        step: group.length > 1 ? direction => group[(group.indexOf(frame)+direction+group.length)%group.length].click() : undefined,
        url: img.src,
        caption: current.attrs.caption,
        alt: img.alt,
        release: () => pin?.release(),
      })
    }
    function saveCaption() {
      const value = normalizeCaption(caption.value)
      if (value !== caption.value) caption.value = value
      patch({ caption: value })
    }
    let composing = false
    caption.addEventListener('compositionstart', () => {
      composing = true
    })
    caption.addEventListener('compositionend', () => {
      composing = false
      saveCaption()
    })
    caption.oninput = () => {
      if (!composing) saveCaption()
    }
    let initial = ''
    caption.onfocus = () => {
      initial = caption.value
    }
    caption.onkeydown = (e) => {
      if (e.key === 'Escape' && !composing) {
        caption.value = initial
        patch({ caption: initial })
        caption.blur()
      }
    }
    function control(label: string, run: () => void) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.title = label
      button.onclick = () => {
        if (editor.isEditable) run()
      }
      tools.append(button)
      return button
    }
    const toggles: Array<() => void> = []
    function mountControls() {
      if (tools.childElementCount) return
      if (inline) {
        const pos = getPos()
        const button = control('转为独立图注块', () => {
          const p = getPos()
          if (p !== undefined && !promoteInlineImage(editor, p)) {
            button.disabled = true
            button.title = '此处无法无损拆分为图注块'
          }
        })
        if (pos === undefined || !canPromote(view.state.doc, pos)) {
          button.disabled = true
          button.title = '仅支持正文、列表和引用中未加格式的段落图片'
        }
        return
      }
      const pos = getPos()
      if (pos !== undefined && rowAt(view.state.doc,pos)) {
        const action = (kind:'detach'|'remove') => {
          const p = getPos()
          if (p !== undefined) changeRow(editor,p,kind)
        }
        tools.append(icon('移出并排','M4 4h16v6H4zM12 12v9m-5-5 5 5 5-5',()=>action('detach')),
          icon('替换','M3 12a9 9 0 1 1 3 7M3 5v7h7',chooseFile),
          icon('删除','M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15',()=>action('remove')))
        return
      }
      tools.append(icon('并排对照','M2 4h20v16H2zM12 4v16',()=>{
        const p = getPos()
        if (p !== undefined) combine(editor,p)
      }))
      for (const [name, width] of [
        ['窄', 'narrow'],
        ['中', 'medium'],
        ['全宽', 'full'],
      ] as const) {
        const b = control(name, () => patch({ width }))
        toggles.push(() => b.setAttribute('aria-pressed', String(current.attrs.width === width)))
      }
      for (const [name, align] of [
        ['左', 'left'],
        ['居中', 'center'],
        ['右', 'right'],
      ] as const) {
        const b = control(name, () => patch({ align }))
        toggles.push(() => b.setAttribute('aria-pressed', String(current.attrs.align === align)))
      }
      control('替换', chooseFile)
      control('删除', () => {
        const p = getPos()
        if (p !== undefined) view.dispatch(view.state.tr.delete(p, p + 1))
      })
      toggles.forEach((fn) => fn())
    }
    function mountSlot() {
      slotUploads.set(frame, upload)
      frame.tabIndex = 0
      const hint = document.createElement('span')
      hint.className = 'folio-paste-hint'
      hint.textContent = /Mac/.test(navigator.platform) ? '⌘V 粘贴图片' : 'Ctrl+V 粘贴图片'
      frame.replaceChildren(hint)
      const pick = document.createElement('button')
      pick.type = 'button'
      pick.className = 'btn btn-tool btn-compact folio-pick'
      pick.textContent = '选择文件'
      pick.onclick = e => {
        e.stopPropagation()
        if (editor.isEditable) chooseFile()
      }
      pick.onpaste = frame.onpaste
      pick.ondragover = frame.ondragover
      pick.ondragleave = frame.ondragleave
      pick.ondrop = frame.ondrop
      frame.after(pick)
    }
    function sync() {
      const a = current.attrs
      if (!a.src && !dom.classList.contains('folio-slot')) mountSlot()
      if (a.src && dom.classList.contains('folio-slot')) {
        frame.replaceChildren()
        dom.querySelector('.folio-pick')?.remove()
        slotUploads.delete(frame)
      }
      dom.classList.toggle('folio-slot', !a.src)
      if (!inline) frame.draggable = !!a.src
      frame.setAttribute('aria-label', a.src ? '查看大图' : '选择图片或粘贴截图')
      dom.dataset.width = a.width
      dom.dataset.align = a.align
      if (!composing && caption.value !== a.caption) caption.value = a.caption
      caption.dataset.empty = String(!a.caption)
      caption.readOnly = !editor.isEditable
      toggles.forEach((fn) => fn())
      if (a.naturalWidth && a.naturalHeight)
        frame.style.aspectRatio = a.naturalWidth + ' / ' + a.naturalHeight
    }
    sync()
    const unregister = register(view, (v) => {
      const p = getPos()
      const show = p !== undefined && !hiddenAt(chapters.getState(v.state), p)
      caption.readOnly = !editor.isEditable
      if (show === active) return
      active = show
      if (active) {
        reserve()
        resources.set(dom, { activate, release })
        observe(dom)
      } else {
        resources.delete(dom)
        near?.unobserve(dom)
        release()
      }
    })
    return {
      dom,
      stopEvent: (e) => !(e.type === 'dragstart' && editor.isEditable && e.target === dom),
      ignoreMutation: () => true,
      update(next) {
        if (next.type !== current.type) return false
        const changed = next.attrs.src !== current.attrs.src
        current = next
        if (changed) frame.style.removeProperty('aspect-ratio')
        sync()
        if (changed) {
          release()
          if (active) {
            near?.unobserve(dom)
            reserve()
            observe(dom)
          }
        }
        return true
      },
      destroy() {
        alive = false
        unregister()
        resources.delete(dom)
        near?.unobserve(dom)
        release()
      },
    }
  }
  return {
    views: {
      inlineMath: math,
      blockMath: math,
      imageRow,
      figureImage: figure,
      inlineImage: figure,
      anchorBadge: anchor,
    },
    refresh(view: EditorView) {
      updates.forEach((fn) => fn(view))
    },
    retry() {
      resources.forEach((_, el) => observe(el))
    },
    destroy() {
      near?.disconnect()
      observer?.disconnect()
      pool.dispose()
    },
  }
}

export function replaceFigure(editor: Editor, from: string, to: string) {
  const tr = editor.state.tr
  editor.state.doc.descendants((n, p) => {
    if (['figureImage', 'inlineImage'].includes(n.type.name) && n.attrs.src === from)
      tr.setNodeMarkup(p, undefined, { ...n.attrs, src: to })
  })
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false).setMeta('upload', true))
}

function canPromote(doc: PMNode, pos: number) {
  const at = doc.resolve(pos),
    image = doc.nodeAt(pos)
  return (
    at.parent.type.name === 'paragraph' &&
    ['doc', 'listItem', 'taskItem', 'blockquote'].includes(at.node(-1).type.name) &&
    image?.type.name === 'inlineImage' &&
    !image.marks.length
  )
}

// A line break at the split becomes a block boundary. A lone image is
// parsed as a figure by Markdown, even if it was the unselected neighbor.
function splitSide(side: PMNode, left: boolean): PMNode[] {
  const edge = left ? side.lastChild : side.firstChild
  const trim =
    edge?.type.name === 'hardBreak'
      ? 1
      : edge?.isText
        ? ((left ? /[ \t]*\n[ \t]*$/ : /^[ \t]*\n[ \t]*/).exec(edge.text!)?.[0].length ?? 0)
        : 0
  const part = left ? side.cut(0, side.content.size - trim) : side.cut(trim)
  if (
    !part.content.size ||
    (part.childCount === 1 &&
      part.firstChild!.isText &&
      !part.textContent.trim() &&
      !part.firstChild!.marks.length)
  )
    return []
  const only = part.firstChild!
  if (part.childCount === 1 && only.type.name === 'inlineImage' && !only.marks.length)
    return [side.type.schema.nodes.figureImage.create(only.attrs)]
  return [part]
}

export function promoteInlineImage(editor: Editor, pos: number) {
  const { doc, tr, schema } = editor.state
  if (!editor.isEditable || !canPromote(doc, pos)) return false
  const at = doc.resolve(pos)
  const nodes = [
    ...splitSide(at.parent.cut(0, at.parentOffset), true),
    schema.nodes.figureImage.create(doc.nodeAt(pos)!.attrs),
    ...splitSide(at.parent.cut(at.parentOffset + 1), false),
  ]
  if (
    at.index(-1) === 0 &&
    ['listItem', 'taskItem'].includes(at.node(-1).type.name) &&
    nodes[0].type.name !== 'paragraph'
  )
    nodes.unshift(schema.nodes.paragraph.create())
  tr.replaceWith(at.before(), at.after(), nodes)
  try {
    tiptapToMarkdown(tr.doc.toJSON())
  } catch (error) {
    if (error instanceof UnsafeMarkdownError) return false
    throw error
  }
  editor.view.dispatch(tr)
  return true
}
