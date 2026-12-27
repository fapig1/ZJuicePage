import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { SupabaseClient } from '@supabase/supabase-js'
import { repairLink } from '../components/CloudWizard'
import { CloudSyncModal } from '../components/CloudSyncModal'
import { getSupabaseConfig, saveSupabaseConfig, hasEnvSupabaseConfig } from '../lib/supabase'
import {
  encodeCloudInvite,
  decodeCloudInvite,
  resolveSupabaseEnv,
  validateSupabasePublicKey,
  validateSupabaseUrl,
} from '../lib/supabaseEnv'
import { probe, checks, failure, timed } from '../lib/supabaseHealth'
const url = 'https://leaf.supabase.co',
  anonKey = 'sb_publishable_test',
  cfg = { url, anonKey }
const jwt = (role: string, ref = 'leaf') =>
  btoa(JSON.stringify({ alg: 'HS256' })).replace(/=+$/, '') +
  '.' +
  btoa(JSON.stringify({ role, ref })).replace(/=+$/, '') +
  '.sig'
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  localStorage.clear()
})
it('只选同来源公开配置，空格与无配置可回退', () => {
  expect(resolveSupabaseEnv({ SUPABASE_SERVICE_ROLE_KEY: 'secret' })).toBeNull()
  const env = {
    SUPABASE_URL: ' ' + url,
    SUPABASE_PUBLISHABLE_KEY: anonKey + ' ',
    SUPABASE_ANON_KEY: 'sb_secret_x',
  }
  expect(resolveSupabaseEnv({ ...env, VITE_SUPABASE_URL: ' ' })).toEqual(cfg)
  expect(
    resolveSupabaseEnv({ ...env, VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: jwt('anon') })
      ?.anonKey,
  ).toBe(jwt('anon'))
  expect(
    resolveSupabaseEnv({
      NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey,
    }),
  ).toEqual(cfg)
  for (const invalid of [
    { ...env, VITE_SUPABASE_URL: url },
    { ...env, VITE_SUPABASE_ANON_KEY: anonKey },
    { VITE_SUPABASE_URL: url, SUPABASE_ANON_KEY: anonKey },
    { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' },
    ...['sb_secret_x', jwt('service_role'), jwt('anon', 'other')].map(
      (SUPABASE_PUBLISHABLE_KEY) => ({ ...env, SUPABASE_PUBLISHABLE_KEY }),
    ),
  ])
    expect(() => resolveSupabaseEnv(invalid)).toThrow()
})
it('集成变量允许跨前缀配对，规范化项目地址并按优先级选择公钥', () => {
  const env = { SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey }
  expect(resolveSupabaseEnv(env)).toEqual(cfg)
  expect(
    resolveSupabaseEnv({
      ...env,
      NEXT_PUBLIC_SUPABASE_URL: ' https://LEAF.supabase.co/ ',
      SUPABASE_ANON_KEY: 'invalid',
    }),
  ).toEqual(cfg)
  expect(
    resolveSupabaseEnv({ ...env, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_first' })?.anonKey,
  ).toBe('sb_publishable_first')
  expect(resolveSupabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_ANON_KEY: anonKey })).toEqual(
    cfg,
  )
})
it('暂停优先跳转项目概览，桶缺失与权限错误分流', () => {
  expect(repairLink(0, failure(503, 'paused'))[0]).toBe('')
  for (const i of [5, 6]) {
    expect(repairLink(i, failure(404))[0]).toBe('sql/new')
    expect(repairLink(i, failure(403))[0]).toBe('storage/buckets')
    expect(repairLink(i, failure(503, 'paused'))[0]).toBe('')
  }
})
it('项目地址与密钥防误填', () => {
  expect(validateSupabaseUrl(url).ref).toBe('leaf')
  expect(validateSupabaseUrl('https://notes.example.org').error).toBe('')
  for (const bad of [
    'https://a:b@leaf.supabase.co',
    url + '.evil.com',
    'http://leaf.supabase.co',
    'https://bad_ref.supabase.co',
  ])
    expect(validateSupabaseUrl(bad).error).toBeTruthy()
  for (const bad of [
    'postgres://a',
    'postgresql://b',
    'sbp_token',
    'sb_secret_private',
    jwt('service_role'),
    'fake',
  ])
    expect(validateSupabasePublicKey(bad)).toBeTruthy()
  for (const key of [anonKey, jwt('anon')]) expect(validateSupabasePublicKey(key)).toBe('')
})
it.each([
  [401, 'Key'],
  [403, '授权'],
  [429, '限流'],
  [500, '暂不可达'],
  [0, '网络'],
] as const)('区分 %i', (n, text) => expect(failure(n).hint).toContain(text))
it('诊断暂停、缺列、缺表和缺函数', () => {
  expect(failure(503, 'Project paused').hint).toContain('Restore')
  for (const code of ['42703', '42P01', 'PGRST202'])
    expect(failure(400, '', code).state).toBe('缺失')
})
it('七项只读探测与分享降级', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (input: RequestInfo) =>
        new Response(JSON.stringify(String(input).includes('settings') ? { external: {} } : []), {
          headers: { 'Content-Type': 'application/json' },
        }),
    ),
  )
  const user = { id: 'user' }
  const list = vi.fn(async () => ({ error: null }))
  const select = vi.fn()
  let missing = ''
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user } } }),
      getUser: async () => ({ data: { user } }),
    },
    storage: { from: () => ({ list }) },
    from: (name: string) => ({
      select: (fields: string, opts: unknown) => {
        select(fields, opts)
        return {
          limit: () => ({
            abortSignal: () => ({
              status: missing === name ? 404 : 200,
              error: missing === name ? { code: '42P01' } : null,
            }),
          }),
        }
      },
    }),
  } as unknown as SupabaseClient
  const run = (i: number) => probe(i, cfg, client, new AbortController().signal)
  for (const i of checks.keys()) expect((await run(i)).state, checks[i]).toBe('通过')
  expect(select).toHaveBeenCalledWith(expect.stringContaining('folder'), { head: true })
  expect(list).toHaveBeenCalledWith('user', { limit: 1 })
  missing = 'notes'
  expect((await run(3)).state).toBe('缺失')
  missing = 'shared_notes'
  expect((await run(4)).state).toBe('缺失')
  expect((await run(3)).state).toBe('通过')
  vi.stubGlobal('navigator', { onLine: false })
  expect((await run(0)).code).toBe('OFFLINE')
})
it('八秒超时与取消使迟到请求失效', async () => {
  vi.useFakeTimers()
  const ctl = new AbortController()
  const slow = () => timed(() => new Promise(() => {}), ctl.signal)
  const first = slow()
  await vi.advanceTimersByTimeAsync(8000)
  expect((await first).code).toBe('TIMEOUT')
  const second = slow()
  ctl.abort()
  await expect(second).rejects.toThrow()
})
it('取消更换保持原配置，半填不锁定，环境配置可自检', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  saveSupabaseConfig(cfg)
  vi.stubEnv('VITE_SUPABASE_URL', url)
  expect(hasEnvSupabaseConfig()).toBe(false)
  const el = document.createElement('div'),
    root = createRoot(el)
  const syncNow = vi.fn()
  const render = (isOpen: boolean, signedIn = false) =>
    act(() =>
      root.render(
        <CloudSyncModal
          isOpen={isOpen}
          syncSummary={{
            mode: signedIn ? 'cloud' : 'local', state: signedIn ? 'synced' : 'local',
            userId: signedIn ? 'user' : null, pendingCount: 0, lastSyncedAt: null,
          }}
          accountConflict={null}
          onClose={vi.fn()}
          onConfigChanged={vi.fn()}
          onAuthSuccess={vi.fn()}
          onSyncNow={syncNow}
          onSignOut={vi.fn()}
          onResolveAccountConflict={vi.fn()}
        />,
      ),
    )
  await render(true)
  const click = (t: string) =>
    act(() =>
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent === t)!
        .click(),
    )
  await click('更换云端项目')
  expect(el.querySelector('details.visual-guide')?.hasAttribute('open')).toBe(false)
  expect(el.querySelector('dialog.cloud-sync-dialog')).not.toBeNull()
  expect(el.querySelector('.sticky.top-0')).not.toBeNull()
  expect(el.querySelector('button[aria-label="关闭云同步设置"]')?.className).toContain('h-9 w-9')
  await click('已建好表，直接填 Key')
  expect(el.querySelector('details.visual-guide')?.hasAttribute('open')).toBe(true)
  expect(el.textContent).not.toContain('已载入朋友分享的配置')
  await click('1 · 创建项目')
  await click('我已有项目，去跑 SQL')
  expect(el.querySelector('.visual-guide svg')?.textContent).toContain('SQL Editor')
  const fill = (selector: string, v: string, proto: object = HTMLInputElement.prototype) =>
    act(() => {
      const field = el.querySelector(selector)!
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, v)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await click('上一步')
  expect(el.querySelector('.visual-guide svg')?.textContent).toContain('New project')
  await fill('.invite-panel textarea', encodeCloudInvite(cfg), HTMLTextAreaElement.prototype)
  expect(el.textContent).toContain('将连接到 ' + url)
  await click('填入并检测连通')
  expect(el.querySelector<HTMLInputElement>('input[type=password]')?.value).toBe(anonKey)
  expect(el.textContent).toContain(
    '已载入朋友分享的配置，自检通过后点「确认保存连接」即可登录或注册',
  )
  expect(el.querySelector('details.visual-guide')?.hasAttribute('open')).toBe(false)
  expect(el.querySelector('.visual-guide svg')?.textContent).toContain('Publishable key')
  await click('上一步')
  await fill('.cloud-guide input', url)
  await click('已执行或已初始化，下一步')
  expect(el.querySelector('details.visual-guide')?.hasAttribute('open')).toBe(true)
  expect(el.textContent).not.toContain('已载入朋友分享的配置')
  await fill('input[type=password]', 'sb_secret_x')
  expect(el.textContent).toContain('私密密钥')
  await fill('.cloud-guide input', 'https://new.supabase.co')
  expect(el.querySelector<HTMLInputElement>('input[type=password]')!.value).toBe('')
  await render(false)
  expect(getSupabaseConfig()).toEqual(cfg)
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', anonKey)
  await render(true)
  const tabs = Array.from(el.querySelectorAll('button')).filter(
    (b) => b.textContent === '登录账号' || b.textContent === '注册新账号',
  )
  expect(tabs).toHaveLength(2)
  for (const tab of tabs) expect(tab.className).toContain('min-h-8')
  expect(el.textContent).toContain('复制共享配置邀请码')
  expect(el.textContent).toContain('Vercel')
  expect(el.textContent).toContain('运行只读自检')
  await render(true, true)
  await click('立即双向同步')
  expect(syncNow).toHaveBeenCalledTimes(1)
  await act(() => root.unmount())
})

