import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  SCHEMA_SQL,
  clearSupabaseConfig,
  getSupabaseClient,
  getSupabaseConfig,
  hasEnvSupabaseConfig,
  saveSupabaseConfig,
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
}: CloudSyncModalProps) {
  const envConfigured = hasEnvSupabaseConfig()
  const existingConfig = getSupabaseConfig()

  const [url, setUrl] = useState(existingConfig?.url || '')
  const [anonKey, setAnonKey] = useState(existingConfig?.anonKey || '')
  const [showGuide, setShowGuide] = useState(!existingConfig)
  const [copiedSql, setCopiedSql] = useState(false)

  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [infoMsg, setInfoMsg] = useState<string | null>(null)
  const [confirmSignOutPending, setConfirmSignOutPending] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    const cfg = getSupabaseConfig()
    setUrl(cfg?.url || '')
    setAnonKey(cfg?.anonKey || '')
    setErrorMsg(null)
    setInfoMsg(null)
    setConfirmSignOutPending(false)
  }, [isOpen])

  if (!isOpen) return null

  const isConfigured = Boolean(getSupabaseConfig())
  const isSignedIn = Boolean(syncSummary.userId)

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SCHEMA_SQL)
      setCopiedSql(true)
      setTimeout(() => setCopiedSql(false), 2000)
    } catch {
      setErrorMsg('自动复制失败，请手动查看项目根目录 supabase/schema.sql')
    }
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    setInfoMsg(null)
    try {
      saveSupabaseConfig({ url, anonKey })
      const normalized = getSupabaseConfig()
      if (normalized) {
        setUrl(normalized.url)
      }
      await onConfigChanged()
      setInfoMsg('Supabase 连接配置已保存，请登录或注册账号开启同步')
      setShowGuide(false)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '配置保存失败')
    }
  }

  const handleClearConfig = async () => {
    setErrorMsg(null)
    clearSupabaseConfig()
    setUrl('')
    setAnonKey('')
    await onConfigChanged()
    setInfoMsg('已清除自定义 Supabase 配置，切回本地模式')
  }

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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-[2px]">
      <div className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl ink-modal-in">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-[var(--accent)]" />
            <h2 className="text-base font-semibold">跨设备云同步设置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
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
                  检测到切换了不同账号！原账号本地还有{' '}
                  {accountConflict.pendingNotesCount} 篇未同步笔记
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

          {/* Section 1: Supabase Connection */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                1. 云端连接（Supabase）
              </span>
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline cursor-pointer"
              >
                <span>5 分钟免费配置指南</span>
                {showGuide ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {showGuide && (
              <div className="p-3.5 rounded-xl bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs space-y-2 text-[var(--text-secondary)]">
                <p>1. 前往 Supabase.com 创建免费项目。</p>
                <p>2. 打开控制台 SQL Editor，点击下方按钮复制建表 SQL 并执行 Run（包含防篡改版本触发器、RLS 与私有图床策略）。</p>
                <p>3. 建议在 Authentication → Providers → Email 中关闭 Confirm email 以便快速注册。</p>
                <p>4. 在 Project Settings → API 复制 Project URL 与 anon public key 填入下方。</p>
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  {copiedSql ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>已复制建表 SQL</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>一键复制建表 SQL</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {envConfigured ? (
              <div className="p-3 rounded-xl bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                已检测到环境变量配置（<code className="font-mono-code">VITE_SUPABASE_URL</code>），可直接登录账号同步。
              </div>
            ) : (
              <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Project URL
                  </label>
                  <input
                    type="url"
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://xxxxxxxx.supabase.co"
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-base sm:text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Anon Public Key
                  </label>
                  <input
                    type="password"
                    required
                    value={anonKey}
                    onChange={(e) => setAnonKey(e.target.value)}
                    placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-base sm:text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium cursor-pointer"
                  >
                    保存连接配置
                  </button>
                  {isConfigured && (
                    <button
                      type="button"
                      onClick={() => void handleClearConfig()}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      重置为本地模式
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Section 2: Auth / Account Status */}
          {isConfigured && (
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
              <span className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                2. 账号与同步状态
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
                        : '已全部同步'}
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
                      还有 {syncSummary.pendingCount} 条笔记尚未同步上云，退出后将清理云端缓存，确认仍要退出？
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={syncSummary.state === 'syncing'}
                      onClick={() => void onSyncNow()}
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
                    这里是你在自己 Supabase 项目中的「FolioTip · 叶笺 笔记本独立账号」（不是 Supabase.com 后台的 GitHub 开发者登录）。首次使用请先点「注册新账号」创建一个邮箱 + 密码。
                  </p>
                  <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('signin')
                        setErrorMsg(null)
                      }}
                      className={`px-3 py-1 rounded-md cursor-pointer ${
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
                      className={`px-3 py-1 rounded-md cursor-pointer ${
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
        </div>
      </div>
    </div>
  )
}
