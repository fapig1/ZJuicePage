# FolioTip · 开源发布检查

2026-12-27 · Windows / Node.js v24.21.0 · 保留 inkflow@0.1.0 和 private 标志。本次面向源码与静态站点发布。

## 直接运行时依赖

逐个读取已安装包的 package.json，版本与锁文件比对。25 项中 22 项 MIT、2 项 ISC、1 项双许可，无 GPL 或 AGPL。判定针对项目以 MIT 发布源码的兼容性，不涵盖传递依赖和开发工具。分发第三方代码时保留各自版权、许可及适用的 NOTICE，DOMPurify 采用 Apache-2.0 选项，修改时标明改动。

| 包 | 版本 | 许可 | 用途 | 判定 |
|---|---|---|---|---|
| @codemirror/commands | 6.11.2 | MIT | 编辑命令 | 兼容 |
| @codemirror/lang-markdown | 6.5.3 | MIT | Markdown语法 | 兼容 |
| @codemirror/language | 6.13.1 | MIT | 语言服务 | 兼容 |
| @codemirror/state | 6.7.6 | MIT | 编辑状态 | 兼容 |
| @codemirror/view | 6.44.3 | MIT | 编辑视图 | 兼容 |
| @lezer/highlight | 1.2.5 | MIT | 语法高亮 | 兼容 |
| @lezer/markdown | 1.8.3 | MIT | Markdown解析 | 兼容 |
| @supabase/supabase-js | 2.120.0 | MIT | 云同步 | 兼容 |
| @tiptap/core | 3.35.3 | MIT | 编辑内核 | 兼容 |
| @tiptap/extension-code | 3.35.3 | MIT | 行内代码 | 兼容 |
| @tiptap/extension-link | 3.35.3 | MIT | 链接 | 兼容 |
| @tiptap/extension-list | 3.35.3 | MIT | 列表 | 兼容 |
| @tiptap/extension-placeholder | 3.35.3 | MIT | 空白提示 | 兼容 |
| @tiptap/extension-table | 3.35.3 | MIT | 表格 | 兼容 |
| @tiptap/pm | 3.35.3 | MIT | ProseMirror适配 | 兼容 |
| @tiptap/react | 3.35.3 | MIT | React绑定 | 兼容 |
| @tiptap/starter-kit | 3.35.3 | MIT | 基础扩展 | 兼容 |
| dompurify | 3.5.1 | (MPL-2.0 OR Apache-2.0) | HTML净化 | 兼容 |
| fflate | 0.8.4 | MIT | ZIP备份还原 | 兼容 |
| idb | 8.0.4 | ISC | IndexedDB | 兼容 |
| katex | 0.19.1 | MIT | 公式渲染 | 兼容 |
| lucide-react | 0.475.0 | ISC | 图标 | 兼容 |
| marked | 15.0.12 | MIT | Markdown渲染 | 兼容 |
| react | 19.3.1 | MIT | 组件 | 兼容 |
| react-dom | 19.3.1 | MIT | DOM渲染 | 兼容 |

## 生产包

npm run build，默认根路径。逐文件读取 dist/assets，使用 Node zlib.gzipSync 默认级别独立压缩。仅汇总 JS 和 CSS，含按需块，不代表首屏传输量。

| 文件 | 原始字节 | gzip 字节 |
|---|---:|---:|
| BadgeEditorModal-B_r6Nr9Y.js | 18006 | 6607 |
| browser-CmNg_2es.js | 11313 | 5605 |
| codemirror-CsvZklSX.js | 292953 | 96047 |
| GluedReader-eZIGdD27.js | 6882 | 3234 |
| index-Cgi6DKmr.js | 6172 | 1870 |
| index-CVbdL9PE.js | 72165 | 24131 |
| index-D8dUdXgC.js | 498537 | 160373 |
| index-DEqQ5YBL.js | 141293 | 55691 |
| index-TxEH-BP4.js | 4836 | 1436 |
| index-Vcq4gwWv.js | 1494 | 821 |
| katex-BySAouBe.js | 286712 | 81746 |
| linkify-YOAocvOk.js | 18504 | 10329 |
| MarkdownEditor-2GK7RIRH.js | 54234 | 18573 |
| MarkdownPreview-DIY7toqL.js | 3583 | 1852 |
| prosemirror-BeZPhfEM.js | 252758 | 78718 |
| react-BgWCUZd2.js | 223094 | 69187 |
| supabase-CjkzoFd_.js | 225928 | 59148 |
| TagBar-ONmwwyXJ.js | 3018 | 1277 |
| tiptap-kENlbbiK.js | 166953 | 50699 |
| TiptapEditor-B8iuyqTt.js | 47341 | 17859 |
| **js 合计** | 2335776 | 745203 |
| BadgeEditorModal-pBiu8Tpp.css | 2785 | 1036 |
| index-viS29uQ5.css | 113368 | 23012 |
| katex.min-C-EwFotM.css | 30254 | 8094 |
| TiptapEditor-Ba0NXuwb.css | 7165 | 2208 |
| **css 合计** | 153572 | 34350 |

入口 HTML 与构建后的动态 import 已交叉检查。ZIP 的 fflate（browser 块）、GluedReader、MarkdownEditor 与 CodeMirror 均未列入入口预加载。PWA 后台预缓存包含这些文件，和首屏执行是两件事。KaTeX 与 Supabase 在入口依赖图中，分别服务公式渲染和启动连接检查。本次不改业务加载时序。后续可单独评估延后云客户端初始化，并为 CSS 构建检查补充原生嵌套检测。

## Chrome 实测

Google Chrome 159.0.8154.113，无头模式，隔离 vite preview，回环网络、无节流。每个尺寸使用新浏览器上下文，首次导航读取 Navigation Timing 和 Paint Timing（毫秒，单次样本，桌面先运行）。移动端模拟触摸与视口，非实体手机。性能数据取自写入演示笔记之前，截图在同源隔离 IndexedDB 填入虚构课程后拍摄。

| 视口 | DOMContentLoaded 结束 | load 结束 | 首次内容绘制 FCP | console.error | pageerror | 页面横向溢出 |
|---|---:|---:|---:|---:|---:|---:|
| 1360 × 840 | 85.8 | 86.2 | 436 | 0 | 0 | 0 px |
| 360 × 706 | 75.1 | 75.6 | 96 | 0 | 0 | 0 px |

四个展示状态均检查根元素 scrollWidth 与视口宽度，差值为零。桌面悬停与移动端轻触均验证“词典实时摘要”可见。另检查文库网格、合卷大纲、生产 HTML 的 manifest 与 180 × 180 主屏图标。截图在 [screenshots](./screenshots/) 下，单张均小于 50 KB。

## 发布门禁

- npx tsc -b 通过。两个增量缓存均被忽略，索引中无 tsbuildinfo。
- npx vitest run 通过 39 个文件、701 个测试，失败与跳过均为零。
- npm run build 通过，PWA 预缓存 49 项。4 个 CSS 文件逐规则扫描，color-mix、原生嵌套 &、缺少前置 100vh 回退的 100dvh 均为零。Chrome 107 兼容性依据静态检查。
- 移除含本机路径的早期 InkFlow 草稿，现行设计见[编辑与交互](./editor-and-ux-plan.md)和[云端接入](./supabase-onboarding-design.md)。跟踪文件扫描未发现个人路径、真实设备序列号、私人邮箱、私钥或内部备注残留。测试邮箱为示例域，配置界面使用截断的占位符。
- git diff --check 通过。未修改 src、数据库协议或 Pages 部署路径。
