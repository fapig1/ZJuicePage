import { trackViewport } from '../lib/overlayPosition'
import { countWords } from '../lib/markdown'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Note } from '../types/note'
import { compareNotes, normalizePath } from '../lib/worktree'
import { splitChapters, type Chapter } from '../lib/chapterSplit'
import './chapters.css'

export function ChapterNav({
  note,
  notes,
  open,
}: {
  note: Note
  notes: Note[]
  open: (id: string) => void
}) {
  const folder = normalizePath(note.folder)
  if (!folder || note.isDeleted) return null
  const siblings = notes
    .filter((n) => !n.isDeleted && normalizePath(n.folder) === folder)
    .sort(compareNotes)
  const index = siblings.findIndex((n) => n.id === note.id)
  if (index < 0 || siblings.length < 2) return null
  return (
    <nav className="chapter-nav" aria-label="章节导航">
      {[siblings[index - 1], siblings[index + 1]].map((n, i) => (
        <button className="btn btn-secondary" data-direction={i ? "next" : "previous"} key={i} disabled={!n} onClick={() => open(n.id)}>
          {i ? '下一章 →' : '← 上一章'}
          <strong>{n?.title || (n ? '无标题笔记' : i ? '已是末章' : '已是首章')}</strong>
        </button>
      ))}
    </nav>
  )
}

export function SplitDialog({
  note,
  folders,
  close,
  save,
}: {
  note: Note
  folders: string[]
  close: () => void
  save: (path: string, chapters: Chapter[]) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current
    if (el?.showModal) el.showModal()
    else el?.setAttribute('open', '')
    if (el) return trackViewport(el)
  }, [])
  const [path, setPath] = useState(
    [normalizePath(note.folder), note.title.trim().replaceAll('/', '／') || '章节合集']
      .filter(Boolean)
      .join('/'),
  )
  const [separate, setSeparate] = useState(true)
  const [busy, setBusy] = useState(false)
  const parts = useMemo(() => splitChapters(note.content, separate), [note.content, separate])
  const target = normalizePath(path)
  const error = !target
    ? '请输入有效的目录路径'
    : folders.includes(target)
      ? '目录已存在，请更换名称'
      : ''
  return (
    <dialog
      className="chapter-dialog"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      aria-label="按一级标题拆章"
    >
      <h2>按一级标题拆章</h2>
      <label>
        目标目录
        <input autoFocus value={path} onChange={(e) => setPath(e.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      {(!separate || parts[0]?.title === '00 · 前言') && (
        <label>
          <input
            type="checkbox"
            checked={separate}
            onChange={(e) => setSeparate(e.target.checked)}
          />{' '}
          将前言单独成章（取消则并入首章）
        </label>
      )}
      <ol>
        {parts.map((p) => (
          <li key={p.title}>
            <span className="truncate">{p.title}</span>
            <small>{countWords(p.content).words} 字</small>
          </li>
        ))}
      </ol>
      <p>原笔记将完整保留作为备份</p>
      <footer>
        <button className="btn btn-secondary" disabled={busy} onClick={close}>
          取消
        </button>
        <button className="btn btn-primary"
          disabled={!!error || busy || !parts.length}
          onClick={async () => {
            setBusy(true)
            try {
              await save(target, parts)
            } finally {
              setBusy(false)
            }
          }}
        >
          创建 {parts.length} 篇笔记
        </button>
      </footer>
    </dialog>
  )
}
