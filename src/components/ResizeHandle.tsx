import { useState } from 'react'

export function clampNumber(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min
  return Math.min(max, Math.max(min, value))
}

interface ResizeHandleProps {
  ariaLabel: string
  onDragDelta: (deltaX: number) => void
  onReset: () => void
  onNudge?: (deltaX: number) => void
  className?: string
}

export function ResizeHandle({
  ariaLabel,
  onDragDelta,
  onReset,
  onNudge,
  className = '',
}: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false)
  const [startX, setStartX] = useState(0)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setStartX(e.clientX)
    setDragging(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    const deltaX = e.clientX - startX
    if (deltaX !== 0) {
      setStartX(e.clientX)
      onDragDelta(deltaX)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setDragging(false)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      tabIndex={0}
      title="拖拽调整宽度 · 双击恢复默认"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (!onNudge) return
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          onNudge(-16)
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          onNudge(16)
        }
      }}
      className={`group relative w-2 shrink-0 cursor-col-resize select-none touch-none flex items-center justify-center transition-colors ${className}`}
    >
      {/* Subtle 1px border line */}
      <div
        className={`w-px h-full transition-colors duration-150 ${
          dragging
            ? 'bg-[var(--accent)]'
            : 'bg-[var(--border-subtle)] group-hover:bg-[var(--accent)]/60'
        }`}
      />
      {/* Pill grip indicator */}
      <div
        className={`absolute w-1 h-8 rounded-full transition-all duration-150 ${
          dragging
            ? 'bg-[var(--accent)] scale-y-125 opacity-100'
            : 'bg-[var(--accent)]/70 opacity-0 group-hover:opacity-100'
        }`}
      />
    </div>
  )
}
