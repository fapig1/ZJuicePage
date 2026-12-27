/// <reference lib="dom" />
export function normalizeUserSupabaseUrlInput(raw: string) {
  const value = raw.trim()
  const dashboard =
    /^https:\/\/supabase\.com\/dashboard\/project\/([a-z0-9]{1,63})(?:\/[^@\s\\]*)?$/.exec(value)
  if (dashboard) return 'https://' + dashboard[1] + '.supabase.co'
  return value.replace(/^(https:\/\/[a-z0-9]{1,63}\.supabase\.co)\/rest\/v1\/?$/, '$1')
}

export function validateSupabaseUrl(input: string) {
  const raw = input.trim()
  try {
    const u = new URL(raw)
    if (
      !/^https:\/\/[^/?#\s]+\/?$/i.test(raw) ||
      u.username ||
      u.password ||
      raw.includes('@') ||
      u.pathname !== '/' ||
      u.search ||
      u.hash ||
      raw.includes('\\')
    )
      throw Error()
    const ref = /^([a-z0-9]{1,63})\.supabase\.co$/.exec(u.hostname)?.[1]
    if (ref && u.port) throw Error()
    if (!ref && /(^|\.)supabase\.co/i.test(u.hostname)) throw Error()
    return { url: u.origin, ref, error: '' }
  } catch {
    return {
      url: '',
      ref: undefined,
      error: '请填写 HTTPS 项目根地址，不能包含账号、密码或伪造的 Supabase 后缀',
    }
  }
}

export function validateSupabasePublicKey(input: string, ref?: string) {
  const k = input.trim()
  if (/^sb_publishable_[\w-]+$/.test(k)) return ''
  if (k.startsWith('sb_secret_')) return '请勿使用 sb_secret 私密密钥，请改用 Publishable Key'
  if (k.startsWith('sbp_')) return '不能使用管理令牌，请复制项目公开密钥'
  if (/^postgres(ql)?:\/\//i.test(k)) return '不能使用数据库连接串，请复制项目公开密钥'
  try {
    const [head, body] = k.split('.')
    const decode = (s: string) => JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/')))
    const payload = decode(body)
    if (payload.role === 'service_role') return '禁止使用 service_role 管理密钥，请改用 anon'
    if (
      /^[\w-]+\.[\w-]+\.[\w-]+$/.test(k) &&
      decode(head).alg === 'HS256' &&
      payload.role === 'anon'
    ) {
      if (ref && payload.ref && payload.ref !== ref)
        return '项目 ref 不一致，请从同一个项目复制 URL 和密钥'
      return ''
    }
  } catch {
    /* malformed JWT */
  }
  return '仅接受 sb_publishable_ 公开密钥或旧版 anon JWT'
}
export function publicConfig(input: string, key: string) {
  const { url, ref, error } = validateSupabaseUrl(input)
  if (error || validateSupabasePublicKey(key, ref)) return null
  return { url, anonKey: key.trim() }
}
export function resolveSupabaseEnv(env: Record<string, string | undefined>) {
  const read = (name: string) => env[name]?.trim() || ''
  let url = read('VITE_SUPABASE_URL')
  let anonKey = read('VITE_SUPABASE_ANON_KEY')
  if (url || anonKey) {
    if (!url || !anonKey)
      throw Error('VITE_SUPABASE_URL 和 VITE_SUPABASE_ANON_KEY 必须同时填写或同时移除')
  } else {
    const primary = read('SUPABASE_URL')
    const secondary = read('NEXT_PUBLIC_SUPABASE_URL')
    if (
      primary &&
      secondary &&
      validateSupabaseUrl(primary).url !== validateSupabaseUrl(secondary).url
    )
      throw Error('SUPABASE_URL 与 NEXT_PUBLIC_SUPABASE_URL 必须指向同一个项目')
    url = primary || secondary
    anonKey =
      read('SUPABASE_PUBLISHABLE_KEY') ||
      read('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') ||
      read('SUPABASE_ANON_KEY')
    if (!url && !anonKey) return null
    if (!url || !anonKey)
      throw Error('请成对配置 Supabase 项目地址和公开密钥，或同时移除以使用本地模式')
  }
  const result = validateSupabaseUrl(url)
  const error = result.error || validateSupabasePublicKey(anonKey, result.ref)
  if (error) throw Error(error)
  return { url: result.url, anonKey }
}
const invitePrefix = 'foliotip-cloud:v1:'
export function encodeCloudInvite(config: { url: string; anonKey: string }) {
  const safe = publicConfig(config.url, config.anonKey)
  if (!safe) throw Error('只能分享有效的公开项目地址和公开密钥')
  const bytes = new TextEncoder().encode(JSON.stringify({ u: safe.url, k: safe.anonKey }))
  return (
    invitePrefix +
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  )
}
export function decodeCloudInvite(input: string): {
  url: string
  anonKey: string
  ref?: string
  error: string
} {
  const fail = (error: string) => ({ url: '', anonKey: '', error })
  const raw = input
    .trim()
    .replace(/^["'“‘]|["'”’]$/g, '')
    .trim()
    .replace(/[\r\n]/g, '')
  if (!raw.startsWith(invitePrefix)) return fail('请粘贴以 foliotip-cloud:v1: 开头的完整邀请码')
  try {
    const payload = raw.slice(invitePrefix.length)
    if (!/^[\w-]+$/.test(payload)) throw Error()
    const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    if (btoa(binary).replace(/=+$/, '') !== payload.replace(/-/g, '+').replace(/_/g, '/'))
      throw Error()
    const { u, k } = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(binary, (c) => c.charCodeAt(0)),
      ),
    )
    if (typeof u !== 'string' || typeof k !== 'string') throw Error()
    const parsed = validateSupabaseUrl(u)
    const error = parsed.error || validateSupabasePublicKey(k, parsed.ref)
    return error ? fail(error) : { ...parsed, anonKey: k.trim() }
  } catch {
    return fail('邀请码格式损坏或被截断，请让朋友重新复制完整内容')
  }
}
