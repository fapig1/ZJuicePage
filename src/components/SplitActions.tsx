import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { ArrowUpRight, Columns2, GripVertical, Pin } from 'lucide-react'
import { blockDrag, type Gloss } from '../lib/split'
import { noteDrag } from './NoteTabs'

export const SplitActions = createContext<{
  readingVolume?: boolean
  dictionary?: (word:string,body?:string,source?:Gloss)=>void
  definition?: (word:string,id?:string)=>{title:string;subject:string;color:string;lead:string;id:string}|undefined
  append?: (id:string,body:string)=>void
  hasEntry?: (word:string)=>boolean
  note: (id: string) => void
  gloss: (g: Gloss) => void
  block: (index: number, extract: boolean) => void
  picker: () => void
} | null>(null)

export function BlockGrip({ editor: e }: { editor: Editor }) {
  const actions = useContext(SplitActions)
  const [anchor, place] = useState<{ index: number; left: number; top: number }>()
  const [menu, show] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A verified external write replaces the editor instance, invalidating old DOM coordinates.
    place(undefined)
    show(false)
  }, [e])
  useEffect(() => {
    if (!actions) return
    const root = e.view.dom
    function locate(index: number) {
      const block = root.children[index]
      if (!block || !root.isConnected || index < 0) return
      const r = block.getBoundingClientRect(),
        bounds = root.closest('[data-note-scroll]')!.getBoundingClientRect()
      if (r.bottom < bounds.top || r.top > bounds.bottom) return
      place({
        index,
        left: Math.max(bounds.left + 1, r.left - (innerWidth < 640 ? 25 : 54)),
        top: Math.max(bounds.top, r.top + 3),
      })
    }
    function focus() {
      if (!e.isDestroyed) locate(e.state.selection.$from.index(0))
    }
    function hover(ev: MouseEvent) {
      const block = (ev.target as Element).closest('.tiptap > *')
      if (block && !menu) locate(Array.prototype.indexOf.call(root.children, block))
    }
    function clear() {
      show(false)
      place(undefined)
    }
    function outside(ev: PointerEvent) {
      if (!box.current?.contains(ev.target as Node)) show(false)
    }
    function escape(ev: KeyboardEvent) {
      if (ev.key === 'Escape') show(false)
      if (ev.altKey && ev.shiftKey && ev.key.toLowerCase() === 'p' && e.isFocused) {
        ev.preventDefault()
        focus()
        show(true)
        requestAnimationFrame(() =>
          box.current?.querySelector<HTMLButtonElement>('.split-menu button')?.focus(),
        )
      }
    }
    // The centered editor can shift without changing its own max-width.
    const scrollRoot = root.closest<HTMLElement>('[data-note-scroll]')!
    let width = scrollRoot.clientWidth
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (scrollRoot.clientWidth !== width) {
              width = scrollRoot.clientWidth
              clear()
            }
          })
    observer?.observe(scrollRoot)
    root.addEventListener('mousemove', hover)
    root.addEventListener('click', hover)
    e.on('selectionUpdate', focus).on('focus', focus).on('update', clear)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    document.addEventListener('scroll', clear, true)
    window.addEventListener('resize', clear)
    return () => {
      observer?.disconnect()
      root.removeEventListener('mousemove', hover)
      root.removeEventListener('click', hover)
      e.off('selectionUpdate', focus).off('focus', focus).off('update', clear)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      document.removeEventListener('scroll', clear, true)
      window.removeEventListener('resize', clear)
    }
  }, [e, menu, !!actions])
  if (!actions || !anchor) return null
  function take(extract: boolean) {
    show(false)
    actions?.block(anchor!.index, extract)
    place(undefined)
  }
  return (
    <div className="split-grip" ref={box} style={{ top: anchor.top, left: anchor.left }}>
      <button
        title="拖动或点击对照此块"
        aria-keyshortcuts="Alt+Shift+P"
        aria-expanded={menu}
        draggable
        onDragStart={(ev) => {
          ev.dataTransfer.effectAllowed = 'copy'
          ev.dataTransfer.setData(blockDrag, String(anchor.index))
        }}
        onDragEnd={() => place(undefined)}
        onClick={() => show(!menu)}
      >
        <GripVertical size={16} />
      </button>
      {menu && (
        <div
          className="split-menu"
          style={{ bottom: anchor.top > innerHeight - 130 ? 26 : undefined }}
        >
          <button className="btn btn-tool" onClick={() => take(false)}>
            <Pin size={15} />
            钉选到右侧对照
          </button>
          <button className="btn btn-tool" onClick={() => take(true)}>
            <ArrowUpRight size={15} />
            抽离为 [[词条笔记]]
          </button>
        </div>
      )}
    </div>
  )
}

