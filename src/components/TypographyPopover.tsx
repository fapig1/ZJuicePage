import { RotateCcw, Type } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type {
  EditorContentWidth,
  EditorFontSize,
  EditorLineHeight,
  FontMode,
  TypographySettings,
} from '../types/note'

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  font: 'sans',
  fontSize: 'md',
  lineHeight: 'normal',
  contentWidth: 'normal',
}

interface TypographyPopoverProps {
  typography: TypographySettings
  onChange: (next: TypographySettings) => void
}

const FONT_OPTIONS: Array<{ id: FontMode; label: string; styleFamily: string }> = [
  { id: 'sans', label: '无衬线', styleFamily: 'var(--font-sans)' },
  { id: 'serif', label: '衬线体', styleFamily: 'var(--font-serif)' },
]

const FONT_SIZE_OPTIONS: Array<{ id: EditorFontSize; label: string }> = [
  { id: 'sm', label: '小' },
  { id: 'md', label: '标准' },
  { id: 'lg', label: '大' },
]

const LINE_HEIGHT_OPTIONS: Array<{ id: EditorLineHeight; label: string }> = [
  { id: 'compact', label: '紧凑' },
  { id: 'normal', label: '舒适' },
  { id: 'relaxed', label: '宽松' },
]

const WIDTH_OPTIONS: Array<{ id: EditorContentWidth; label: string }> = [
  { id: 'narrow', label: '窄' },
  { id: 'normal', label: '标准' },
  { id: 'wide', label: '宽' },
]

export function TypographyPopover({ typography, onChange }: TypographyPopoverProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const isModified =
    typography.font !== DEFAULT_TYPOGRAPHY.font ||
    typography.fontSize !== DEFAULT_TYPOGRAPHY.fontSize ||
    typography.lineHeight !== DEFAULT_TYPOGRAPHY.lineHeight ||
    typography.contentWidth !== DEFAULT_TYPOGRAPHY.contentWidth

  useEffect(() => {
    if (!open) return
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  return (
    <div ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="排版微调"
        title="排版微调（字体 / 字号 / 行距 / 版宽）"
        className="btn btn-tool px-2 py-1"
      >
        <Type className="w-3.5 h-3.5" />
        <span>排版</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="排版设置"
          className="absolute bottom-full left-0 mb-2 w-60 max-w-[calc(100vw-2rem)] p-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-modal)] z-50 ink-popover-up-in space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              排版设置
            </span>
            {isModified && (
              <button
                type="button"
                onClick={() => onChange(DEFAULT_TYPOGRAPHY)}
                className="btn btn-tool px-2 py-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
            )}
          </div>

          {/* Font Family */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[var(--text-muted)]">字体</span>
            <div className="segmented w-full">
              {FONT_OPTIONS.map((opt) => {
                const active = typography.font === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    style={{ fontFamily: opt.styleFamily }}
                    onClick={() => onChange({ ...typography, font: opt.id })}
                    aria-pressed={active}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Font Size */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[var(--text-muted)]">字号</span>
            <div className="segmented w-full">
              {FONT_SIZE_OPTIONS.map((opt) => {
                const active = typography.fontSize === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...typography, fontSize: opt.id })}
                    aria-pressed={active}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Line Height */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[var(--text-muted)]">行距</span>
            <div className="segmented w-full">
              {LINE_HEIGHT_OPTIONS.map((opt) => {
                const active = typography.lineHeight === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...typography, lineHeight: opt.id })}
                    aria-pressed={active}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Content Width */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[var(--text-muted)]">版宽</span>
            <div className="segmented w-full">
              {WIDTH_OPTIONS.map((opt) => {
                const active = typography.contentWidth === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...typography, contentWidth: opt.id })}
                    aria-pressed={active}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
