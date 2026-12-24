import {
  Bold,
  CheckSquare,
  Code,
  Eraser,
  FileCode2,
  Heading1,
  Heading2,
  Highlighter,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  Quote,
  Sigma,
  SquareSigma,
} from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { HIGHLIGHT_PALETTE, type HighlightColor } from '../lib/highlight'

export type FormatAction =
  | 'h1'
  | 'h2'
  | 'bold'
  | 'italic'
  | 'quote'
  | 'code'
  | 'codeblock'
  | 'math'
  | 'mathblock'
  | 'task'
  | 'link'

interface EditorToolbarProps {
  disabled?: boolean
  activeHighlightColor?: HighlightColor | null
  lastHighlightColor?: HighlightColor
  onFormat: (action: FormatAction) => void
  onBadge?: () => void
  onHighlight: (color: HighlightColor | 'clear') => void
  onPickImage: (file: File) => void
}

interface PopoverCoords {
  top: number
  left: number
}

const POPOVER_EST_WIDTH = 228
const POPOVER_EST_HEIGHT = 44
const VIEWPORT_MARGIN = 8

function computePopoverCoords(rect: DOMRect): PopoverCoords {
  const vw = window.innerWidth || 1024
  const vh = window.innerHeight || 768
  const rawLeft = rect.left + rect.width / 2 - POPOVER_EST_WIDTH / 2
  const left = Math.min(Math.max(VIEWPORT_MARGIN, rawLeft), Math.max(VIEWPORT_MARGIN, vw - POPOVER_EST_WIDTH - VIEWPORT_MARGIN))
  const belowTop = rect.bottom + 6
  const top =
    belowTop + POPOVER_EST_HEIGHT > vh - VIEWPORT_MARGIN &&
    rect.top - POPOVER_EST_HEIGHT - 6 >= VIEWPORT_MARGIN
      ? rect.top - POPOVER_EST_HEIGHT - 6
      : belowTop
  return { top, left }
}

