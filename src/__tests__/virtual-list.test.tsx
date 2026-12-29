import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useVirtualList } from '../lib/useVirtualList'

let view: ReturnType<typeof useVirtualList>
let root: ReturnType<typeof createRoot>
let frame: FrameRequestCallback
function Fixture({ count, cols, resetKey }: { count: number; cols: number; resetKey: string }) {
  view = useVirtualList({ count, resetKey, grid: cols > 1, estimateSize: 50 })
  return (
    <div ref={view.scrollRef}>
      <div ref={view.listRef} style={{ gridTemplateColumns: '100px '.repeat(cols).trim() }}>
        {Array.from({ length: Math.max(0, Math.min(count, view.end * view.cols) - view.start * view.cols) },
          (_, i) => <article key={i}>{view.start * view.cols + i}</article>)}
      </div>
    </div>
  )
}
function mount(count: number, cols = 1) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1 })
  const host = document.createElement('div')
  root = createRoot(host)
  const render = (size: number, resetKey = 'all') => act(() => { root.render(<Fixture count={size} cols={cols} resetKey={resetKey} />) })
  render(count)
  const scroll = (top: number) => act(() => {
    const node = view.scrollRef.current!
    node.scrollTop = top
    node.dispatchEvent(new Event('scroll'))
    frame(0)
  })
  return { host, scroll, render }
}
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

it('renders all 40 notes without spacers', () => {
  const { host } = mount(40)
  expect(view).toMatchObject({ virtualized: false, start: 0, end: 40, paddingTop: 0, paddingBottom: 0 })
  expect(host.querySelectorAll('article')).toHaveLength(40)
})

it('keeps a bounded window and accounts for both spacers after scrolling', () => {
  const { host, scroll } = mount(1000)
  expect(host.querySelectorAll('article').length).toBeLessThan(40)
  scroll(25000)
  expect(view).toMatchObject({ start: 494, end: 521, paddingTop: 24700, paddingBottom: 23950 })
  expect(host.querySelectorAll('article')).toHaveLength(27)
})

it('windows complete grid rows and clamps after shrinking', () => {
  const { host, scroll, render } = mount(1000, 4)
  // jsdom does not move the list rectangle when its parent scrolls.
  const list = view.listRef.current!
  list.getBoundingClientRect = () => new DOMRect(0, -view.scrollRef.current!.scrollTop, 400, 0)
  scroll(11000)
  expect(view).toMatchObject({ cols: 4, start: 214, end: 241 })
  expect(host.querySelector('article')?.textContent).toBe('856')
  render(51)
  expect(host.querySelectorAll('article')).toHaveLength(51)
  expect(view.scrollRef.current?.scrollTop).toBe(0)
  render(3)
  expect(view.scrollRef.current?.scrollTop).toBe(0)
  expect(host.querySelectorAll('article')).toHaveLength(3)
})

it('reveals row 800 and leaves an already visible target alone', () => {
  const { host } = mount(1000)
  act(() => view.scrollToIndex(800))
  expect([...host.querySelectorAll('article')].some(el => el.textContent === '800')).toBe(true)
  const top = view.scrollRef.current?.scrollTop
  act(() => view.scrollToIndex(801))
  expect(view.scrollRef.current?.scrollTop).toBe(top)
})

it('resets on filter changes across the threshold but preserves manual scroll for the same key', () => {
  const { scroll, render } = mount(1000)
  const node = view.scrollRef.current!
  Object.defineProperties(node, {
    clientHeight: { value: 500 },
    scrollHeight: { get: () => node.querySelectorAll('article').length * 50 },
  })
  scroll(25000)
  render(1000)
  expect(node.scrollTop).toBe(25000)
  render(25, 'filtered')
  expect(view.virtualized).toBe(false)
  expect(node.scrollHeight).toBeGreaterThan(node.clientHeight)
  expect(node.scrollTop).toBe(0)
  node.scrollTop = 300
  render(25, 'filtered')
  expect(node.scrollTop).toBe(300)
  render(25, 'other')
  expect(node.scrollTop).toBe(0)
  render(1000)
  scroll(25000)
  render(1000, 'sorted')
  expect(node.scrollTop).toBe(0)
  expect(view.start).toBe(0)
})
