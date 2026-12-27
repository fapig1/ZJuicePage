import { CloudWizard } from './CloudWizard'
import { AlertTriangle, Cloud, KeyRound, Loader2, LogOut, RefreshCw, X } from 'lucide-react'
import { useRef, useEffect, useState } from 'react'
import {
  getSupabaseClient,
  getSupabaseConfig,
  hasEnvSupabaseConfig,
  translateAuthError,
} from '../lib/supabase'
import type { AccountSwitchConflict, SyncStatusSummary } from '../types/note'

interface CloudSyncModalProps {
  isOpen: boolean
  syncSummary: SyncStatusSummary
  accountConflict: AccountSwitchConflict | null
  onClose: () => void
  onConfigChanged: () => Promise<void>
  onAuthSuccess: () => Promise<void>
  onSyncNow: () => Promise<void>
  onSignOut: (forceDiscardPending?: boolean) => Promise<void>
  onResolveAccountConflict: (action: 'discard_old' | 'cancel_switch') => Promise<void>
  onPausedDetected?: () => void
}

export function CloudSyncModal({
  isOpen,
  syncSummary,
  accountConflict,
  onClose,
  onConfigChanged,
  onAuthSuccess,
  onSyncNow,
  onSignOut,
  onResolveAccountConflict,
  onPausedDetected,
}: CloudSyncModalProps) {
  const account = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const envConfigured = hasEnvSupabaseConfig()
  const existingConfig = getSupabaseConfig()

  const [editing, setEditing] = useState(false)
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [infoMsg, setInfoMsg] = useState<string | null>(null)
  const [confirmSignOutPending, setConfirmSignOutPending] = useState(false)
  const [syncNonce, setSyncNonce] = useState(0)
  const awaitingSyncRef = useRef(false)

  useEffect(() => {
    setPassword('')
    if (!isOpen) {
      awaitingSyncRef.current = false
      return
    }
    setEditing(false)
    setErrorMsg(null)
    setInfoMsg(null)
    setConfirmSignOutPending(false)
  }, [isOpen])

  useEffect(() => {
    if (!isOpen || !awaitingSyncRef.current || syncSummary.state === 'syncing') return
    awaitingSyncRef.current = false
    if (syncSummary.state === 'synced') {
      setErrorMsg(null)
      setInfoMsg('双向同步已完成')
    } else if (syncSummary.state === 'offline') {
      setInfoMsg(null)
      setErrorMsg('当前处于离线状态，暂无法同步')
    } else if (syncSummary.state === 'expired') {
      setInfoMsg(null)
      setErrorMsg(syncSummary.errorMessage || '登录已过期，请重新登录')
    } else if (syncSummary.state === 'error') {
      setInfoMsg(null)
      setErrorMsg(syncSummary.errorMessage || '同步未完成，请稍后重试')
    }
  }, [isOpen, syncNonce, syncSummary.errorMessage, syncSummary.state])

  const handleManualSync = async () => {
    setErrorMsg(null)
    setInfoMsg(null)
    awaitingSyncRef.current = true
    try {
      await onSyncNow()
      setSyncNonce((n) => n + 1)
    } catch (err) {
      awaitingSyncRef.current = false
      setErrorMsg(err instanceof Error ? err.message : '双向同步失败，请稍后重试')
    }
  }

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

  const isConfigured = Boolean(existingConfig)
  const isSignedIn = Boolean(syncSummary.userId)

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    setInfoMsg(null)
    setBusy(true)

    try {
      const client = getSupabaseClient()
      if (!client) {
        setErrorMsg('请先保存有效的 Supabase URL 与 Anon Key')
        return
      }

      if (authTab === 'signin') {
        const { error } = await client.auth.signInWithPassword({
          email: email.trim(),
          password,
        })
        if (error) {
          setErrorMsg(translateAuthError(error.message))
          return
        }
        await onAuthSuccess()
        setInfoMsg('登录成功，正在同步云端笔记…')
      } else {
        const { data, error } = await client.auth.signUp({
          email: email.trim(),
          password,
        })
        if (error) {
          setErrorMsg(translateAuthError(error.message))
          return
        }
        if (data.session) {
          await onAuthSuccess()
          setInfoMsg('注册并登录成功，正在同步…')
        } else {
          setInfoMsg(
            '注册成功！请先前往邮箱点击确认链接，再回到此处登录（或可在 Supabase 关闭 Confirm email 后重试）。',
          )
          setAuthTab('signin')
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? translateAuthError(err.message) : '请求失败')
    } finally {
      setBusy(false)
    }
  }

  const handleAttemptSignOut = async () => {
    if (syncSummary.pendingCount > 0 && !confirmSignOutPending) {
      setConfirmSignOutPending(true)
      return
    }
    setBusy(true)
    try {
      await onSignOut(true)
      setConfirmSignOutPending(false)
      setInfoMsg('已安全退出登录，本地已清理云端缓存')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="跨设备云同步设置"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className="cloud-sync-dialog max-view-88 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl ink-modal-in p-0 m-auto"
    >
      {/* Header */}
      <div className="sticky top-0 z-10 bg-[var(--bg-surface)] rounded-t-2xl px-4 sm:px-5 py-2.5 sm:py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[var(--accent)]" />
          <h2 className="text-base font-semibold">跨设备云同步设置</h2>
        </div>
        <button
          type="button"
          aria-label="关闭云同步设置"
          onClick={onClose}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 sm:p-5 space-y-5 text-sm">
          {/* Account Switch Conflict Warning */}
          {accountConflict && (
            <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-amber-600 dark:text-amber-400 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  检测到切换了不同账号！原账号本地还有 {accountConflict.pendingNotesCount}{' '}
                  篇未同步笔记
                  {accountConflict.pendingDeletesCount > 0
                    ? `及 ${accountConflict.pendingDeletesCount} 条待清理删除`
                    : ''}
                  ，已暂停自动清空与合并。
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => void onResolveAccountConflict('cancel_switch')}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  退出新号以保护原稿
                </button>
                <button
                  type="button"
                  onClick={() => void onResolveAccountConflict('discard_old')}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                >
                  放弃旧号未同步缓存并继续
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs">
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-400 text-xs">
              {infoMsg}
            </div>
          )}

          {/* Section 2: Auth / Account Status */}
          {isConfigured && !editing && (
            <div ref={account} className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
              <span className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {isSignedIn ? '账号与同步状态' : '登录 / 注册自己的叶笺邮箱账号'}
              </span>

              {isSignedIn ? (
                <div className="p-4 rounded-xl bg-[var(--bg-app)] border border-[var(--border-subtle)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs text-[var(--text-muted)]">当前登录账号</p>
                      <p className="font-medium text-sm">{syncSummary.userEmail || '已登录用户'}</p>
                    </div>
                    <span className="text-xs px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                      {syncSummary.pendingCount > 0
                        ? `${syncSummary.pendingCount} 条待同步`
                        : syncSummary.state === 'synced'
                          ? '已全部同步'
                          : '等待同步'}
                    </span>
                  </div>

                  {syncSummary.lastSyncedAt && (
                    <p className="text-xs text-[var(--text-muted)]">
                      最近同步：{new Date(syncSummary.lastSyncedAt).toLocaleString('zh-CN')}
                    </p>
                  )}

                  {syncSummary.errorMessage && (
                    <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
                      最近同步报错：{syncSummary.errorMessage}
                    </div>
                  )}

                  {confirmSignOutPending && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-400">
                      还有 {syncSummary.pendingCount}{' '}
                      条笔记尚未同步上云，退出后将清理云端缓存，确认仍要退出？
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={syncSummary.state === 'syncing'}
                      onClick={() => void handleManualSync()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          syncSummary.state === 'syncing' ? 'animate-spin' : ''
                        }`}
                      />
                      立即双向同步
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAttemptSignOut()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-rose-500 hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {confirmSignOutPending ? '确认放弃待同步并退出' : '退出登录'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    <strong>
                      此处是叶笺自己的笔记邮箱账号（不是 Supabase 后台的 GitHub 账号）。
                    </strong>
                    多人共用同一个云端时各自注册自己的邮箱即可，彼此笔记严格隔离。
                  </p>
                  <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('signin')
                        setErrorMsg(null)
                      }}
                      className={`px-3.5 py-1.5 min-h-8 inline-flex items-center justify-center rounded-md cursor-pointer ${
                        authTab === 'signin'
                          ? 'bg-[var(--bg-surface)] font-medium shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      登录账号
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('signup')
                        setErrorMsg(null)
                      }}
                      className={`px-3.5 py-1.5 min-h-8 inline-flex items-center justify-center rounded-md cursor-pointer ${
                        authTab === 'signup'
                          ? 'bg-[var(--bg-surface)] font-medium shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      注册新账号
                    </button>
                  </div>

                  <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-2.5">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="邮箱地址"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-base sm:text-xs"
                    />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="密码（至少 6 位）"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-base sm:text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5" />
                      )}
                      <span>{authTab === 'signin' ? '登录并同步' : '注册账号'}</span>
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
          <CloudWizard
            config={existingConfig}
            locked={envConfigured}
            pending={syncSummary.pendingCount}
            user={syncSummary.userId}
            changed={async () => {
              setPassword('')
              setEmail('')
              setInfoMsg(null)
              setErrorMsg(null)
              await onConfigChanged()
              requestAnimationFrame(() => account.current?.scrollIntoView?.({ block: 'start' }))
            }}
            editing={editing}
            setEditing={setEditing}
            onStepChange={() => {
              if (dialogRef.current) dialogRef.current.scrollTop = 0
            }}
            onPausedDetected={onPausedDetected}
          />
      </div>
    </dialog>
  )
}
