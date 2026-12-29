import {noteDrag} from './NoteTabs'
import { ChevronRight, FileText, Folder, FolderOpen, MoreHorizontal, Pin } from 'lucide-react'
import { useEffect, useMemo, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { buildTree, containsPath, normalizePath, type Branch } from '../lib/worktree'
import type { Note } from '../types/note'

export interface TreeActions {
  owner?: string | null
  folders: string[]
  onSplit?: (id: string) => void
  onMove?: (folder: string, id: string) => void
  onExportFolder?: (path: string) => void
  onCreateHere?: (path: string) => void
  onCreateFolder: (path: string) => void
  onRenameFolder: (path: string, next: string) => void
  onDeleteFolder: (path: string) => void
}
export function Actions({ item, actions: a }: { item: Note | Branch; actions: TreeActions }) {
  const [pos, setPos] = useState<{ left: number; top: number }>()
  const close = () => setPos(undefined)
  const directory = 'path' in item
  const label = directory ? item.name : item.title
  return (
    <>
      <button
        className="btn btn-micro tree-more"
        aria-label={label + ' 的操作'}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          setPos({
            left: Math.max(6, Math.min(innerWidth - 198, box.left)),
            top: Math.max(6, Math.min(innerHeight - 230, box.bottom)),
          })
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      {pos &&
        createPortal(
          <div
            className="tree-overlay"
            onClick={close}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close()
            }}
          >
            <div className="tree-menu" style={pos}>
              {directory ? (
                <>
                  <button autoFocus onClick={() => a.onCreateHere?.(item.path)}>
                    在此新建笔记
                  </button>
                  <button
                    onClick={() => {
                      const name = prompt('新建子目录')?.trim()
                      if (name) a.onCreateFolder(item.path + '/' + name)
                    }}
                  >
                    新建子目录
                  </button>
                  <button
                    onClick={() => {
                      const name = prompt('重命名目录', item.name)?.trim()
                      if (name)
                        a.onRenameFolder(item.path, item.path.slice(0, -item.name.length) + name)
                    }}
                  >
                    重命名目录
                  </button>
                  <button onClick={() => a.onExportFolder?.(item.path)}>导出整目录 (.md)</button>
                  <button className="btn btn-tool" data-tone="danger" onClick={() => a.onDeleteFolder(item.path)}>删除目录</button>
                </>
              ) : (
                <>
                  <label>
                    移动到目录…
                    <select
                      autoFocus
                      aria-label="移动到目录…"
                      value={normalizePath(item.folder)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        a.onMove?.(e.target.value, item.id)
                        close()
                      }}
                    >
                      <option value="">未分组</option>
                      {a.folders.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                  <button onClick={() => a.onSplit?.(item.id)}>按一级标题拆章</button>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
const key = 'inkflow_worktree_collapsed'
function initial(owner?: string | null): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    const data = owner ? saved[owner] : Array.isArray(saved) ? saved : saved.local
    if (Array.isArray(data)) return data.filter((v) => typeof v === 'string')
  } catch {}
  return []
}
export function Worktree({
  notes,
  active,
  actions,
  open,
}: {
  notes: Note[]
  active: string | null
  actions: TreeActions
  open: (id: string) => void
}) {
  const { root } = useMemo(() => buildTree(notes, actions.folders), [notes, actions.folders])
  const [collapsed, setCollapsed] = useState(() => initial(actions.owner))
  const [over, setOver] = useState<string>()
  const activeRow = useRef<HTMLDivElement>(null)
  const current = normalizePath(notes.find((n) => n.id === active)?.folder)
  useEffect(() => {
    setCollapsed((prev) => prev.filter((p) => !containsPath(p, current)))
    const frame = requestAnimationFrame(() =>
      activeRow.current?.scrollIntoView?.({ block: 'nearest' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [active, current])
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]')
      const previous = Array.isArray(saved) ? { local: saved } : saved
      const next =
        !actions.owner && Array.isArray(saved)
          ? collapsed
          : { ...previous, [actions.owner || 'local']: collapsed }
      localStorage.setItem(key, JSON.stringify(next))
    } catch {}
  }, [collapsed, actions.owner])
  function rows(node: Branch) {
    const folded = collapsed.includes(node.path)
    return (
      <div key={node.path}>
        <div
          className={'tree-row ' + (over === node.path ? 'drop' : '')}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-folio-note')) {
              e.preventDefault()
              setOver(node.path)
            }
          }}
          onDragLeave={() => setOver(undefined)}
          onDrop={(e) => {
            const id = e.dataTransfer.getData('application/x-folio-note')
            if (id) {
              e.preventDefault()
              actions.onMove?.(node.path, id)
            }
            setOver(undefined)
          }}
        >
          <button
            title={node.path || node.name}
            aria-expanded={!folded}
            onClick={() =>
              setCollapsed(
                folded ? collapsed.filter((p) => p !== node.path) : [...collapsed, node.path],
              )
            }
          >
            <ChevronRight size={13} style={{ transform: folded ? '' : 'rotate(90deg)' }} />
            {folded ? <Folder size={15} /> : <FolderOpen size={15} />}
            <span>{node.name}</span>
            <small>{node.path ? node.count : node.notes.length}</small>
          </button>
          <div className="tree-folder-actions" aria-hidden={node.path ? undefined : true}>
            {node.path && <Actions item={node} actions={actions} />}
          </div>
        </div>
        {!folded && (
          <div className="tree-level">
            {node.notes.map((n) => (
              <div
                className="tree-row"
                ref={active === n.id ? activeRow : null}
                key={n.id}
                draggable
                onDragStart={(e) => {e.dataTransfer.setData('application/x-folio-note', n.id); e.dataTransfer.setData(noteDrag,n.id)}}
                onDragEnd={() => setOver(undefined)}
                aria-current={active === n.id}
              >
                <button title={n.title} onClick={() => open(n.id)}>
                  {n.isPinned ? <Pin size={14} /> : <FileText size={14} />}
                  <span>
                    {n.folder && !normalizePath(n.folder) && (
                      <small title="原目录路径异常，请移动到有效目录">⚠ </small>
                    )}
                    {n.title || '无标题笔记'}
                  </span>
                </button>
                <Actions item={n} actions={actions} />
              </div>
            ))}
            {node.path && node.children.map(rows)}
          </div>
        )}
      </div>
    )
  }
  return (
    <>
      {root.children.map(rows)}
      {rows(root)}
    </>
  )
}
