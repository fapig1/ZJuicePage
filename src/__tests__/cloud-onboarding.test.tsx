import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CloudSetupPage } from '../components/CloudSetupPage'
import { repairLink } from '../components/CloudWizard'
import { CloudSyncModal } from '../components/CloudSyncModal'
import { CloudPausedDialog } from '../components/CloudPausedDialog'
import { getSupabaseConfig, saveSupabaseConfig, hasEnvSupabaseConfig } from '../lib/supabase'
import {
  normalizeUserSupabaseUrlInput,
  encodeCloudInvite,
  decodeCloudInvite,
  resolveSupabaseEnv,
  validateSupabasePublicKey,
  validateSupabaseUrl,
} from '../lib/supabaseEnv'
import {
  probe,
  checks,
  failure,
  isPausedErrorText,
  isUnreachableSyncFailure,
  SEVEN_DAYS_MS,
  shouldShowPausedHint,
  supabaseRestoreUrl,
  timed,
} from '../lib/supabaseHealth'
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
it('仅提取真实 Dashboard 和标准 Data API 地址', () => {
  for (const input of [
    url,
    url + '/rest/v1',
    url + '/rest/v1/',
    'https://supabase.com/dashboard/project/leaf/settings/api-keys',
  ])
    expect(normalizeUserSupabaseUrlInput(input)).toBe(url)
  for (const bad of [
    url + '/rest/v1/foo',
    url + '/rest/v1/?q=x',
    url + '.evil/rest/v1/',
    'https://me@leaf.supabase.co/rest/v1/',
    'https://me@supabase.com/dashboard/project/leaf',
    url + '/foo/..',
  ])
    expect(validateSupabaseUrl(normalizeUserSupabaseUrlInput(bad)).error).toBeTruthy()
  expect(validateSupabaseUrl(url + '/rest/v1/').error).toBeTruthy()
  expect(repairLink(0, failure(401))[0]).toBe('settings/api-keys')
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
it('本地新用户逐步建表、自检并保存后直接进入邮箱登录', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ external: {} }))),
  )
  const el = document.createElement('div')
  const root = createRoot(el)
  const changed = vi.fn()
  await act(async () =>
    root.render(
      <CloudSetupPage
        syncSummary={{
          mode: 'local',
          state: 'local',
          userId: null,
          pendingCount: 0,
          lastSyncedAt: null,
        }}
        accountConflict={null}
        onClose={vi.fn()}
        onConfigChanged={changed}
        onAuthSuccess={vi.fn()}
        onSyncNow={vi.fn()}
        onSignOut={vi.fn()}
        onResolveAccountConflict={vi.fn()}
      />,
    ),
  )
  const click = (label: string) =>
    act(async () => {
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent === label)!
        .click()
    })
  const fill = (selector: string, value: string) =>
    act(async () => {
      const input = el.querySelector(selector)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await click('开始图文引导 →')
  await click('下一步 · 初始化数据表 →')
  await fill('input', 'https://supabase.com/dashboard/project/leaf/sql/new')
  await click('已执行或已初始化，下一步')
  await fill('input[type=password]', anonKey)
  await click('运行只读自检')
  expect(getSupabaseConfig()).toBeNull()
  await click('确认保存并进入登录 →')
  expect(changed).toHaveBeenCalledOnce()
  expect(getSupabaseConfig()).toEqual(cfg)
  expect(el.querySelector('input[type=email]')).toBeTruthy()
  await act(() => root.unmount())
})
it('取消更换保持原配置，半填不锁定，环境配置可自检', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  saveSupabaseConfig(cfg)
  vi.stubEnv('VITE_SUPABASE_URL', url)
  expect(hasEnvSupabaseConfig()).toBe(false)
  const el = document.createElement('div'),
    root = createRoot(el)
  const syncNow = vi.fn()
  const onSetup = vi.fn(),
    onClose = vi.fn()
  const render = (
    isOpen: boolean,
    signedIn = false,
    Component: typeof CloudSyncModal | typeof CloudSetupPage = CloudSyncModal,
  ) =>
    act(() =>
      root.render(
        <Component
          onSetup={onSetup}
          isOpen={isOpen}
          syncSummary={{
            mode: signedIn ? 'cloud' : 'local',
            state: signedIn ? 'synced' : 'local',
            userId: signedIn ? 'user' : null,
            pendingCount: 0,
            lastSyncedAt: null,
          }}
          accountConflict={null}
          onClose={onClose}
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
    act(async () => {
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent === t)!
        .click()
    })
  expect(el.querySelector('dialog.cloud-sync-dialog')).not.toBeNull()
  expect(el.querySelector('.sticky.top-0')).not.toBeNull()
  expect(el.querySelector('button[aria-label="关闭云同步设置"]')?.className).toContain('h-9 w-9')
  await click('打开完整图文向导 / 更换云端项目')
  expect(onSetup).toHaveBeenCalledOnce()
  await render(true, false, CloudSetupPage)
  expect(el.querySelector('dialog.cloud-sync-dialog')).toBeNull()
  await click('开始图文引导 →')
  expect(el.querySelector('img')?.src).toContain('guide-step1-new-project.png')
  await act(() => el.querySelector<HTMLButtonElement>('.shot')!.click())
  expect(el.querySelector('dialog[open]')).toBeTruthy()
  await click('关闭大图 ×')
  expect(el.querySelector('dialog[open]')).toBeNull()
  await click('下一步 · 初始化数据表 →')
  expect(el.querySelector('img')?.src).toContain('project-url.png')
  await click('图 2B · 如何粘贴并运行 SQL')
  expect(el.querySelector('img')?.src).toContain('sql-editor.png')
  const fill = (selector: string, v: string, proto: object = HTMLInputElement.prototype) =>
    act(() => {
      const field = el.querySelector(selector)!
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, v)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await fill('.cloud-guide input', url + '/rest/v1/')
  expect(el.querySelector('a')?.href).toContain('leaf/integrations/data_api/overview')
  await click('已执行或已初始化，下一步')
  expect(el.querySelector('a')?.href).toContain('leaf/settings/api-keys')
  await fill('input[type=password]', 'sb_secret_x')
  expect(el.textContent).toContain('私密密钥')
  await fill('.cloud-guide input', 'https://new.supabase.co')
  expect(el.querySelector<HTMLInputElement>('input[type=password]')!.value).toBe('')
  await click('← 返回笔记')
  expect(onClose).toHaveBeenCalledOnce()
  expect(getSupabaseConfig()).toEqual(cfg)
  await click('0 · 选择方式')
  await fill('.invite-panel textarea', encodeCloudInvite(cfg), HTMLTextAreaElement.prototype)
  expect(el.textContent).toContain('将连接到 ' + url)
  await click('填入并检测连通 →')
  expect(el.textContent).toContain('朋友分享的项目 · ' + url)
  expect(el.querySelector('input[type=password]')).toBeNull()
  expect(el.textContent).toContain('已载入朋友分享的配置')
  expect(el.querySelector('.visual-guide details')?.hasAttribute('open')).toBe(false)
  expect(el.querySelector('img')?.src).toContain('api-keys.png')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ external: {} }))),
  )
  vi.stubGlobal('confirm', () => true)
  await click('运行只读自检')
  await act(async () => {
    el.querySelector<HTMLButtonElement>('.cloud-guide .primary')!.click()
  })
  expect(el.textContent).toContain('登录并同步')
  expect(el.querySelector('[aria-current=step]')?.textContent).toContain('4 ·')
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

