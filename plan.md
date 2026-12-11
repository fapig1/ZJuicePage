# InkFlow — 极简云端写作笔记实现计划（v5 终审加固版）

## 1. 项目概述与目标

- **项目名称**：InkFlow（极简云端写作笔记）
- **项目路径**：`D:\Code\inkflow`
- **核心定位**：打造一款类 Bear / Typora 极简沉浸式 Markdown 写作应用，兼顾排版美感、真·断网离线可用（IndexedDB + PWA + 私有图片离线持久化缓存 + 过期 JWT 离线可读可写）、并发安全的跨设备实时云同步，以及多格式一键导出。
- **MVP 核心能力**：
  1. 完整 GFM Markdown 渲染与实时分屏写作体验
  2. 离线优先缓存（IndexedDB + 同步多笔记崩溃恢复缓冲 + PWA Service Worker 断网冷启动）
  3. 基于 Supabase 的跨设备乐观并发控制（`version` CAS + `localRevision` 推送防覆盖）实时同步、多账号严格隔离与私有图床
  4. 幂等且本地优先的粘贴/拖拽图片压缩与后台上传（无悬空占位符、无双传竞态、严格 MIME 白名单、图片上传失败保护不推残链）
  5. 一键导出 Markdown (`.md`)、独立网页 (`.html`)、印刷级 PDF（离线缺失图优雅降级、打印等待超时保护）

---

## 2. 技术栈选型

| 模块 | 选型 | 说明 |
| :--- | :--- | :--- |
| 前端框架 | Vite + React 19 + TypeScript | 构建快、类型安全、零服务端运维负担 |
| 样式方案 | Tailwind CSS v4 + 自定义 `prose.css` | 统一设计系统变量，手调阅读级排版间距与行高 |
| 图标库 | `lucide-react` | 轻量线性图标，贴合极简写作风格 |
| Markdown 与安全 | `marked` + `DOMPurify` | 支持 GFM；`DOMPurify` 钩子（`uponSanitizeElement` 严格限制 `<input>` 仅允许 `type="checkbox"`、`afterSanitizeAttributes` 为外链附加 `target="_blank" rel="noopener noreferrer"`）**仅在模块加载时注册一次，禁止在每次 `renderMarkdown()` 中重复注册**；URI 白名单仅放行 `https:`、`http:`、`mailto:`、`tel:`、`blob:` 与 `data:image/(png\|jpeg\|jpg\|gif\|webp\|avif);base64,`（**明确拦截 `data:image/svg+xml` 与 `javascript:`/`data:text/html`**）；页面头部设置 `<meta name="referrer" content="no-referrer">` |
| 离线与 PWA | `idb` + `vite-plugin-pwa` | `idb` 封装 IndexedDB（`notes`、`local_images`、`image_cache`、`pending_hard_deletes`、`meta`）；`vite-plugin-pwa`（`registerType: 'autoUpdate'`，内置 `public/icon.svg` 与 `manifest.json`）预缓存静态资源 `**/*.{js,css,html,ico,png,svg,woff2}`，**严禁缓存 Supabase API / Auth / Storage 请求，且不拦截外部 API 路径** |
| 云同步与私有图床 | `@supabase/supabase-js` | 免费层提供邮箱 Auth、PostgreSQL 数据库（含行级锁版本触发器）、Realtime 实时推送与 **私有 Storage 图片桶** |
| 单元测试与配置 | `vitest` + `jsdom` | 在 `vite.config.ts` 使用 `import { defineConfig } from 'vitest/config'`（或独立 `vitest.config.ts`）确保 `tsc -b` 零类型报错；配置 DOM 测试环境完整验证 XSS 清洗、钩子幂等、标题转义、待办切换、CAS 并发与推送竞态保护、图片上传失败阻断与墓碑清理 |

---

## 3. 界面与写作体验设计（Bear / Typora 极简风）

### 3.1 整体布局
- **左侧边栏**（桌面端可推拉折叠，移动端为滑出抽屉）：
  - 顶部：`InkFlow` 品牌标识、`+ 新建笔记` 按钮、折叠开关
  - 搜索与筛选：实时关键字搜索框、`全部 / 置顶 / 回收站` 分类切换、自动提取正文 `#标签` 生成的标签筛选条
  - 笔记卡片列表：展示标题（空标题显示 `无标题笔记`）、两行纯净摘要、相对时间（如 `刚刚` / `5 分钟前`）、置顶图标与未同步状态微点
  - 底部：主题切换、字体切换、云同步状态入口（显示 `本地模式` / `已同步` / `同步中` / `离线 · N条待同步` / `登录已过期，请重登`）
