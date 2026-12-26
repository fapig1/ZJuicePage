import { flashBadge } from './badges'
import { getViewportBounds } from './overlayPosition'

// IME dismissal can abort smooth scrolling. Re-measure after layout and lazy blocks settle.
export function settleSearch(find: () => HTMLElement | null, done: () => void) {
  let timer = 0, frame = 0, passes = 0, attempts = 0
  let target: HTMLElement | null = null
  const viewport = window.visualViewport
  const interrupts = ['pointerdown', 'touchstart', 'wheel', 'keydown']
  function cleanup() {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    viewport?.removeEventListener('resize', resize)
    for (const type of interrupts) window.removeEventListener(type, stop, true)
  }
  function stop() {
    cleanup()
    done()
  }
  function schedule(delay: number) {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    timer = window.setTimeout(() => { frame = requestAnimationFrame(check) }, delay)
  }
  function resize() {
    passes = 0
    schedule(140)
  }
  function check() {
    if (++attempts > 24) return stop()
    if (!target?.isConnected) target = find()
    const root = target?.closest<HTMLElement>('[data-note-scroll]')
    if (!target || !root || !target.getClientRects().length) return schedule(80)
    const bounds = root.getBoundingClientRect()
    const vv = getViewportBounds()
    const top = Math.max(bounds.top, vv.top)
    const bottom = Math.min(bounds.bottom, vv.bottom)
    const rect = target.getBoundingClientRect()
    const delta = rect.top - top - (bottom - top) * 0.32
    if (Math.abs(delta) > 6) root.scrollTop += delta
    if (++passes < 4) return schedule(passes === 1 ? 80 : 140)
    const final = target.getBoundingClientRect()
    if (final.top < top - 1 || final.top >= bottom || final.bottom > bottom + 1 && final.height < bottom - top)
      return schedule(90)
    flashBadge(target)
    stop()
  }
  for (const type of interrupts) window.addEventListener(type, stop, true)
  viewport?.addEventListener('resize', resize)
  schedule(160)
  return cleanup
}