it('Supabase 7 天休眠判断零误报且直达项目 Restore 页', () => {
  const now = Date.parse('2026-12-27T12:00:00Z')
  const eightDaysAgo = new Date(now - SEVEN_DAYS_MS - 1000).toISOString()
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString()
  expect(supabaseRestoreUrl('https://leaf.supabase.co')).toBe(
    'https://supabase.com/dashboard/project/leaf',
  )
  expect(supabaseRestoreUrl('https://notes.example.org')).toBe(
    'https://supabase.com/dashboard/projects',
  )
  expect(isPausedErrorText('Project paused')).toBe(true)
  expect(isPausedErrorText('project inactive')).toBe(true)
  expect(isUnreachableSyncFailure({ state: '无法确认', code: 'NETWORK', message: 'net err' })).toBe(
    true,
  )
  expect(isUnreachableSyncFailure({ state: '待登录', code: '401', message: 'unauthorized' })).toBe(
    false,
  )
  expect(isUnreachableSyncFailure({ state: '缺失', code: '404', message: 'missing table' })).toBe(
    false,
  )
  expect(isUnreachableSyncFailure({ state: '无法确认', code: '429', message: 'rate limit' })).toBe(
    false,
  )
  expect(
    shouldShowPausedHint({
      hasConfig: true,
      isOnline: true,
      alreadyShown: false,
      explicitPaused: false,
      lastSyncedAt: eightDaysAgo,
      unreachable: true,
      now,
    }),
  ).toBe(true)
  expect(
    shouldShowPausedHint({
      hasConfig: true,
      isOnline: true,
      alreadyShown: false,
      explicitPaused: true,
      lastSyncedAt: twoDaysAgo,
      unreachable: false,
      now,
    }),
  ).toBe(true)
  // Sync succeeded, local-only, offline, already shown, or < 7 days non-paused must NOT prompt
  for (const overrides of [
    { unreachable: false, explicitPaused: false },
    { hasConfig: false },
    { isOnline: false },
    { alreadyShown: true },
    { lastSyncedAt: twoDaysAgo },
    { lastSyncedAt: null },
  ]) {
    expect(
      shouldShowPausedHint({
        hasConfig: true,
        isOnline: true,
        alreadyShown: false,
        explicitPaused: false,
        lastSyncedAt: eightDaysAgo,
        unreachable: true,
        now,
        ...overrides,
      }),
    ).toBe(false)
  }
})

