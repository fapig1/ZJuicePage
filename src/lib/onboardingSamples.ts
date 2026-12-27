import { markPrefix, type Badge } from './highlight'
import { generateId } from './utils'
import type { Note } from '../types/note'

function mark(mode: Badge['mode'], body: string, text = '') {
  const color = mode === 'answer' ? 'blue' : mode === 'note' ? 'orange' : undefined
  const shape = mode === 'answer' ? 'question' : mode === 'note' ? 'star' : 'dot'
  return markPrefix(color, { mode, body, shape, id: 'guide-' + mode }) + text + '</mark>'
}
export const samples = [
  [
    '欢迎使用 FolioTip · 叶笺',
    '指南',
    `## 30 秒，读一页会回应的笔记

点点下划线上的 ${mark('gloss', '', '双向实时词典')}（手机编辑态可点底栏「词解」或切至纯净阅读查看），再选「词典详情 ↗」，把解释留在右边。

小问题 · 一分钟的半分钟有几秒？点右侧答案球揭晓。${mark('answer', '30 秒。刚好够读完这一页！')}

这一行的末尾，还藏着一张页边便笺。${mark('note', '把疑问留在原句旁，下一次读到这里再回答。')}

> [!TIP]
> 划选一个词，给它添上你自己的词解。

公式也能落在行间：$E = mc^2$。

$$
a^2 + b^2 = c^2
$$

| 想做什么 | 试一试 |
| --- | --- |
| 找到下一章 | 打开「指南」合卷连读 |
| 再看提示 | 点击顶栏的 ? |

试试按 \`Alt+↑/↓\` 挪动这一段。

把左侧六点抓手拖到屏幕右边缘，分屏对照。`,
  ],
  [
    '进阶工作流：双栏、词典与合卷',
    '指南',
    `## 让两页笔记一起工作

打开 [[双向实时词典]]，把词条拖到右侧，左边继续整理讲义。

用 \`Ctrl/Cmd+K\` 搜索全库，按 \`Ctrl/Cmd+Shift+D\` 克隆当前块，换个角度再写一次。

回到文库的「指南」，选择合卷连读。用上一章、下一章，或方括号键翻页。`,
  ],
  [
    '跨设备云同步与本地备份指南',
    '指南',
    `## 先写下来，再决定放在哪里

无需注册，离线也能写，笔记保存在当前浏览器。

从左下角或顶栏打开云同步，创建自己的免费 Supabase 项目，运行初始化 SQL，再填公开密钥并自检。用笔记账号登录后即可同步。

改稿前可用本地时光机回看快照。更换设备或清理浏览器数据前，请导出整库 ZIP 并妥善保管。`,
  ],
  [
    '双向实时词典',
    '词典/指南',
    `同一个词，只写一次释义。讲义中的空白词解会实时引用这里的首段，词典也会列出引用它的讲义。

## 核心机制

改写第一段，再点讲义里的下划线，看看浮窗有什么变化。

## 在右侧分栏这样用

从词解打开词典详情，在右边读长解释，再从「见于」返回原句。

\`\`\`md
[[词条名称]]
\`\`\``,
  ],
]
export function sampleNote(index: number): Note {
  const [title, folder, content] = samples[index]
  const time = new Date(Date.now() - index * 60000).toISOString()
  return {
    id: generateId(),
    title,
    folder,
    content,
    createdAt: time,
    updatedAt: time,
    isSeed: true,
    isPinned: index === 0,
    isDeleted: false,
    tags: ['指南'],
    ownerId: null,
    serverVersion: null,
    serverUpdatedAt: null,
    syncStatus: 'pending',
    localRevision: 1,
    lastSyncedAt: null,
  }
}
