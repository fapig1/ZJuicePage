import {
  lazy,
  Suspense,
  useContext,
  useMemo,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type MutableRefObject,
} from 'react'
import {
  ArrowLeftRight,
  ArrowLeftToLine,
  BookOpen,
  Columns2,
  ExternalLink,
  PenLine,
  Pin,
  X,
} from 'lucide-react'
import type { Note } from '../types/note'
import {
  glossContext,
  readWidth,
  splitKey,
  splitWidth,
  type Split,
  type Extract,
} from '../lib/split'
import { persist } from '../lib/libraryMeta'
import { normalizePath } from '../lib/worktree'
import { matchAt } from '../lib/globalSearch'
import { ResizeHandle } from './ResizeHandle'
import { SplitActions } from './SplitActions'
import '../styles/split.css'
const Preview = lazy(() =>
  import('./MarkdownPreview').then((m) => ({ default: m.MarkdownPreview })),
)
const Editor = lazy(() => import('./TiptapEditor'))
type EditorProps = ComponentProps<typeof Editor>

function Dialog({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className="split-dialog"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <button className="btn btn-micro" title="关闭" onClick={close}>
          <X size={17} />
        </button>
        {children}
      </section>
    </dialog>
  )
}
export function ChooseReference({
  notes,
  current,
  open,
  close,
}: {
  notes: Note[]
  current: string
  open: (id: string) => void
  close: () => void
}) {
  const [q, set] = useState('')
  return (
    <Dialog close={close}>
      <h2>
        <Columns2 size={19} />
        双栏对照
      </h2>
      <input
        autoFocus
        placeholder="搜索标题、目录或标签"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <div className="split-options">
        {notes
          .filter((n) => !n.isDeleted && matchAt([n.title, n.folder, ...n.tags].join(' '), q) >= 0)
          .sort((a, b) => Number(b.id === current) - Number(a.id === current))
          .map((n) => (
            <button className="btn btn-tool" key={n.id} onClick={() => open(n.id)}>
              <BookOpen size={15} />
              <span>{n.title || '无标题笔记'}</span>
              <small>{n.id === current ? '同篇对照 · 只读' : n.folder || '未分组'}</small>
            </button>
          ))}
      </div>
    </Dialog>
  )
}
export function ExtractDialog({
  part,
  folder,
  save,
  close,
}: {
  part: Extract
  folder: string
  save: (name: string, folder: string, keep: boolean) => Promise<void>
  close: () => void
}) {
  const [error, warn] = useState('')
  const [title, set] = useState(part.title),
    [keep, append] = useState(false),
    [busy, lock] = useState(false)
  const [path, move] = useState(folder)
  return (
    <Dialog
      close={() => {
        if (!busy) close()
      }}
    >
      <h2>
        <ExternalLink size={18} />
        {part.gloss ? '升格为词条笔记' : '抽离为词条笔记'}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) {
            if (part.gloss && !normalizePath(path)) return warn('请输入有效目录')
            lock(true)
            void save(title.trim(), normalizePath(path), keep)
              .catch((e) => warn(e instanceof Error ? e.message : '未能写回原文'))
              .finally(() => lock(false))
          }
        }}
      >
        <label>
          词条名
          <input required autoFocus readOnly={part.gloss?.badge.mode === 'gloss'} value={title} onChange={(e) => set(e.target.value)} />
        </label>
        <label>
          存放目录
          {part.gloss ? (
            <input required value={path} onChange={(e) => move(e.target.value)} />
          ) : (
            <select value={path} onChange={(e) => move(e.target.value)}>
              <option value={folder}>{folder || '未分组'}</option>
              <option value={normalizePath(folder + '/词典')}>
                {normalizePath(folder + '/词典')}
              </option>
            </select>
          )}
        </label>
        {part.gloss ? (
          <p>{part.gloss.badge.mode === 'gloss' ? '正文迁入词典，原文下划线将实时显示词典首段。' : '保留原文留言。'}</p>
        ) : (
          <>
            <label>
              <input type="radio" name="keep" checked={!keep} onChange={() => append(false)} />
              原地替换为 [[词条名]]（推荐）
            </label>
            <label>
              <input type="radio" name="keep" checked={keep} onChange={() => append(true)} />
              保留原段并追加 [[词条名]]
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="btn btn-primary split-confirm">
          {busy ? '正在保存…' : '确认并打开'}
        </button>
      </form>
    </Dialog>
  )
}
type Props = Pick<EditorProps, 'bridge' | 'supabase' | 'isOnline' | 'upload' | 'allTags'> & {
  dictionaryBar?: React.ReactNode
  references?: React.ReactNode
  pending?: (value: boolean) => void
  draftDirty: MutableRefObject<boolean>
  pane: Split
  note: Note
  same: boolean
  close: () => void
  swap: () => void
  left: () => void
  toggle: () => void
  change: (v: Partial<Note>) => void
  saveGloss: (body: string) => boolean
  promote: () => void
  follow: (target: string) => void
}
export function SplitPane({
  dictionaryBar,
  references,
  pending,
  draftDirty,
  pane,
  note,
  same,
  bridge,
  supabase,
  isOnline,
  upload,
  allTags,
  close,
  swap,
  left,
  toggle,
  change,
  saveGloss,
  promote,
  follow,
}: Props) {
  const [width, set] = useState(readWidth),
    aside = useRef<HTMLElement>(null)
  const [draft, edit] = useState<string>()
  const gloss = pane.mode === 'gloss' ? pane : null
  const actions = useContext(SplitActions)
  const live = gloss?.badge.mode === 'gloss' && !gloss.badge.body.trim()
  const entry = live ? actions?.definition?.(gloss.word, gloss.id) : undefined
  useEffect(() => {
    draftDirty.current = draft !== undefined && draft !== gloss?.badge.body
    return () => {
      draftDirty.current = false
    }
  }, [draft, gloss, draftDirty])
  const context = useMemo(
    () => (gloss ? glossContext(note.content, gloss) : ''),
    [gloss, note.content],
  )
  const editing = pane.mode === 'note' && pane.edit && !same
  useEffect(() => {
    persist(splitKey, { width })
  }, [width])
  function resize(dx: number) {
    const pixels = aside.current?.parentElement?.clientWidth
    if (pixels) set((w) => splitWidth(w - (dx * 100) / pixels))
  }
  const preview = (
    <Preview
      title={gloss ? gloss.word || '留言' : note.title}
      content={live ? (entry ? entry.lead || '词典词条暂无正文' : '对应词条暂未创建或已移入回收站') : gloss ? gloss.badge.body : note.content}
      tags={gloss ? [] : note.tags}
      noteId={gloss ? undefined : note.id}
      supabase={supabase}
      isOnline={isOnline}
      userId={note.ownerId}
    />
  )
  return (
    <>
      <ResizeHandle
        className="split-divider"
        ariaLabel="调整对照栏宽度"
        onDragDelta={resize}
        onNudge={resize}
        onReset={() => set(42)}
      />
      <aside
        ref={aside}
        className="split-pane"
        style={{ width: width + '%' }}
        data-mode={pane.mode}
        onClickCapture={(ev) => {
          const chip = (ev.target as Element).closest<HTMLElement>('.wiki-chip[data-wiki]')
          if (chip) {
            ev.preventDefault()
            ev.stopPropagation()
            follow(chip.dataset.wiki!)
          }
        }}
      >
        <header>
          {pane.mode === 'pin' ? <Pin size={16} /> : <Columns2 size={16} />}
          <strong title={note.title}>
            {gloss
              ? (gloss.badge.mode === 'gloss' ? '词解' : '留言') + ' · ' + note.title
              : note.title || '无标题笔记'}
          </strong>
          {gloss ? (
            draft === undefined ? (
              <>
                <button className="btn btn-tool" onClick={() => edit(gloss.badge.body)}>
                  <PenLine size={14} />
                  编辑内容
                </button>
                <button className="btn btn-tool" title="升格为独立词条笔记" onClick={promote}>
                  <ExternalLink size={14} />
                  升格为词条笔记
                </button>
              </>
            ) : (
              <>
                <button className="btn btn-secondary" onClick={() => edit(undefined)}>取消</button>
                <button className="btn btn-primary"
                  onClick={() => {
                    if (saveGloss(draft)) edit(undefined)
                  }}
                >
                  保存
                </button>
              </>
            )
          ) : (
            <>
              {pane.mode === 'pin' ? (
                <small>钉选 · 只读</small>
              ) : same ? (
                <small>同篇对照 · 只读</small>
              ) : (
                <button className="btn btn-tool" onClick={toggle}>
                  {editing ? <BookOpen size={15} /> : <PenLine size={15} />}
                  {editing ? '只读' : '编辑'}
                </button>
              )}
              <button className="btn btn-micro" title="在左栏主区打开" onClick={left}>
                <ArrowLeftToLine size={16} />
              </button>
              {!same && (
                <button className="btn btn-micro" title="对调左右栏" onClick={swap}>
                  <ArrowLeftRight size={16} />
                </button>
              )}
            </>
          )}
          <button className="btn btn-micro" title="关闭对照" onClick={close}>
            <X size={17} />
          </button>
        </header>
        {dictionaryBar}
        {context && (
          <div className="split-context" title={context}>
            原文 · {context}
          </div>
        )}
        <div className="split-body">
          <Suspense fallback={<span>正在打开…</span>}>
            {draft !== undefined ? (
              <textarea
                autoFocus
                aria-label="编辑批注 Markdown"
                className="split-text"
                value={draft}
                onChange={(e) => edit(e.target.value)}
              />
            ) : editing || pane.mode === 'pin' ? (
              <Editor
                key={note.id}
                bridge={bridge}
                note={note}
                pinIndex={pane.mode === 'pin' ? pane.index : undefined}
                readOnly={!editing}
                supabase={supabase}
                isOnline={isOnline}
                upload={upload}
                allTags={allTags}
                onDirty={() => pending?.(true)}
                onIndex={() => {}}
                onTitleChange={(title) => change({ title })}
                onContentChange={(content) => {
                  pending?.(false)
                  change({ content })
                }}
                onAddTag={(tag) => change({ tags: [...new Set([...note.tags, tag])] })}
                onRemoveTag={(tag) => change({ tags: note.tags.filter((t) => t !== tag) })}
              >
                {editing &&
                !(dictionaryBar && /data-mode\s*=\s*["']?answer/i.test(note.content)) ? (
                  <textarea
                    className="split-text"
                    aria-label="兼容模式 Markdown"
                    value={note.content}
                    onChange={(e) => change({ content: e.target.value })}
                  />
                ) : (
                  preview
                )}
              </Editor>
            ) : gloss ? (
              <SplitActions.Provider value={null}>{preview}</SplitActions.Provider>
            ) : (
              preview
            )}
          </Suspense>
        </div>
        {references}
      </aside>
    </>
  )
}