- **主写作区**：
  - 顶部极简工具栏：视图模式分段切换（`编辑` / `分屏` / `预览`）、置顶、专注模式、导出菜单（`.md` / `.html` / `PDF`）、立即同步、移入回收站（查看回收站笔记时展示恢复与彻底删除横幅）
  - 写作画布：居中阅读列宽、无边框大号标题输入框、标签展示条、格式化小工具栏（H1/H2/加粗/斜体/引用/代码块/任务列表/链接/插入图片）
- **底部状态栏**：实时字符数、中英文字数统计、预计阅读时长、保存/同步状态、在线/离线状态标识。

### 3.2 主题与排版
- **3 套护眼主题**（通过 `data-theme` 切换 CSS 变量）：
  - **纸白（Light）**：画布 `#FAF9F6`、侧栏 `#F3F1EC`、墨色 `#262522`、强调色 `#C4503B`
  - **暖羊皮纸（Sepia）**：画布 `#F4ECD8`、侧栏 `#ECE2C8`、墨色 `#3B3124`、强调色 `#A8572A`
  - **深夜墨黑（Dark）**：画布 `#18181B`、侧栏 `#121215`、墨色 `#E4E2DD`、强调色 `#E06D53`
- **字体切换**：支持 **无衬线（Sans）** 与 **衬线阅读体（Serif）** 一键切换。

### 3.3 写作交互细节
- **快捷键与撤销栈保留**：
  - 工具栏与快捷键插入格式时优先通过保留原生编辑历史的文本插入策略（`execCommand('insertText')` 并提供安全回退），**不破坏浏览器原生 `Ctrl+Z` 撤销栈**。
  - `Tab` 插入 2 空格缩进；`Enter` 自动续写 `- ` / `* ` / `- [ ] ` / `1. ` 列表（空列表项回车自动退出列表）
  - `Ctrl/Cmd + B` 加粗、`Ctrl/Cmd + I` 斜体、`Ctrl/Cmd + K` 插入链接
  - `Ctrl/Cmd + \` 开关侧栏、`Ctrl/Cmd + E` 切换视图、`Ctrl/Cmd + Shift + F` 专注模式、`Ctrl/Cmd + S` 强制保存并同步
- **长文流畅度与双向联动**：
  - 预览渲染使用 `useDeferredValue`（配合轻量防抖 ~120ms），万字长文高速打字不卡顿。
  - 分屏模式下编辑区与预览区同步滚动；预览区直接点击 GFM 任务清单复选框时，通过支持 `` ``` `` / `~~~` 代码围栏、`> ` 引用前缀及 `-`/`*`/`+`/`1.` 列表标记的 GFM 扫描器（`toggleCheckboxAtIndex`）精确反向修改原文对应行。
- **移动端适配**：屏幕宽度 `< 768px` 时自动避开窄屏分屏拥挤，默认切换为单栏编辑或预览模式。
- **友好鉴权提示**：`CloudSyncModal` 内提供清晰的中文 Auth 错误翻译及“Supabase 邮箱验证开关”配置提示。

---

## 4. 数据模型与离线优先存储（IndexedDB）

### 4.1 IndexedDB 结构（数据库 `inkflow-db`，v1）
1. `notes`（主键 `id`，索引 `by-updated` 基于 `updatedAt`）：
   - `id`: string (UUID)
   - `title`: string
   - `content`: string
   - `tags`: string[]（从正文自动解析的 `#标签`）
   - `isPinned`: boolean
   - `isDeleted`: boolean（软删除标记，用于跨端回收站同步）
   - `createdAt`: string (ISO 8601)
   - `updatedAt`: string (ISO 8601，客户端编辑时间，用于列表排序展示)
   - `localRevision`: number（本地单调递增修订号，每次本地编辑自增 1，用于防止后台推送成功回写时将正在继续输入的新内容误标为 `synced`）
   - `serverVersion`: number | null（上次成功同步时服务端返回的权威递增版本号，新本地笔记为 `null`）
   - `serverUpdatedAt`: string | null（上次成功同步时服务端返回的权威 `updated_at`）
   - `ownerId`: string | null（所属账号 UID，`null` 表示纯本地匿名笔记，用于多账号数据隔离）
   - `isSeed?`: boolean（标识默认引导笔记；用户一旦编辑该笔记立即置为 `false`）
   - `syncStatus`: `'synced' | 'pending' | 'error'`
   - `lastSyncedAt`: string | null
