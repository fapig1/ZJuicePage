import {useContext} from 'react'
import {SplitActions} from './SplitActions'
import { Columns2, ChevronUp, Pencil, Trash2 } from 'lucide-react'
import { HIGHLIGHT_PALETTE } from '../lib/highlight'
import { renderMarkdown } from '../lib/markdown'
import { useMemo, useState } from 'react'
import type { Badge, HighlightColor } from '../lib/highlight'
import { BadgeIcon } from './BadgeIcon'

interface Props {
  dismiss?:()=>void
  word?: string
  external?: boolean
  badge: Badge
  color?: HighlightColor
  revealed?: boolean
  onToggleReveal: () => void
  onExpand?:()=>void
  onEdit?: () => void
  onDelete?: () => void
}

export function animateBadgeExit(element: HTMLElement | null, finish: () => void) {
  if (!element?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return finish()
  const animation = element.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(4px) scale(.98)' }],
    { duration: 150, easing: 'ease-in' })
  animation.onfinish = finish
}

export const modeNames = { gloss: '词解', note: '留言', answer: '答案' }

export function BadgePopover({ dismiss,word, external, badge, color, revealed = false, onToggleReveal, onExpand, onEdit, onDelete }: Props) {
  const [hover, setHover] = useState(false)
  const [pinned, setPinned] = useState(false)
  const actions=useContext(SplitActions)
  const answer = badge.mode === 'answer'
  const gloss = badge.mode === 'gloss'
  const open = answer ? revealed : external || pinned || (gloss && hover)

  const html = useMemo(() => open ? renderMarkdown(badge.body, { badgeBody: true }).trim() : '',
    [open, badge.body])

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
      {gloss ? word : <BadgeIcon shape={badge.shape} color={color} />}
    </button>}
    {open && <span role="group" aria-label={modeNames[badge.mode]}
      style={{ borderLeftColor: HIGHLIGHT_PALETTE.find(p => p.id === color)?.swatch ?? 'var(--accent)' }}
      className={`badge-card ${external ? '' : 'absolute top-full left-0'} ${gloss ? 'dictionary' : ''}`}>
      <span className="flex items-center gap-1 mb-2">
        {gloss ? <strong className="mr-auto truncate">{word}</strong> :
          <span className="badge-sample mr-auto"><BadgeIcon shape={badge.shape} color={color} /></span>}
        {answer && <button aria-label="收起答案" onClick={onToggleReveal}><ChevronUp size={16} /></button>}
        {gloss&&word&&actions?.dictionary&&<button className="dict-link" onClick={()=>{dismiss?.();actions.dictionary?.(word,badge.body)}}>{actions.hasEntry?.(word)?'词典详情':'建入词典'} ↗</button>}
        {onExpand && !answer && <button title="右侧分栏展开" aria-label="右侧分栏展开" onClick={onExpand}><Columns2 size={15}/></button>}
        {onEdit && <button aria-label="编辑" onClick={onEdit}><Pencil size={14} /><span className="sr-only">编辑</span></button>}
        {onDelete && <button aria-label="删除" onClick={onDelete}><Trash2 size={14} /></button>}
      </span>
      <span className="markdown-prose badge-body"
        onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()} dangerouslySetInnerHTML={{ __html: html }} />
    </span>}
  </span>
}
