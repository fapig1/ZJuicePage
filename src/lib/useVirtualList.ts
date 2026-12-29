import { useCallback, useLayoutEffect, useRef, useState } from 'react'

interface Options {
  count: number
  estimateSize: number
  threshold?: number
  overscan?: number
  grid?: boolean
  resetKey?: string | number
  layoutKey?: string | boolean
  inset?: number
  gap?: number
}

function locate(offsets: number[], position: number) {
  let lo = 0, hi = offsets.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid + 1] <= position) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function useVirtualList({ count, estimateSize, threshold = 40, overscan = 6, grid, layoutKey, resetKey, inset = 0, gap = 0 }: Options) {
  const previousKey = useRef(resetKey)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const jump = useRef<(index: number) => void>(() => {})
  const scrollToIndex = useCallback((index: number) => jump.current(index), [])
  const virtualized = count > threshold
  const [range, setRange] = useState({ start: 0, end: 0, cols: 1, paddingTop: 0, paddingBottom: 0 })
  const observer = useRef<ResizeObserver | null>(null)
  const nodes = useRef(new Set<HTMLElement>())
  const measure = useCallback((node: HTMLElement | null) => {
    if (!node) return
    nodes.current.add(node)
    observer.current?.observe(node)
    return () => {
      nodes.current.delete(node)
      observer.current?.unobserve(node)
    }
  }, [])

  useLayoutEffect(() => {
    if (!scrollRef.current) return
    const scroller = scrollRef.current
    if (!Object.is(previousKey.current, resetKey)) {
      previousKey.current = resetKey
      scroller.scrollTop = 0
    }
    if (!virtualized) return
    const list = listRef.current ?? scroller
    const sizes = new Map<number, number>()
    let frame = 0, width = 0, cols = 1
    let offsets: number[] = []
    let origin = 0, height = 0, spacing = gap

    function update() {
      const top = scroller.scrollTop - origin
      const rows = offsets.length - 1
      const start = Math.max(0, Math.min(rows - 1, locate(offsets, top)) - overscan)
      const end = Math.min(rows, locate(offsets, top + height) + 1 + overscan)
      const paddingTop = offsets[start], paddingBottom = offsets[rows] - offsets[end]
      setRange(old => old.start === start && old.end === end && old.cols === cols &&
        old.paddingTop === paddingTop && old.paddingBottom === paddingBottom
        ? old : { start, end, cols, paddingTop, paddingBottom })
    }
    function resize() {
      const style = getComputedStyle(list)
      // The existing grid owns the breakpoints. Its resolved tracks include empty auto-fill columns.
      const tracks = grid && style.gridTemplateColumns
        ? style.gridTemplateColumns.trim().split(/\s+/).length : 1
      const available = list.clientWidth || scroller.clientWidth || 360
      if (width !== available || cols !== tracks) sizes.clear()
      width = available
      cols = tracks
      spacing = parseFloat(style.rowGap) || gap
      height = scroller.clientHeight || 720
      origin = list === scroller ? inset :
        list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      // Grid items stretch to the tallest card. Measure one item per complete or partial row.
      for (const node of nodes.current) {
        const index = Number(node.dataset.virtualIndex)
        if (index % cols) continue
        const size = node.getBoundingClientRect().height
        if (size) sizes.set(index / cols, size)
      }
      const initial = !offsets.length
      offsets = [0]
      for (let i = 0; i < Math.ceil(count / cols); i++)
        offsets.push(offsets[i] + (sizes.get(i) ?? estimateSize) + spacing)
      const max = Math.max(0, origin + offsets[offsets.length - 1] - spacing - height)
      if (initial && scroller.scrollTop > max) scroller.scrollTop = max
      update()
    }
    function scroll() {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; update() })
    }
    jump.current = index => {
      if (index < 0 || index >= offsets.length - 1) return
      const top = origin + offsets[index], bottom = origin + offsets[index + 1] - spacing
      if (top < scroller.scrollTop || bottom > scroller.scrollTop + height) {
        scroller.scrollTop = Math.max(0, top - (height - bottom + top) / 2)
        update()
      }
    }
    resize()
    scroller.addEventListener('scroll', scroll, { passive: true })
    if (typeof ResizeObserver !== 'undefined') {
      const ro = observer.current = new ResizeObserver(resize)
      ro.observe(scroller)
      if (list !== scroller) ro.observe(list)
      nodes.current.forEach(node => ro.observe(node))
    }
    return () => {
      jump.current = () => {}
      observer.current?.disconnect()
      observer.current = null
      scroller.removeEventListener('scroll', scroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [count, estimateSize, virtualized, overscan, grid, gap, inset, layoutKey, resetKey])

  return {
    scrollRef, listRef, scrollToIndex, virtualized, measure: virtualized ? measure : undefined,
    ...(virtualized ? range : { start: 0, end: count, cols: 1, paddingTop: 0, paddingBottom: 0 }),
  }
}
