import { Cloud, CloudOff, Loader2, WifiOff } from 'lucide-react'
import { useMemo } from 'react'
import { countWords } from '../lib/markdown'
import type { Note, SyncStatusSummary } from '../types/note'

interface StatusBarProps {
  note: Note | null
  isOnline: boolean
  isSavingLocally: boolean
  isUploadingImage: boolean
  syncSummary: SyncStatusSummary
}

export function StatusBar({
  note,
  isOnline,
  isSavingLocally,
  isUploadingImage,
  syncSummary,
}: StatusBarProps) {
  const stats = useMemo(() => countWords(note?.content || ''), [note?.content])

  return (
    <footer className="h-7 shrink-0 px-4 border-t border-[var(--border-subtle)] bg-[var(--bg-app)] text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-3 select-none">
      <div className="flex items-center gap-3 overflow-hidden">
        {note ? (
          <>
            <span>{stats.words} 词</span>
            <span className="hidden sm:inline">{stats.chars} 字符</span>
            <span className="hidden sm:inline">约 {stats.readingMinutes} 分钟阅读</span>
          </>
        ) : (
          <span>未选择笔记</span>
        )}
        {isUploadingImage && (
          <span className="inline-flex items-center gap-1 text-[var(--accent)]">
            <Loader2 className="w-3 h-3 animate-spin" />
            图片后台上传中…
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span>
          {isSavingLocally
            ? '正在保存…'
            : note?.syncStatus === 'pending' && syncSummary.mode === 'cloud'
              ? '已存本地 · 待同步'
              : '已保存'}
        </span>

        {!isOnline ? (
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
            <WifiOff className="w-3 h-3" />
            离线模式
          </span>
        ) : syncSummary.mode === 'local' ? (
          <span className="inline-flex items-center gap-1">
            <CloudOff className="w-3 h-3" />
            仅本地
          </span>
        ) : syncSummary.state === 'syncing' ? (
          <span className="inline-flex items-center gap-1 text-[var(--accent)]">
            <Loader2 className="w-3 h-3 animate-spin" />
            同步中
          </span>
        ) : syncSummary.state === 'expired' ? (
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
            <CloudOff className="w-3 h-3" />
            登录已过期
          </span>
        ) : (
          <span className="inline-flex items-center gap-1">
            <Cloud className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            {syncSummary.pendingCount > 0 ? `待同步 ${syncSummary.pendingCount}` : '云端已同步'}
          </span>
        )}
      </div>
    </footer>
  )
}