2. `local_images`（主键 `id`，离线优先图片原始暂存区）：
   - `id`: string
   - `blob`: Blob
   - `mimeType`: string
   - `fileName`: string
   - `createdAt`: string
   - `uploadedPath?`: string（若已上传则记录目标路径 `{userId}/{id}.{ext}`，实现幂等复用）
3. `image_cache`（主键 `path`，已上传/已下载的私有图片持久化离线缓存，带 LRU 淘汰上限约 150 MB）：
   - `path`: string（如 `{userId}/{id}.{ext}`）
   - `blob`: Blob
   - `mimeType`: string
   - `cachedAt`: string (ISO 8601)
   - `sizeBytes`: number
4. `pending_hard_deletes`（主键 `id`，离线彻底删除墓碑队列）：
   - `id`: string
   - `ownerId`: string
   - `deletedAt`: string (ISO 8601)
   - `candidateImagePaths`: string[]（该被删笔记内引用的 `sb-img://` 路径清单，待同步合并全部存活笔记后再安全清理孤儿图片）
5. `meta`（主键 `key`）：记录 `seeded`、`lastOwnerId`、上次全局同步时间等元数据。

### 4.2 开箱即用、离线冷启动、多笔记防丢稿与多账号换号隔离机制
- **离线冷启动与过期 JWT 容错**：
  - 启动加载本地笔记**绝不依赖网络鉴权接口 `supabase.auth.getUser()`**，而是读取本地 `supabase.auth.getSession()` 与 `meta.lastOwnerId`；即便离线时 JWT 已过期，用户依然可以立即阅读并编辑已缓存的所有笔记，并标记为 `pending` 待联网重新登录后自动同步。
  - **严禁因瞬时网络失败或 Token 刷新错误（如 `AuthRetryableFetchError`）清空本地 `notes` 或 `image_cache`**；仅在用户主动退出或确认切换账号后清理旧账号缓存。
- **登录后账号切换防护（防离线过期后换号串数据/丢稿）**：
  - 登录成功时立即核对 `meta.lastOwnerId`：
    - 若 `lastOwnerId !== null && lastOwnerId !== newUser.id`：
      - 检查本地是否还存有属于旧 `lastOwnerId` 的未同步 `pending` 笔记或 `pending_hard_deletes`：若有，**立即阻断自动同步与自动清空**，弹窗让用户选择「先登回原账号同步，或确认放弃旧账号本地缓存后再切换」；
      - 若无未同步改动，则在拉取 `newUser` 数据前自动清空旧账号的 `notes`、`pending_hard_deletes` 与 `image_cache`。
  - 严格限定**仅将匿名本地笔记（`ownerId === null && !isSeed`）归并至当前登录账号**（`ownerId = newUser.id`, `syncStatus = 'pending'`），并提示 `已将本地 N 篇笔记合并至当前账号并同步`，绝不归并任何其他 `ownerId` 的笔记。
- **开箱即用与防重复**：首次打开且本地为空时注入 2 篇中文引导笔记（`isSeed: true`）；一旦编辑即清除 `isSeed`。登录已有云端笔记的账号时，自动丢弃未修改过的 `isSeed: true` 笔记。
- **多笔记同步崩溃恢复缓冲**：
  - 每次按键防抖（250ms）异步写入 IndexedDB，并在**切换 `activeNoteId` 前立即强制刷盘**；
  - 在 `pagehide` / `beforeunload` 事件中，将所有未落盘脏草稿按 `Record<string, Note>` 映射表同步写入 `localStorage` 紧急恢复缓冲区（`inkflow_recovery_drafts`，外层 `try/catch` 防配额异常）；IndexedDB 提交成功后删除对应 `noteId` 条目，下次启动优先合并恢复再清理。
