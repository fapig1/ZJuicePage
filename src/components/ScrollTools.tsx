import { useEffect, useRef, type RefObject } from 'react'
import { ArrowDown } from 'lucide-react'
export function ScrollTools({
  root,
  reading,
  jump,
}: {
  root: RefObject<HTMLElement | null>
  reading: boolean
  jump?: () => void
}) {
  const following = useRef(false)
  const bar = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = root.current
    if (!el) return
    let frame = 0
    let settle = 0
    function stopFollowing(event?: Event) {
      const target = event?.target
      const other = target instanceof Element && target.closest('[data-note-scroll]')
      if (other && other !== el) return
      following.current = false
      window.clearTimeout(settle)
    }
    const interrupts = ['wheel', 'pointerdown', 'touchstart', 'keydown']
    for (const event of interrupts) window.addEventListener(event, stopFollowing, true)
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!el) return
        const max = el.scrollHeight - el.clientHeight
        // Lazy image decoding and CM viewport measurement can move the target
        // during smooth scrolling. Correct only after the animation settles.
        if (following.current) {
          window.clearTimeout(settle)
          settle = window.setTimeout(() => {
            if (
              following.current &&
              root.current === el &&
              el.scrollHeight - el.clientHeight - el.scrollTop > 1
            )
              el.scrollTop = el.scrollHeight
          }, 120)
        }
        const r = el.getBoundingClientRect()
        if (bar.current) {
          bar.current.hidden = max <= 1
          Object.assign(bar.current.style, {
            left: r.left + 'px',
            top: r.top + 'px',
            width: r.width + 'px',
            transform: 'scaleX(' + Math.max(0, Math.min(1, el.scrollTop / max || 0)) + ')',
          })
        }
        if (button.current) {
          const visible = el.clientHeight > 0 && max - el.scrollTop > 48
          button.current.hidden = false
          button.current.disabled = !visible
          button.current.setAttribute('aria-hidden', String(!visible))
          button.current.style.right = Math.max(0, innerWidth - r.right) + 20 + 'px'
          const viewport = window.visualViewport
          const inset = viewport
            ? Math.max(0, innerHeight - viewport.height - viewport.offsetTop)
            : 0
          button.current.style.setProperty('--jump-inset', inset + 'px')
        }
      })
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    observer?.observe(el)
    for (const content of el.children)
      if (!content.matches('.read-progress,.jump-end')) observer?.observe(content)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', update)
    viewport?.addEventListener('scroll', update)
    el.addEventListener('load', update, true)
    el.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      cancelAnimationFrame(frame)
      stopFollowing()
      for (const event of interrupts) window.removeEventListener(event, stopFollowing, true)
      observer?.disconnect()
      viewport?.removeEventListener('resize', update)
      viewport?.removeEventListener('scroll', update)
      el.removeEventListener('load', update, true)
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [root, reading])
  return (
    <>
      {reading && <div hidden ref={bar} className="read-progress" />}
      {jump && (
        <button
          hidden
          ref={button}
          title="跳转至文末"
          aria-label="跳转至文末"
          className="btn btn-tool jump-end"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            following.current = true
            jump()
            const el = root.current
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                if (following.current && el && root.current === el)
                  el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' })
              }),
            )
          }}
        >
          <ArrowDown size={16} />
        </button>
      )}
    </>
  )
}
