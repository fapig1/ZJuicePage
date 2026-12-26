// Only the latest outline or search jump may adjust the active document.
export function interruptOnNavigation(stop: () => void) {
  const jump = 'folio:jump'
  window.dispatchEvent(new Event(jump))
  const events = [jump, 'wheel', 'touchstart', 'pointerdown', 'keydown']
  for (const type of events) window.addEventListener(type, stop, { capture: true, passive: true })
  return () => {
    for (const type of events) window.removeEventListener(type, stop, true)
  }
}

/** Follow layout changes briefly, yielding immediately to manual navigation. */
export function alignHeading(root: HTMLElement, top: () => number | undefined) {
  // Allow the final heading to reach the same inset even in a short last section.
  root.style.removeProperty('--outline-tail')
  const release = interruptOnNavigation(stop)
  const deadline = performance.now() + 1000
  let frame = 0
  function stop() {
    cancelAnimationFrame(frame)
    release()
  }
  function check() {
    const y = top()
    if (!root.isConnected || y === undefined) return stop()
    const delta = y - root.getBoundingClientRect().top - 48
    if (Math.abs(delta) > 1) {
      const next = Math.max(0, root.scrollTop + delta)
      const missing = next - (root.scrollHeight - root.clientHeight)
      if (missing > 1 && root.clientHeight) {
        const tail = parseFloat(root.style.getPropertyValue('--outline-tail')) || 0
        root.style.setProperty('--outline-tail', Math.ceil(tail + missing) + 'px')
      }
      if (Math.abs(next - root.scrollTop) > 1) root.scrollTop = next
    }
    if (performance.now() >= deadline) stop()
    else frame = requestAnimationFrame(check)
  }
  frame = requestAnimationFrame(check)
  return stop
}
