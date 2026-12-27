import { Cloud, RefreshCw, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { supabaseRestoreUrl } from '../lib/supabaseHealth'

interface CloudPausedDialogProps {
  isOpen: boolean
  projectUrl: string
  onRetrySync: () => void
  onDismiss: () => void
}

export function CloudPausedDialog({
  isOpen,
  projectUrl,
  onRetrySync,
  onDismiss,
}: CloudPausedDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal()
        else dialog.setAttribute('open', '')
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [isOpen])

  if (!isOpen) return null

  const restoreHref = supabaseRestoreUrl(projectUrl)

  return (
    <dialog
      ref={dialogRef}
      aria-label="云端数据库可能已休眠"
      onCancel={(e) => {
        e.preventDefault()
        onDismiss()
      }}
      className="cloud-paused-dialog overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl ink-modal-in p-0 m-auto"
    >
      <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Cloud className="w-4 h-4" />
          </span>
          <h2 className="text-[15px] font-semibold leading-snug">
            云端数据库可能已休眠
            <span className="inline-block">（数据安全无损）</span>
          </h2>
        </div>
        <button
          type="button"
          aria-label="关闭休眠提醒"
          onClick={onDismiss}
          className="h-9 w-9 shrink-0 -mr-1 -mt-1 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-5 space-y-4 text-sm">
        <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--text-secondary)]">
          你的本地笔记已完整保存在当前设备，离线可照常继续写作。Supabase 免费项目超过 7
          天无人访问会自动休眠，请前往后台点击 Restore 唤醒（约 1–2 分钟），唤醒后回到这里点击重新同步即可。
        </p>

        <div className="flex flex-col gap-2">
          <a
            href={restoreHref}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium transition-colors"
          >
            <span>前往 Supabase 唤醒 (Restore) ↗</span>
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRetrySync}
              className="flex-[1.25] min-h-9 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>已唤醒，重新同步</span>
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="flex-1 min-h-9 inline-flex items-center justify-center px-2.5 py-2 rounded-xl border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] whitespace-nowrap cursor-pointer"
            >
              先继续离线写
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
