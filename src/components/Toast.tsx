import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import type { ToastMessage } from '../types/note'

interface ToastListProps {
  toasts: ToastMessage[]
  onDismiss: (id: string) => void
}

export function ToastList({ toasts, onDismiss }: ToastListProps) {
  if (toasts.length === 0) return null

  return (
    <div
      className="fixed bottom-12 sm:bottom-10 inset-x-3 sm:inset-x-auto sm:right-4 z-50 flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--status-success)]" />
          ) : t.type === 'warning' || t.type === 'error' ? (
            <AlertCircle
              className={`w-4 h-4 shrink-0 ${
                t.type === 'error' ? 'text-[var(--status-danger)]' : 'text-[var(--status-warning)]'
              }`}
            />
          ) : (
            <Info className="w-4 h-4 shrink-0 text-[var(--status-info)]" />
          )

        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border border-[var(--surface-border)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-popover)] text-sm ink-toast-in"
          >
            <div className="mt-0.5">{icon}</div>
            <p className="flex-1 leading-snug">{t.text}</p>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="btn btn-micro"
              aria-label="关闭提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
