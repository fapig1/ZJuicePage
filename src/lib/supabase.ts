import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SupabaseConfig } from '../types/note'

const CONFIG_STORAGE_KEY = 'inkflow_supabase_config'

let cachedClient: SupabaseClient | null = null
let cachedKey = ''

export const SCHEMA_SQL = `-- InkFlow Supabase 数据库与私有图床初始化脚本（可幂等重复执行）
-- 请在 Supabase 控制台 -> SQL Editor 中整段粘贴并点击 Run 执行。

-- 1. 笔记主表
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

-- 兼容旧库无损升级：补充 folder 分组列
alter table public.notes add column if not exists folder text not null default '';

-- 2. 按用户与更新时间倒序索引、分组索引
create index if not exists idx_notes_user_updated
  on public.notes (user_id, updated_at desc);

create index if not exists idx_notes_user_folder
  on public.notes (user_id, folder);

-- 3. 权威服务端版本与时间戳触发器（SECURITY INVOKER，防客户端时钟偏差与越权篡改）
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

-- 4. 授予 authenticated 角色表与函数权限，并启用行级安全（RLS）
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.notes to authenticated;
grant execute on function public.handle_notes_write() to authenticated;

alter table public.notes enable row level security;

drop policy if exists "notes_select_own" on public.notes;
create policy "notes_select_own"
  on public.notes for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "notes_insert_own" on public.notes;
create policy "notes_insert_own"
  on public.notes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "notes_update_own" on public.notes;
create policy "notes_update_own"
  on public.notes for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "notes_delete_own" on public.notes;
create policy "notes_delete_own"
  on public.notes for delete
  to authenticated
  using (auth.uid() = user_id);

-- 5. 开启 Realtime 实时推送（包含完整 DELETE 事件所需的 REPLICA IDENTITY FULL）
alter table public.notes replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.notes;
exception
  when duplicate_object then null;
end $$;

-- 6. 创建私有图片存储桶 note-images（public = false，严禁未认证公开读取）
insert into storage.buckets (id, name, public)
values ('note-images', 'note-images', false)
on conflict (id) do update set public = false;

-- 7. 私有图片 Storage RLS（严格按用户 UID 目录隔离）
drop policy if exists "note_images_select_own" on storage.objects;
create policy "note_images_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'note-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "note_images_insert_own" on storage.objects;
create policy "note_images_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'note-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "note_images_update_own" on storage.objects;
create policy "note_images_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'note-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'note-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "note_images_delete_own" on storage.objects;
create policy "note_images_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'note-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 8. 笔记分享快照表（仅作者可直连读写；他人仅能通过防枚举 RPC get_shared_note 按高熵 token 读取）
create table if not exists public.shared_notes (
  id uuid primary key default gen_random_uuid(),
  share_token text not null unique,
  source_note_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  content text not null default '',
  tags text[] not null default '{}',
  author_label text not null default '',
  shared_image_paths text[] not null default '{}',
  is_active boolean not null default true,
  fork_count bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_shared_notes_owner_source
  on public.shared_notes (owner_id, source_note_id);

-- 9. 分享快照写入触发器（防篡改 owner_id/share_token/created_at/fork_count）
create or replace function public.handle_shared_notes_write()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, auth.uid());
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := now();
    new.fork_count := coalesce(new.fork_count, 0);
  elsif tg_op = 'UPDATE' then
    if new.owner_id <> old.owner_id then
      raise exception 'cannot change owner_id';
    end if;
    if new.share_token <> old.share_token then
      raise exception 'cannot change share_token';
    end if;
    new.created_at := old.created_at;
    if current_setting('inkflow.allow_fork_increment', true) = '1' then
      new.updated_at := old.updated_at;
    else
      new.updated_at := now();
      new.fork_count := old.fork_count;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_shared_notes_handle_write on public.shared_notes;
create trigger trg_shared_notes_handle_write
  before insert or update on public.shared_notes
  for each row
  execute function public.handle_shared_notes_write();

-- 10. 分享表严格权限与作者专属 RLS（严禁 anon 直接 SELECT 表）
revoke select, insert, update, delete on table public.shared_notes from anon;
grant select, insert, update, delete on table public.shared_notes to authenticated;
grant execute on function public.handle_shared_notes_write() to authenticated;

alter table public.shared_notes enable row level security;

drop policy if exists "shared_notes_select_own" on public.shared_notes;
create policy "shared_notes_select_own"
  on public.shared_notes for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "shared_notes_insert_own" on public.shared_notes;
create policy "shared_notes_insert_own"
  on public.shared_notes for insert
  to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists "shared_notes_update_own" on public.shared_notes;
create policy "shared_notes_update_own"
  on public.shared_notes for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "shared_notes_delete_own" on public.shared_notes;
create policy "shared_notes_delete_own"
  on public.shared_notes for delete
  to authenticated
  using (auth.uid() = owner_id);

-- 11. 防枚举公开读取 RPC（永不暴露 owner_id / source_note_id）
create or replace function public.get_shared_note(p_token text)
returns table (
  share_token text,
  title text,
  content text,
  tags text[],
  author_label text,
  fork_count bigint,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text := trim(coalesce(p_token, ''));
begin
  if p_token is null or length(v_token) < 16 then
    return;
  end if;

  return query
    select
      s.share_token,
      s.title,
      s.content,
      s.tags,
      s.author_label,
      s.fork_count,
      s.created_at,
      s.updated_at
    from public.shared_notes s
    where s.share_token = v_token
      and s.is_active = true
    limit 1;
end;
$$;

grant execute on function public.get_shared_note(text) to anon, authenticated;

-- 12. 移植计数自增 RPC（通过事务级 GUC 标记保留 updated_at）
create or replace function public.increment_shared_note_fork(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text := trim(coalesce(p_token, ''));
begin
  if p_token is null or length(v_token) < 16 then
    return;
  end if;

  perform set_config('inkflow.allow_fork_increment', '1', true);

  update public.shared_notes
  set fork_count = fork_count + 1
  where share_token = v_token
    and is_active = true;
end;
$$;

grant execute on function public.increment_shared_note_fork(text) to anon, authenticated;

-- 13. 分享快照专用公开读取图床桶 shared-images（私有 note-images 桶保持不变）
-- 对象路径采用不可猜测的 {owner_id}/{share_token}/{idx}-{imgId}.{ext}；
-- storage.objects 仍仅授权作者本人在自己 UID 目录下读写/列举/删除。
insert into storage.buckets (id, name, public)
values ('shared-images', 'shared-images', true)
on conflict (id) do update set public = true;

drop policy if exists "shared_images_select_own" on storage.objects;
create policy "shared_images_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'shared-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "shared_images_insert_own" on storage.objects;
create policy "shared_images_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'shared-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "shared_images_update_own" on storage.objects;
create policy "shared_images_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'shared-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'shared-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "shared_images_delete_own" on storage.objects;
create policy "shared_images_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'shared-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );`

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
