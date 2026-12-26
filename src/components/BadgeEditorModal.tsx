import { renderMarkdown } from '../lib/markdown'
import { Check } from 'lucide-react'
import { SplitActions } from './SplitActions'
import { useContext, useEffect, useRef, useState } from 'react'
import {
  BADGE_MODES,
  BADGE_SHAPES,
  HIGHLIGHT_PALETTE,
  type Badge,
  type HighlightColor,
} from '../lib/highlight'
import { BadgeIcon } from './BadgeIcon'
import { animateBadgeExit, modeNames } from './BadgePopover'

interface Props {
  word?: string
  noteId?: string
  defaultMode?: 'note' | 'answer'
  glossOnly?: boolean
  attached: boolean
  initial?: Badge
  color?: HighlightColor
  onSave: (badge: Badge, color?: HighlightColor) => void
  onClose: () => void
  onDelete?: () => void
}

export function BadgeEditorModal({
  word, noteId,
  glossOnly,
  attached,
  initial,
  defaultMode,
  color,
  onSave,
  onClose,
  onDelete,
}: Props) {
  const [preview, setPreview] = useState(false)
  function wrap(marker: string) {
    const area = ref.current?.querySelector('textarea')
    if (!area) return
    const { selectionStart: a, selectionEnd: b } = area
    const text = area.value.slice(a, b) || '内容'
    const list = marker === '- '
    const replacement = list ? text.replace(/^/gm, '- ') : marker + text + marker
    setDraft({ ...draft, body: area.value.slice(0, a) + replacement + area.value.slice(b) })
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(a + marker.length, a + replacement.length - (list ? 0 : marker.length))
    })
  }
  const [draft, setDraft] = useState<Badge>(
    initial ?? {
      shape: 'dot',
      mode: defaultMode ?? (attached ? 'gloss' : 'note'),
      body: '',
    },
  )
  const [tint, setTint] = useState(color)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal?.()
    dialog?.querySelector('textarea')?.focus({ preventScroll: true })
  }, [])
  const cancel = () => animateBadgeExit(ref.current, onClose)
  const gloss = draft.mode === 'gloss'
  const actions = useContext(SplitActions)
  const entry = gloss && attached && word ? actions?.definition?.(word, noteId) : undefined
  const valid = !!draft.body.trim() || !!entry
  const swatch = HIGHLIGHT_PALETTE.find((p) => p.id === tint)?.swatch ?? 'var(--accent)'
  const title = initial ? '编辑标记' : '新建标记'
  const hints = {
    gloss: attached ? '悬停在词上查看释义，点击可固定' : '在光标处插入可悬停查看的词解',
    note: '点击行末的悬浮球，展开便签',
    answer: '答案默认折叠，点击行末的悬浮球揭晓',
  }
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      className="badge-modal"
    >
      <form
        className="grid gap-5 text-sm"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onSave(draft.body.trim() ? draft : {...draft,body:''}, tint)
        }}
      >
        <header className="flex items-center justify-between h-8">
          <strong className="text-lg">{title}</strong>
          {gloss ? (
            <span
              className="ink-gloss rounded px-1"
              style={{ background: swatch.startsWith('#') ? swatch + '3d' : 'var(--accent-soft)' }}
            >
              {word?.trim().slice(0,12) || '示例词'}
            </span>
          ) : (
            <span className="badge-sample">
              <BadgeIcon shape={draft.shape} color={tint} />
            </span>
          )}
        </header>
        <div>
          <div
            hidden={glossOnly}
            className="badge-modes"
            style={glossOnly ? { display: 'none' } : undefined}
          >
            <span style={{ transform: `translateX(${BADGE_MODES.indexOf(draft.mode) * 100}%)` }} />
            {BADGE_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={draft.mode === mode}
                onClick={() => setDraft({ ...draft, mode })}
              >
                {modeNames[mode]}
              </button>
            ))}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-2 px-1">{hints[draft.mode]}</p>
        </div>
        {!gloss && (
          <div className="badge-shapes">
            {BADGE_SHAPES.map((shape) => (
              <button
                key={shape}
                type="button"
                aria-label={shape}
                aria-pressed={draft.shape === shape}
                onClick={() => setDraft({ ...draft, shape })}
              >
                <BadgeIcon shape={shape} />
              </button>
            ))}
          </div>
        )}
        <div className="badge-colors">
          {HIGHLIGHT_PALETTE.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-label={p.label}
              aria-pressed={p.id === tint}
              style={{ backgroundColor: p.swatch, outlineColor: p.swatch }}
              onClick={() => setTint(tint === p.id ? undefined : p.id)}
            >
              {p.id === tint && <Check size={15} strokeWidth={3.5} />}
            </button>
          ))}
        </div>
        <div className="badge-input">
          {preview && (
            <div
              className="markdown-prose badge-preview"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(draft.body, { badgeBody: true }) }}
            />
          )}
          <textarea
            style={preview ? { display: 'none' } : undefined}
            aria-label="正文"
            rows={4}
            value={draft.body}
            placeholder={
              {
                gloss: entry ? '留空跟随词典，或写下本句备注…' : '写下这个词的释义…',
                note: '留下此刻的想法…',
                answer: '写下答案或解题思路…',
              }[draft.mode]
            }
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
          <div className="badge-format">
            {[
              ['B', '**'],
              ['</>', '\x60'],
              ['Σ', '$'],
              ['•', '- '],
            ].map(([label, mark]) => (
              <button
                type="button"
                disabled={preview}
                key={label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => wrap(mark)}
              >
                {label}
              </button>
            ))}
            <button type="button" onClick={() => setPreview(!preview)}>
              {preview ? '编辑' : '预览'}
            </button>
          </div>
        </div>
        {entry && <div className="min-w-0 text-xs leading-relaxed text-[var(--text-muted)]">
          已匹配词典《{entry.title}》（{entry.subject}），留空保存将实时同步词典最新首段；也可在此补充本句专属语境备注
          <p className="truncate mt-1">{entry.lead || '词典词条暂无正文'}</p>
          {initial && draft.body.trim() && <button type="button" className="dict-link" onClick={()=>setDraft({...draft,body:''})}>恢复跟随词典实时摘要</button>}
        </div>}
        <footer className="flex justify-end gap-2">
          {initial && onDelete && (
            <button type="button" className="mr-auto" onClick={onDelete}>
              删除
            </button>
          )}
          <button type="button" onClick={cancel}>
            取消
          </button>
          <button type="submit" disabled={!valid}>保存</button>
        </footer>
      </form>
    </dialog>
  )
}
