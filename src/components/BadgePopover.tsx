import {useContext} from 'react'
import {SplitActions} from './SplitActions'
import { Columns2, ChevronUp, Pencil, Trash2 } from 'lucide-react'
import { HIGHLIGHT_PALETTE } from '../lib/highlight'
import { renderMarkdown } from '../lib/markdown'
import { useMemo, useState } from 'react'
import type { Badge, HighlightColor } from '../lib/highlight'
import { BadgeIcon } from './BadgeIcon'

interface Props {
  noteId?:string
  index?:number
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

export function BadgePopover({ noteId,index,dismiss,word, external, badge, color, revealed = false, onToggleReveal, onExpand, onEdit, onDelete }: Props) {
  const [hover, setHover] = useState(false)
  const [pinned, setPinned] = useState(false)
  const actions=useContext(SplitActions)
  const answer = badge.mode === 'answer'
  const gloss = badge.mode === 'gloss'
  const open = answer ? revealed : external || pinned || (gloss && hover)

  const entry = gloss && word ? actions?.definition?.(word,noteId) : undefined
  const live = gloss && !badge.body.trim()
  const body = live ? (entry ? entry.lead || '词典词条暂无正文，点右侧打开补充' : '对应词条暂未创建或已移入回收站') : badge.body
  const html = useMemo(() => open ? renderMarkdown(body, { badgeBody: true }).trim() : '',
    [open, body])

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
        {gloss ? <strong className="mr-auto min-w-0 break-all">{word}</strong> :
          <span className="badge-sample mr-auto"><BadgeIcon shape={badge.shape} color={color} /></span>}
        {answer && <button className="btn btn-micro" aria-label="收起答案" onClick={onToggleReveal}><ChevronUp size={16} /></button>}
        {gloss&&word&&actions?.dictionary&&(!actions.readingVolume||entry)&&<button className="btn btn-tool btn-compact dict-link" onClick={()=>{dismiss?.();actions.dictionary?.(word,badge.body,noteId && index !== undefined ? {mode:'gloss',id:noteId,index,word,badge} : undefined)}}>{entry || actions.hasEntry?.(word)?'词典详情':'建入词典'} ↗</button>}
        {onExpand && !answer && !live && <button className="btn btn-micro" title="右侧分栏展开" aria-label="右侧分栏展开" onClick={onExpand}><Columns2 size={15}/></button>}
        {onEdit && <button className="btn btn-micro" aria-label="编辑" onClick={onEdit}><Pencil size={14} /><span className="sr-only">编辑</span></button>}
        {onDelete && <button className="btn btn-micro" data-tone="danger" aria-label="删除" onClick={onDelete}><Trash2 size={14} /></button>}
      </span>
      {entry && <span className="block text-xs mb-2 text-[var(--text-muted)]"><span style={{color:entry.color}}>●</span> {live ? '词典实时摘要' : '本句备注'}</span>}
      <span className="markdown-prose badge-body"
        onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()} dangerouslySetInnerHTML={{ __html: html }} />
      {entry && !live && actions?.append && <button className="btn btn-tool btn-compact dict-link mt-2" onClick={()=>actions.append?.(entry.id,badge.body)}>追加到词典</button>}
    </span>}
  </span>
}
