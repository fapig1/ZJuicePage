# FolioTip · 叶笺 写作与笔记体验升级总设计方案（Tiptap 升级、界面减法与侧边栏双视图）

基线为 main `4666f63`。当前应用使用 React 19、Vite 6、CodeMirror 6、marked、DOMPurify、KaTeX、idb 和 Supabase JS，尚未引入 Tiptap。下文区分既有数据协议与拟交付行为。路径中的组件均位于 `src/components/`，库位于 `src/lib/`。

**品牌与兼容边界**。新品牌为 **FolioTip · 叶笺**（英文简写 FolioTip，中文名「叶笺」）。原内部代号 InkFlow 仍见于现有应用与仓库。历史兼容标识符 `inkflow-db`、`inkflow_custom_folders`、`inkflow_recovery_drafts`、`local-img://` 和 `sb-img://` 必须继续读写，避免旧笔记、目录、草稿和图片失联。仓库基线仍为 `fapig1/ZJuicePage`，下文 inkflow.page 是设计参考站点。拟新增的图注注释采用新品牌前缀。

## 1. 产品定位与路线图

FolioTip · 叶笺 服务于离线优先的沉浸式写作与精读笔记。Web 与 PWA 共用本地库，按需连接私有 Supabase，公开分享的是快照，Fork 得到独立笔记。优先解决写作中断、图片漂移、找笔记和迁移困难，暂不扩展重型双链图谱、插件市场或刷题系统。

| 阶段 | 用户可感知的结果 |
| --- | --- |
| Phase 0 | 固化历史格式、交互约束和验收样例，本期只新增设计文档 |
| Phase 1 | 两种视图、轻量命令入口和原文兜底，先在现有内核验证 |
| Phase 2 | Tiptap 逐步接管实时编辑，稳定图片与标记 |
| Phase 3 | 简略列表、多级工作树、搜索与聚焦阅读 |
| Phase 4 | 本地恢复与迁移、云端向导、部署和可选 OAuth 初始化 |
| Phase 5 | 跨端验收、性能收敛和开源发布 |

保留 PR #12–#15 的标记方案 A、点击动效、弹层 Markdown 与词解下划线修复。图形与用途独立，三角、星、心、圆点、菱形、问号均由用户赋义。词解 Gloss 默认附着非空选词，只有一层下划线，不附加图标。留言 Note 与答案 Answer 默认在光标处存锚点，显示在所在视觉行末靠右的图形悬浮球，正文不再出现文字标签。图形有可访问名称和键盘焦点。

答案每次打开笔记默认折叠，只有用户明确点开才显示，悬停、搜索、跳转、切换视图和分享不得自动揭示。关闭或换笔记清掉展开状态。可提供按文档顺序列出的轻量批注列表，答案只显示位置和图形。没有专门自测模式。沿用 BadgePopover 的展开、退出和 flashBadge 定位反馈，建议 120–160 ms，系统要求减少动画时立即完成。

## 2. 双视图与界面减法

`src/types/note.ts` 当前 ViewMode 为 live、source、split、preview。TopBar 改为「实时编辑 / 纯净阅读」，保留 live 与 preview 值，旧 source、split 或异常偏好统一回 live。停用分屏布局及其拖动条，保留其他面板需要的尺寸调整。待第 5 节所有命令可达再移除 EditorToolbar 常驻实例。

- MarkdownEditor 与 MarkdownPreview 共用 TypographySettings 的 font、fontSize、lineHeight、contentWidth 及主题变量，统一标题间距、列表缩进、公式边距、图片占位和正文最大宽度。阅读隐藏编辑控件，任务框默认只读，仍可打开词解、答案与灯箱。
- 拟用 Ctrl/Cmd+Shift+E 切换。输入法组合期间延迟切换，先提交当前事务并刷新内存 Markdown，记录每篇笔记的块锚点、块内偏移、视口相对位置和选区。新视图按锚点定位，缺失时退至最近标题，再按滚动比例兜底。回编辑时恢复合法选区和焦点，避免重建撤销栈。过渡只做短淡入，减少动画时关闭。
- 桌面与移动端 TopBar 的「更多 → 查看/复制原始 Markdown」打开只读等宽弹窗，显示当前未同步版本，提供复制、全选、Esc 关闭及焦点归还。提示原文含折叠答案、批注与私图引用，复制不会发布或触发保存。剪贴板权限失败保留手动复制。

