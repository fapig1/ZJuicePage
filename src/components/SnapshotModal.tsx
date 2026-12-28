import { staticBadges } from '../lib/badges'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { History, X, CopyPlus, Camera } from 'lucide-react'
import { countWords, renderMarkdown } from '../lib/markdown'
import { historyFor, snapshot, reasons, type Snapshot } from '../lib/snapshots'
import type { Note } from '../types/note'
import './vault.css'

export function VaultDialog({
  children,
  close,
  title,
}: {
  children: ReactNode
  close: () => void
  title: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className="vault"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <button className="btn btn-micro dismiss" aria-label="关闭" onClick={close}>
        <X size={18} />
      </button>
      {children}
    </dialog>
  )
}
function difference(a: string, b: string) {
  const old = a.split('\n'),
    next = b.split('\n')
  let start = 0,
    end = 0
  while (start < old.length && old[start] === next[start]) start++
  while (
    end < Math.min(old.length, next.length) - start &&
    old[old.length - end - 1] === next[next.length - end - 1]
  )
    end++
  return (
    [
      ...old.slice(start, old.length - end).map((s) => '− ' + s),
      ...next.slice(start, next.length - end).map((s) => '+ ' + s),
    ].join('\n') || '正文相同'
  )
}
export function SnapshotModal({
  note,
  scope,
  close,
  restore,
}: {
  note: Note
  scope: string
  close: () => void
  restore: (v: Snapshot, copy: boolean) => void
}) {
  const [rows, set] = useState<Snapshot[]>([]),
    [index, pick] = useState(0),
    [raw, toggle] = useState(false),
    [msg, say] = useState('')
  const current = rows[index],
    words = countWords(note.content).words
  useEffect(() => {
    void historyFor(scope, note.id)
      .then(set)
      .catch(() => say('快照库暂不可用'))
  }, [scope, note.id])
  async function save() {
    const result = await snapshot(note, 'manual', scope)
    say(result === true ? '已保存' : result ? '与最新快照相同' : '空间不足或快照库不可用')
    if (result) {
      set(await historyFor(scope, note.id).catch(() => rows))
      pick(0)
    }
  }
  return (
    <VaultDialog title="历史快照" close={close}>
      <h2>
        <History />
        历史快照（时光机）
      </h2>
      <p>快照仅保存 Markdown 文本，极旧的本地图片缓存可能已被清理</p>
      <div className="vbar">
        <button className="btn btn-secondary" onClick={save}>
          <Camera size={16} />
          立即保存快照
        </button>
        {msg}
        <span style={{ marginLeft: 'auto' }}>{rows.length} 个版本</span>
      </div>
      <div className="timeline">
        <aside>
          {rows.map((r, i) => {
            const size = countWords(r.content).words,
              d = size - words
            return (
              <button key={r.id} aria-pressed={i === index} onClick={() => pick(i)}>
                <strong>
                  {new Date(r.createdAt).toLocaleString('zh-CN', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>
                <small>{reasons[r.reason]}</small>
                <span>
                  {size} 字 · 较当前 {d > 0 ? '+' : ''}
                  {d}
                </span>
              </button>
            )
          })}
        </aside>
        <section>
          {current ? (
            <>
              <div className="vbar segmented">
                {['阅读预览', '原始差异'].map((s, i) => (
                  <button key={s} aria-pressed={raw === !!i} onClick={() => toggle(!!i)}>
                    {s}
                  </button>
                ))}
              </div>
              <h3>{current.title}</h3>
              {raw ? (
                <pre>
                  {difference(note.content, current.content).replace(
                    /data-body="[^"]*"/g,
                    'data-body="已折叠"',
                  )}
                </pre>
              ) : (
                <article
                  className="markdown-prose"
                  dangerouslySetInnerHTML={{
                    __html: renderMarkdown(staticBadges(current.content), {
                      omitBadgeBodies: true,
                    }),
                  }}
                />
              )}
            </>
          ) : (
            <p>暂无快照，保存一个版本即可在这里预览。</p>
          )}
        </section>
      </div>
      <footer>
        <button className="btn btn-secondary" data-tone="danger"
          disabled={!current}
          onClick={() => confirm('覆盖当前笔记？恢复前将先保存当前稿。') && restore(current, false)}
        >
          覆盖恢复当前笔记
        </button>
        <button className="btn btn-primary primary" disabled={!current} onClick={() => restore(current, true)}>
          <CopyPlus size={16} />
          恢复为新副本
        </button>
      </footer>
    </VaultDialog>
  )
}