it('CloudPausedDialog 使用原生 dialog 展示直达链接并回调重试与离线继续', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const el = document.createElement('div')
  const root = createRoot(el)
  const onRetrySync = vi.fn()
  const onDismiss = vi.fn()
  await act(() =>
    root.render(
      <CloudPausedDialog isOpen projectUrl={url} onRetrySync={onRetrySync} onDismiss={onDismiss} />,
    ),
  )
  expect(el.querySelector('dialog.cloud-paused-dialog')).not.toBeNull()
  expect(el.textContent).toContain('云端数据库可能已休眠（数据安全无损）')
  const link = el.querySelector<HTMLAnchorElement>(
    'a[href="https://supabase.com/dashboard/project/leaf"]',
  )
  expect(link?.textContent).toContain('前往 Supabase 唤醒 (Restore)')
  expect(link?.getAttribute('target')).toBe('_blank')
  expect(link?.getAttribute('rel')).toContain('noopener')
  const click = (t: string) =>
    act(() =>
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent?.includes(t))!
        .click(),
    )
  await click('已唤醒，重新同步')
  expect(onRetrySync).toHaveBeenCalledTimes(1)
  await click('先继续离线写')
  expect(onDismiss).toHaveBeenCalledTimes(1)
  await act(() => root.unmount())
})

it('登录前探针返回 paused/inactive 时触发 onPausedDetected', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('Project paused', { status: 503 })),
  )
  saveSupabaseConfig(cfg)
  const onPausedDetected = vi.fn()
  const el = document.createElement('div')
  const root = createRoot(el)
  await act(() =>
    root.render(
      <CloudSyncModal
        isOpen
        syncSummary={{
          mode: 'local',
          state: 'local',
          userId: null,
          pendingCount: 0,
          lastSyncedAt: null,
        }}
        accountConflict={null}
        onClose={vi.fn()}
        onConfigChanged={vi.fn()}
        onAuthSuccess={vi.fn()}
        onSyncNow={vi.fn()}
        onSignOut={vi.fn()}
        onResolveAccountConflict={vi.fn()}
        onPausedDetected={onPausedDetected}
      />,
    ),
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600)
  })
  expect(onPausedDetected).toHaveBeenCalledTimes(1)
  await act(() => root.unmount())
})

it('CloudSyncModal 内点击立即双向同步直接展示完成与报错反馈', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  saveSupabaseConfig(cfg)
  const syncNow = vi.fn(async () => {})
  const el = document.createElement('div')
  const root = createRoot(el)
  const render = (state: 'synced' | 'error', errorMessage?: string) =>
    act(() =>
      root.render(
        <CloudSyncModal
          isOpen
          syncSummary={{
            mode: 'cloud',
            state,
            userId: 'user',
            userEmail: 'u@example.com',
            pendingCount: 0,
            lastSyncedAt: null,
            errorMessage,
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

  await render('synced')
  await act(async () => {
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent?.includes('立即双向同步'))!
      .click()
  })
  expect(syncNow).toHaveBeenCalledTimes(1)
  expect(el.textContent).toContain('双向同步已完成')

  await render('error', '网络不可达')
  await act(async () => {
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent?.includes('立即双向同步'))!
      .click()
  })
  expect(el.textContent).toContain('网络不可达')
  await act(() => root.unmount())
})
