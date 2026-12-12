import {
  Check,
  Copy,
  FilePlus2,
  RotateCcw,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export const SCRATCHPAD_STORAGE_KEY = 'inkflow_scratchpad_text'
type PanelPhase = 'closed' | 'open' | 'closing'
const CLOSE_ANIMATION_MS = 170

export function parseScratchpadToNote(
  raw: string,
): { title: string; content: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const lines = trimmed.split(/\r?\n/)
  const firstClean = lines[0].trim().replace(/^#+\s*/, '')

  if (lines.length > 1 && firstClean.length > 0 && firstClean.length <= 40) {
    return {
      title: firstClean,
      content: lines.slice(1).join('\n').trimStart(),
    }
  }

  const title =
    firstClean.length > 0
      ? firstClean.length <= 24
        ? firstClean
        : `${firstClean.slice(0, 24)}…`
      : '灵感速记'

  return { title, content: trimmed }
}

function readStoredScratchpad(): string {
  try {
    return localStorage.getItem(SCRATCHPAD_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

function writeStoredScratchpad(value: string): void {
  try {
    if (value) {
      localStorage.setItem(SCRATCHPAD_STORAGE_KEY, value)
    } else {
      localStorage.removeItem(SCRATCHPAD_STORAGE_KEY)
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface ScratchpadWidgetProps {
  isOpen: boolean
  offsetRight?: boolean
  onToggle: () => void
  onClose: () => void
  onConvertToNote: (title: string, content: string) => void
}

export function ScratchpadWidget({
  isOpen,
  offsetRight = false,
  onToggle,
  onClose,
  onConvertToNote,
}: ScratchpadWidgetProps) {
  const [text, setText] = useState<string>(() => readStoredScratchpad())
  const [phase, setPhase] = useState<PanelPhase>(() => (isOpen ? 'open' : 'closed'))
  const [copied, setCopied] = useState(false)
  const [undoSnapshot, setUndoSnapshot] = useState<string | null>(null)
  const copiedTimerRef = useRef<number | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const charCount = text.replace(/\s+/g, '').length
  const rightClass = offsetRight ? 'sm:right-5 lg:right-60' : 'sm:right-5'

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === SCRATCHPAD_STORAGE_KEY) {
        setText(e.newValue || '')
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  useEffect(() => {
    if (isOpen) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
      setPhase('open')
      return
    }

    setPhase((prev) => {
      if (prev === 'closed') return 'closed'
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null
        setPhase('closed')
      }, CLOSE_ANIMATION_MS)
      return 'closing'
    })
  }, [isOpen])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    }
  }, [])

  const updateText = (next: string) => {
    setText(next)
    writeStoredScratchpad(next)
    if (next && undoSnapshot !== null) {
      setUndoSnapshot(null)
    }
  }

  const handleCopy = () => {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false)
      }, 1500)
    })
  }

  const handleClear = () => {
    if (!text) return
    const snapshot = text
    setText('')
    writeStoredScratchpad('')
    setUndoSnapshot(snapshot)
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
    undoTimerRef.current = window.setTimeout(() => {
      setUndoSnapshot(null)
    }, 5000)
  }

  const handleUndoClear = () => {
    if (!undoSnapshot) return
    const restored = undoSnapshot
    setUndoSnapshot(null)
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    setText(restored)
    writeStoredScratchpad(restored)
  }

  const handleConvert = () => {
    const parsed = parseScratchpadToNote(text)
    if (!parsed) return
    onConvertToNote(parsed.title, parsed.content)
    setUndoSnapshot(null)
    setText('')
    writeStoredScratchpad('')
    onClose()
  }

  if (phase === 'closed') {
    return (
      <div className={`fixed bottom-10 right-4 sm:bottom-11 ${rightClass} z-30 ink-fab-in`}>
        <button
          type="button"
          onClick={onToggle}
          aria-label="打开灵感便签"
          title="灵感便签 (Ctrl/Cmd+.)"
          className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] shadow-lg transition-all active:scale-95 cursor-pointer"
        >
          <StickyNote className="w-4 h-4" />
          <span className="hidden sm:inline text-xs font-medium">灵感</span>
          {text.trim().length > 0 && (
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
          )}
        </button>
      </div>
    )
  }

  return (
    <section
      role="dialog"
      aria-label="灵感便签"
      data-state={phase}
      className={`fixed bottom-10 inset-x-3 sm:inset-x-auto sm:bottom-11 ${rightClass} sm:w-80 md:w-96 max-h-[65dvh] z-40 flex flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl origin-bottom sm:origin-bottom-right ${
        phase === 'closing' ? 'ink-popover-down-out pointer-events-none' : 'ink-popover-up-in'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <StickyNote className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <span className="text-xs font-semibold">灵感便签</span>
          <span className="text-[11px] text-[var(--text-muted)]">{charCount} 字</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起灵感便签"
          title="收起 (Esc)"
          className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Textarea */}
      <div className="p-3 flex-1 min-h-0 flex flex-col">
        <textarea
          autoFocus
          rows={7}
          value={text}
          onChange={(e) => updateText(e.target.value)}
          placeholder="随手记下一句话、临时链接或闪念… 自动保存在本地，需要时可一键转为正式笔记"
          className="w-full flex-1 resize-none bg-transparent border-none outline-none text-base sm:text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] font-writing"
        />
      </div>

      {/* Footer */}
      <div className="px-3 py-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!text}
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>复制</span>
              </>
            )}
          </button>

          {undoSnapshot && text === '' ? (
            <button
              type="button"
              onClick={handleUndoClear}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>撤销清空</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!text}
              onClick={handleClear}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:text-rose-500 hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清空</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={!text.trim()}
          onClick={handleConvert}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium disabled:opacity-40 transition-colors cursor-pointer"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
          <span>转为笔记</span>
        </button>
      </div>
    </section>
  )
}
