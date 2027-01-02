import { useEffect, useLayoutEffect, useState, useRef, useMemo } from 'react'
import { Search, BookOpen, FileText, Command, ArrowDownLeft, X } from 'lucide-react'
import { matchAt, searchNotes, type SearchHit } from '../lib/globalSearch'
import { trackViewport } from '../lib/overlayPosition'
import type { Note } from '../types/note'
import './search.css'

function Highlight({ text, term }: { text: string; term: string }) {
  const at = matchAt(text, term)
  if (!term || at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + term.length)}</mark>
      {text.slice(at + term.length)}
    </>
  )
}
export function CommandPalette({
  notes,
  initialQuery = '',
  subject,
  openRight,
  isArchived,
  close,
  select,
}: {
  initialQuery?: string
  subject?: (n: Note) => string
  openRight?: (id: string) => void
  isArchived?: (note: Note) => boolean
  notes: Note[]
  close: () => void
  select: (hit: SearchHit) => void
}) {
  const [query, setQuery] = useState(initialQuery)
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  function choose(hit: SearchHit) {
    dialog.current?.querySelector('input')?.blur()
    select(hit)
  }
  const archivedIds = useMemo(
    () => new Set(notes.filter((n) => isArchived?.(n)).map((n) => n.id)),
    [notes, isArchived],
  )
  const subjects = new Map(notes.map((n) => [n.id, subject?.(n)]))
  const hits = useMemo(() => searchNotes(notes, query), [notes, query])
  const selected = Math.min(index, hits.length - 1)
  const term = query.trim().replace(/^>\s*/, '')
  useLayoutEffect(() => {
    const el = dialog.current!
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    const input = el.querySelector('input')
    input?.focus()
    if (input && input.value) input.setSelectionRange?.(input.value.length, input.value.length)
    return trackViewport(el)
  }, [])
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' })
  }, [selected, query])
  return (
    <dialog
      ref={dialog}
      className="search-dialog"
      aria-label="全局搜索"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
        if (!hits.length) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
        }
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          choose(hits[selected])
        }
      }}
    >
      <header>
        <Search size={19} />
        <input
          autoFocus
          aria-label="搜索全部笔记与词解"
          placeholder="搜索笔记、词解或输入 > 执行命令"
          value={query}
          aria-controls="search-hits"
          aria-activedescendant={selected >= 0 ? 'hit-' + selected : undefined}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
        />
        <button className="btn btn-micro" aria-label="关闭搜索" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <section id="search-hits" role="listbox">
        {!hits.length && <p>没有找到相关内容</p>}
        {hits.map((hit, i) => {
          const Icon = hit.command ? Command : hit.badgeIndex !== undefined ? BookOpen : FileText
          return (
            <div key={i} style={{ position: 'relative' }}>
              {hit.group !== hits[i - 1]?.group && <h3>{hit.group}</h3>}
              <button className="btn btn-tool"
                id={'hit-' + i}
                role="option"
                aria-selected={selected === i}
                onClick={() => choose(hit)}
              >
                <Icon size={16} />
                <span>
                  <strong>
                    <Highlight text={hit.title} term={term} />
                    {hit.id && subjects.get(hit.id) && (
                      <small className="lib-flag">词典 · {subjects.get(hit.id)}</small>
                    )}
                    {hit.id && archivedIds.has(hit.id) && (
                      <small className="lib-flag">已归档</small>
                    )}
                  </strong>
                  {hit.detail && (
                    <small>
                      <Highlight text={hit.detail} term={term} />
                    </small>
                  )}
                </span>
                {selected === i && <ArrowDownLeft size={15} />}
              </button>
              {hit.id && subjects.get(hit.id) && openRight && (
                <button
                  className="btn btn-micro dict-right"
                  title="右栏打开"
                  onClick={() => {
                    close()
                    openRight(hit.id!)
                  }}
                >
                  ↗
                </button>
              )}
            </div>
          )
        })}
      </section>
      <footer>
        <span>↑ ↓ 选择　 Enter 打开　 Esc 关闭</span>
        <span>{hits.length} 项</span>
      </footer>
    </dialog>
  )
}