export function EditorToolbar({
  disabled = false,
  activeHighlightColor = null,
  lastHighlightColor = 'yellow',
  onFormat,
  onBadge, onHighlight,
  onPickImage,
}: EditorToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hlButtonRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [isColorPickerOpen, setIsColorPickerOpen] = useState(false)
  const [popoverCoords, setPopoverCoords] = useState<PopoverCoords>({ top: 0, left: 0 })

  const indicatorColorId = activeHighlightColor || lastHighlightColor || 'yellow'
  const indicatorItem =
    HIGHLIGHT_PALETTE.find((item) => item.id === indicatorColorId) || HIGHLIGHT_PALETTE[0]

  const updatePopoverPosition = useCallback(() => {
    const btn = hlButtonRef.current
    if (!btn) return
    setPopoverCoords(computePopoverCoords(btn.getBoundingClientRect()))
  }, [])

  useEffect(() => {
    if (disabled && isColorPickerOpen) {
      setIsColorPickerOpen(false)
    }
  }, [disabled, isColorPickerOpen])

  useEffect(() => {
    if (!isColorPickerOpen) return

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (
        target &&
        !popoverRef.current?.contains(target) &&
        !hlButtonRef.current?.contains(target)
      ) {
        setIsColorPickerOpen(false)
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsColorPickerOpen(false)
      }
    }

    const handleResize = () => updatePopoverPosition()
    const handleScroll = () => setIsColorPickerOpen(false)

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)
    window.addEventListener('scroll', handleScroll, true)

    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [isColorPickerOpen, updatePopoverPosition])

  const buttons: Array<{
    action: FormatAction
    title: string
    icon: React.ReactNode
  }> = [
    { action: 'h1', title: '一级标题', icon: <Heading1 className="w-3.5 h-3.5" /> },
    { action: 'h2', title: '二级标题', icon: <Heading2 className="w-3.5 h-3.5" /> },
    { action: 'bold', title: '加粗 (Ctrl/Cmd+B)', icon: <Bold className="w-3.5 h-3.5" /> },
    { action: 'italic', title: '斜体 (Ctrl/Cmd+I)', icon: <Italic className="w-3.5 h-3.5" /> },
    { action: 'quote', title: '引用块', icon: <Quote className="w-3.5 h-3.5" /> },
    { action: 'code', title: '行内代码', icon: <Code className="w-3.5 h-3.5" /> },
    { action: 'codeblock', title: '代码块', icon: <FileCode2 className="w-3.5 h-3.5" /> },
    { action: 'math', title: '行内公式 ($...$)', icon: <Sigma className="w-3.5 h-3.5" /> },
    { action: 'mathblock', title: '公式块 ($$...$$)', icon: <SquareSigma className="w-3.5 h-3.5" /> },
    { action: 'task', title: '任务清单', icon: <CheckSquare className="w-3.5 h-3.5" /> },
    { action: 'link', title: '插入链接 (Ctrl/Cmd+K)', icon: <LinkIcon className="w-3.5 h-3.5" /> },
  ]

  return (
    <div className="flex items-center gap-0.5 px-2 sm:px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-x-auto ink-no-scrollbar select-none shrink-0">
      {onBadge && <button disabled={disabled} type="button" title="插标记 (Ctrl/Cmd+Shift+M)"
        className="shrink-0 rounded px-2 py-1 text-xs hover:bg-[var(--bg-hover)]"
        onMouseDown={e => e.preventDefault()} onClick={onBadge}>插标记</button>}
      {buttons.map((btn) => (
        <Fragment key={btn.action}>
          <button
            type="button"
            disabled={disabled}
            title={btn.title}
            onMouseDown={(e) => {
              // Keep editor selection intact
              e.preventDefault()
            }}
            onClick={() => onFormat(btn.action)}
            className="p-2 sm:p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
          >
            {btn.icon}
          </button>

          {btn.action === 'italic' && (
            <button
              ref={hlButtonRef}
              type="button"
              disabled={disabled}
              title={`高亮 (${indicatorItem.label} · Ctrl/Cmd+Shift+H)`}
              aria-label="高亮颜色"
              aria-haspopup="dialog"
              aria-expanded={isColorPickerOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (isColorPickerOpen) {
                  setIsColorPickerOpen(false)
                } else {
                  updatePopoverPosition()
                  setIsColorPickerOpen(true)
                }
              }}
              className={`relative p-2 sm:p-1.5 rounded-md transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
                activeHighlightColor || isColorPickerOpen
                  ? 'text-[var(--text-primary)] bg-[var(--bg-hover)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span
                aria-hidden="true"
                className="block w-3.5 h-[2.5px] rounded-full mt-[1px]"
                style={{ backgroundColor: indicatorItem.swatch }}
              />
            </button>
          )}
        </Fragment>
      ))}

      {isColorPickerOpen && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="选择高亮颜色"
          style={{
            position: 'fixed',
            top: `${popoverCoords.top}px`,
            left: `${popoverCoords.left}px`,
            zIndex: 50,
          }}
          className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-soft)] ink-dropdown-in"
        >
          {HIGHLIGHT_PALETTE.map((item) => {
            const isActive = activeHighlightColor === item.id
            return (
              <button
                key={item.id}
                type="button"
                title={`${item.label} · ${item.hint}`}
                aria-label={`高亮 ${item.label}`}
                aria-pressed={isActive}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onHighlight(item.id)
                  setIsColorPickerOpen(false)
                }}
                style={{ backgroundColor: item.swatch }}
                className={`w-5 h-5 rounded-full transition-transform hover:scale-110 cursor-pointer shrink-0 ${
                  isActive
                    ? 'ring-2 ring-offset-2 ring-[var(--text-primary)] ring-offset-[var(--bg-surface)]'
                    : 'ring-1 ring-black/15'
                }`}
              />
            )
          })}

          <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          <button
            type="button"
            title="清除高亮"
            aria-label="清除高亮"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onHighlight('clear')
              setIsColorPickerOpen(false)
            }}
            className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="w-px h-4 bg-[var(--border-subtle)] mx-1 shrink-0" />

      <button
        type="button"
        disabled={disabled}
        title="插入图片（也可直接粘贴截图或拖入图片）"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => fileInputRef.current?.click()}
        className="inline-flex items-center gap-1 px-2 py-1.5 sm:py-1 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
      >
        <ImagePlus className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">插图</span>
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) {
            onPickImage(file)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}
