/** Follow layout changes briefly, yielding immediately to manual navigation. */
export function alignHeading(root: HTMLElement, top: () => number | undefined) {
  // Allow the final heading to reach the same inset even in a short last section.
  root.style.removeProperty('--outline-tail')
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const deadline = performance.now() + 1000
  let frame = 0
  function stop() {
    cancelAnimationFrame(frame)
    for (const event of events) root.removeEventListener(event, stop, true)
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
  for (const event of events) root.addEventListener(event, stop, { capture: true, passive: true })
  frame = requestAnimationFrame(check)
  return stop
}
