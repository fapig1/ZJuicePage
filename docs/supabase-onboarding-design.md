# FolioTip · 叶笺 — Supabase 极简注册与自动化云同步配置设计方案

基线为 main `4666f63`（PR #12–#15 已合入）。第 2 节记录现状，其余章节为拟议改造。首版交付 A 和 C，B 需单独完成授权审查。

**品牌与兼容边界**。新品牌为 **FolioTip · 叶笺**（英文简写 FolioTip，中文名「叶笺」）。仓库与部署链接继续使用 `fapig1/ZJuicePage`。历史兼容标识符包括数据库计数开关 `inkflow.allow_fork_increment`、浏览器配置键 `inkflow_supabase_config`、IndexedDB 库名 `inkflow-db` 及图片协议 `local-img://`、`sb-img://`。更名不改写这些标识符，也不迁移现有用户数据。

## 1. 目标与原则

首次打开直接在 IndexedDB 写作，离线、拒绝授权、关闭向导都能继续编辑。用户主动点击云同步才加载配置流程。引导用户在 Supabase 官方页面用 GitHub 一键登录，Turnstile、CAPTCHA、邮箱验证和组织授权均由本人完成。自动化集中在创建项目、运行 SQL、定位 URL 和公钥。区分管理项目的 Supabase 账号与登录笔记的项目 Auth 用户，前者登录成功不意味着后者已有会话。

成功标准为新用户无需查文档即可完成首次同步，失败能定位到具体步骤，取消不改变旧项目或丢失草稿。仅在用户同意时记录步骤、耗时和错误类别，不采集邮箱、正文、项目地址、密钥或分享链接。

## 2. 当前后端契约

唯一目标脚本为 `supabase/schema.sql`。目前 `src/lib/supabase.ts` 另存字符串 `SCHEMA_SQL` 供 `src/components/CloudSyncModal.tsx` 复制。实施时改为构建期原文引入或添加一致性测试，代理固定同一发布版本和摘要。脚本可重复应用于兼容结构，无法自动修复任意同名异构表。

| 对象 | 字段与行为 |
| --- | --- |
| `public.notes` | 客户端提供 `id uuid` 主键，`user_id uuid` 引用 auth.users 并级联删除。title、content、folder 为 text，默认空串，tags 为 text[]，is_pinned、is_deleted 为 boolean，version 为 bigint，created_at、updated_at 为 timestamptz。旧库补 folder，索引覆盖用户与更新时间、用户与分组。 |
| 写入与订阅 | BEFORE INSERT/UPDATE 触发器 `trg_notes_handle_write` 调用 `public.handle_notes_write()`，插入置 version=1，更新保留创建时间、禁止换主人、版本加一，服务端写更新时间。authenticated 的四项 CRUD 均受 `auth.uid() = user_id` RLS 约束。加入 supabase_realtime 发布并启用 REPLICA IDENTITY FULL。 |
| `public.shared_notes` | id 为自动生成的 uuid，share_token 为唯一 text，source_note_id 为 uuid，owner_id 引用 auth.users 并级联删除。另有 title、content、author_label、tags、shared_image_paths（后两者 text[]）、is_active、fork_count bigint 和两个时间戳。按 owner_id、source_note_id 建索引。anon 无直接 CRUD，authenticated 仅操作自己的行。 |
| 分享写入 | `trg_shared_notes_handle_write` 调用 `handle_shared_notes_write()`，禁止换 owner_id 或 share_token。普通更新保持计数，专用计数路径保持 updated_at。删除源笔记不能依赖 source_note_id 外键自动撤销分享。 |

两个 SECURITY DEFINER 函数固定 search_path=public，授权 anon 和 authenticated，参数名均为 `p_token`。去空白后不足 16 字符直接返回。

- `public.get_shared_note(text)` 只返回至多一条有效快照的 share_token、title、content、tags、author_label、fork_count、created_at、updated_at。
- `public.increment_shared_note_fork(text)` 返回 void，设置事务内计数标志，仅为有效快照加一。沿用 `src/lib/share.ts` 的尽力计数，禁止用于探活或自动重放。

Storage 的 `note-images` 为私有桶，`shared-images` 为公开桶。两桶 storage.objects 的 SELECT、INSERT、UPDATE、DELETE 策略均限定 authenticated 且首段目录等于当前 UID，更新还检查新路径。公开桶允许凭公开 URL 下载，撤销分享需另清理公开副本，已下载副本无法收回。

