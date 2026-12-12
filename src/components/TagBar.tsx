import { Check, Plus, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { normalizeTag } from '../lib/markdown'

interface TagBarProps {
  tags: string[]
  allTags?: string[]
  readOnly?: boolean
  onAddTag?: (tag: string) => void
  onRemoveTag?: (tag: string) => void
}

export function TagBar({
  tags,
  allTags = [],
  readOnly = false,
  onAddTag,
  onRemoveTag,
}: TagBarProps) {
  const [isAdding, setIsAdding] = useState(false)
  const [inputValue, setInputValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const editable = !readOnly && Boolean(onAddTag && onRemoveTag)

  const suggestions = useMemo(() => {
    if (!editable || !isAdding) return []
    const existingSet = new Set(tags)
    const query = normalizeTag(inputValue).toLowerCase()
    return allTags
      .filter((t) => !existingSet.has(t))
      .filter((t) => (!query ? true : t.toLowerCase().includes(query)))
      .slice(0, 8)
  }, [allTags, editable, inputValue, isAdding, tags])

  if (!editable && tags.length === 0) {
    return null
  }

  const commitCurrentInput = (closeAfter: boolean) => {
    const cleaned = normalizeTag(inputValue)
    if (cleaned) {
      onAddTag?.(cleaned)
      setInputValue('')
      if (closeAfter) {
        setIsAdding(false)
      }
      return
    }
    setInputValue('')
    if (closeAfter) {
      setIsAdding(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
      e.preventDefault()
      const cleaned = normalizeTag(inputValue)
      if (cleaned) {
        onAddTag?.(cleaned)
        setInputValue('')
      } else if (e.key === 'Enter') {
        setInputValue('')
        setIsAdding(false)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setInputValue('')
      setIsAdding(false)
    }
  }

  const handleBlur = () => {
    commitCurrentInput(true)
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-4">
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
        >
          <span>#{tag}</span>
          {editable && (
            <button
              type="button"
              onClick={() => onRemoveTag?.(tag)}
              title={`移除标签 ${tag}`}
              aria-label={`移除标签 ${tag}`}
              className="opacity-65 hover:opacity-100 transition-opacity cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </span>
      ))}

      {editable &&
        (isAdding ? (
          <div className="relative inline-flex items-center gap-1">
            <input
              ref={inputRef}
              type="text"
              autoFocus
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={handleBlur}
              placeholder="输入标签，回车确认"
              className="w-36 px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--accent)] outline-none text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              aria-label="确认添加标签"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commitCurrentInput(true)}
              className="p-1 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
            >
              <Check className="w-3 h-3" />
            </button>

            {suggestions.length > 0 && (
              <div className="absolute left-0 top-full mt-1.5 min-w-[160px] max-w-[min(260px,calc(100vw-2rem))] p-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl z-30 flex flex-wrap gap-1">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onAddTag?.(suggestion)
                      setInputValue('')
                      inputRef.current?.focus()
                    }}
                    className="text-xs px-2 py-0.5 rounded-full bg-[var(--bg-app)] hover:bg-[var(--accent-soft)] text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors cursor-pointer"
                  >
                    #{suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsAdding(true)}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full border border-dashed border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>添加标签</span>
          </button>
        ))}
    </div>
  )
}