## 3. 编辑器内核与持久化协议

### 3.1 为什么迁移

现有 cmLivePreview.ts 在源码上叠加 Decoration 和 Widget，依赖 selectionTouchesRange、selectionTouchesLines、数学范围排除和 protectBadgeEdges。光标进入隐藏定界符会改变可见字符与换行，异步图片改变行高，跨词解边界编辑还要协调源码偏移、替换范围和删除规则。拟将结构交给 ProseMirror 事务，编辑时只处理节点与 Mark，Markdown 仍为存储契约。迁移本身不能保证无损，先验证转换器再开放写入。

### 3.2 输入即渲染

InputRules 在段首匹配 `# ` 至六级标题、`> `、`- `、`1. `、`- [ ] ` 和已勾选变体。独立行 `$$` 或三个反引号加可选语言并确认后进入公式块或代码块。行内闭合 `**1**`、`*1*`、`~~1~~`、反引号代码、`$...$` 与 `==词==` 时一次事务替换，中文标点旁同样生效。转义、未闭合、货币数字、代码区及输入法组合中不误触发。粘贴走独立解析，撤销可一次撤回转换。

点击、方向键移入或跨越格式边界绝不回显 `**`、`=={...}==` 或 HTML 属性。后者所示花括号形式不是当前标记属性协议。公式点击弹出独立 TeX 编辑框，取消不改节点。链接点击提供打开与编辑操作。格式由工具状态反馈，边界默认不继承词解，退格先选中原子节点再删除。

### 3.3 Schema 清单

| 类型 | 结构与规则 |
| --- | --- |
| Document、Paragraph、Text、HardBreak | 根包含块，段内文本和硬换行保留空段与换行区别 |
| Heading、Blockquote、HorizontalRule | Heading 保存 level，H1/H2 折叠仅属本地视图，引用支持嵌套 |
| BulletList、OrderedList、ListItem、TaskList、TaskItem | 保存起始序号、层级和 checked，导出 GFM 任务框 |
| CodeBlock | 保存 language 和原文，保留 C、Python 等高亮能力，未知语言按纯文本，不把高亮 span 写回 |
| Table、TableRow、TableHeader、TableCell | 限 GFM 可表达的矩形结构，保留列对齐和转义竖线，禁用合并单元格 |
| Bold、Italic、Strike、Code、Link | 行内 Mark，Code 内禁用自动标记，Link 校验协议并保留 title |
| MildlinerHighlight | 六色 Mark，复用 HIGHLIGHT_PALETTE 的 yellow、red、blue、green、purple、orange，记录是否显式着色 |
| GlossBadge | 非空文本 Mark，保存 id、shape、body 和颜色语义。排斥另一个 GlossBadge，可与同范围荧光笔合并，禁止把外层色延伸到相邻词 |
| AnchorBadge | 行内 atom，保存 mode、shape、id、body 和可选色。逻辑位置跟随事务映射，行末球由独立覆盖层定位，同一行按文档顺序排列，拥挤时收成数量按钮 |
| InlineMath、BlockMath | TeX 为唯一持久值，KaTeX 渲染，错误原文留在编辑框中可修正 |
| FigureImage | 块级原子节点，属性和图注见第 4 节 |

复用 BadgeEditorModal 编辑，BadgeLayer 与 usePreviewBadges 保留阅读导航，新增位置适配器将文档位置映射到视口坐标。滚动、换行、字体加载和容器变宽后合并到下一动画帧重测。BadgePopover 继续按 `renderMarkdown(body, { badgeBody: true })` 渲染 Markdown 与 KaTeX，沿用 DOMPurify，不允许在弹层递归创建交互标记。

### 3.4 Markdown ↔ Tiptap JSON 无损协议