- **同浏览器多标签页并发锁与脏输入保护**：
  - 广播通道 `BroadcastChannel('inkflow-sync')` 需做 `typeof BroadcastChannel !== 'undefined'` 环境守卫；收到其他标签页的 `note-saved` 通知时，**若当前标签页对应笔记正处于未刷盘编辑状态（`dirtyNotesRef.has(noteId)`），暂不覆盖当前正在敲字的编辑器缓冲区**，待失去焦点或刷盘后再协调；非脏笔记则即时从 IndexedDB 刷新。
  - 云端同步在 `SyncCoordinator` 内通过 `navigator.locks.request('inkflow-cloud-sync', ...)`（不支持时降级为单标签页锁）实现跨标签页互斥。
- **退出登录清理**：退出登录前若存在未同步笔记或 `pending_hard_deletes` 先弹窗提醒；确认退出后清理云端 `ownerId` 对应的 `notes`、`pending_hard_deletes` 与 `image_cache`，清除 `meta.lastOwnerId`，并退订全部 Realtime 通道与 Auth 监听器。

---

## 5. Supabase 跨设备云同步与私有图床架构

### 5.1 双模式连接与客户端生命周期管理
1. **环境变量（推荐正式部署使用）**：`.env.local` 或 Vercel / Cloudflare Pages 中配置 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_ANON_KEY`。
2. **应用内弹窗动态配置**：内置「云同步设置」弹窗支持填写 URL 与 Anon Key（存入 `localStorage`），并内置「5 分钟免费配置指南」及**一键复制建表 SQL** 按钮。
3. **客户端安全切换**：在动态切换或清除 Supabase 配置前，先显式退订所有已绑定的 Realtime 通道与 Auth 状态监听器，再重置 `SupabaseClient` 实例。

### 5.2 数据库与私有存储策略（`supabase/schema.sql`，可幂等重复执行）
- **`public.notes` 表**：
  - 字段：`id uuid primary key`、`user_id uuid references auth.users(id) on delete cascade`、`title text`、`content text`、`tags text[]`、`is_pinned boolean`、`is_deleted boolean`、`version bigint not null default 1`、`created_at timestamptz`、`updated_at timestamptz`
  - 索引：`idx_notes_user_updated (user_id, updated_at desc)`
  - **加固版权威版本与时间戳触发器**（显式声明 `SECURITY INVOKER` 与 `set search_path = public`）：
    - `INSERT`：锁定 `new.user_id = coalesce(new.user_id, auth.uid())`、`new.created_at = coalesce(new.created_at, now())`、`new.updated_at = now()`、`new.version = 1`；
    - `UPDATE`：禁止篡改 `user_id`（`if new.user_id <> old.user_id then raise exception 'cannot change user_id'; end if;`）、锁定 `new.created_at = old.created_at`、强制 `new.updated_at = now()` 与 `new.version = old.version + 1`。
  - **Realtime 完整删除事件支持**：执行 `alter table public.notes replica identity full;` 并加入 `supabase_realtime` publication。
- **行级安全（RLS）**：启用 RLS，显式为 `SELECT`、`INSERT (WITH CHECK (auth.uid() = user_id))`、`UPDATE (USING + WITH CHECK (auth.uid() = user_id))`、`DELETE` 配置严格策略。
- **私有图床 Storage Bucket (`note-images`, `public = false`)**：
  - 设为**私有 Bucket**，配置 `storage.objects` RLS 严格限制 `SELECT`、`INSERT`、`UPDATE`、`DELETE` 均须满足 `bucket_id = 'note-images'` 且 `(storage.foldername(name))[1] = auth.uid()::text`。
  - 正文仅存稳定协议路径 `![alt](sb-img://{userId}/{uuid}.{ext})`，预览读取本地 `image_cache`（缺失时鉴权 `download(path)` 补入缓存并带 150 MB LRU 淘汰），实现 **100% 离线查看私有图片**。

### 5.3 串行同步协调器、分页全量对账、CAS 乐观锁与图片推送防护
1. **单飞跨标签串行协调器（`SyncCoordinator`）**：
   - 结合应用内单飞队列与 `navigator.locks.request('inkflow-cloud-sync', ...)`，确保防抖推送、回前台拉取、恢复联网、手动同步、Realtime 事件与应用离线彻底删除严格串行执行。
2. **离线彻底删除队列冲刷 + 合并后安全清理孤儿图片**：
   - 彻底删除云端笔记时，删除本地 `notes` 并把 `{ id, ownerId, deletedAt, candidateImagePaths }` 写入 `pending_hard_deletes`。
   - 同步开始时（**拉取远端之前**），先批量向 Supabase 提交 `pending_hard_deletes` 的 `DELETE` 请求并清空已删除记录（暂存 `candidateImagePaths` 到本轮合并后）。
   - **孤儿图片清理必须延后到本轮分页拉取 + `mergeNotes` 完成之后执行**：遍历全部存活本地与远端笔记（含冲突副本），仅对完全没有任何存活笔记引用的 `candidateImagePaths` 调用 Storage `remove()`。
3. **幂等图片补传与失败阻断保护 + `localRevision` 防覆盖**：
   - 仅解析真实 Markdown 图片语法 `![...](local-img://{id})` / `![...](sb-img://{path})`（不误伤正文/代码块里的字面文本）。
   - 迁移 `local-img://{id}` 前先检查 `local_images[id].uploadedPath` 及内存去重表 `inFlightImageUploads: Map<string, Promise<string>>`，并以确定性路径 `{userId}/{id}.{ext}`（`upsert: true`）上传，确保后台即时上传与同步任务**永不重复上传或产生孤儿文件**。
   - **上传失败保护**：若某篇笔记内仍含 `local-img://{id}` 且在 `local_images` 中存在 Blob 但本次上传失败，**跳过该篇笔记的云端推送**（保留 `syncStatus: 'pending'` 并给出轻量提示），继续同步其他正常笔记，**严禁把失效的 `local-img://` 链推上云端或误标为 `synced`**；若 `local-img://{id}` 在 `local_images` 中并无记录（如用户手打文本），则直接跳过迁移避免死锁。
   - **CAS 乐观并发推送 + `localRevision` 防覆盖**：
     - 新笔记（`serverVersion === null`）使用 `.insert(...).select('id, version, updated_at')`（主键冲突 `23505` 转全量对账）；
     - 已有笔记（`serverVersion !== null`）使用条件更新 `.update(...).eq('id', id).eq('user_id', userId).eq('version', local.serverVersion).select('id, version, updated_at')`（0 行返回即刻转全量对账）。
     - 推送成功后**绝不拿推送前的旧快照覆盖实时正文**；重新读取最新 `liveNote`，推进 `serverVersion = V_new` 与 `serverUpdatedAt = T_new`，仅当 `liveNote.localRevision === pushedSnapshot.localRevision` 时标为 `synced`，否则保持 `pending` 并调度下一轮推送。
4. **分页全量对账合并（修复 PostgREST 1,000 行截断风险）**：
   - `fetchAllRemoteNotes` 按 `.order('id', { ascending: true }).range(offset, offset + 999)` 循环分页拉取，直至某页返回 `< 1000` 行；
   - **只有当完整分页拉取零报错全部完成时，才允许执行本地墓碑删除裁剪**。
   - **`mergeNotes` 合并规则**：
     - 云端新增 → 保存本地并标为 `synced`；
     - 本地为 `synced` 且 `remote.version !== local.serverVersion` → 更新为云端版本；
     - 本地为 `pending` 且云端版本变化（`remote.version !== local.serverVersion`）：
       - 若正文与标题完全相同（仅 `isPinned`/`isDeleted` 元数据并发修改）→ 推进 `serverVersion = remote.version`、`serverUpdatedAt = remote.updated_at`，按最新 `updatedAt` 合并元数据（与远端一致则 `synced`，否则保持 `pending`）；
       - 若正文或标题存在实质差异 → 保留云端新版并**自动生成「`{原标题} (冲突副本)`」**（`serverVersion: null`、`syncStatus: 'pending'`）。
     - 墓碑防复活：完整分页拉取中已消失的笔记，若本地 `serverVersion !== null` 且为 `synced` 则同步移除；若为 `pending` 则重置 `serverVersion = null` 保留为待推送笔记。
5. **全场景自动唤醒同步（含移动端与休眠断连）**：
   - 订阅 Supabase Realtime `postgres_changes`（经 `SyncCoordinator` 串行校验 `payload.new.version <= local.serverVersion` 忽略自我回声）；
   - 同时监听 `online`、`window.focus`、**`document.visibilitychange`（切回 `visible` 时，关键兼容手机浏览器后台唤醒）**，以及 **Realtime 通道断线重连后的 `SUBSCRIBED` 状态切换**，自动触发全量对账，不漏任何离线或休眠期间的跨端变更。

---

## 6. 粘贴 / 拖拽图片自动上传与离线兜底（无悬空占位符）

1. **多入口与安全校验**：支持 `Ctrl/Cmd + V` 粘贴截图、拖拽文件及工具栏选图；严格校验 MIME 白名单（仅 `image/png`、`image/jpeg`、`image/webp`、`image/gif`、`image/avif`，**明确拒绝 `image/svg+xml`**）与体积上限（原图 <= 10 MB，压缩后 <= 5 MB）。
2. **客户端压缩**：宽度 > 1920px 的图片通过 Canvas 等比缩放并以 `0.85` 质量压缩；小图或不支持格式保留原文件。
3. **本地优先、幂等不悬空的两阶段流水线**：
   - **阶段 A（同步本地落盘，~5ms）**：压缩后的 Blob 第一时间写入 IndexedDB `local_images`，立即插入 `![图片](local-img://{id})`（0ms 预览，永不悬空）。
   - **阶段 B（幂等后台上传与无缝清理）**：若在线且已登录，经共享去重上传函数（`inFlightImageUploads` + 确定性路径 `{userId}/{id}.{ext}`，`upsert: true`）直传私有 `note-images` 桶；成功后写入 `image_cache[path]`，原子替换 Markdown 语法中的 `local-img://{id}` → `sb-img://{path}`（同步校正光标偏移），并检查无其他笔记引用后删除冗余的 `local_images[id]`。

---

## 7. 一键导出（Markdown / HTML / PDF）

1. **导出 Markdown (`.md`)**：
   - 若正文首行未包含 `# 标题`，自动在顶部补全 `# {title}`。
   - 解析 Markdown 语法内的 `local-img://{id}` 与 `sb-img://{path}`，转为 **Markdown 文末引用式 Base64 链接**（正文保留 `![图片][img-1]`，文末统一追加 `[img-1]: data:image/...`）。若某张未缓存云端图因离线无法拉取，保留可读提示占位并弹出 Toast 告知数量，不阻塞整篇导出。
2. **导出独立网页 (`.html`)**：
   - **严格 HTML 转义 `note.title`**（`<title>` 与 `<h1>`），杜绝标题注入脚本。
   - 内联所有可解析图片为 Base64 Data URI（离线缺失云端图优雅降级占位并提示），结合 `DOMPurify` 清洗后的正文与当前主题样式表，生成单文件可离线浏览的 HTML。
3. **导出印刷级 PDF**：
   - 转义标题并内联图片，构建白底印刷排版 HTML（含 `@page` 与 `break-inside: avoid`），挂载至隐藏 `<iframe>`；
   - **带超时保护等待图片加载**（`Promise.race([imagesSettled, timeout(5000)])`），避免失效外链图片卡死打印弹窗；调用 `iframe.contentWindow.print()` 并在打印后清理 `iframe`。

---

## 8. 规划目录结构（`D:\Code\inkflow\`）

```text
D:\Code\inkflow\
├── .env.example                 # Supabase 环境变量模板
├── .gitignore
├── index.html                   # 中文页面入口、标题与 no-referrer 安全元信息
├── package.json                 # 依赖（含 vite-plugin-pwa / jsdom）与脚本
├── README.md                    # 本地运行、5分钟 Supabase 私有图床配置与免费部署指南
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── vite.config.ts               # 使用 vitest/config 定义：React + Tailwind CSS v4 + VitePWA(排除 API) + Vitest(jsdom)
├── public/
│   └── icon.svg                 # InkFlow PWA 矢量应用图标
├── supabase/
│   └── schema.sql               # 幂等建表(含 version)、SECURITY INVOKER write 触发器、replica identity full、完整 RLS 与私有图床策略
└── src/
    ├── main.tsx
    ├── App.tsx                  # 全局状态编排、快捷键、切笔记即时刷盘、崩溃恢复、多标签安全广播、visibility/重连唤醒
    ├── types/
    │   └── note.ts              # Note(含 localRevision/serverVersion/serverUpdatedAt/ownerId/isSeed)、PendingHardDelete 等
    ├── styles/
    │   ├── index.css            # Tailwind v4 入口 + 3 套主题 CSS 变量 + 滚动条样式
    │   └── prose.css            # Bear/Typora 排版样式 + 导出共用排版样式常量
    ├── lib/
    │   ├── utils.ts             # 相对时间格式化、文件名清洗、HTML 转义 escapeHtml、UUID 生成
    │   ├── db.ts                # IndexedDB 封装(5个 store)、CRUD、多笔记崩溃恢复缓冲、LRU 清理、引导笔记管理
    │   ├── markdown.ts          # GFM 渲染、一次性 DOMPurify 钩子、安全 URI 白名单、标签/摘要/字数、围栏感知待办切换
    │   ├── images.ts            # MIME/体积校验、Canvas 压缩、本地优先落盘、幂等去重上传、image_cache、失败阻断、孤儿清理
    │   ├── supabase.ts          # 配置读取、getSession 离线启动兼容与安全生命周期管理（切换前退订通道）
    │   ├── sync.ts              # SyncCoordinator(单飞 + navigator.locks)、账号切换防护、分页拉取、CAS + localRevision、mergeNotes
    │   └── export.ts            # .md（文末引用图片） / 转义且自包含 .html / 带图片超时保护的隐藏 iframe 打印 PDF
    ├── components/
    │   ├── Sidebar.tsx          # 侧边栏（搜索、筛选、标签、笔记卡片、主题切换、同步入口）
    │   ├── TopBar.tsx           # 顶部栏（视图切换、置顶、专注模式、导出菜单、回收站横幅）
    │   ├── EditorToolbar.tsx    # Markdown 快捷格式化工具栏（保留原生撤销栈）与选图按钮
    │   ├── MarkdownEditor.tsx   # 无边框标题、正文编辑、快捷键、本地优先插图、滚动同步
    │   ├── MarkdownPreview.tsx  # 延时防抖渲染、local-img/sb-img 缓存解析与释放、交互式复选框
    │   ├── StatusBar.tsx        # 字数、阅读时长、保存/同步与在线状态栏
    │   ├── CloudSyncModal.tsx   # Supabase 连接配置、一键复制 SQL、登录/注册、中文报错提示、换号冲突提醒、手动同步弹窗
    │   └── Toast.tsx            # 轻量提示反馈组件
    └── __tests__/
        ├── markdown.test.ts     # GFM 渲染、XSS（script/input/svg/javascript:）、钩子幂等、标题转义、围栏感知待办切换、字数统计
        └── sync-merge.test.ts   # CAS + localRevision 防覆盖、图片上传幂等去重与失败跳过推送、换号隔离守卫、元数据并发合并、分页守卫、孤儿清理
```

---

## 9. 分阶段实施与验收标准

### 实施步骤
1. **阶段 1 — 脚手架初始化**：在 `D:\Code\inkflow` 创建项目配置（含 `public/icon.svg`、`vitest/config` 与 PWA 安全作用域配置）并执行 `npm install` 安装全部依赖。
2. **阶段 2 — 数据库与文档**：编写可幂等执行的 `supabase/schema.sql`（含 `version`、`handle_notes_write()` 触发器、`replica identity full`、完整 RLS 与私有 `note-images` Bucket 策略）及中文 `README.md`。
3. **阶段 3 — 类型与样式系统**：建立 `src/types/note.ts`、3 套主题变量及 Bear/Typora 级 `prose.css`。
4. **阶段 4 — 核心引擎模块**：依次实现 `utils.ts`、`markdown.ts`、`db.ts`、`images.ts`、`supabase.ts`、`sync.ts`、`export.ts`。
5. **阶段 5 — 极简 UI 组件与联调**：完成全部界面组件与 `App.tsx` 状态串联。
6. **阶段 6 — 单元测试与构建验证**：编写并运行单元测试，执行全量类型检查、生产构建与预览冒烟检查。

### 验收标准
- `npm run typecheck`：TypeScript 零报错通过。
- `npm test`：Markdown 安全与边界测试、同步状态机测试（`localRevision` 推送防覆盖、图片上传幂等去重与失败阻断推送、换号隔离守卫、元数据并发合并、分页拉取未完成禁止裁剪墓碑、`serverVersion` CAS、并发冲突副本、Realtime 防回声、离线 `pending_hard_deletes` 与合并后孤儿图片清理）全部通过。
- `npm run build`：生成包含合理作用域 PWA Service Worker 的无报错 Vite 生产构建产物 `dist/`。
- 本地运行 `vite preview` 冒烟访问 HTTP 200，离线写作、本地图片缓存与导出链路正常工作。