it('邀请码仅携带规范化公开地址和公钥，支持带引号粘贴', () => {
  const input = { url: url + '/', anonKey: ' ' + anonKey + ' ', password: 'never', email: 'never' }
  const code = encodeCloudInvite(input)
  expect(code).toMatch(/^foliotip-cloud:v1:[A-Za-z0-9_-]+$/)
  expect(code).toEqual(encodeCloudInvite(cfg))
  expect(decodeCloudInvite(' “' + code + '” ')).toEqual({ ...cfg, ref: 'leaf', error: '' })
  expect(decodeCloudInvite(code.slice(0, -2)).error).toBeTruthy()
  expect(decodeCloudInvite('wrong').error).toBeTruthy()
})
it('拒绝私密凭证、会话和项目不一致的伪造邀请码', () => {
  for (const k of [
    'sb_secret_x',
    'sbp_token',
    'postgres://db',
    jwt('service_role'),
    jwt('authenticated'),
    jwt('anon', 'wrong'),
  ]) {
    expect(() => encodeCloudInvite({ url, anonKey: k })).toThrow()
    const code =
      'foliotip-cloud:v1:' +
      btoa(JSON.stringify({ u: url, k }))
        .replace(/=+$/, '')
        .replaceAll('/', '_')
        .replaceAll('+', '-')
    expect(decodeCloudInvite(code).error).toBeTruthy()
    expect(decodeCloudInvite(code).anonKey).toBe('')
  }
})
