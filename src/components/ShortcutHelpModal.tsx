import { PenLine, MessageCircle, BookOpen, Columns2, Library, Cloud } from 'lucide-react'
import { useState, useLayoutEffect, useRef } from 'react'
const groups = [
  [
    '块级写作与排版',
    '移动当前块|Alt ↑ / ↓',
    '克隆当前块|Ctrl Shift D',
    '正文与标题|Ctrl (Alt) 0–3',
    '撤销|Ctrl Z',
  ],
  [
    '多标签与历史导航',
    '上一个 / 下一个标签|Alt [ / ]',
    '后退 / 前进|Alt ← / →',
    '快捷键速查|? 或 Ctrl /',
    '关闭浮卡|Esc',
  ],
  ['双栏对照与词典', '固定当前块|Alt Shift P', '查看词解|点击词解', '查阅学科词典|词解 → 词典'],
  [
    '搜索、大纲与合卷连读',
    '全局搜索|Ctrl K',
    '上一章 / 下一章|[ / ]',
    '目录大纲 / 编辑本章|O / E',
    '退出合卷|Esc',
  ],
]
const cards = [
  [PenLine, '实时写作与纯净阅读', '输入即渲染，用 / 插入块。切到纯净阅读，划词即可批注。'],
  [
    MessageCircle,
    '词解、留言与折叠答案',
    '划词添加词解，点行尾小球读留言。答案默认折叠，想好再看。',
  ],
  [
    BookOpen,
    '学科词典与单源同步',
    '将词解建入「词典/学科」，改一次词条，各篇讲义的空词解同步更新。',
  ],
  [Columns2, '右侧按需双栏对照', '拖动笔记、标签或段落的六点抓手到右边缘，边读讲义边查词条。'],
  [Library, '目录合卷连读与全键盘', '打开目录合卷通读。Alt+↑/↓ 挪块，Alt+←/→ 在历史中往返。'],
  [Cloud, '本地时光机与自带云端', '自动快照留存旧稿，整库 ZIP 随时备份。通过图文向导接入自己的 Supabase。'],
] as const
export function ShortcutHelpModal({
  close,
  cloud,
  samples,
  hasSamples,
}: {
  close: () => void
  cloud: () => void
  samples: (clear: boolean) => void
  hasSamples: boolean
}) {
  const [guide, set] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    ref.current?.showModal?.()
  }, [])
  return (
    <dialog
      ref={ref}
      className="shortcut-help"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <button className="btn btn-micro float-right" onClick={close} aria-label="关闭">
        ✕
      </button>
      <nav className="help-actions">
        <button aria-pressed={!guide} onClick={() => set(false)}>
          快捷键速查
        </button>
        <button aria-pressed={guide} onClick={() => set(true)}>
          功能上手与示例
        </button>
      </nav>
      {guide ? (
        <>
          <div>
            {cards.map(([Icon, title, body]) => (
              <section key={title}>
                <Icon size={19} color="var(--accent)" />
                <h3>{title}</h3>
                <span className="guide-copy">{body}</span>
              </section>
            ))}
          </div>
          <footer className="help-actions">
            <button className="btn btn-secondary" onClick={() => samples(false)}>重建互动示例</button>
            <button className="btn btn-secondary" data-tone="danger" disabled={!hasSamples} onClick={() => samples(true)}>
              清空示例笔记
            </button>
            <button className="btn btn-primary"
              onClick={() => {
                close()
                cloud()
              }}
            >
              配置云同步 →
            </button>
          </footer>
        </>
      ) : (
        <>
          <div>
            {groups.map(([title, ...items]) => (
              <section key={title}>
                <h3>{title}</h3>
                {items.map((item) => {
                  const [label, key] = item.split('|')
                  return (
                    <p key={label}>
                      {label}
                      <kbd>{key}</kbd>
                    </p>
                  )
                })}
              </section>
            ))}
          </div>
          <small>Mac 上使用 ⌘ 代替 Ctrl，⌥ 代替 Alt。浏览器占用数字键时可加按 Alt。</small>
        </>
      )}
    </dialog>
  )
}
