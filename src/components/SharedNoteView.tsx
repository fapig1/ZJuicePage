import {createClient} from '@supabase/supabase-js'
import {decodeCloudInvite} from '../lib/supabaseEnv'
import {getSupabaseConfig} from '../lib/supabase'
import {parseCollection} from '../lib/collection'
import {SharedCollection} from './SharedCollection'
import {ScrollTools} from './ScrollTools'
import { BadgeLayer, usePreviewBadges } from './BadgeLayer'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Cloud,
  CopyPlus,
  GitFork,
  Loader2,
  ShieldCheck,
  User,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { renderMarkdown } from '../lib/markdown'
import {
  decodeLocalSharePayload,
  fetchSharedNoteByToken,
  isShareSchemaMissingError,
  type ShareTarget,
} from '../lib/share'
import type { SharedNoteSnapshot } from '../types/note'

interface SharedNoteViewProps {
  meta?: import('../lib/libraryMeta').LibraryMeta
  onCollection?: (notes:import('../types/note').Note[],color?:import('../lib/libraryMeta').FolderColorId)=>void
  target: ShareTarget
  supabase: SupabaseClient | null
  isCloudConfigured: boolean
  userId: string | null
  userEmail: string | null
  isOnline: boolean
  onBackToNotes: () => void
  onOpenCloudSync: () => void
  onForkNote: (snapshot: SharedNoteSnapshot) => Promise<void>
}

