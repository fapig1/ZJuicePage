import { useLayoutEffect, useRef } from 'react'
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
export function ShortcutHelpModal({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    ref.current?.showModal()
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
      <button className="float-right" onClick={close} aria-label="关闭">
        ✕
      </button>
      <h2>快捷键速查</h2>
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
    </dialog>
  )
}
