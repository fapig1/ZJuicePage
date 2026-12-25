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
  const bar = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = root.current
    if (!el) return
    let frame = 0
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!el) return
        const max = el.scrollHeight - el.clientHeight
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
          button.current.hidden = max - el.scrollTop <= 160
          button.current.style.right = innerWidth - r.right + 20 + 'px'
        }
      })
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    observer?.observe(el)
    const content = el.querySelector('article,.folio-host') ?? el.firstElementChild
    if (content) observer?.observe(content)
    el.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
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
          className="jump-end"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            jump()
            const el = root.current
            el?.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' })
          }}
        >
          <ArrowDown size={16} />
        </button>
      )}
    </>
  )
}