export function SharedNoteView({
  target,
  meta,onCollection,
  supabase:localClient,
  isCloudConfigured,
  userId,
  userEmail,
  isOnline,
  onBackToNotes,
  onOpenCloudSync,
  onForkNote,
}: SharedNoteViewProps) {
  // A link may point at a different project. Never send the reader's auth session to it.
  const invite = useMemo(
    () => (target.mode === 'cloud' ? decodeCloudInvite(location.hash.slice(1)) : null),
    [target],
  )
  const supabase = useMemo(
    () =>
      invite && !invite.error
        ? createClient(invite.url, invite.anonKey, {
            auth: {
              persistSession: false,
              autoRefreshToken: false,
              detectSessionInUrl: false,
              storageKey: 'foliotip-public-reader',
            },
          })
        : localClient,
    [invite, localClient],
  )
  const [loading, setLoading] = useState(true)
  const scrollRoot=useRef<HTMLDivElement>(null)
  const [snapshot, setSnapshot] = useState<SharedNoteSnapshot | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [needsCloudConfig, setNeedsCloudConfig] = useState(false)
  const [forking, setForking] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setSnapshot(null)
    setErrorMsg(null)
    setNeedsCloudConfig(false)

    const load = async () => {
      if (target.mode === 'local') {
        try {
          const decoded = await decodeLocalSharePayload(target.data)
          if (!cancelled) setSnapshot(decoded)
        } catch (err) {
          if (!cancelled) {
            setErrorMsg(
              err instanceof Error ? err.message : '快照分享链接无效或已损坏',
            )
          }
        } finally {
          if (!cancelled) setLoading(false)
        }
        return
      }

      if (!supabase) {
        if (!cancelled) {
          setNeedsCloudConfig(true)
          setErrorMsg(
            '该云端分享链接需要连接对应的 Supabase 服务才能读取。你可以先配置云同步连接，或返回自己的笔记。',
          )
          setLoading(false)
        }
        return
      }

      if (!isOnline) {
        if (!cancelled) {
          setErrorMsg('当前处于离线状态，无法拉取云端分享内容，请联网后重试。')
          setLoading(false)
        }
        return
      }

      try {
        const fetched = await fetchSharedNoteByToken(supabase, target.token)
        if (cancelled) return
        if (!fetched) {
          setErrorMsg('该分享链接无效或已被作者停止分享。')
        } else {
          setSnapshot(fetched)
        }
      } catch (err) {
        if (cancelled) return
        if (isShareSchemaMissingError(err)) {
          setErrorMsg('当前云端项目的分享数据表或 RPC 尚未初始化，请联系作者或更新建表 SQL。')
        } else {
          setErrorMsg(
            err instanceof Error ? err.message : '读取云端分享笔记失败，请稍后重试。',
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [target, supabase, isOnline])

  const articleRef = useRef<HTMLElement>(null)
  const book=useMemo(()=>snapshot?.mode==='cloud'?parseCollection(snapshot.content):null,[snapshot])
  const content = book?'':snapshot?.content ?? ''
  const renderedHtml = useMemo(() => renderMarkdown(content, { interactiveCheckboxes: false, omitBadgeBodies: true }), [content])
  const { matches, articleHtml } = usePreviewBadges(articleRef, content, renderedHtml)

  if (book && snapshot && supabase && meta && onCollection)
    return (
      <SharedCollection
        book={book}
        snapshot={snapshot}
        client={supabase}
        owner={userId}
        meta={meta}
        back={onBackToNotes}
        done={onCollection}
        origin={invite?.url || getSupabaseConfig()?.url || ''}
      />
    )
  const handleForkClick = async () => {
    if (!snapshot || forking) return
    setForking(true)
    try {
      await onForkNote(snapshot)
    } finally {
      setForking(false)
    }
  }

  return (
    <div className="app-height w-full flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden">
      {/* Standalone top bar */}
      <header className="shrink-0 z-20 pt-[env(safe-area-inset-top)] bg-[var(--bg-glass)] backdrop-blur-md border-b border-[var(--border-subtle)]">
        <div className="max-w-5xl mx-auto h-13 px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <span className="font-semibold text-sm tracking-tight text-[var(--text-primary)] shrink-0">
              FolioTip<span className="hidden sm:inline"> · 叶笺</span>
            </span>
            <span className="text-[var(--border-strong)] select-none">|</span>
            <button
              type="button"
              onClick={onBackToNotes}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回我的笔记</span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {userId ? (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] max-w-[180px]">
                <Cloud className="w-3 h-3 text-emerald-500 shrink-0" />
                <span className="truncate">{userEmail || '已登录'}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={onOpenCloudSync}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <User className="w-3.5 h-3.5" />
                <span>登录账号</span>
              </button>
            )}

            {snapshot && !userId && isCloudConfigured && (
              <button
                type="button"
                onClick={onOpenCloudSync}
                className="hidden md:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span>登录账号后移植</span>
              </button>
            )}

            {snapshot && (
              <button
                type="button"
                disabled={forking}
                onClick={() => void handleForkClick()}
                className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium shadow-xs disabled:opacity-60 transition-colors cursor-pointer"
              >
                {forking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CopyPlus className="w-3.5 h-3.5" />
                )}
                <span>{userId ? '移植到我的账号' : '移植到本地笔记'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main scroll area */}
      <div ref={scrollRoot} className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">{snapshot&&<ScrollTools root={scrollRoot} reading/>}
        <div className="max-w-[var(--editor-content-max-width,760px)] mx-auto space-y-5 pb-16">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-sm text-[var(--text-muted)]">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
              <span>正在加载分享笔记…</span>
            </div>
          ) : errorMsg ? (
            <div className="p-6 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-sm text-center space-y-4">
              <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
              <div className="space-y-1.5">
                <h1 className="text-lg font-semibold">无法打开该分享笔记</h1>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-md mx-auto">
                  {errorMsg}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                {needsCloudConfig && (
                  <button
                    type="button"
                    onClick={onOpenCloudSync}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-medium cursor-pointer"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>打开云同步设置</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBackToNotes}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回我的笔记</span>
                </button>
              </div>
            </div>
          ) : snapshot ? (
            <>
              {/* Reassurance banner */}
              <div className="px-4 py-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 text-xs text-[var(--text-secondary)] flex items-center gap-2 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  这是他人分享的笔记快照 · 移植后会创建属于你的独立副本，任意修改都不会影响原作者
                </span>
              </div>

              {/* Mobile secondary CTA */}
              {!userId && isCloudConfigured && (
                <div className="flex md:hidden justify-end">
                  <button
                    type="button"
                    onClick={onOpenCloudSync}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>登录账号后移植</span>
                  </button>
                </div>
              )}

              {/* Content card */}
              <div className="p-5 sm:p-10 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-sm space-y-5">
                <div className="space-y-3 border-b border-[var(--border-subtle)] pb-5">
                  <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight font-writing">
                    {snapshot.title.trim() || '无标题笔记'}
                  </h1>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-muted)]">
                    {snapshot.authorLabel && (
                      <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] font-medium">
                        <User className="w-3.5 h-3.5 text-[var(--accent)]" />
                        {snapshot.authorLabel}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {new Date(snapshot.updatedAt).toLocaleString('zh-CN')}
                    </span>
                    {snapshot.mode === 'cloud' &&
                      typeof snapshot.forkCount === 'number' && (
                        <span className="inline-flex items-center gap-1">
                          <GitFork className="w-3.5 h-3.5" />
                          已被移植 {snapshot.forkCount} 次
                        </span>
                      )}
                  </div>

                  {snapshot.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {snapshot.tags.map((tag) => (
                        <span
                          key={tag}
                          className="px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <article
                  className="markdown-prose"
                  ref={articleRef}
                  dangerouslySetInnerHTML={articleHtml}
                />
                <BadgeLayer reading host={articleRef} matches={matches} />
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
