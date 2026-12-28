中文 | [English](./README_EN.md)

# FolioTip · 叶笺

[![MIT](https://img.shields.io/badge/license-MIT-53795f)](./LICENSE) ![Local-first](https://img.shields.io/badge/local--first-IndexedDB-b5533c) ![PWA](https://img.shields.io/badge/PWA-offline-476b85)

本地优先的 Markdown 写作与精读 PWA。边写边排版，遇到术语随手查词，复习时点开答案。跨设备同步可选用自己的 Supabase。

**[在线试玩 ↗](https://fapig1.github.io/ZJuicePage/)** · 直接在当前浏览器本地写作，无需注册、`git clone` 或自行部署。

![纸白工作台，左侧讲义显示实时词解和答案球，右侧对照学科词条](./docs/screenshots/hero-paper-workbench.png)

## 从一篇讲义到一门课

- **写作与精读**　Tiptap 实时编辑和纯净阅读共用一份 Markdown。输入 `/` 用中文或拼音查命令，插入 GFM 提示块、KaTeX 公式和表格。悬浮工具栏可调整表格，智能粘贴会清理 Office 隐藏样式。
- **在纸上做批注**　选词加下划线，悬停看词解，移动端轻触看抽屉。把留言和参考答案放进行尾小球，答案默认折叠，想好再揭开。词解、留言和答案框内直接输入 Markdown 或粘贴公式即可看到排版，选中文字可用底部工具条。Enter 分段，Shift+Enter 换行，Ctrl/Cmd+Enter 保存，Esc 取消。已匹配词典的词解留空即可跟随词典更新。
- **一词一篇**　词条自动归入 `词典/<学科>`。本句备注留空，引用它的讲义就会跟随词典更新。把笔记、标签页或段落六点抓手拖到右边缘，开双栏对照。
- **整门课连读**　在文库整理彩色目录和卡片，打开笔记进入沉浸画布。目录合卷用三章滑动窗口只读浏览，按大纲跳转。用 `[[双链]]` 和反链串起相关笔记。

| 操作 | 快捷键 |
| --- | --- |
| 移动块 / 克隆块 | Alt + ↑ 或 ↓ / Ctrl 或 Cmd + Shift + D |
| 浏览历史 / 全局检索 | Alt + ← 或 → / Ctrl 或 Cmd + K |

![文库的多级目录与笔记卡片](./docs/screenshots/library-and-dictionary.png)

![墨炭合卷阅读与章节大纲](./docs/screenshots/glued-reading-dark.png)

## 笔记放在哪里？

<img align="right" width="180" alt="移动端纯净阅读与词解抽屉" src="./docs/screenshots/mobile-reading.png" />

笔记先保存在当前浏览器的 IndexedDB。首次加载并缓存后可离线写作。时光机自动留存快照，也能导入 Typora、Obsidian 文件夹。清理站点数据、换浏览器或域名前，请导出整库 ZIP，妥善保存并用整库还原恢复。**备份不加密。**

**多端同步（可选）**　在「云同步」中，按 5 步实景图文向导连接自己的免费 Supabase 项目，或粘贴可信朋友提供的一行配置邀请码。核对项目域名，使用独立密码注册，并在各设备连接同一项目、登录同一账号。项目管理员可管理云端数据。免费项目闲置约 7 天后可能暂停，需由管理员在控制台点击 Restore 唤醒。同步冲突时保留副本。

**分享与导出**　短笔记可生成免云快照链接，内部图片会替换为提示，发出后无法远程撤回。云端支持单篇与整本目录合卷一键分享、整卷 Fork 和链接撤销。两种分享均保留折叠答案交互，读者可一键 Fork 成独立笔记。**折叠不等于保密**，持链接者可以查看答案。静态 Markdown、HTML 和打印 PDF 导出只留答案占位。

**设计边界**　首屏没有强制弹窗。不做多维数据库、插件市场或自测刷题排期。

<br clear="right" />

## 部署与开发（可选）

仅在需要用自己的域名独立托管或在本地二次开发时，才需要以下步骤。

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ffapig1%2FZJuicePage)

**Vercel**　登录 Vercel 克隆部署，单机使用无需环境变量。同步可选绑定 Supabase Integration，在专用项目 SQL Editor 执行完整的 [supabase/schema.sql](./supabase/schema.sql)，将项目 URL 和 anon 公钥映射到下方变量，重新部署并在应用中注册登录。已有项目先备份。

**GitHub Pages**　Fork 后在 Settings → Pages 选择 GitHub Actions。工作流默认使用 `VITE_BASE_PATH=/ZJuicePage/`，仓库改名时改为 `/<仓库名>/`，根域部署用 `/`。可在 Actions secrets 配置下方同名变量。手动运行部署工作流或推送到自己的 main。

**本地运行**　使用 Node.js 22 和 npm。开发服务器启动后，在另一终端运行检查与构建。

~~~sh
npm ci
npm run dev
npm run typecheck
npm test
npm run build
~~~

`.env.local`

~~~dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon-public-key>
~~~

两项一起填写或一起留空。只填一项不会启用环境配置，应用仍可能读取浏览器中保存的连接。修改后重启开发服务或重新构建。所有 `VITE_*` 值对客户端可见，**严禁使用 service_role 或数据库密码**。

## 工程文档

React 19 · TypeScript · Vite · Tiptap / ProseMirror · CodeMirror 降级编辑器 · marked / DOMPurify · KaTeX · IndexedDB · Supabase

[编辑与交互设计](./docs/editor-and-ux-plan.md) · [Supabase 接入设计](./docs/supabase-onboarding-design.md) · [发布检查与依赖审计](./docs/oss-release-checklist.md)

[MIT 许可证](./LICENSE) © 2026 FolioTip Contributors