**数据边界**。Note.content 与 RemoteNoteRow.content 仍为 Markdown 字符串，Tiptap JSON 只在编辑会话内存在。禁止从渲染后的 HTML 反推源码。首次打开保存原始字符串、块源区间和语义指纹，解析或切换视图不产生 localRevision。未编辑内容逐字节返回，包括 CRLF、空行、缩进和未知语法。修改时只重写变更块及必要的列表或表格边界，拼接后重解析，对比正文、标记、图片、公式和结构。无法证明等价时保留原文和编辑草稿，阻止覆盖与同步，提供下载及旧内核恢复入口。历史未知 HTML 作为不可执行的保真片段保存。

**读取顺序**。先隔离围栏、行内代码、数学、转义和 URL，再调用 highlight.ts 的 findHighlightRanges、parseMarkOpen、mergeGlossHighlight 与 badges.ts 的 collectBadges。普通 `==文字==` 为黄色，扩展属性使用 `<mark>`。只对完全同范围且单一词解的历史嵌套合并，保留 explicitColor，未指定颜色的词解不得误添黄色底。历史带正文的留言或答案保留原范围和文本，不能直接丢成空锚点。编辑器内用关联范围记录原选词，范围删除时明确提示是否保留批注。

**写回规则**。新普通黄色可写 `==词==`，多色与标记复用 markPrefix 和闭合标签。data-body 按现有 URI 编码一次，保留换行、引号、百分号与 emoji。id 遵守 `[\w-]{1,64}`，旧缺省 id 不因打开而补写。粘贴调用 dedupePastedBadges 与 uniqueBadgeId，保留原件，副本独立。以下为可读样例。

```md
遇到<mark data-color="blue" data-shape="dot" data-mode="gloss" data-id="g1" data-body="CPU">处理器</mark>，继续阅读。
提问<mark data-shape="question" data-mode="answer" data-id="a1" data-body="42"></mark>
```

对部分重叠的高亮，普通文本处分段，命中词解内部时提示扩展至完整词解或取消，不能生成交叉标签、拆出重复词解或跨段吞字。清除高亮只删除色彩，保留附着词解。markdown.ts 继续负责阅读、摘要、标签、图片引用和大纲提取。保存走原有本地持久化与 sync.ts 合并路径，上传替换需按最新版本映射，禁止异步结果覆盖新输入。

**不同出口**。export.ts 的 Markdown 用 staticBadges，HTML/PDF 用 printGloss，share.ts 的本地和云快照用 keepGloss 保留可打开的附着词解。答案均只输出 `〔答案已折叠〕`，留言转义为静态正文。禁止把原始答案放入隐藏 DOM、属性、搜索摘要或分享载荷。分享沿用 share 与 share_data 参数、本地 24000 字符上限、缺图占位、云端 shared-images 副本和 Fork 的内部图片校验。原始备份和主动查看源码是明确标示的私密出口。

### 3.5 必跑往返矩阵

每组执行原文 → JSON → 原文严格相等、局部编辑 → Markdown → JSON 语义等价、第二次保存稳定，并与旧阅读器、导出和分享交叉验证。

| 样本 | 必须断言 |
| --- | --- |
| 中文无空格、全角标点、emoji、CRLF、相邻粗斜体 | 光标和删除不切断字符，不增空格，未改块字节不变 |
| 六色、无色词解、内外两种同范围嵌套、相邻词解、半选跨界 | 单下划线，清色保词解，颜色不串到下一标记 |
| 含引号、百分号、Markdown、KaTeX 的批注及重复粘贴 | 正文只解码一次，旧 id 稳定，新副本唯一，弹层无脚本执行 |
| 空锚点、历史有选词答案、撤销与换笔记 | 锚点随编辑移动，答案重开折叠，MD、HTML、PDF 和两种分享均检索不到答案哨兵 |
| 行内代码、围栏 C/Python、数学、转义等号、GFM 表格与任务 | 不误解析标记，语言、对齐、勾选和列表起始值保留 |
| local-img、sb-img、标准 HTTPS、带 title 图、离线缺图 | 引用可提取和替换，图注不丢，分享无私有路径，Fork 拒绝伪造内部引用 |
| 未知标签、畸形属性、异常编码、异步远端冲突 | 不执行、不静默删除、不以陈旧 JSON 覆盖新版本 |

