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
    <aside className="w-64 max-w-[82vw] lg:w-56 h-full flex flex-col bg-[var(--bg-sidebar)] lg:bg-[var(--bg-sidebar)]/70 border-l border-[var(--border-subtle)] select-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:pt-0 lg:pb-0">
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
      <div className="lg:hidden fixed inset-0 z-40 flex justify-end">
        <div
          className="fixed inset-0 bg-black/35 backdrop-blur-[1px]"
          onClick={onClose}
        />
        <div className="relative z-10 h-full shadow-2xl ink-drawer-right-in">
          {body}
        </div>
      </div>
    </>
  )
}
