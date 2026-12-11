import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SupabaseConfig } from '../types/note'

const CONFIG_STORAGE_KEY = 'inkflow_supabase_config'

let cachedClient: SupabaseClient | null = null
let cachedKey = ''

export const SCHEMA_SQL = `-- InkFlow Supabase 数据库与私有图床初始化脚本（可幂等重复执行）
create table if not exists public.notes (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  content text not null default '',
  folder text not null default '',
  tags text[] not null default '{}',
  is_pinned boolean not null default false,
  is_deleted boolean not null default false,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notes add column if not exists folder text not null default '';

create index if not exists idx_notes_user_updated
  on public.notes (user_id, updated_at desc);

create index if not exists idx_notes_user_folder
  on public.notes (user_id, folder);

create or replace function public.handle_notes_write()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.user_id := coalesce(new.user_id, auth.uid());
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := now();
    new.version := 1;
  elsif tg_op = 'UPDATE' then
    if new.user_id <> old.user_id then
      raise exception 'cannot change user_id';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notes_handle_write on public.notes;
create trigger trg_notes_handle_write
  before insert or update on public.notes
  for each row
  execute function public.handle_notes_write();

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.notes to authenticated;
grant execute on function public.handle_notes_write() to authenticated;

alter table public.notes enable row level security;

drop policy if exists "notes_select_own" on public.notes;
create policy "notes_select_own" on public.notes for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "notes_insert_own" on public.notes;
create policy "notes_insert_own" on public.notes for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "notes_update_own" on public.notes;
create policy "notes_update_own" on public.notes for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "notes_delete_own" on public.notes;
create policy "notes_delete_own" on public.notes for delete to authenticated
  using (auth.uid() = user_id);

alter table public.notes replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.notes;
exception
  when duplicate_object then null;
end $$;

insert into storage.buckets (id, name, public)
values ('note-images', 'note-images', false)
on conflict (id) do update set public = false;

drop policy if exists "note_images_select_own" on storage.objects;
create policy "note_images_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "note_images_insert_own" on storage.objects;
create policy "note_images_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "note_images_update_own" on storage.objects;
create policy "note_images_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "note_images_delete_own" on storage.objects;
create policy "note_images_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);`

export function hasEnvSupabaseConfig(): boolean {
  const url = (import.meta.env.VITE_SUPABASE_URL || '').trim()
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim()
  return Boolean(url && key)
}

export function isValidSupabaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function normalizeSupabaseUrl(url: string): string {
  const parsed = new URL(url.trim())
  if (parsed.protocol !== 'https:') {
    throw new Error('Supabase URL 必须是以 https:// 开头的有效地址')
  }
  return parsed.origin
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim()
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim()
  if (envUrl && envKey && isValidSupabaseUrl(envUrl)) {
    return { url: normalizeSupabaseUrl(envUrl), anonKey: envKey }
  }

  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SupabaseConfig>
    const url = (parsed.url || '').trim()
    const anonKey = (parsed.anonKey || '').trim()
    if (!url || !anonKey || !isValidSupabaseUrl(url)) return null
    return { url: normalizeSupabaseUrl(url), anonKey }
  } catch {
    return null
  }
}

export function saveSupabaseConfig(config: SupabaseConfig): void {
  if (!isValidSupabaseUrl(config.url)) {
    throw new Error('Supabase URL 必须是以 https:// 开头的有效地址')
  }
  const url = normalizeSupabaseUrl(config.url)
  const anonKey = config.anonKey.trim()
  if (!anonKey) {
    throw new Error('请填写 Supabase Anon Public Key')
  }
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify({ url, anonKey }))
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