## 4. FigureImage 稳定图片块

借鉴 inkflow.page 的独立图片块体验。仅提升独占段落的图片，历史行内混排保持原位并保真。节点保存 src、alt、title、caption、比例、宽度档和对齐。NodeView 外框预留 aspect-ratio，未知尺寸用稳定占位，解码后记录比例并补偿视口锚点。拖动仅在手柄开始，按节点位置移动一次，输入、滚动、选择均不切换源码。点击图片打开灯箱，支持缩放、Esc、返回原焦点。

- 悬停或键盘聚焦展示窄、中、全宽及左、中、右对齐，还有替换、删除。触屏点选显示同组菜单。替换沿用图注，失败保持旧图。删除走现有引用检查，不能误删其他笔记使用的图片。
- atom 内图注用独立输入框，阻止编辑事件穿透，组合输入结束后以属性事务提交，Esc 还原。新图默认将单行图注写作 `![示意图](url "图注")`，alt 保持无障碍描述。历史 title 原样保留，若另设图注则另起相邻斜体段并以版本化注释标明归属。扩展注释如 `<!--foliotip-figure:v1 width=mid align=center caption=next-->` 只接受固定枚举，缺失时采用默认布局。纯 MD 导出剥离布局注释，保留标准图片和可读图注，避免重复显示。
- 现有 extractMarkdownImageRefs 与 replaceMarkdownImageRef 只支持有限双引号 title。实施前统一 images.ts、markdown.ts、share.ts 的解析与替换测试。含双引号或换行的图注走独立段，禁止破坏私图匹配。阅读与打印使用同一图注规则。
- 粘贴、拖放和文件选择统一经 images.ts 的 saveImageLocally 校验压缩，现有限制为原图 10 MB、压缩后 5 MB、最大宽 1920。先写 local_images，再插入 `local-img://<id>`。登录后 uploadLocalImageIdempotent 写私有 note-images 的 `<uid>/<localId>.<ext>`，替换为 `sb-img://<path>`。image_cache 以 path 缓存 Blob，上限 150 MB。临时对象 URL 仅用于显示，卸载释放。上传失败可重试，节点已删除则忽略回调，离线缺图保留占位。

## 5. 输入入口与命令分配

当前 EditorToolbar 有 11 个 FormatAction 加标记、高亮、插图三个独立入口。所有入口共享同一命令与可用性判断，Phase 1 适配 CM6，Phase 2 替换事务实现。

| 原功能 | 层级 | 新入口 |
| --- | --- | --- |
| h1 一级标题 | 块 | / 与更多转 H1 |
| h2 二级标题 | 块 | / 与更多转 H2 |
| bold 加粗 | 行内 | B、移动栏、Ctrl/Cmd+B |
| italic 斜体 | 行内 | I、Ctrl/Cmd+I |
| quote 引用 | 块 | /、段旁 + |
| code 行内代码 | 行内 | </> |
| codeblock 代码块 | 块 | /dm、段旁 + |
| math 行内公式 | 行内 | Σ |
| mathblock 公式块 | 块 | /gs、段旁 + |
| task 任务清单 | 块 | /、输入规则 |
| link 链接 | 行内 | 更多、拟改 Ctrl/Cmd+Shift+K |
| 高亮及清除 | 行内 | 荧光笔、Ctrl/Cmd+Shift+H |
| 插标记 | 选词或锚点 | 词解/标记、Ctrl/Cmd+Shift+M、/da |
| 插入图片 | 块 | /tp、移动栏、粘贴或拖入 |

### 桌面 BubbleMenu

仅编辑状态的非空文本选择显示，固定单行圆角胶囊 `[ B ] [ I ] [ 荧光笔▾ ] | [ 词解/标记 ] | [ </> ] [ Σ ] [ ⋯ ]`。七槽各 32 px，六间隙各 3 px，左右各 8 px，分隔线绘在间隙中，合计 258 × 36 px，严格限制宽 245–270 px。箭头并入色笔槽，图标不带常驻文字，禁止折行和平铺色盘。

