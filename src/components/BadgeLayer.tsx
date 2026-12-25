import { useLayoutEffect, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { badgeButton, collectBadges, flashBadge, type BadgeMatch } from '../lib/badges'
import {
  calculateBadgePopoverPos,
  getViewportBounds,
  isTouchOrPenInput,
} from '../lib/overlayPosition'
import { animateBadgeExit, BadgePopover } from './BadgePopover'

export interface BadgeNavigation {
  answers?: Set<string>
  registerBadgeJump?: (jump: (match: BadgeMatch) => void) => void
}

export function usePreviewBadges(
  articleRef: RefObject<HTMLElement | null>,
  content: string,
  renderedHtml: string,
  registerBadgeJump?: BadgeNavigation['registerBadgeJump'],
) {
  const matches = useMemo(() => collectBadges(content), [content])
  const articleHtml = useMemo(() => ({ __html: renderedHtml || '<p>暂无正文内容…</p>' }), [renderedHtml])
  useEffect(() => {
    const article = articleRef.current
    if (!article) return
    const buttons: HTMLElement[] = []
    const remaining = [...matches]
    for (const mark of article.querySelectorAll<HTMLElement>('mark.ink-badge-target')) {
      const index = remaining.findIndex(m => m.badge.id === mark.dataset.id &&
        m.badge.shape === mark.dataset.shape && m.badge.mode === mark.dataset.mode)
      if (index < 0) continue
      const [m] = remaining.splice(index, 1)
      if (m.badge.mode === 'gloss' && m.innerTo > m.innerFrom) {
        mark.dataset.badgeFrom = String(m.from)
        mark.dataset.badgeMode = 'gloss'
        mark.dataset.badgeId = m.badge.id ?? String(m.from)
        mark.setAttribute('role', 'button')
        mark.tabIndex = 0
        buttons.push(mark)
        continue
      }
      const button = badgeButton(m.badge, m.explicitColor ? m.color : undefined, m.from)
      mark.after(button)
      buttons.push(button)
    }
    registerBadgeJump?.(m => {
      const button = buttons.find(b => b.dataset.badgeFrom === String(m.from))
      button?.scrollIntoView({ block: 'center' })
      flashBadge(button)
    })
    return () => buttons.forEach(b => { if (b.tagName === 'BUTTON') b.remove() })
  }, [matches, articleHtml, registerBadgeJump])

  return { matches, articleHtml }
}

interface Props {
  positionOf?: (el:HTMLElement)=>number
  host: RefObject<HTMLElement | null>
  noteId?: string
  answers?: Set<string>
  matches: BadgeMatch[]
  onEdit?: (m: BadgeMatch) => void
  onDelete?: (m: BadgeMatch) => void
}

export function BadgeLayer({ positionOf, host, noteId, answers, matches, onEdit, onDelete }: Props) {
  // CM recycles lines when scrolling. Repack each physical row after reflow.
  useEffect(() => {
    const root = host.current
    if (!root || !matches.some(m => m.badge.mode !== 'gloss')) return
    function layout() {
      const blocks = new Map<HTMLElement, HTMLElement[]>()
      for (const orb of root!.querySelectorAll<HTMLElement>('button.ink-badge')) {
        const block = orb.offsetParent as HTMLElement | null
        if (!block) continue
        const group = blocks.get(block) ?? []
        group.push(orb)
        blocks.set(block, group)
      }
      for (const [block, group] of blocks) {
        if(!positionOf)block.style.setProperty('--orb-space', 5 + 29 * group.length + 'px')
      }
      for (const group of blocks.values()) {
        const rows = new Map<number, HTMLElement[]>()
        for (const orb of group) {
          const row = rows.get(orb.offsetTop) ?? []
          row.push(orb)
          rows.set(orb.offsetTop, row)
        }
        for (const row of rows.values()) {
          row.forEach((orb, i) => { orb.style.right = (row.length - i - 1) * 29 + 'px' })
        }
      }
    }
    const mutations = new MutationObserver(layout)
    mutations.observe(root, { childList: true, subtree: true, characterData: true })
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layout) : null
    resize?.observe(root.querySelector('.cm-content') ?? root)
    layout()
    return () => { mutations.disconnect(); resize?.disconnect() }
  }, [host, matches])
  const memory = useMemo(() => answers ?? new Set<string>(), [answers, noteId])
  const [active, setActive] = useState<{ m: BadgeMatch; button: HTMLElement; pinned: boolean }>()
  const panel = useRef<HTMLDivElement>(null)
  const lastPointerTypeRef = useRef<string | null>(null)
  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen' || e.pointerType === 'mouse') {
        lastPointerTypeRef.current = e.pointerType
      }
    }
    document.addEventListener('pointerdown', handlePointerDown, { capture: true, passive: true })
    return () => document.removeEventListener('pointerdown', handlePointerDown, { capture: true })
  }, [])
  useEffect(() => {
    setActive(undefined)
    return () => memory.clear()
  }, [matches, memory, noteId])
  useEffect(() => {
    if (!active) return
    const { button, m } = active
    if(positionOf&&m.badge.mode==='gloss')return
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
    function hasDocumentSelection() {
      const sel = window.getSelection?.()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !sel.toString()) return false
      const anchor = sel.anchorNode
      const focus = sel.focusNode
      if (panel.current && anchor && focus && panel.current.contains(anchor) && panel.current.contains(focus)) {
        return false
      }
      return Boolean((anchor && root?.contains(anchor)) || (focus && root?.contains(focus)))
    }
    function close() {
      if (active) memory.delete(noteId + ':' + active.button.dataset.badgeId)
      setActive(undefined)
    }
    function trigger(e: Event) {
      if (hasDocumentSelection()) return
      const button = (e.target as Element).closest<HTMLElement>('[data-badge-from]')
      if (!button || !root?.contains(button)) return
      const pos=positionOf?.(button)??Number(button.dataset.badgeFrom)
      const m = matches.find(item => item.from === pos || item.from<pos&&pos<item.to)
      if (!m) return
      const pinned = e.type === 'click'
      if (!pinned && (m.badge.mode !== 'gloss' || active?.pinned ||
        window.matchMedia?.('(hover: none)').matches)) return
      if (pinned) e.preventDefault()
      clearTimeout(timer)
      if (active?.button === button && active.pinned) {
        return animateBadgeExit(panel.current, close)
      }
      close()
      if (m.badge.mode === 'answer') memory.add(noteId + ':' + button.dataset.badgeId)
      setActive({ m, button, pinned })
    }
    function leave() {
      clearTimeout(timer)
      if (active && !active.pinned) timer = window.setTimeout(() => animateBadgeExit(panel.current, close), 100)
    }
    function outside(e: Event) {
      const target = e.target as Node
      if (!panel.current?.contains(target) && !active?.button.contains(target)) close()
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
      if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLElement &&
        root?.contains(e.target) && e.target.matches('[role=button][data-badge-from]')) {
        e.preventDefault()
        e.target.click()
      }
    }
    function scroll(e: Event) { if (!panel.current?.contains(e.target as Node)) close() }
    function selectionChange() {
      if (active && hasDocumentSelection()) close()
    }
    function stay() {
      clearTimeout(timer)
      panel.current?.getAnimations?.().forEach(animation => animation.cancel())
    }
    const card = panel.current
    card?.addEventListener('mouseenter', stay)
    card?.addEventListener('mouseleave', leave)
    root.addEventListener('click', trigger)
    root.addEventListener('mouseover', trigger)
    root.addEventListener('mouseout', leave)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('selectionchange', selectionChange)
    window.addEventListener('resize', close)
    return () => {
      clearTimeout(timer)
      card?.getAnimations?.().forEach(animation => animation.cancel())
      card?.removeEventListener('mouseenter', stay)
      card?.removeEventListener('mouseleave', leave)
      root.removeEventListener('click', trigger)
      root.removeEventListener('mouseover', trigger)
      root.removeEventListener('mouseout', leave)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
      document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('selectionchange', selectionChange)
      window.removeEventListener('resize', close)
    }
  }, [active, host, matches, memory, noteId,positionOf])

  useLayoutEffect(() => {
    if (!active || !panel.current || active.m.badge.mode === 'gloss' || window.innerWidth >= 640) return
    const block = active.button.offsetParent as HTMLElement | null
    if (!block) return
    const card = panel.current
    if (card.style.top) {
      const root = host.current
      root?.style.setProperty('--badge-gap', card.offsetHeight + 8 + 'px')
      return () => { root?.style.removeProperty('--badge-gap') }
    }
  }, [active, host])

  if (!active || !matches.includes(active.m) || !active.button.isConnected) return null
  const { m, button } = active
  const rect = button.getBoundingClientRect()
  const pos = calculateBadgePopoverPos({
    rect,
    mode: m.badge.mode,
    viewport: getViewportBounds(),
    touch: isTouchOrPenInput(lastPointerTypeRef.current),
  })
  const key = noteId + ':' + button.dataset.badgeId
  function dismiss() { memory.delete(key); setActive(undefined) }
  return createPortal(<div ref={panel} style={{ position: 'fixed', zIndex: 80,
    left: pos.left,
    ...(pos.above
      ? { bottom: pos.bottom, paddingBottom: pos.paddingBottom }
      : { top: pos.top, paddingTop: pos.paddingTop }) }}>
    <BadgePopover external badge={m.badge} color={m.explicitColor ? m.color : undefined}
      word={m.innerFrom < m.innerTo ? button.textContent ?? '' : '词解'} revealed={memory.has(key)} onToggleReveal={() => animateBadgeExit(panel.current, dismiss)}
      onEdit={onEdit && (() => { dismiss(); onEdit(m) })}
      onDelete={onDelete && (() => { dismiss(); onDelete(m) })} />
  </div>, document.body)
}