Auth 建议保留 Confirm email 并配置可达的回跳地址。仅封闭自用且了解邮箱归属风险时可临时关闭确认。首个账号验证并测试重新登录后可关闭 Allow new users to sign up，阻止陌生注册，保留已有账号登录。向导不得静默修改这些开关。

## 3. 方案 A · 纯前端三步向导

在 CloudSyncModal 保留原有登录、注册、退出、立即同步与账号冲突处理。已有环境配置直接展示连接状态和自检，已有本地配置可显式进入更换流程。草稿与生效配置隔离。

1. **建项目**。打开 [新项目](https://supabase.com/dashboard/new/_)，用 GitHub 登录，选免费组织、就近区域，生成并妥善保存数据库密码，等待项目就绪。已有项目可跳过。提示从 Connect 复制 Project URL，也可从 Dashboard 地址取 ref。
2. **初始化**。用 URL 解析器校验 HTTPS，标准主机严格匹配 `<ref>.supabase.co` 并校验 ref，拒绝用户信息和相似后缀。自定义域名保留手动输入 ref 或普通 Dashboard 导航。生成 `https://supabase.com/dashboard/project/<ref>/sql/new`，复制完整脚本，剪贴板失败则显示可全选文本。提示核对项目名、运行并等待成功，已有安装可直接检查。脚本会重建同名策略并调整桶公开性，非专用项目先备份并审阅。
3. **连接**。预填 URL，打开 `https://supabase.com/dashboard/project/<ref>/settings/api`，失效时从 Connect 或 Project Settings → API Keys 获取 Publishable Key 或旧 anon。仅接受公开密钥，拒绝 sb_secret、service_role、数据库连接串和管理令牌。旧 JWT 解码只做误填提示。修改 URL 清空旧 Key 和检查结果，重新确认目标。

状态流为 `local → project → schema → credentials → probing → awaitingAuth → verifying → ready → syncing`。任一步返回时保留内存草稿，关闭取消请求并使迟到响应失效。超时或明确错误进入对应步骤的可重试状态。先用禁用持久化、自动刷新及 URL 会话检测的临时客户端探测。用户确认连接后调用 saveSupabaseConfig、resetSupabaseClient 和 onConfigChanged，复用正式客户端完成邮箱认证。等待验证时可离开，返回后重新 getUser。为 onAuthSuccess 增加同步前门禁，检查完成且解决 evaluateAccountSwitch 冲突后才允许 SyncCoordinator 写入。更换项目另按项目与 UID 隔离缓存和待删除队列，旧账有未同步数据时先同步或备份，不自动丢弃。

### Cloud Health Check

每项展示通过、待登录、缺失、无权限或无法确认，带最近检测时间、脱敏错误码和修复按钮。匿名检查与登录后检查分组。单项超时 8 秒，可单独重试。全程不创建测试笔记、不上传对象、不注册探测账号。

| 项目 | 最小探测及通过条件 | 异常与修复 |
| --- | --- | --- |
| 连通性与 Key | 使用目标项目 apikey 请求 GET /auth/v1/settings，2xx 且结构正确 | 网络失败见第 6 节，明确 invalid API key 回第 3 步 |
| Auth | getSession 判断本地状态，有会话再用 getUser 服务端验证 | 无会话显示登录，过期刷新一次再登录，未确认引导查收邮件或打开 Authentication → Users |
| notes | 登录后 PostgREST HEAD，显式 select 第 2 节全部列，limit(1)，成功含零行 | 表或 folder 缺失回 SQL Editor，权限错误核对 grants 与 RLS |
| shared_notes | 同样 HEAD，包含 shared_image_paths、fork_count、is_active 等全部字段 | 缺失回 SQL Editor，单独标记云分享不可用 |
| note-images | 登录后 storage.from('note-images').list(uid,{limit:1})，只判断调用结果，不显示对象 | 明确桶缺失回 SQL，Storage → Buckets 核对私有及 UID 策略 |
| shared-images | 同样列出本人前缀，成功只说明列表请求可执行 | Storage → Buckets 核对公开标志和写策略，异常禁用分享图片 |
| get_shared_note | 无用户会话的客户端调用 rpc('get_shared_note',{p_token:''})，按短令牌分支应返回空数组 | 函数缺失或参数不匹配回 SQL，拒绝执行核对 anon 授权 |

列表空值可能源于策略过滤，普通用户也可能无权读 storage.buckets。不能据此认定桶存在、公开性正确或可写。PostgREST 缓存未刷新时延迟复查，403 不等于对象缺失。检查通过仅代表所列读取能力。提供 SQL Editor 人工核对清单，查 pg_policies、pg_trigger、pg_publication_tables、pg_class.relreplident 和 storage.buckets 的 id/public。上线验收另用隔离项目双账号验证跨 UID 拒绝、版本递增、实时更新、匿名分享与撤销。基础表失败阻止同步，分享错误只降级分享，图床不确定时保留本地图片及待传状态。

## 4. 方案 B · OAuth App 与 Management API

采用用户自有 Supabase（BYOS）。按 [OAuth 指南](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)、[权限表](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/oauth-scopes) 和 [Management API OpenAPI](https://api.supabase.com/api/v1-json) 校验发布时契约。

```mermaid
sequenceDiagram
  participant U as FolioTip 浏览器
  participant O as Supabase OAuth
  participant E as 无状态边缘函数
  participant M as Management API
  U->>O: authorize，state 与 PKCE S256
  O-->>U: 固定回调，code 与 state
  U->>E: code、verifier 与回调校验
  E->>O: client_secret 换取短时访问凭证
  E-->>U: 短时加密会话封套
  U->>E: 请求授权范围内的组织与项目
  E->>M: GET organizations 和 projects
  E-->>U: 可选目标摘要
  U->>E: 确认目标、区域和初始化版本
  E->>M: 选择空项目或创建，逐次查询健康状态
  E->>M: 固定 SQL、Auth 回跳配置、读取公钥
  E-->>U: URL 与公开 Key，清除封套
  U->>U: 方案 A 自检与项目用户登录
```

1. 在 Dashboard 注册应用，固定生产回调，预览环境单独注册。浏览器生成一次性 state 和 verifier，发送 challenge 至 `https://api.supabase.com/v1/oauth/authorize`。回调校验 state、来源和有效期，立即清理地址栏。按应用配置最小权限 organizations:read、projects:read、database:write、auth:read、auth:write、secrets:read，新建才需 projects:write。若不能动态缩权则拆分应用或回 A。明确提示 SQL 与读密钥权限较高，拒绝授权可继续本地写作。
2. Cloudflare Worker 或 Vercel Serverless Function 仅保管应用 secret、执行换票与固定请求转发。向 `POST /v1/oauth/token` 提交 code、相同 redirect_uri 和 verifier。丢弃 refresh token。跨请求只用浏览器持有的短时 HttpOnly、Secure、SameSite 加密 Cookie，绑定来源、流程和过期时间，密钥由平台管理。代理不落库、不缓存或记录令牌，禁止任意 SQL、任意上游 URL 和响应透传。校验 Origin 与防跨站请求令牌，响应 no-store，禁用请求体日志。无状态封套在到期前存在重放风险，限制寿命和操作范围。
3. `GET /v1/organizations` 与 `GET /v1/projects` 按授权组织过滤。已有项目先查用户 schema、桶、同名对象及已有 Auth 用户情况，无法确认空白时转人工。新建仅在确认免费组织和区域后 `POST /v1/projects`，提交 organization_slug、name、db_pass 和当前支持的 region 或 region_selection。由浏览器用 Web Crypto 生成至少 32 随机字节的合规密码，用户保存后一次提交，禁止进入 URL、持久存储和日志。付费组织不自动继续。
4. 取得 ref 后绑定后续调用，浏览器驱动短请求 `GET /v1/projects/{ref}`，从 2 秒退避至 15 秒并加抖动，遵循 Retry-After。仅 ACTIVE_HEALTHY 放行，超过 10 分钟保留 ref 和阶段供重新授权续跑。
5. `POST /v1/projects/{ref}/database/query` 执行随版本固定的全量脚本，优先在单事务内执行，先验证接口事务支持。检查对象、策略、桶和发布后再 GET、PATCH `/v1/projects/{ref}/config/auth`，把可信部署 origin 加实际 Vite base 回跳路径合并进 uri_allow_list，保留原值，不覆盖他人 site_url。回读核验。管理 OAuth 回调与项目 Auth 回跳分别配置。
6. `GET /v1/projects/{ref}/api-keys` 在边缘按类型选 publishable，兼容旧 anon。仅在必要且允许时请求 reveal，屏蔽其他字段及所有高权 Key。URL 按标准项目 ref 构造并验证，不能假设密钥列表返回 URL。公钥被遮罩或无权限就转 A 第 3 步。仅返回 `{url, anonKey}`，立即释放令牌引用、过期 Cookie，取消和异常同样清理。清理本地引用不代表平台撤权，提供在 Supabase 撤销应用授权的说明。前端按 A 自检后写入 `inkflow_supabase_config`。

**恢复边界**。免费额度按[官方计划](https://supabase.com/pricing)通常最多两个活跃免费项目，以账号和组织实际配额为准。额度满时选择已有空项目或退出，不升级、不删除。创建超时先重新列项目核对，禁止盲重发 POST。SQL 失败先核对事务结果，兼容的部分安装可重跑同版脚本，异构对象停止并列出差异。Auth 失败只补该步，若并发更改则重新合并。令牌过期重新授权，任一步可带 ref 回 A，绝不自动删除已创建项目或覆盖旧本地配置。

## 5. 方案 C · 开发者部署

README 中英文区放置同一 [Deploy Button](https://vercel.com/docs/deploy-button)，指向公开仓库，按钮旁说明需 Vercel 账号、安装 Supabase Integration、关联目标环境、执行脚本并重新部署。按钮本身不保证数据库已初始化。

```md
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ffapig1%2FZJuicePage)
```

当前 `vite.config.ts` 仅 loadEnv(mode, '.', 'VITE_')。拟在构建进程另读集成变量，trim 后按下表取第一个非空值，使用 define 和 JSON.stringify 只注入两个指定 import.meta.env 字段。保留 VITE_BASE_PATH、PWA scope 和现有缓存规则。

| 目标 | 优先级从左至右 |
| --- | --- |
| VITE_SUPABASE_URL | VITE_SUPABASE_URL → SUPABASE_URL → NEXT_PUBLIC_SUPABASE_URL |
| VITE_SUPABASE_ANON_KEY | VITE_SUPABASE_ANON_KEY → SUPABASE_PUBLISHABLE_KEY → NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY → SUPABASE_ANON_KEY |

显式 VITE 只填一项或多来源项目不一致时提示修正，禁止拼接不同项目。无配置仍可构建本地版。禁止全量注入 env、数据库密码、service_role、secret 或 OAuth secret。验证产物无测试机密，预览与生产分库。现有 getSupabaseConfig 优先完整有效的环境配置，再读 localStorage，hasEnvSupabaseConfig 仅判断非空，需统一验证以免锁死向导。环境锁定时指引去 Vercel 修改并重建。

## 6. 运维、容灾与里程碑

免费项目不活跃约 7 天可能暂停，时间依据见[官方计划](https://supabase.com/pricing)。浏览器离线或 DNS、超时先显示网络不可达，401 区分错误 Key 与用户会话过期，403 核对权限，429 延迟重试。仅凭 5xx 或 Failed to fetch 显示“暂时无法连接，请检查网络和项目状态”。明确暂停响应或 Dashboard 确认后引导进入项目点击 Restore，等待健康后重新自检和双向同步。沿用 SyncConnectionState 的 offline、expired、error，并附具体原因，不伪报 synced。

`src/lib/db.ts` 的 inkflow-db 保存 notes、local_images、image_cache、pending_hard_deletes 和 meta。先持久化本地修改，恢复草稿后再按 serverVersion 和 localRevision 合并。150 MB 图片缓存可淘汰，离线无法保证所有远端原图可用。拟增加整库 ZIP，按目录写原始 Markdown、图片、元数据、清单和缺失报告，联网补齐私图，断网允许部分备份。明确原始备份含答案和私人批注，排除令牌与配置，恢复先校验再导入副本。浏览器清站点数据前提示下载备份。

- **Phase 4A** 交付 A 与 C。在空项目、旧库缺 folder、未登录、只读权限、暂停、离线与环境锁定场景验证。确认取消不写库，双账号隔离，Vercel 重建后公钥生效。
- **Phase 4B** 小范围开放 B。在隔离组织验证拒授、配额满、创建超时、SQL 中断、授权过期和回退 A。检查日志与网络响应无高权凭证，未通过则保持 A 为默认入口。