色盘和更多互斥。色盘含六色与清除，更多含超链接、删除线、转段落/H1/H2/H3 和清除格式，清除格式保留批注数据。用选区首尾可见矩形定位，边距 8 px，顶部不足转下方，二级菜单按视口翻转。按下按钮保留选区书签，事务后重新映射，Esc 逐层退出，外点关闭。提供 aria-label、按下状态与键盘导航。

### 移动端

视口小于 640 px 或触控输入时禁用选区上方气泡，保留系统拷贝、粘贴操作。编辑聚焦显示键盘上方 40 px 单行吸底栏，依次加粗、荧光笔、词解、插图、+ 插入块，其余命令轻横滑可达。使用 visualViewport 的 resize 和 scroll 更新偏移，处理安全区、横屏及键盘收起，正文留底部滚动空间，避免重复补偿。触控点击保留选区，阅读时完全隐藏。

### 斜杠菜单与段旁入口

空段或段首输入 / 触发，代码、公式、链接和中文组词中跳过。桌面段左隐形 + 在悬停或键盘聚焦显现，不占正文宽度。二者与移动 + 共用 250 px 宽、最大高 288 px 的滚动菜单（允许 240–260 px、280–300 px），底部空间不足自动向上翻转。按中文名、全拼和首字母过滤，词典覆盖图片 tupian /tp、表格 biaoge /bg、公式 gongshi /gs、折叠答案 daan /da、代码块 daimakuai /dm，以及标题、列表、引用、分隔线和留言。↑/↓ 移动，Enter 确认并只替换触发串，Esc 关闭保留原字，取消文件选择不吞输入。

## 6. 侧边栏双视图与零迁移目录

Sidebar 顶部保留全部笔记、置顶、标签、回收站。沿用 SidebarFilter 的 all、pinned、trash，标签独立筛选。建议默认宽 248 px，可用 Ctrl/Cmd+反斜杠收起，窄屏覆盖式抽屉。Flat/Tree 切换保持当前笔记、过滤条件及各自滚动位置。

- **Flat 简略列表**。isPinned 优先，再按 updatedAt 倒序，id 稳定打破平局。展示标题、单行安全摘要、少量标签、时间及待同步提示。普通列表排除 isDeleted。
- **Tree 工作树**。按 Note.folder 字符串拆分，如 `学习/操作系统/中断` 逐段构造 Map，节点按完整路径索引，显示子树去重笔记数。空串归未分组，RemoteNoteRow.folder 缺失视为空。单层原样兼容，历史含斜杠值只做虚拟分层，打开不改库。新段去首尾空白，拒绝空段、斜杠、点路径和同级重名，异常旧路径保留原值并提示整理。
- 新建空子目录复用 db.ts 的 getCustomFolders、saveCustomFolders 与本地 `inkflow_custom_folders`。空目录无法跨设备同步，目录下有笔记后由路径重建。展开集合按用户与路径本地保存，支持全部折叠和定位当前笔记。
- 重命名或移动 P 时仅匹配 `folder === P` 或以 `P + '/'` 开头，保留后缀，禁止移动到自身子树，预览冲突数量。删除目录默认将直属笔记移到父级，子树去掉该段，根级回未分组，碰撞先解决。显示回收站受影响项，禁止删除笔记。拖拽笔记只改变该笔记 folder，键盘和移动端通过 TopBar 移动菜单完成。
- 按当前所有者锁定批次，先保存脏稿并捕获旧路径及 localRevision，再用 putNotes 批量落盘，逐条递增 localRevision、更新 updatedAt、标记 pending，保留 serverVersion。持久化成功后更新界面与本地目录，失败恢复原状态。localStorage 与 IndexedDB 不共事务，保留可恢复操作清单。远端仍按笔记同步，冲突逐条处理，撤销仅回滚未再次修改的条目。无需新增表、列或 RPC。

## 7. 其他高价值体验

