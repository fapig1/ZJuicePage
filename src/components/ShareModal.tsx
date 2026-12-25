import type { SupabaseClient } from '@supabase/supabase-js'
import {
  AlertTriangle,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  buildShareUrl,
  encodeLocalSharePayload,
  getActiveShareForNote,
  isShareSchemaMissingError,
  publishOrUpdateCloudShare,
  revokeCloudShare,
} from '../lib/share'
import type { Note, OwnedShareRecord } from '../types/note'

interface ShareModalProps {
  isOpen: boolean
  note: Note | null
  supabase: SupabaseClient | null
  userId: string | null
  isOnline: boolean
  isCloudConfigured: boolean
  onClose: () => void
  onOpenCloudSync: () => void
}

export function ShareModal({
  isOpen,
  note,
  supabase,
  userId,
  isOnline,
  isCloudConfigured,
  onClose,
  onOpenCloudSync,
}: ShareModalProps) {
  const isCloudSignedIn = Boolean(supabase && userId)

  const [preferLocalFallback, setPreferLocalFallback] = useState(false)
  const [authorLabel, setAuthorLabel] = useState('')

  const [loadingExisting, setLoadingExisting] = useState(false)
  const [activeShare, setActiveShare] = useState<OwnedShareRecord | null>(null)
  const [schemaMissing, setSchemaMissing] = useState(false)
  const [skippedImages, setSkippedImages] = useState(0)
  const [confirmRevoke, setConfirmRevoke] = useState(false)

  const [localShareUrl, setLocalShareUrl] = useState('')
  const [localStrippedImages, setLocalStrippedImages] = useState(0)

  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [infoMsg, setInfoMsg] = useState<string | null>(null)

  const effectiveMode: 'cloud' | 'local' =
    isCloudSignedIn && !preferLocalFallback ? 'cloud' : 'local'

  const cloudShareUrl = useMemo(() => {
    if (!activeShare) return ''
    return buildShareUrl({ mode: 'cloud', token: activeShare.shareToken })
  }, [activeShare])

  const activeUrl = effectiveMode === 'cloud' ? cloudShareUrl : localShareUrl

  // Reset transient modal state and load active cloud share on open
  useEffect(() => {
    if (!isOpen || !note) return

    setPreferLocalFallback(false)
    setAuthorLabel('')
    setActiveShare(null)
    setSchemaMissing(false)
    setSkippedImages(0)
    setConfirmRevoke(false)
    setLocalShareUrl('')
    setLocalStrippedImages(0)
    setCopied(false)
    setErrorMsg(null)
    setInfoMsg(null)

    if (!supabase || !userId || !isOnline) {
      setLoadingExisting(false)
      return
    }

    let cancelled = false
    setLoadingExisting(true)

    void getActiveShareForNote(supabase, userId, note.id)
      .then((existing) => {
        if (cancelled) return
        setActiveShare(existing)
        if (existing) {
          setAuthorLabel(existing.authorLabel)
        }
      })
      .catch((err) => {
        if (cancelled) return
        if (isShareSchemaMissingError(err)) {
          setSchemaMissing(true)
        } else {
          setErrorMsg(err instanceof Error ? err.message : '读取分享状态失败')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false)
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, note?.id, supabase, userId])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !note) return null

  const handleCopyUrl = async (url: string) => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setErrorMsg('自动复制失败，请手动选中链接复制')
    }
  }

  const handleOpenPreview = (url: string) => {
    if (!url) return
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handlePublishOrUpdateCloud = async () => {
    if (!supabase || !userId || !isOnline) return
    setBusy(true)
    setErrorMsg(null)
    setInfoMsg(null)
    setConfirmRevoke(false)

    try {
      const result = await publishOrUpdateCloudShare({
        supabase,
        userId,
        note,
        authorLabel,
        isOnline,
        existingShare: activeShare,
      })
      setActiveShare(result.record)
      setSkippedImages(result.skippedImages)
      setSchemaMissing(false)
      setInfoMsg(activeShare ? '分享快照已更新' : '云端分享链接已生成')
    } catch (err) {
      if (isShareSchemaMissingError(err)) {
        setSchemaMissing(true)
      } else {
        setErrorMsg(err instanceof Error ? err.message : '生成云端分享链接失败')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRevokeCloud = async () => {
    if (!supabase || !userId || !activeShare) return
    setBusy(true)
    setErrorMsg(null)
    setInfoMsg(null)

    try {
      await revokeCloudShare(supabase, userId, activeShare)
      setActiveShare(null)
      setSkippedImages(0)
      setConfirmRevoke(false)
      setCopied(false)
      setInfoMsg('已停止分享，原链接已失效')
    } catch (err) {
      if (isShareSchemaMissingError(err)) {
        setSchemaMissing(true)
      } else {
        setErrorMsg(err instanceof Error ? err.message : '停止分享失败')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleGenerateLocalShare = async () => {
    setBusy(true)
    setErrorMsg(null)
    setInfoMsg(null)
    setCopied(false)

    try {
      const { encoded, strippedImages } = await encodeLocalSharePayload({
        title: note.title,
        content: note.content,
        tags: note.tags,
        authorLabel,
      })
      const url = buildShareUrl({ mode: 'local', data: encoded })
      setLocalShareUrl(url)
      setLocalStrippedImages(strippedImages)
      setInfoMsg('免云端快照分享链接已生成')
    } catch (err) {
      setLocalShareUrl('')
      setLocalStrippedImages(0)
      setErrorMsg(err instanceof Error ? err.message : '生成快照链接失败')
    } finally {
      setBusy(false)
    }
  }

  const handleSwitchToLocalFallback = () => {
    setPreferLocalFallback(true)
    setErrorMsg(null)
    setInfoMsg(null)
    setCopied(false)
  }

  const handleGoCloudSync = () => {
    onClose()
    onOpenCloudSync()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="分享笔记"
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl ink-modal-in"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <h2 className="text-base font-semibold truncate">分享笔记</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分享窗口"
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 text-sm">
          <p className="text-xs text-[var(--text-muted)]">
            分享会包含词解、留言和答案。答案默认折叠，持有链接的人可以查看并移植全部批注。
          </p>
          <div className="p-3.5 rounded-xl bg-[var(--bg-app)] border border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium truncate">
                {note.title.trim() || '无标题笔记'}
              </p>
              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">
                {effectiveMode === 'cloud' ? (
                  <>
                    <Cloud className="w-3 h-3" />
                    云端短链
                  </>
                ) : (
                  <>
                    <Link2 className="w-3 h-3" />
                    免云端快照
                  </>
                )}
              </span>
            </div>
            <p className="flex items-start gap-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
              <span>
                接收方打开链接后可预览并一键移植到自己的账号独立修改，对方修改不会影响你的原笔记。
              </span>
            </p>
          </div>

          {/* Alerts */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs space-y-2 leading-relaxed">
              <p>{errorMsg}</p>
              {effectiveMode === 'local' && !isCloudSignedIn && (
                <button
                  type="button"
                  onClick={handleGoCloudSync}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{isCloudConfigured ? '去登录云同步' : '去配置云同步'}</span>
                </button>
              )}
            </div>
          )}

          {infoMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-400 text-xs">
              {infoMsg}
            </div>
          )}

          {/* Author label input */}
          <div className="space-y-1.5">
            <label
              htmlFor="share-author-label"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              署名（可选，公开可见，留空则匿名）
            </label>
            <input
              id="share-author-label"
              type="text"
              maxLength={40}
              value={authorLabel}
              onChange={(e) => setAuthorLabel(e.target.value)}
              placeholder="例如：阿墨 / 留空则不显示署名"
              className="w-full px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-base sm:text-xs"
            />
          </div>

          {/* Cloud Share Mode */}
          {effectiveMode === 'cloud' && (
            <div className="space-y-3.5">
              {loadingExisting ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--text-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                  <span>正在检查已有分享链接…</span>
                </div>
              ) : schemaMissing ? (
                <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-3 text-xs leading-relaxed">
                  <div className="flex items-start gap-2 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-medium">云端分享数据表尚未初始化</p>
                      <p className="text-[var(--text-secondary)]">
                        请前往「云同步设置 → 一键复制最新建表 SQL 到 Supabase SQL Editor 执行」后再使用云端短链分享。
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSwitchToLocalFallback}
                      className="px-3 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-medium cursor-pointer"
                    >
                      改用免云端快照链接
                    </button>
                    <button
                      type="button"
                      onClick={handleGoCloudSync}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      前往云同步设置
                    </button>
                  </div>
                </div>
              ) : !activeShare ? (
                <div className="space-y-2.5">
                  {!isOnline && (
                    <div className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs">
                      <WifiOff className="w-3.5 h-3.5 shrink-0" />
                      <span>当前处于离线状态，无法创建云端分享链接。</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || !isOnline}
                      onClick={() => void handlePublishOrUpdateCloud()}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                      <span>生成云端分享链接</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSwitchToLocalFallback}
                      className="px-3 py-2 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      改用免云端快照链接
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Share URL box */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={activeUrl}
                      aria-label="分享链接"
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs font-mono-code text-[var(--text-secondary)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl(activeUrl)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium shrink-0 cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>复制链接</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenPreview(activeUrl)}
                      title="打开预览"
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">打开预览</span>
                    </button>
                  </div>

                  {/* Metadata */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span>
                      更新于 {new Date(activeShare.updatedAt).toLocaleString('zh-CN')}
                    </span>
                    <span>已被移植 {activeShare.forkCount} 次</span>
                  </div>

                  {skippedImages > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs">
                      有 {skippedImages} 张图片未能同步上传到分享快照（已替换为占位提示）。
                    </div>
                  )}

                  {!isOnline && (
                    <div className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs">
                      <WifiOff className="w-3.5 h-3.5 shrink-0" />
                      <span>当前离线，联网后可更新快照或停止分享。</span>
                    </div>
                  )}

                  {/* Actions: Update / Revoke with inline two-step confirm */}
                  {confirmRevoke ? (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 space-y-2 text-xs">
                      <p className="text-rose-600 dark:text-rose-400">
                        停止分享后该链接将立即失效，且已公开的快照图片会被清理；他人已移植的独立副本不受影响。
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmRevoke(false)}
                          className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={busy || !isOnline}
                          onClick={() => void handleRevokeCloud()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium disabled:opacity-50 cursor-pointer"
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          <span>确认停止分享</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={() => void handlePublishOrUpdateCloud()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>更新分享快照</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={() => setConfirmRevoke(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-rose-500 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>停止分享</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Local Snapshot Share Mode */}
          {effectiveMode === 'local' && (
            <div className="space-y-3">
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                免云端快照会把当前笔记压缩编码在链接参数中，接收方无需配置云端即可直接打开预览并移植到本地。注意：本地/私有图片不会包含在快照链接内。
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateLocalShare()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>{localShareUrl ? '重新生成快照链接' : '生成快照分享链接'}</span>
                </button>

                {isCloudSignedIn ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPreferLocalFallback(false)
                      setErrorMsg(null)
                      setInfoMsg(null)
                    }}
                    className="px-3 py-2 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    切回云端分享
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleGoCloudSync}
                    className="px-3 py-2 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    {isCloudConfigured ? '去登录云同步' : '配置云同步'}
                  </button>
                )}
              </div>

              {localShareUrl && (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={localShareUrl}
                      aria-label="快照分享链接"
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs font-mono-code text-[var(--text-secondary)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl(localShareUrl)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium shrink-0 cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>复制链接</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenPreview(localShareUrl)}
                      title="打开预览"
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">打开预览</span>
                    </button>
                  </div>

                  {localStrippedImages > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        有 {localStrippedImages} 张本地或私有图片无法嵌入免云端快照链接，已替换为占位提示。如需完整包含图片，请使用云端分享。
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
