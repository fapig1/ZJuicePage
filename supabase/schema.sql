-- InkFlow Supabase 数据库与私有图床初始化脚本（可幂等重复执行）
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