1. **命令面板**。Ctrl/Cmd+K 当前用于链接，迁移时同步修改快捷键、提示和测试，面板保留「插入链接」。本地增量索引标题、正文、文件夹、标签和可见批注内容，高亮命中片段，结果跳至块或批注。折叠答案不索引正文，切换账号清空旧索引。
2. **聚焦与大纲**。打字机模式可选，输入时将当前行保持在视口中部，手动滚动暂停。H1/H2 折叠范围止于下个同级或更高级标题。OutlinePanel 使用 HeadingItem 的 id、level、text、line 与编辑器位置映射，区分大纲树收起与正文折叠，跳转展开必要祖先。状态按笔记本地保存，不影响导出。
3. **时光机**。在空闲、批量操作前和冲突前保存去重的本地 Markdown 快照，按账号、笔记和版本隔离，设数量与空间上限，恢复为新副本。提示图片缓存可能被淘汰。目录零迁移与本地快照新增存储分开评审。
4. **整库 ZIP 与导入**。按 folder 生成相对目录，标题清理非法字符并以短 id 消歧。清单记录原路径、标签、置顶、回收站、图片引用与校验值，私密原文保留答案。图片去重写入 assets，补拉缺图并列出失败项，排除会话和待删除队列。恢复时拒绝路径穿越、过量解压及损坏文件，预览后导入新 id。支持选择 Typora / Obsidian 的 .md 文件夹，按相对路径解析附件，识别可唯一定位的 Wiki 图片嵌入，其他扩展和 front matter 保真保留并出具报告。取消或失败可按批次撤销。
5. **开源准备**。项目已正式定名为 **FolioTip · 叶笺**。由于 `main` 有线上用户，Phase 1–5 的每次改造均须使用独立分支并通过 PR 评审，不直接覆盖线上稳定版。后续检查 manifest、示例笔记、截图与部署地址去个人化。核对依赖和字体许可后由维护者选 MIT 或 Apache-2.0 并补 LICENSE。提供中英 README、离线写作与标记交互动图、部署按钮、隐私边界和恢复步骤。公共 Demo 免登录、无预置个人云配置，示例笔记可重置，清除示例不得影响用户笔记。

## 8. 分阶段实施与验收

每阶段合入前执行 `npm run typecheck`、`npm test`（vitest run）、`npm run build`（tsc -b && vite build）。每阶段还须在桌面浏览器和 iOS Safari、Android Chrome 实机验证，至少覆盖一次 PWA 离线重开、中文输入法、触控与键盘操作。以下为后续门禁，本期文档不宣称已完成这些验证。

| 阶段 | 模块范围 | 主要风险 | 除共同门禁外的放行条件 |
| --- | --- | --- | --- |
| 1 | TopBar、EditorToolbar、MarkdownEditor、MarkdownPreview、ViewMode | 旧偏好失效、入口遗漏、选区丢失 | 四种旧值迁移，14 项功能可达，桌面测量七槽尺寸，手机原生菜单不遮挡，切换后草稿与选区保留 |
| 2 | 新 Tiptap 适配层、cmLivePreview、highlight、badges、BadgeLayer、BadgePopover、images、markdown、export、share | Markdown 损坏、答案泄漏、图片漂移与撤销错乱 | 第 3.5 节全绿，长文连续输入和图片延迟加载无锚点跳变。先影子解析再按笔记启用，失败回 CM6，稳定后才移除旧内核 |
| 3 | Sidebar、TopBar、OutlinePanel、db、sync、命令面板 | 前缀误匹配、跨账号污染、并发变更 | 学习与学习计划互不影响，嵌套目录离线改名并重连、双端冲突、回收站还原及键盘跳转均通过 |
| 4 | 版本快照、导入导出、CloudSyncModal、supabase、Vite 配置与独立边缘代理 | 缺图、错误项目、令牌暴露 | ZIP 恢复比对正文与图片，模拟配额满和中断。先交付 [4A 向导与部署](./supabase-onboarding-design.md)，再按 4B 授权门禁灰度 |
| 5 | PWA、主题与排版、性能、README、LICENSE、Demo | 旧缓存、移动端退化和个人数据外泄 | 旧版升级保留本地库，四主题及窄屏无裁切，长文性能与旧版对照，干净浏览器可免登录体验并独立完成部署与恢复 |
