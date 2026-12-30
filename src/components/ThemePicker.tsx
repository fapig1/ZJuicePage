import { createContext, useContext, useLayoutEffect, useRef, useState, useId } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import {
  themes,
  themeIds,
  papers,
  styles,
  type ThemeId,
  type PaperPattern,
  type HighlightStyle,
} from '../styles/themes'
import './themePicker.css'

export const Appearance = createContext<{
  paper: PaperPattern
  setPaper: (v: PaperPattern) => void
  highlight: HighlightStyle
  setHighlight: (v: HighlightStyle) => void
} | null>(null)
function Dot({ id }: { id: ThemeId }) {
  const t = themes[id].tokens
  return (
    <span
      className="appearance-dot"
      style={{ background: `linear-gradient(135deg, ${t['--bg-app']} 52%, ${t['--accent']} 52%)` }}
    />
  )
}
function Segments<T extends string>({
  title,
  values,
  value,
  change,
}: {
  title: string
  values: Record<T, string>
  value: T
  change: (v: T) => void
}) {
  return (
    <div className="appearance-row" role="group" aria-label={title}>
      {title}
      <div>
        {(Object.keys(values) as T[]).map((k) => (
          <button key={k} type="button" aria-pressed={k === value} onClick={() => change(k)}>
            {values[k]}
          </button>
        ))}
      </div>
    </div>
  )
}
export function ThemePicker({
  theme,
  change,
  sidebar = false,
}: {
  theme: ThemeId
  change: (id: ThemeId) => void
  sidebar?: boolean
}) {
  const prefs = useContext(Appearance)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    if (!open) return
    const button = trigger.current!,
      card = panel.current!
    function position() {
      const rect = button.getBoundingClientRect()
      const up = sidebar
        ? rect.top >= Math.min(360, innerHeight / 2)
        : innerHeight - rect.bottom < Math.min(360, innerHeight / 2)
      card.style.left =
        Math.max(
          12,
          Math.min(
            innerWidth - card.offsetWidth - 12,
            sidebar ? rect.left : rect.right - card.offsetWidth,
          ),
        ) + 'px'
      card.style.bottom = up ? innerHeight - rect.top + 8 + 'px' : 'auto'
      card.style.top = up ? 'auto' : rect.bottom + 8 + 'px'
      card.style.maxHeight = Math.max(0, (up ? rect.top : innerHeight - rect.bottom) - 20) + 'px'
    }
    function outside(e: Event) {
      if (!card.contains(e.target as Node) && !button.contains(e.target as Node)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        button.focus()
      }
    }
    position()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position)
    observer?.observe(button)
    card.focus({ preventScroll: true })
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open, sidebar])
  const Arrow = sidebar ? ChevronUp : ChevronDown
  return (
    <>
      <button
        type="button"
        className="btn appearance-trigger"
        title="外观"
        ref={trigger}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <Dot id={theme} />
        {themes[theme].name}
        <Arrow size={14} />
      </button>
      {open &&
        createPortal(
          <div
            id={id}
            role="dialog"
            aria-label="外观"
            tabIndex={-1}
            ref={panel}
            className="appearance-card"
          >
            {[false, true].map((dark) => {
              const list = themeIds.filter((k) => themes[k].dark === dark)
              return (
                <section key={String(dark)}>
                  <h3>
                    {dark ? '深色' : '浅色'} · {list.length}
                  </h3>
                  <div className="appearance-grid">
                    {list.map((k) => (
                      <button
                        type="button"
                        key={k}
                        aria-pressed={theme === k}
                        title={themes[k].english}
                        onClick={() => change(k)}
                      >
                        <Dot id={k} />
                        {themes[k].name}
                      </button>
                    ))}
                  </div>
                </section>
              )
            })}
            {prefs && (
              <>
                <hr />
                <Segments
                  title="纸面"
                  values={papers}
                  value={prefs.paper}
                  change={prefs.setPaper}
                />
                <Segments
                  title="高亮"
                  values={styles}
                  value={prefs.highlight}
                  change={prefs.setHighlight}
                />
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}