export function DropEdge() {
  const actions = useContext(SplitActions)
  const [kind, set] = useState('')
  useEffect(() => {
    function start(e: DragEvent) {
      const t = e.dataTransfer?.types
      if (t?.includes(blockDrag)) set(blockDrag)
      else if (t?.includes(noteDrag)) set(noteDrag)
    }
    function clear() {
      set('')
    }
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', clear, true)
    document.addEventListener('drop', clear)
    window.addEventListener('blur', clear)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', clear, true)
      document.removeEventListener('drop', clear)
      window.removeEventListener('blur', clear)
    }
  }, [])
  if (!kind || !actions) return null
  return (
    <div className="split-drop">
      {(kind === blockDrag ? [false, true] : [false]).map((extract) => (
        <div
          key={String(extract)}
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            e.currentTarget.classList.add('over')
          }}
          onDragLeave={(e) => e.currentTarget.classList.remove('over')}
          onDrop={(e) => {
            e.preventDefault()
            const id = e.dataTransfer.getData(kind)
            if (id) kind === noteDrag ? actions.note(id) : actions.block(Number(id), extract)
            set('')
          }}
        >
          {kind === noteDrag ? (
            <>
              <Columns2 />
              松手在右侧分栏打开
            </>
          ) : extract ? (
            <>
              <ArrowUpRight />
              抽离为 [[词条笔记]]<small>并在右栏打开</small>
            </>
          ) : (
            <>
              <Pin />
              钉选到右侧对照
            </>
          )}
        </div>
      ))}
    </div>
  )
}

export function WikiAction({ open }: { open: (target: string) => void }) {
  const [chip, set] = useState<HTMLElement>()
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    function hover(e: MouseEvent) {
      const el = (e.target as HTMLElement).closest<HTMLElement>('.wiki-chip[data-wiki]')
      if (!el || el.closest('.split-pane')) return
      set(el)
    }
    function clear() {
      set(undefined)
    }
    function away(e: MouseEvent) {
      if (!chip || ref.current?.contains(e.target as Node) || chip.contains(e.target as Node))
        return
      const r = chip.getBoundingClientRect()
      if (
        e.clientX < r.left - 6 ||
        e.clientX > r.right + 34 ||
        e.clientY < r.top - 40 ||
        e.clientY > r.bottom + 6
      )
        clear()
    }
    document.addEventListener('mouseover', hover)
    document.addEventListener('mousemove', away)
    document.addEventListener('scroll', clear, true)
    return () => {
      document.removeEventListener('mouseover', hover)
      document.removeEventListener('mousemove', away)
      document.removeEventListener('scroll', clear, true)
    }
  }, [chip])
  if (!chip?.isConnected) return null
  const r = chip.getBoundingClientRect()
  return (
    <button
      ref={ref}
      className="btn btn-micro split-wiki"
      title="右栏打开"
      style={{ left: Math.min(innerWidth - 42, r.right - 24), top: r.top - 30 }}
      onClick={() => {
        open(chip.dataset.wiki!)
        set(undefined)
      }}
    >
      <Columns2 size={15} />
    </button>
  )
}
