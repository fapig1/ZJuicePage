import { useEffect, useRef } from 'react'
import { House, Plus, X } from 'lucide-react'
import type { Note } from '../types/note'
import { reorder } from '../lib/libraryMeta'

export const noteDrag = 'application/x-inkflow-note'
export function Crumbs({ path, go }: { path: string; go: (p: string) => void }) {
  const parts = path.split('/')
  return (
    <nav className="lib-crumbs" aria-label="目录路径">
      {parts.map((part, i) => (
        <button className="btn btn-tool"
          key={i}
          title={parts.slice(0, i + 1).join('/') || '未分组'}
          onClick={() => go(parts.slice(0, i + 1).join('/'))}
        >
          {part || '未分组'}
        </button>
      ))}
    </nav>
  )
}
export function Home({ go }: { go: () => void }) {
  return (
    <button className="btn btn-tool lib-home" onClick={go}>
      <House size={16} />
      文库
    </button>
  )
}
export function NoteTabs({
  notes,
  ids,
  active,
  select,
  close,
  change,
  add,
}: {
  notes: Note[]
  ids: string[]
  active: string | null
  select: (id: string) => void
  close: (id: string) => void
  change: (ids: string[]) => void
  add: () => void
}) {
  const current = useRef<HTMLDivElement>(null)
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active, ids])
  const byId = new Map(notes.map((n) => [n.id, n]))
  return (
    <div className="note-tabs">
      <div>
        {ids.map((id) => {
          const title = byId.get(id)?.title || '无标题笔记'
          return (
            <div
              key={id}
              ref={active === id ? current : null}
              className={active === id ? 'current' : ''}
              draggable
              onDragStart={(e) => e.dataTransfer.setData(noteDrag, id)}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(noteDrag)) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                change(reorder(ids, e.dataTransfer.getData(noteDrag), id))
              }}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button === 1) close(id)
              }}
            >
              <button className="btn btn-tool" title={title} aria-current={active === id} onClick={() => select(id)}>
                {title}
              </button>
              <button className="btn btn-micro" aria-label={'关闭 ' + title} onClick={() => close(id)}>
                <X size={13} />
              </button>
            </div>
          )
        })}
      </div>
      <button className="btn btn-tool" title="新建笔记" onClick={add}>
        <Plus size={16} />
      </button>
    </div>
  )
}
