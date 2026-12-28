import { classify, type FailureInfo } from './syncResilience'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SupabaseConfig } from '../types/note'
import { validateSupabaseUrl } from './supabaseEnv'
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
export function supabaseRestoreUrl(projectUrl: string) {
  const { ref } = validateSupabaseUrl(projectUrl)
  return ref
    ? `https://supabase.com/dashboard/project/${ref}`
    : 'https://supabase.com/dashboard/projects'
}
export function isPausedErrorText(text: string) {
  return /\b(?:paused|inactive)\b|Restore/i.test(text)
}
export function isUnreachableSyncFailure(input: {
  state?: string
  code?: string
  message?: string
}) {
  const text = input.message || ''
  if (
    input.code === 'OFFLINE' ||
    input.code === '401' ||
    input.code === '403' ||
    input.code === '429'
  )
    return false
  if (isPausedErrorText(text)) return true
  if (
    input.state === '通过' ||
    input.state === '待登录' ||
    input.state === '无权限' ||
    input.state === '缺失'
  )
    return false
  if (/\b(?:invalid login|expired|unauthorized|jwt|401|403|rls|permission)\b/i.test(text))
    return false
  return true
}
export function shouldShowPausedHint(params: {
  hasConfig: boolean
  isOnline: boolean
  alreadyShown: boolean
  explicitPaused: boolean
  lastSyncedAt: string | null
  unreachable: boolean
  now?: number
}) {
  if (!params.hasConfig || !params.isOnline || params.alreadyShown) return false
  if (params.explicitPaused) return true
  if (!params.unreachable || !params.lastSyncedAt) return false
  const ts = Date.parse(params.lastSyncedAt)
  if (!Number.isFinite(ts)) return false
  return (params.now ?? Date.now()) - ts >= SEVEN_DAYS_MS
}
export const checks = [
  '连通性与 Key',
  'get_shared_note 函数',
  'Auth 登录态',
  'notes 表 · folder',
  'shared_notes 表',
  'note-images 私有桶',
  'shared-images 公开桶',
]
export const auditSql = `select * from pg_policies where tablename in ('notes','shared_notes','objects');
select tgname,tgenabled from pg_trigger where not tgisinternal;
select * from pg_publication_tables where pubname='supabase_realtime';
select relname,relreplident from pg_class where relname in ('notes','shared_notes');
select id,public from storage.buckets where id in ('note-images','shared-images');`
export function tableCheck(client: SupabaseClient, shared: boolean, signal: AbortSignal) {
  const fields: string = shared
    ? 'id,share_token,source_note_id,owner_id,title,content,tags,author_label,shared_image_paths,is_active,fork_count,created_at,updated_at'
    : 'id,user_id,title,content,folder,tags,is_pinned,is_deleted,version,created_at,updated_at'
  return client
    .from(shared ? 'shared_notes' : 'notes')
    .select(fields, { head: true })
    .limit(1)
    .abortSignal(signal)
}
function result(state: string, hint = '', code = '') {
  return { state, hint, code, time: new Date().toLocaleTimeString('zh-CN') }
}
export type Health = ReturnType<typeof result>
export function failure(status: number, message = '', raw = '') {
  const code = [401,403,429,502,503,504,520,522,524].includes(status) ? String(status) : /^(PGRST\d+|[A-Z0-9]{5})$/.test(raw) ? raw : String(status || 'NETWORK')
  const unknown = (hint: string) => result('无法确认', hint, code)
  if (![401,403,429].includes(status) && /paused|inactive/i.test(message))
    return unknown('项目可能因 7 天不活跃暂停，请在 Dashboard 点击 Restore')
  if (status === 401) return result('无权限', 'Key 无效，请核对 API Keys 或重新登录', code)
  if (status === 403 || raw === '42501') return result('无权限', '请核对角色授权与 RLS 策略', code)
  if (status === 429) return unknown('请求限流，请稍后重试')
  if (status >= 500) return unknown('服务暂不可达，请检查项目状态')
  if (
    status === 404 ||
    ['42703', '42P01', 'PGRST202', 'PGRST204', 'PGRST205'].includes(raw) ||
    /bucket not found/i.test(message)
  )
    return result('缺失', '请在 SQL Editor 重新执行初始化脚本', code)
  return unknown(status ? '请核对项目与表结构' : '网络或 DNS 不可达，请检查连接')
}
export async function timed(run: (signal: AbortSignal) => Promise<Health>, parent: AbortSignal) {
  const ctl = new AbortController()
  const abort = () => ctl.abort()
  parent.throwIfAborted()
  parent.addEventListener('abort', abort)
  const timer = setTimeout(abort, 8000)
  try {
    return await Promise.race([
      run(ctl.signal),
      new Promise<Health>((_, reject) =>
        ctl.signal.addEventListener('abort', () => reject(Error('abort'))),
      ),
    ])
  } catch (err) {
    parent.throwIfAborted()
    if (!ctl.signal.aborted && err && typeof err === 'object' && 'status' in err && typeof err.status === 'number')
      return failure(err.status, err instanceof Error ? err.message : '')
    return ctl.signal.aborted ? result('无法确认', '8 秒超时，请重试', 'TIMEOUT') : failure(0)
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', abort)
  }
}
function authFailure(error: FailureInfo) {
  const kind = classify(error)
  if (kind === 'network_transient' || kind === 'limited' || kind === 'schema')
    return failure(error.status || 0, error.message)
  return result('待登录', '会话已过期，请重新登录', 'EXPIRED')
}
export function probe(
  i: number,
  cfg: SupabaseConfig,
  client: SupabaseClient | null,
  parent: AbortSignal,
) {
  return timed(async (signal) => {
    const ok = result('通过')
    if (!navigator.onLine) return result('无法确认', '浏览器离线', 'OFFLINE')
    if (i === 0) {
      const r = await fetch(cfg.url + '/auth/v1/settings', {
        headers: { apikey: cfg.anonKey },
        signal,
        redirect: 'error',
      })
      if (!r.ok) return failure(r.status, await r.text())
      const data = await r.json().catch(() => null)
      return data &&
        typeof data.external === 'object' &&
        data.external &&
        !Array.isArray(data.external)
        ? ok
        : result('无法确认', 'Auth 返回结构异常', 'JSON')
    }
    if (i === 1) {
      const temp = createClient(cfg.url, cfg.anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
      const r = await temp.rpc('get_shared_note', { p_token: '' }).abortSignal(signal)
      if (r.error) return failure(r.status, r.error.message, r.error.code)
      return Array.isArray(r.data) && !r.data.length
        ? ok
        : result('无法确认', '请核对函数返回值', 'RPC')
    }
    if (!client) return result('待登录')
    const session = await client.auth.getSession()
    if (session.error) return authFailure(session.error)
    if (!session.data.session) return result('待登录')
    if (i === 2) {
      let auth = await client.auth.getUser()
      if (auth.error && [401, 403].includes(auth.error.status || 0)) {
        signal.throwIfAborted()
        const refreshed = await client.auth.refreshSession()
        if (!refreshed.error) auth = await client.auth.getUser()
        else return authFailure(refreshed.error)
      }
      if (auth.error) return authFailure(auth.error)
      return auth.data.user.email && !auth.data.user.email_confirmed_at
        ? result('待登录', '请查收确认邮件或查看 Authentication → Users', 'EMAIL')
        : ok
    }
    if (i < 5) {
      const r = await tableCheck(client, i === 4, signal)
      if (r.status === 400 && !r.error?.code)
        return result('缺失', i === 3 ? '请核对 notes 表及 folder 列' : '请核对分享表字段', '400')
      return r.error || r.status >= 400 ? failure(r.status, r.error?.message, r.error?.code) : ok
    }
    const { error } = await client.storage
      .from(i === 5 ? 'note-images' : 'shared-images')
      .list(session.data.session.user.id, { limit: 1 })
    return error ? failure(Number(error.statusCode) || 0, error.message) : ok
  }, parent)
}
