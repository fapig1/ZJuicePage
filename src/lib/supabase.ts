import { boundedFetch } from './syncResilience'
import schemaSql from '../../supabase/schema.sql?raw'
import { publicConfig, validateSupabaseUrl, validateSupabasePublicKey } from './supabaseEnv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SupabaseConfig } from '../types/note'

const CONFIG_STORAGE_KEY = 'inkflow_supabase_config'

let cachedClient: SupabaseClient | null = null
let cachedKey = ''

export { validateSupabaseUrl, validateSupabasePublicKey }
export const SCHEMA_SQL = schemaSql
function envConfig() {
  return publicConfig(
    import.meta.env.VITE_SUPABASE_URL || '',
    import.meta.env.VITE_SUPABASE_ANON_KEY || '',
  )
}
export function hasEnvSupabaseConfig() {
  return !!envConfig()
}
export function isValidSupabaseUrl(url: string) {
  return !validateSupabaseUrl(url).error
}
export function normalizeSupabaseUrl(url: string) {
  return validateSupabaseUrl(url).url
}
export function getSupabaseConfig(): SupabaseConfig | null {
  const cfg = envConfig()
  if (cfg) return cfg
  try {
    const { url, anonKey } = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) || '{}')
    return publicConfig(url, anonKey)
  } catch {
    return null
  }
}
export function saveSupabaseConfig(config: SupabaseConfig) {
  const { url, ref, error } = validateSupabaseUrl(config.url)
  const issue = error || validateSupabasePublicKey(config.anonKey, ref)
  if (issue) throw Error(issue)
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify({ url, anonKey: config.anonKey.trim() }))
}
export function clearSupabaseConfig(): void {
  localStorage.removeItem(CONFIG_STORAGE_KEY)
}

export async function resetSupabaseClient(): Promise<void> {
  if (cachedClient) {
    try {
      await cachedClient.removeAllChannels()
    } catch {
      // Ignore cleanup errors
    }
  }
  cachedClient = null
  cachedKey = ''
}

export function getSupabaseClient(): SupabaseClient | null {
  const config = getSupabaseConfig()
  if (!config) return null

  const key = `${config.url}::${config.anonKey}`
  if (cachedClient && cachedKey === key) {
    return cachedClient
  }

  cachedClient = createClient(config.url, config.anonKey, {
    global: { fetch: boundedFetch },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  })
  cachedKey = key
  return cachedClient
}

export function translateAuthError(message: string): string {
  const lower = message.toLowerCase()
  if (lower.includes('invalid login credentials')) {
    return '邮箱或密码不正确'
  }
  if (lower.includes('email not confirmed')) {
    return '邮箱尚未完成验证，请先查看收件箱确认链接（或在 Supabase 关闭 Confirm email）'
  }
  if (lower.includes('user already registered')) {
    return '该邮箱已注册，请直接切换到登录标签页'
  }
  if (lower.includes('password should be at least')) {
    return '密码长度至少需要 6 位'
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return '操作过于频繁，请稍等一分钟后再试'
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return '网络连接失败，请检查网络或 Supabase Project URL 是否正确'
  }
  return message
}
