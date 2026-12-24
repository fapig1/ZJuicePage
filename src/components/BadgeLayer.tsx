import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { BadgeMatch } from '../lib/badges'
import { BadgePopover } from './BadgePopover'

export interface BadgeNavigation {
  answers?: Set<string>
  registerBadgeJump?: (jump: (match: BadgeMatch) => void) => void
}

interface Props {
  host: RefObject<HTMLElement | null>
  noteId?: string
  answers?: Set<string>
  matches: BadgeMatch[]
  onEdit?: (m: BadgeMatch) => void
  onDelete?: (m: BadgeMatch) => void
}

export function BadgeLayer({ host, noteId, answers, matches, onEdit, onDelete }: Props) {
  const memory = useMemo(() => answers ?? new Set<string>(), [answers, noteId])
  const [active, setActive] = useState<{ m: BadgeMatch; button: HTMLElement; pinned: boolean }>()
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setActive(undefined)
    return () => memory.clear()
  }, [matches, memory, noteId])
  useEffect(() => {
    if (!active) return
    const { button, m } = active
    button.setAttribute('aria-expanded', 'true')
    if (m.badge.mode === 'answer') button.setAttribute('aria-label', '收起答案')
    return () => {
      button.setAttribute('aria-expanded', 'false')
      if (m.badge.mode === 'answer') button.setAttribute('aria-label', '揭晓答案')
    }
  }, [active])
  useEffect(() => {
    const root = host.current
    if (!root || !matches.length) return
    let timer = 0
    function close() {
      if (active) memory.delete(noteId + ':' + active.button.dataset.badgeId)
      setActive(undefined)
    }
    function trigger(e: Event) {
      const button = (e.target as Element).closest<HTMLElement>('button[data-badge-from]')
      if (!button || !root?.contains(button)) return
      const m = matches.find(item => item.from === Number(button.dataset.badgeFrom))
      if (!m) return
      const pinned = e.type === 'click'
      if (!pinned && (m.badge.mode !== 'gloss' || active?.pinned ||
        window.matchMedia?.('(hover: none)').matches)) return
      if (pinned) e.preventDefault()
      clearTimeout(timer)
      if (active?.button === button && active.pinned) return close()
      close()
      if (m.badge.mode === 'answer') memory.add(noteId + ':' + button.dataset.badgeId)
      setActive({ m, button, pinned })
    }
    function leave() {
      clearTimeout(timer)
      if (active && !active.pinned) timer = window.setTimeout(close, 170)
    }
    function outside(e: Event) {
      const target = e.target as Node
      if (!panel.current?.contains(target) && !active?.button.contains(target)) close()
    }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') close() }
    function scroll(e: Event) { if (!panel.current?.contains(e.target as Node)) close() }
    function stay() { clearTimeout(timer) }
    const card = panel.current
    card?.addEventListener('mouseenter', stay)
    card?.addEventListener('mouseleave', leave)
    root.addEventListener('click', trigger)
    root.addEventListener('mouseover', trigger)
    root.addEventListener('mouseout', leave)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    return () => {
      clearTimeout(timer)
      card?.removeEventListener('mouseenter', stay)
      card?.removeEventListener('mouseleave', leave)
      root.removeEventListener('click', trigger)
      root.removeEventListener('mouseover', trigger)
      root.removeEventListener('mouseout', leave)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
    }
  }, [active, host, matches, memory, noteId])

  if (!active || !matches.includes(active.m) || !active.button.isConnected) return null
  const { m, button } = active
  const rect = button.getBoundingClientRect()
  // A superscript ends above the text baseline. Clear the last line of the
  // attached word too, and keep the gap inside the hoverable panel.
  const sibling = button.previousElementSibling
  const word = sibling?.matches('.cm-widgetBuffer') ? sibling.previousElementSibling : sibling
  const lines = word?.matches('.ink-badge-word, .ink-badge-target') ? word.getClientRects() : null
  const lastLine = lines?.[lines.length - 1]
  const gap = 5 + Math.max(0, (lastLine?.bottom ?? rect.bottom) - rect.bottom)
  const above = rect.bottom + gap + 308 > window.innerHeight && rect.top > window.innerHeight / 2
  const width = m.badge.mode === 'gloss' ? 208 : 288
  const key = noteId + ':' + button.dataset.badgeId
  function dismiss() { memory.delete(key); setActive(undefined) }
  return createPortal(<div ref={panel} style={{ position: 'fixed', zIndex: 80,
    left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 12)),
    ...(above ? { bottom: window.innerHeight - rect.top, paddingBottom: 5 }
      : { top: rect.bottom, paddingTop: gap }) }}>
    <BadgePopover external badge={m.badge} revealed={memory.has(key)} onToggleReveal={dismiss}
      onEdit={onEdit && (() => { dismiss(); onEdit(m) })}
      onDelete={onDelete && (() => { dismiss(); onDelete(m) })} />
  </div>, document.body)
}
