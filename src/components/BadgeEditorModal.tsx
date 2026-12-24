import { useEffect, useRef, useState } from 'react'
import { BADGE_MODES, BADGE_SHAPES, HIGHLIGHT_PALETTE, type Badge, type HighlightColor } from '../lib/highlight'
import { BadgeIcon } from './BadgeIcon'
import { modeNames } from './BadgePopover'

interface Props {
  attached: boolean
  initial?: Badge
  color?: HighlightColor
  onSave: (badge: Badge, color?: HighlightColor) => void
  onClose: () => void
  onDelete?: () => void
}

export function BadgeEditorModal({ attached, initial, color, onSave, onClose, onDelete }: Props) {
  const [draft, setDraft] = useState<Badge>(initial ?? {
    shape: 'dot', mode: attached ? 'gloss' : 'note', body: '',
  })
  const [tint, setTint] = useState(color)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal?.() }, [])
  return <dialog ref={ref} aria-label={initial ? '编辑标记' : '新建标记'} onCancel={onClose}
    className="m-auto w-80 max-w-[94vw] rounded-xl bg-[var(--bg-sidebar)] p-4 text-inherit shadow-xl backdrop:bg-black/30">
    <form className="grid gap-3 text-sm" onSubmit={e => {
      e.preventDefault()
      onSave(draft, tint)
    }}>
      <strong>{initial ? '编辑标记' : '新建标记'}</strong>
      <div className="flex justify-between">
        {BADGE_SHAPES.map(shape => <button key={shape} type="button" aria-label={shape}
          className="rounded p-2 aria-pressed:ring-1" aria-pressed={draft.shape === shape}
          onClick={() => setDraft({ ...draft, shape })}><BadgeIcon shape={shape} color={tint} /></button>)}
      </div>
      <div className="flex justify-between">
        {HIGHLIGHT_PALETTE.map(p => <button key={p.id} type="button" aria-label={p.label}
          className="size-5 rounded-full aria-pressed:ring-2 ring-offset-2" aria-pressed={p.id === tint}
          style={{ backgroundColor: p.swatch }} onClick={() => setTint(tint === p.id ? undefined : p.id)} />)}
      </div>
      <div className="flex justify-between">
        {BADGE_MODES.map(mode => <button key={mode} type="button" aria-pressed={draft.mode === mode}
          className="rounded px-3 py-1 aria-pressed:underline" onClick={() => setDraft({ ...draft, mode })}>
          {modeNames[mode]}</button>)}
      </div>
      <textarea aria-label="正文" className="rounded border p-2" rows={4} value={draft.body}
        onChange={e => setDraft({ ...draft, body: e.target.value })} />
      <div className="flex justify-end gap-4">
        {initial && onDelete && <button type="button" className="mr-auto text-red-500" onClick={onDelete}>删除标记</button>}
        <button type="button" onClick={onClose}>取消</button>
        <button type="submit">保存</button>
      </div>
    </form>
  </dialog>
}
