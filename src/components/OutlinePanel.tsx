import { BADGE_MODES, BADGE_SHAPES, type Badge } from '../lib/highlight'
import { collectBadges, type BadgeMatch } from '../lib/badges'
import { BadgeIcon } from './BadgeIcon'
import { modeNames } from './BadgePopover'
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, ListTree, Bookmark, Pin, X } from 'lucide-react'
import { ResizeHandle, clampNumber } from './ResizeHandle'
import { useEffect, useMemo, useState } from 'react'
import { getFoldableOutlineKeys, getVisibleOutlineRows } from '../lib/outline'
import type { HeadingItem } from '../types/note'

interface OutlinePanelProps {
  allowPin?: boolean
  badges?: (BadgeMatch & { label?: string })[]
  content?: string
  onSelectBadge?: (match: BadgeMatch) => void
  isOpen: boolean
  noteId?: string
  currentIndex?: number
  headings: HeadingItem[]
  onSelectHeading: (heading: HeadingItem, index: number) => void
  onClose: () => void
}

const DEFAULT_NOTE_KEY = '__default__'
const EMPTY_COLLAPSED: ReadonlySet<string> = new Set()

export function OutlinePanel({
  allowPin = true,
  badges,
  isOpen,
  content = '',
  onSelectBadge,
  noteId,
  headings,
  currentIndex,
  onSelectHeading,
  onClose,
}: OutlinePanelProps) {
  const [pinned, pin] = useState(false)
  const [wide, setWide] = useState(window.innerWidth >= 768)
  useEffect(() => {
    if (!isOpen) return
    const resize = () => setWide(window.innerWidth >= 768)
    const escape = (e: KeyboardEvent) => {
      if (isOpen && e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose()
    }
    resize()
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', escape)
    }
  }, [isOpen, onClose])
  useEffect(() => {
    if (!isOpen || !wide || !allowPin) pin(false)
  }, [isOpen, wide, allowPin])
  const key = 'inkflow_right_sidebar_width'
  const [width, setWidth] = useState(() => {
    try {
      return clampNumber(Number(localStorage.getItem(key)) || 260, 220, 420)
    } catch {
      return 260
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, String(width))
    } catch {
      /* optional */
    }
  }, [width])
  const resize = (dx: number) => setWidth((w) => clampNumber(w - dx, 220, 420))
  const noteKey = noteId ?? DEFAULT_NOTE_KEY
  const [collapsedByNote, setCollapsedByNote] = useState<Map<string, ReadonlySet<string>>>(
    () => new Map(),
  )

  const collapsedSet = collapsedByNote.get(noteKey) ?? EMPTY_COLLAPSED
  const foldableKeys = useMemo(() => getFoldableOutlineKeys(headings), [headings])
  const visibleRows = useMemo(
    () => getVisibleOutlineRows(headings, collapsedSet),
    [headings, collapsedSet],
  )
  const visibleFoldableRows = visibleRows.filter((row) => row.canFold)
  const allCollapsed =
    visibleFoldableRows.length > 0 && visibleFoldableRows.every((row) => row.isCollapsed)

  const toggleFold = (foldKey: string) => {
    setCollapsedByNote((prev) => {
      const next = new Map(prev)
      const current = new Set(prev.get(noteKey))
      if (current.has(foldKey)) {
        current.delete(foldKey)
      } else {
        current.add(foldKey)
      }
      if (current.size === 0) {
        next.delete(noteKey)
      } else {
        next.set(noteKey, current)
      }
      return next
    })
  }

  const handleToggleAll = () => {
    setCollapsedByNote((prev) => {
      const next = new Map(prev)
      if (allCollapsed) {
        next.delete(noteKey)
      } else {
        next.set(noteKey, new Set(foldableKeys))
      }
      return next
    })
  }

  const [current, setCurrent] = useState(0)
  useEffect(() => setCurrent(0), [noteKey])
  useEffect(() => {
    if (currentIndex !== undefined || !isOpen || !headings.length) return
    const article = document.querySelector('.folio-host .markdown-prose, article.markdown-prose')
    const scroller = article?.closest('.folio-scroll, .overflow-y-auto')
    if (!article || !scroller) return
    const titles = article.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')
    let frame = 0
    const track = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const top = scroller.getBoundingClientRect().top + 96
        let index = 0
        for (let i = 0; i < titles.length; i++) {
          const rect = titles[i].getBoundingClientRect()
          if (!rect.height) continue
          if (rect.top > top) break
          index = i
        }
        setCurrent(index)
      })
    }
    track()
    scroller.addEventListener('scroll', track)
    return () => {
      scroller.removeEventListener('scroll', track)
      cancelAnimationFrame(frame)
    }
  }, [currentIndex, headings, isOpen, noteKey])
  const [showBadges, setShowBadges] = useState(false)
  const [shape, setShape] = useState<Badge['shape']>()
  const [mode, setMode] = useState<Badge['mode']>()
  const matches = useMemo(
    () => (isOpen ? (badges ?? collectBadges(content)) : []),
    [content, isOpen, badges],
  )
  const filtered = matches.filter(
    (m) => (!shape || m.badge.shape === shape) && (!mode || m.badge.mode === mode),
  )
  const active = [...visibleRows].reverse().find((row) => row.originalIndex <= (currentIndex ?? current))
  if (!isOpen) return null

  const body = (
    <aside className="w-64 max-w-[82vw] lg:w-full h-full flex flex-col bg-[var(--bg-sidebar)] lg:bg-[var(--bg-sidebar)]/70 border-l border-[var(--border-subtle)] select-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:pt-0 lg:pb-0">
      <div className="outline-head h-10 px-3 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
          <button
            aria-pressed={!showBadges}
            className="aria-pressed:text-[var(--accent)]"
            onClick={() => setShowBadges(false)}
          >
            <ListTree size={14} />
            大纲
          </button>
          <button
            aria-pressed={showBadges}
            className="aria-pressed:text-[var(--accent)]"
            onClick={() => setShowBadges(true)}
          >
            <Bookmark size={14} />
            标记{matches.length > 0 && <span className="ml-1 text-[10px]">{matches.length}</span>}
          </button>
        </div>
        <div className="flex items-center gap-0.5">
          {wide && allowPin && <button className="p-1 aria-pressed:text-[var(--accent)]" aria-pressed={pinned} title={pinned?'取消钉住':'钉住'} onClick={()=>pin(!pinned)}><Pin size={14}/></button>}
          {!showBadges && foldableKeys.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAll}
              className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              aria-label={allCollapsed ? '全部展开' : '全部折叠'}
              title={allCollapsed ? '全部展开' : '全部折叠'}
            >
              {allCollapsed ? (
                <ChevronsUpDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronsDownUp className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="关闭大纲"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {showBadges && (
        <div className="outline-shapes">
          {BADGE_SHAPES.map((v) => (
            <button
              key={v}
              aria-label={v}
              aria-pressed={shape === v}
              title={
                {
                  triangle: '三角',
                  star: '星形',
                  heart: '爱心',
                  dot: '圆点',
                  diamond: '菱形',
                  question: '问号',
                }[v]
              }
              onClick={() => setShape(shape === v ? undefined : v)}
            >
              <BadgeIcon shape={v} />
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
        {showBadges ? (
          <>
            <div className="badge-filter">
              <button aria-pressed={!mode} onClick={() => setMode(undefined)}>
                全部 <small>{matches.length}</small>
              </button>
              {BADGE_MODES.map((v) => (
                <button
                  aria-label={modeNames[v]}
                  key={v}
                  aria-pressed={mode === v}
                  className="rounded-full px-3 py-1 hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]"
                  onClick={() => setMode(mode === v ? undefined : v)}
                >
                  {modeNames[v]} <small>{matches.filter((m) => m.badge.mode === v).length}</small>
                </button>
              ))}
            </div>
            {!filtered.length && (
              <div className="text-center text-xs py-6 text-[var(--text-muted)]">暂无标记</div>
            )}
            {filtered.map((m) => {
              const target = badges
                ? 'label' in m
                  ? String(m.label ?? '')
                  : ''
                : content.slice(m.innerFrom, m.innerTo)
              const prefix = badges
                ? undefined
                : content
                    .slice(Math.max(0, m.from - 160), m.from)
                    .split('\n')
                    .pop()
                    ?.replace(/^[^<>]*>|<[^>]*>/g, '')
                    .trim()
                    .slice(-20)
              return (
                <button key={m.from} className="mark-entry" onClick={() => onSelectBadge?.(m)}>
                  {m.badge.mode === 'gloss' ? (
                    <BadgeIcon shape="dot" />
                  ) : (
                    <BadgeIcon
                      shape={m.badge.shape}
                      color={m.explicitColor ? m.color : undefined}
                    />
                  )}
                  <span className="truncate text-left">
                    {m.badge.mode === 'answer'
                      ? '答案（点击定位查看）'
                      : target || prefix || modeNames[m.badge.mode]}
                    {m.badge.mode !== 'answer' && (
                      <small className="block truncate">
                        {m.badge.body.replace(/[*_\x60~$]/g, '').slice(0, 65)}
                      </small>
                    )}
                  </span>
                </button>
              )
            })}
          </>
        ) : headings.length === 0 ? (
          <div className="py-12 px-3 text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
            暂无标题
            <br />
            使用 <code className="font-mono-code"># 标题</code> 自动生成目录
          </div>
        ) : (
          visibleRows.map((row) => {
            const { heading, originalIndex, foldKey, canFold, descendantCount, isCollapsed } = row
            return (
              <div
                key={foldKey}
                className="outline-row flex items-center rounded-lg"
                data-level={heading.level}
                data-active={active === row}
                style={{ paddingLeft: `${(heading.level - 1) * 12 + 4}px` }}
              >
                {heading.level > 1 && (
                  <span
                    aria-hidden="true"
                    className="outline-guide"
                    style={{ width: (heading.level - 1) * 12 }}
                  />
                )}
                {canFold ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleFold(foldKey)
                    }}
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? `展开 ${heading.text}` : `折叠 ${heading.text}`}
                    title={isCollapsed ? '展开子标题' : '折叠子标题'}
                    className="w-5 h-5 shrink-0 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ChevronRight
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        isCollapsed ? '' : 'rotate-90'
                      }`}
                    />
                  </button>
                ) : (
                  <span aria-hidden="true" className="outline-leaf w-5 h-5 shrink-0" />
                )}
                <button
                  type="button"
                  aria-current={active === row ? 'location' : undefined}
                  onClick={() => {
                    if (currentIndex === undefined) setCurrent(originalIndex)
                    onSelectHeading(heading, originalIndex)
                  }}
                  className={`flex-1 min-w-0 flex items-center text-left pl-0.5 pr-2 py-1.5 rounded-lg text-xs cursor-pointer ${
                    heading.level === 1
                      ? 'font-semibold text-[var(--text-primary)]'
                      : heading.level === 2
                        ? 'font-medium text-[var(--text-secondary)]'
                        : 'text-[var(--text-muted)]'
                  }`}
                  title={heading.text}
                >
                  <span className="truncate flex-1 min-w-0">{heading.text}</span>
                  {isCollapsed && (
                    <span
                      className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] leading-none font-normal tabular-nums bg-[var(--bg-hover)] text-[var(--text-muted)] shrink-0"
                      aria-label={`已折叠 ${descendantCount} 个子标题`}
                    >
                      {descendantCount}
                    </span>
                  )}
                </button>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )

  return (
    <>
      {(!wide || !allowPin) && <div className="outline-mask" onClick={onClose}/>}
      <div className={pinned?'outline-pinned flex h-full shrink-0':wide && allowPin ? 'outline-float outline-clear ink-drawer-right-in' : 'outline-float ink-drawer-right-in'} style={{width}}>
        <ResizeHandle ariaLabel="调整大纲宽度" onDragDelta={resize} onNudge={resize} onReset={()=>setWidth(260)}/>
        {body}
      </div>
    </>
  )
}
