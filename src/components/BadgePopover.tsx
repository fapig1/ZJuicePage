import { useState } from 'react'
import type { Badge, HighlightColor } from '../lib/highlight'
import { BadgeIcon } from './BadgeIcon'

interface Props {
  external?: boolean
  badge: Badge
  color?: HighlightColor
  revealed?: boolean
  onToggleReveal: () => void
  onEdit?: () => void
  onDelete?: () => void
}

export const modeNames = { gloss: '词解', note: '留言', answer: '答案' }

export function BadgePopover({ external, badge, color, revealed = false, onToggleReveal, onEdit, onDelete }: Props) {
  const [hover, setHover] = useState(false)
  const [pinned, setPinned] = useState(false)
  const answer = badge.mode === 'answer'
  const gloss = badge.mode === 'gloss'
  const open = answer ? revealed : external || pinned || (gloss && hover)

  function toggle() {
    if (answer) return onToggleReveal()
    setHover(false)
    setPinned(!pinned)
  }

  return <span className="relative inline-flex align-middle"
    onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onKeyDown={e => {
      if (e.key === 'Escape' && open) {
        if (answer) onToggleReveal()
        setPinned(false)
        setHover(false)
      }
    }}>
    {!external && <button type="button" aria-expanded={open} onClick={toggle}
      aria-label={answer ? (open ? '收起答案' : '揭晓答案') : modeNames[badge.mode]}>
      <BadgeIcon shape={badge.shape} color={color} />
    </button>}
    {open && <span role="group" aria-label={modeNames[badge.mode]}
      className={`${external ? "" : "absolute top-full left-0"} z-50 max-w-[80vw] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shadow-lg ${gloss ? 'w-52 p-2 text-xs' : 'w-72 p-4 text-sm'}`}>
      <span className="block max-h-60 overflow-auto whitespace-pre-wrap break-words">{badge.body}</span>
      <span className="mt-2 flex justify-end gap-3 text-xs">
        {onEdit && <button type="button" onClick={onEdit}>编辑</button>}
        {onDelete && <button type="button" onClick={onDelete}>删除</button>}
      </span>
    </span>}
  </span>
}
