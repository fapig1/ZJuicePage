import {SplitActions} from './SplitActions'
import { useContext, useLayoutEffect, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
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
  indexed?: BadgeMatch[],
) {
  const matches = useMemo(() => indexed ?? collectBadges(content), [content,indexed])
  const articleHtml = useMemo(() => ({ __html: renderedHtml || '<p>暂无正文内容…</p>' }), [renderedHtml])
  useLayoutEffect(() => {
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
        if (Array.from(mark.textContent?.trim() ?? '').length <= 2) mark.dataset.shortGloss = 'true'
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

export function nearbyGloss(root:HTMLElement,x:number,y:number){
  let best:HTMLElement|undefined
  let distance=10
  for(const el of root.querySelectorAll<HTMLElement>('[data-badge-mode="gloss"]')){
    for(const r of el.getClientRects()){
      const gap=Math.hypot(Math.max(0,r.left-x,x-r.right),Math.max(0,r.top-y,y-r.bottom))
      if(gap<=distance){distance=gap;best=el}
    }
  }
  return best
}

interface Props {
  touch?:boolean
  reading?:boolean
  showBadge?:RefObject<((pos:number)=>void)|null>
  positionOf?: (el:HTMLElement)=>number
  host: RefObject<HTMLElement | null>
  noteId?: string
  answers?: Set<string>
  matches: BadgeMatch[]
  onEdit?: (m: BadgeMatch) => void
  onDelete?: (m: BadgeMatch) => void
}

export function BadgeLayer({ touch: deviceTouch, reading, showBadge, positionOf, host, noteId, answers, matches, onEdit, onDelete }: Props) {
  const split=useContext(SplitActions)
  const [touchSeen, setTouchSeen] = useState(() =>
    isTouchOrPenInput() || !!window.matchMedia?.('(pointer: coarse)').matches)
  const touch = deviceTouch ?? (reading && touchSeen)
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
        // PM owns block attributes. Its decoration plugin reserves this space.
        if (positionOf) continue
        const space = 5 + 29 * group.length + 'px'
        if (block.style.getPropertyValue('--orb-space') !== space) block.style.setProperty('--orb-space', space)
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
  const [active, setActive] = useState<{ m: BadgeMatch; button: HTMLElement; pinned: boolean }>()
  const memory = useMemo(() => answers ?? new Set<string>(), [answers, noteId])
  useLayoutEffect(()=>{
    const root=host.current
    if(!root)return
    for(const el of root.querySelectorAll<HTMLElement>('[data-badge-mode="gloss"]')){
      const length=Array.from(el.textContent?.trim()??'').length
      if(length>0&&length<=2)el.dataset.shortGloss='true'
      else delete el.dataset.shortGloss
    }
    if(!showBadge)return
    showBadge.current=pos=>{
      const m=matches.find(item=>item.badge.mode==='gloss'&&item.from<=pos&&pos<=item.to)
      if(!m)return
      const button=Array.from(root.querySelectorAll<HTMLElement>('[data-badge-mode="gloss"]')).find(el=>{
        const start=positionOf?.(el)??Number(el.dataset.badgeFrom)
        return start>=m.from&&start<m.to
      })
      if(button)setActive({m,button,pinned:true})
    }
    return ()=>{showBadge.current=null}
  },[host,showBadge,matches,positionOf])
  const panel = useRef<HTMLDivElement>(null)
  const lastPointerTypeRef = useRef<string | null>(null)
  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen' || e.pointerType === 'mouse') {
        lastPointerTypeRef.current = e.pointerType
        if (e.pointerType !== 'mouse') setTouchSeen(true)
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
      const target=e.target as Element
      let button = target.closest<HTMLElement>('[data-badge-from]')
      if(!button&&root&&touch&&reading&&e instanceof MouseEvent&&e.type==='click'&&!target.closest('a,button,input,figure'))
        button=nearbyGloss(root,e.clientX,e.clientY)??null
      if(touch && (e.type!=='click'||(!reading&&button?.matches('[data-badge-mode="gloss"]'))))return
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
      if (active?.pinned && active.m.badge.mode === 'gloss' && (e.target as Element).closest?.('.split-pane')) return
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
    function scroll(e: Event) {
      if (active?.pinned && active.m.badge.mode === 'gloss' && (e.target as Element).closest?.('.split-pane')) return
      if (!touch && !panel.current?.contains(e.target as Node)) close() }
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
    if(!touch) window.addEventListener('resize', close)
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
  }, [active, host, matches, memory, noteId,positionOf,touch,reading])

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

  const [bounds, setBounds] = useState<{ outlineLeft?: number; cardHeight?: number }>({})
  useLayoutEffect(() => {
    if (!active || touch || !panel.current) return
    const outline = document.querySelector<HTMLElement>('.outline-float, .outline-pinned')
    const card = panel.current.querySelector<HTMLElement>('.badge-card')
    function measure() {
      const rect = outline?.getBoundingClientRect()
      const viewport = getViewportBounds()
      const outlineLeft = rect && rect.width > 0 && rect.height > 0 &&
        rect.right > viewport.left + viewport.width / 2 && rect.left < viewport.right &&
        rect.bottom > viewport.top && rect.top < viewport.bottom
        ? rect.left : undefined
      const cardHeight = outlineLeft == null ? undefined : card?.offsetHeight
      setBounds(prev => prev.outlineLeft === outlineLeft && prev.cardHeight === cardHeight
        ? prev : { outlineLeft, cardHeight })
    }
    measure()
    if (!outline || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(outline)
    if (card) observer.observe(card)
    outline.addEventListener('animationend', measure)
    return () => {
      observer.disconnect()
      outline.removeEventListener('animationend', measure)
    }
  })

  if (!active || !matches.includes(active.m) || !active.button.isConnected) return null
  const { m, button } = active
  const rect = button.getBoundingClientRect()
  const pos = calculateBadgePopoverPos({
    rect,
    ...bounds,
    mode: m.badge.mode,
    viewport: getViewportBounds(),
    touch: isTouchOrPenInput(lastPointerTypeRef.current),
  })
  const key = noteId + ':' + button.dataset.badgeId
  function dismiss() { memory.delete(key); setActive(undefined) }
  const chapter=button.closest<HTMLElement>('[data-chapter-id]')?.dataset.chapterId??noteId
  const expand=split && !split.readingVolume && chapter && m.badge.mode!=='answer'?()=>{
    dismiss()
    split.gloss({mode:'gloss',id:chapter,badge:m.badge,index:matches.indexOf(m),word:m.badge.mode==='gloss'?button.textContent||'词解':'留言'})
  }:undefined
  const canChange=!reading||m.badge.mode==='gloss'
  if(touch)return createPortal(<div className="folio-scrim" onClick={e=>{if(e.target===e.currentTarget)dismiss()}}>
    <div className="folio-sheet" ref={panel} role="dialog" aria-label="批注详情">
      <button className="sheet-close" aria-label="关闭批注" onClick={dismiss}>×</button>
      <BadgePopover noteId={chapter} index={matches.indexOf(m)} dismiss={dismiss} external onExpand={expand} badge={m.badge} color={m.explicitColor?m.color:undefined}
        word={button.textContent??'词解'} revealed={memory.has(key)} onToggleReveal={dismiss}
        onEdit={canChange&&onEdit?()=>{dismiss();onEdit(m)}:undefined}
        onDelete={canChange&&onDelete?()=>{dismiss();onDelete(m)}:undefined}/>
    </div>
  </div>,document.body)
  return createPortal(<div ref={panel} style={{ position: 'fixed', zIndex: 80,
    left: pos.left,
    ...(pos.above
      ? { bottom: pos.bottom, paddingBottom: pos.paddingBottom }
      : { top: pos.top, paddingTop: pos.paddingTop }) }}>
    <BadgePopover noteId={chapter} index={matches.indexOf(m)} dismiss={dismiss} external onExpand={expand} badge={m.badge} color={m.explicitColor ? m.color : undefined}
      word={m.innerFrom < m.innerTo ? button.textContent ?? '' : '词解'} revealed={memory.has(key)} onToggleReveal={() => animateBadgeExit(panel.current, dismiss)}
      onEdit={canChange && onEdit ? () => { dismiss(); onEdit(m) } : undefined}
      onDelete={canChange && onDelete ? () => { dismiss(); onDelete(m) } : undefined} />
  </div>, document.body)
}
