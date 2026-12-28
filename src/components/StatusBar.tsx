import { AlertTriangle, Cloud, CloudOff, Loader2, WifiOff } from 'lucide-react'
import { useMemo } from 'react'
import { countWords } from '../lib/markdown'
import type { Note, SyncStatusSummary } from '../types/note'

interface StatusBarProps {
  documentStats?: ReturnType<typeof countWords>
  note: Note | null
  isOnline: boolean
  isSavingLocally: boolean
  localSaveError?: string | null
  isUploadingImage: boolean
  onOpenCloudSync: () => void
  syncSummary: SyncStatusSummary
}

export function StatusBar({
  documentStats,
  note,
  isOnline,
  isSavingLocally,
  localSaveError = null,
  isUploadingImage,
  onOpenCloudSync,
  syncSummary,
}: StatusBarProps) {
  const stats = useMemo(() => documentStats??countWords(note?.content || ''), [note?.content,documentStats])

  return (
    <footer className="min-h-7 shrink-0 px-3 sm:px-4 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] border-t border-[var(--border-subtle)] bg-[var(--bg-app)] text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-2 sm:gap-3 select-none">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 overflow-hidden whitespace-nowrap">
        {note ? (
          <>
            <span className="shrink-0">{stats.words} 词</span>
            <span className="hidden sm:inline shrink-0">{stats.chars} 字符</span>
            <span className="hidden sm:inline shrink-0">约 {stats.readingMinutes} 分钟阅读</span>
          </>
        ) : (
          <span className="truncate">未选择笔记</span>
        )}
        {isUploadingImage && (
          <span className="inline-flex items-center gap-1 text-[var(--accent)] truncate">
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            <span className="truncate">图片上传中…</span>
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0 whitespace-nowrap">
        {localSaveError ? (
          <span
            title={localSaveError}
            className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium"
          >
            <AlertTriangle className="w-3 h-3 shrink-0" />
            本地保存失败
          </span>
        ) : (
          <span>
            {isSavingLocally
              ? '正在保存…'
              : note?.syncStatus === 'pending' && syncSummary.mode === 'cloud'
                ? '已存本地 · 待同步'
                : '已保存'}
          </span>
        )}

        <button
          type="button"
          title="打开云同步设置"
          onClick={onOpenCloudSync}
          className="inline-flex items-center min-h-7 -my-1 px-2 -mr-2 rounded-md cursor-pointer hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]"
        >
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
          ) : (syncSummary.state === 'syncing' || syncSummary.state === 'retrying') ? (
            <span className="inline-flex items-center gap-1 text-[var(--accent)]">
              <Loader2 className="w-3 h-3 animate-spin" />
              {syncSummary.state === 'retrying' ? '网络波动，重试中…' : '同步中'}
            </span>
          ) : syncSummary.state === 'expired' ? (
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
              <CloudOff className="w-3 h-3" />
              登录已过期
            </span>
          ) : syncSummary.state === 'error' ? (
            <span
              title={syncSummary.errorMessage || '云端同步异常'}
              className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400"
            >
              <AlertTriangle className="w-3 h-3" />
              {syncSummary.errorMessage?.startsWith('网络暂不可达') ? '网络暂不可达，已存本地' : '同步异常'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Cloud className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              {syncSummary.pendingCount > 0 ? `待同步 ${syncSummary.pendingCount}` : '云端已同步'}
            </span>
          )}
        </button>
      </div>
    </footer>
  )
}
