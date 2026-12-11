# InkFlow — 极简云端写作笔记

InkFlow 是一款类 **Bear / Typora** 极简沉浸式 Markdown 写作笔记应用，基于 **离线优先架构 + PWA + Supabase 跨设备云同步与私有图床** 构建，断网也能畅快写作与看图，联网后自动跨端同步。

---

## 核心特性

- **极简沉浸排版**：支持 **纸白（Light）/ 暖羊皮纸（Sepia）/ 深夜墨黑（Dark）** 三套护眼主题，以及无衬线 / 衬线阅读字体切换、专注模式与分屏滚动同步。
- **完整 GFM Markdown**：支持标题、引用、代码块、表格、删除线、交互式任务清单（预览区直接点击复选框反向更新原文），以及 `#标签` 自动识别筛选。
- **离线优先防丢稿**：
  - 所有笔记与离线图片持久化保存于浏览器 **IndexedDB**；
  - 每次按键防抖落盘 + 切笔记即时刷盘 + 关闭页面前同步写入应急恢复缓冲；
  - 内置 **PWA Service Worker** 预缓存静态资源，断网冷启动也不会白屏。
- **安全跨设备云同步（Supabase）**：
  - 基于服务端递增 `version` 的 **CAS 乐观并发锁** + 本地 `localRevision` 防覆盖保护；
  - 并发修改不同内容时自动生成「**(冲突副本)**」，绝不静默丢稿；
  - 支持离线软删除 / 彻底删除墓碑对账与跨端 Realtime 实时推送。
- **粘贴 / 拖拽图片私有图床**：
  - 支持 `Ctrl/Cmd + V` 粘贴截图、拖拽文件、工具栏插图；
  - 客户端自动等比压缩大图，采用**私有 Storage Bucket (`note-images`) + 本地持久化 `image_cache`**，私密图片 100% 离线可看且仅自己可访问。
- **一键多格式导出**：
  - **Markdown (`.md`)**：自动补全标题并将本地/私有图片转为文末引用式 Base64 链接；
  - **独立网页 (`.html`)**：内嵌主题样式与 Base64 图片的单文件离线网页；
  - **印刷级 PDF**：隐藏独立打印视图渲染，支持自动分页与防代码块截断。

---

## 本地运行

```bash
npm install
npm run dev
```

打开浏览器访问终端输出的地址（默认 `http://localhost:5173`）即可直接在本地使用。

### 常用脚本

- `npm run dev`：启动开发服务器
- `npm run typecheck`：运行 TypeScript 类型检查
- `npm test`：运行 Vitest 单元测试
- `npm run build`：执行类型检查并生成 PWA 生产构建产物（`dist/`）
- `npm run preview`：本地预览生产构建

---

## 5 分钟配置 Supabase 跨设备云同步

未配置云端时，InkFlow 默认以「本地模式」开箱即用。配置一次免费的 Supabase 项目后，即可在电脑和手机间实时同步：

1. **创建项目**：前往 [Supabase](https://supabase.com) 免费注册并新建一个 Project。
2. **初始化数据表与私有图床**：
   - 进入 Supabase 控制台左侧 **SQL Editor**；
   - 复制项目根目录 [supabase/schema.sql](./supabase/schema.sql) 的全部内容（或在网页「云同步设置」弹窗里点击 **一键复制建表 SQL**），粘贴执行 `Run`。
3. **（可选）关闭注册邮箱验证以便快速自用**：
   - 若不想每次注册都收验证邮件，可在控制台 `Authentication -> Providers -> Email` 中关闭 `Confirm email`。
4. **连接项目（二选一）**：
   - **方式 A（推荐部署时使用）**：复制 `.env.example` 为 `.env.local`，填入项目的 `Project URL` 与 `anon public key`：
     ```env
     VITE_SUPABASE_URL=https://你的项目ID.supabase.co
     VITE_SUPABASE_ANON_KEY=你的anon_public_key
     ```
   - **方式 B（纯前端网页内配置）**：直接在 InkFlow 左下角点击「云同步设置」，填入 URL 与 Anon Key 保存即可。

---

## 免费部署到 GitHub Pages（`ZJuicePage`）

仓库已内置 [deploy.yml](./.github/workflows/deploy.yml) 自动部署工作流：

1. 在 GitHub 新建名为 **`ZJuicePage`** 的仓库，将 `D:\Code\inkflow` 代码推送到 `main` 分支：
   ```bash
   git init
   git add .
   git commit -m "init inkflow"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/ZJuicePage.git
   git push -u origin main
   ```
2. 进入 GitHub 仓库的 **Settings -> Pages -> Build and deployment -> Source**，选择 **GitHub Actions**。
3. **（可选）预置 Supabase 连接信息**：在仓库 **Settings -> Secrets and variables -> Actions** 中添加以下两个 Repository secrets，之后在任意新设备打开网页都能直接登录，不用再手动填 URL/Key：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. 等待 Actions 跑完后，即可通过 `https://<你的用户名>.github.io/ZJuicePage/` 访问（支持电脑/手机 PWA 安装）。
5. **安全建议**：自己注册好登录账号后，建议前往 Supabase 控制台 `Authentication -> Sign In / Providers` 关闭 **Allow new users to sign up**，防止他人注册使用你的免费额度。

---

## 免费部署到 Vercel / Cloudflare Pages

1. 将代码推送到 GitHub 私有或公开仓库。
2. 在 **Vercel** 或 **Cloudflare Pages** 导入仓库：
   - Build Command：`npm run build`
   - Output Directory：`dist`
3. 在平台环境变量中添加 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_ANON_KEY`。
4. 部署完成后，使用同一域名在电脑与手机浏览器打开（支持「添加到主屏幕」作为 PWA 应用安装），登录同一 Supabase 账号即可跨设备自动同步。
