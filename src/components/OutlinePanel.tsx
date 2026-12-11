import { ListTree, X } from 'lucide-react'
import type { HeadingItem } from '../types/note'

interface OutlinePanelProps {
  isOpen: boolean
  headings: HeadingItem[]
  onSelectHeading: (heading: HeadingItem, index: number) => void
  onClose: () => void
}

export function OutlinePanel({
  isOpen,
  headings,
  onSelectHeading,
  onClose,
}: OutlinePanelProps) {
  if (!isOpen) return null

  const body = (
    <aside className="w-56 h-full flex flex-col bg-[var(--bg-sidebar)]/70 border-l border-[var(--border-subtle)] select-none">
      <div className="h-10 px-3.5 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
          <ListTree className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>文档大纲</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          aria-label="关闭大纲"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
        {headings.length === 0 ? (
          <div className="py-12 px-3 text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
            暂无标题
            <br />
            使用 <code className="font-mono-code"># 标题</code> 自动生成目录
          </div>
        ) : (
          headings.map((h, idx) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onSelectHeading(h, idx)}
              style={{ paddingLeft: `${(h.level - 1) * 12 + 10}px` }}
              className={`w-full text-left pr-2.5 py-1.5 rounded-lg text-xs truncate transition-colors cursor-pointer hover:bg-[var(--bg-hover)] ${
                h.level === 1
                  ? 'font-semibold text-[var(--text-primary)]'
                  : h.level === 2
                    ? 'font-medium text-[var(--text-secondary)]'
                    : 'text-[var(--text-muted)]'
              }`}
              title={h.text}
            >
              {h.text}
            </button>
          ))
        )}
      </div>
    </aside>
  )

  return (
    <>
      <div className="hidden lg:block h-full shrink-0">{body}</div>
      <div className="lg:hidden fixed inset-y-0 right-0 z-40 shadow-2xl ink-drawer-in">
        {body}
      </div>
    </>
  )
}
