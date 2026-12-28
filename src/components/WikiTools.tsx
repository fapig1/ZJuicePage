import {SplitActions} from './SplitActions'
import type { Editor } from '@tiptap/core'
import { useContext,useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Columns2,ChevronDown, Link2, Plus } from 'lucide-react'
import { calculateBadgePopoverPos, getViewportBounds } from '../lib/overlayPosition'
import { findDictionaryReferences, isDictionaryNote } from '../lib/dictionary'
import { preview, type LibraryMeta } from '../lib/libraryMeta'
import { matchAt, type SearchHit } from '../lib/globalSearch'
import { backlinks, wikiAt, insideLiteral } from '../lib/wikilinks'
import type { Note } from '../types/note'

export function Backlinks({
  notes,
  meta,
  note,
  open,
}: {
  notes: Note[]
  note: Note
  meta?: LibraryMeta
  open: (id: string, hit?: SearchHit) => void
}) {
  const split=useContext(SplitActions)
  const links = useMemo(() => {
    if (!meta || !isDictionaryNote(note, meta)) return backlinks(notes, note)
    if (note.isDeleted || !note.title.trim()) return []
    return findDictionaryReferences(note, notes, meta).references.map(
      ({ note: source, badgeIndex, bodyTerm }) => ({
        id: source.id,
        title: source.title || '无标题笔记',
        folder: source.folder,
        context: preview(source).excerpt,
        hit: { id: source.id, title: source.title, group: '讲义', detail: '', badgeIndex, bodyTerm },
      }),
    )
  }, [notes, note, meta])
  if (!links.length) return null
  return (
    <details className="backlinks" onToggle={event => {
      const details = event.currentTarget
      if (!details.open) return
      requestAnimationFrame(() => {
        const root = details.closest<HTMLElement>('[data-note-scroll]')
        if (!root || !details.open) return
        const last = details.parentElement?.querySelector('.chapter-nav button:last-child') ?? details
        const bottom = root.getBoundingClientRect().bottom
        if (last.getBoundingClientRect().bottom > bottom - 152) {
          root.scrollTo({ top: root.scrollHeight, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
        }
      })
    }}>
      <summary>
        <Link2 size={15} />被 {links.length} 篇笔记引用
        <ChevronDown size={14} />
      </summary>
      {links.map((link) => (
        <div className="split-backlink" key={link.id}><button className="btn btn-tool" onClick={() => 'hit' in link ? open(link.id, link.hit as SearchHit) : open(link.id)}>
          <strong>{link.title}</strong>
          <small>{link.folder || '未分组'}</small>
          <span>{link.context}</span>
        </button>{split&&<button className="btn btn-micro" title="右栏打开" onClick={()=>split.note(link.id)}><Columns2 size={15}/></button>}</div>
      ))}
    </details>
  )
}

export function wikiTrigger(e: Editor) {
  const { empty, $from, from } = e.state.selection
  if (
    !empty ||
    !e.isEditable ||
    !$from.parent.isTextblock ||
    e.isActive('code') ||
    e.isActive('codeBlock') ||
    e.isActive('link')
  )
    return
  const prefix = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
  const match = /(?<!\\)\[\[([^[\]|\n<>\ufffc]*)$/.exec(prefix)
  if (!match || insideLiteral(prefix)) return
  return { from: from - match[0].length, to: from, query: match[1] }
}

export function WikiSuggest({
  editor,
  notes,
  id,
  create,
}: {
  editor: Editor
  notes: Note[]
  id: string
  create: (title: string) => void
}) {
  const [trigger, setTrigger] = useState<ReturnType<typeof wikiTrigger>>()
  const [index, setIndex] = useState(0)
  const menu = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<React.CSSProperties>({})
  const query = trigger?.query.trim() || ''
  const targets = useMemo(
    () =>
      trigger
        ? notes
            .filter(
              (n) =>
                !n.isDeleted &&
                n.id !== id &&
                n.title.trim() &&
                wikiAt('[[' + n.title + ']]')?.target === n.title.trim() &&
                matchAt(n.title, query) >= 0,
            )
            .slice(0, 8)
        : [],
    [notes, trigger, id, query],
  )
  const canCreate =
    !!query && !targets.length && !notes.some((n) => !n.isDeleted && n.title.trim() === query)
  const count = targets.length || Number(canCreate)
  const active = Math.min(index, count - 1)
  useEffect(() => {
    const root = editor.view.dom
    function update() {
      if (editor.isDestroyed || !editor.isFocused) return
      const next = wikiTrigger(editor)
      setTrigger(next)
      setIndex(0)
      if (!next) return
      const rect = editor.view.coordsAtPos(next.to)
      const viewport = getViewportBounds()
      const pos = calculateBadgePopoverPos({ rect, mode: 'note', viewport, touch: false })
      const available = pos.above ? rect.top - viewport.top : viewport.bottom - rect.bottom
      setStyle({
        left: pos.left,
        top: pos.above ? undefined : rect.bottom + 6,
        bottom: pos.above ? window.innerHeight - rect.top + 6 : undefined,
        maxHeight: Math.min(296, Math.max(50, available - 16)),
      })
    }
    function hide() {
      setTrigger(undefined)
    }
    editor.on('update', update).on('selectionUpdate', update).on('blur', hide)
    root.addEventListener('compositionend', update)
    window.addEventListener('resize', hide)
    root.closest('.folio-scroll')?.addEventListener('scroll', hide)
    return () => {
      editor.off('update', update).off('selectionUpdate', update).off('blur', hide)
      root.removeEventListener('compositionend', update)
      window.removeEventListener('resize', hide)
      root.closest('.folio-scroll')?.removeEventListener('scroll', hide)
    }
  }, [editor])
  const choose = (i: number) => {
    if (!trigger || i < 0) return
    const title = targets[i]?.title.trim() || query
    const raw = '[[' + title + ']]'
    if (!wikiAt(raw)) return
    const inserted = editor
      .chain()
      .focus()
      .insertContentAt(trigger, { type: 'wikiLink', attrs: { raw } })
      .run()
    setTrigger(undefined)
    if (inserted && !targets[i]) create(title)
  }
  useEffect(() => {
    if (!trigger) return
    const root = editor.view.dom
    function key(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') setTrigger(undefined)
      else if (!count) return
      else if (e.key === 'Enter') choose(active)
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
        setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    root.addEventListener('keydown', key, true)
    menu.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' })
    return () => root.removeEventListener('keydown', key, true)
  })
  if (!trigger || !count) return null
  return createPortal(
    <div
      ref={menu}
      className="wiki-suggest"
      style={style}
      role="listbox"
      aria-label="链接笔记"
      onMouseDown={(e) => e.preventDefault()}
    >
      <h3>链接笔记</h3>
      {targets.map((n, i) => (
        <button className="btn btn-tool" key={n.id} role="option" aria-selected={active === i} onClick={() => choose(i)}>
          <Link2 size={15} />
          <span>
            {n.title}
            <small>{n.folder || '未分组'}</small>
          </span>
        </button>
      ))}
      {canCreate && (
        <button className="btn btn-tool" role="option" aria-selected onClick={() => choose(0)}>
          <Plus size={15} />
          新建并链接《{query}》
        </button>
      )}
    </div>,
    document.body,
  )
}
