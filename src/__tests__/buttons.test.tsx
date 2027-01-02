import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Sidebar } from '../components/Sidebar'
import { OutlinePanel } from '../components/OutlinePanel'
import { DEFAULT_TYPOGRAPHY } from '../components/TypographyPopover'
import library from '../styles/library.css?raw'
import chapters from '../components/chapters.css?raw'
import top from '../components/TopBar.tsx?raw'
import glued from '../components/GluedReader.tsx?raw'
import gluedCss from '../components/glued.css?raw'
import outline from '../components/OutlinePanel.tsx?raw'
import scratch from '../components/ScratchpadWidget.tsx?raw'
import menus from '../components/editorMenus.css?raw'
import libraryCss from '../styles/library.css?raw'
import css from '../styles/buttons.css?raw'
import indexCss from '../styles/index.css?raw'
import badge from '../components/BadgeEditorModal.tsx?raw'
import share from '../components/ShareModal.tsx?raw'
import backup from '../components/BackupModal.tsx?raw'

it('keeps space for sidebar actions at desktop and touch sizes', () => {
  expect(libraryCss).toMatch(/\.lib-row \.lib-name\s*\{[^}]*padding-right: 8px/)
  expect(css).toMatch(/\.folder-actions\s*\{[^}]*gap: 4px/)
  expect(css).toContain('padding-right: calc(var(--note-action-size) + 7px)')
  expect(css).toContain('--note-action-size: 24px')
  expect(css).toContain('--note-action-size: 36px')
})

it('选中目录的三键均可按顺序聚焦，只有删除使用危险色', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const name = '学习笔记/计算机系统基础'
  const props = {
    isOpen: true, width: 300, notes: [], folders: [name], folderCounts: { [name]: 1 },
    selectedFolder: name, filter: 'all', allTags: [], theme: 'light', searchQuery: '',
    syncSummary: { mode: 'local' }, typography: DEFAULT_TYPOGRAPHY, onExportFolder: vi.fn(),
  } as unknown as ComponentProps<typeof Sidebar>
  try {
    act(() => root.render(<Sidebar {...props} />))
    const buttons = [...host.querySelector('.folder-actions')!.querySelectorAll('button')]
    expect(buttons.map(b => b.ariaLabel)).toEqual(['导出整目录 ', '重命名分组 ', '删除分组 '].map(s => s + name))
    expect(buttons.map(b => b.dataset.tone)).toEqual([undefined, undefined, 'danger'])
    for (const b of buttons) {
      expect(b.classList.contains('btn-micro')).toBe(true)
      expect(b.tabIndex).toBe(0)
      b.focus()
      expect(document.activeElement).toBe(b)
    }
    buttons[0].click()
    expect(props.onExportFolder).toHaveBeenCalledWith(name)
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('交互状态排除禁用项，键盘进入目录时显示操作', () => {
  expect(css).toContain(':focus-visible')
  expect(css).toContain(':not(:hover, :focus-within)')
  expect(css).toMatch(/:is\(:disabled, \[aria-disabled="true"\]\)\s*\{[^}]*opacity: .45[^}]*cursor: default[^}]*transform: none[^}]*box-shadow: none/)
  for (const state of ['hover', 'active']) {
    expect(css).toContain(':not(:disabled, [aria-disabled="true"]):' + state)
  }
  expect(css).toContain('@media (hover: hover)')
  expect(css).toContain('prefers-reduced-motion: reduce')
  expect(css).not.toMatch(/brightness\(|color-mix\(|100dvh|&/)
})

it.each([['批注', badge], ['分享', share], ['备份', backup]])('%s 弹窗区分主次和风险', (_, source) => {
  expect(source).toContain('btn btn-primary')
  expect(source).toContain('btn btn-secondary')
  expect(source).toMatch(/btn btn-secondary[^"]*" data-tone="danger"/)
})

it('目录动作在桌面静止时释放宽度且保留 Tab 入口', () => {
  const collapsed = css.split('.group:not(:hover, :focus-within) > .folder-slot > .folder-actions {')[1].split('}')[0]
  expect(collapsed).toContain('width: 0')
  expect(collapsed).toContain('overflow: hidden')
  expect(collapsed).toContain('pointer-events: none')
  expect(collapsed).not.toMatch(/display:\s*none|visibility:\s*hidden/)
  expect(css).toMatch(/\.folder-actions button\.btn\.btn-micro\s*\{[^}]*width: 36px; height: 36px/)
})

it.each([
  [library, '.lib-modal button.btn-tool'],
  [chapters, '.tree-menu button.btn'],
])('菜单危险项与其他项目左对齐 %#', (sheet, selector) => {
  const rule = sheet.split(selector + ' {')[1].split('}')[0]
  expect(rule).toContain('display: flex')
  expect(rule).toContain('justify-content: flex-start')
  expect(rule).toContain('text-align: left')
})

it('分段控件只滑动纸面底片，保留每项的键盘焦点', () => {
  expect(css).toMatch(/\.segmented:has\([^{]+\)::before\s*\{[^}]*background: var\(--bg-surface\)[^}]*translateX/)
  expect(css).toMatch(/\.segmented > button:focus-visible\s*\{[^}]*outline: 2px solid/)
  expect(top.match(/segmented view-switch/g)).toHaveLength(2)
  expect(outline).toContain('segmented outline-switch')
})

it('只有轻功能胶囊抬升，导航与合卷使用语义类', () => {
  expect(css.match(/translateY\(-1px\)/g)).toHaveLength(1)
  expect(css).toMatch(/\.btn\.btn-pill[^{}]*:hover\s*\{[^}]*translateY\(-1px\)[^}]*box-shadow/)
  expect(library).not.toContain('translateY(-1px)')
  expect(gluedCss).not.toContain('nth-of-type(2)')
  for (const source of [top, glued, outline, scratch]) expect(source).toContain('btn btn-tool')
  expect(scratch).toContain('btn btn-pill')
  expect(outline).toContain('btn btn-micro')
  expect(top).toContain('btn btn-danger-solid')
})

it('更多格式与插入块菜单保持逐行排列，避免 H3 横向溢出', () => {
  expect(menus).toMatch(/\.ink-more button\.btn,\s*\.ink-blocks button\.btn\s*\{[^}]*display: flex;[^}]*width: 100%/)
})

it('大纲行独占底色，内层标题链接与展开箭头不叠加重复底色', () => {
  const linkRule = indexCss.split('.outline-row .heading-link {')[1].split('}')[0]
  expect(linkRule).toContain('--btn-over: transparent')
  expect(linkRule).toContain('--btn-down: transparent')
  expect(linkRule).toContain('--btn-ink: var(--accent)')

  const activeLinkRule = indexCss
    .split('.outline-row .heading-link.btn[aria-current="location"] {')[1]
    .split('}')[0]
  expect(activeLinkRule).toContain('background: transparent')
  expect(activeLinkRule).toContain('color: var(--accent)')
  expect(activeLinkRule).toContain('--btn-over: transparent')
  expect(activeLinkRule).toContain('--btn-down: transparent')

  const arrowRule = indexCss
    .split('.outline-row .btn.btn-micro[aria-expanded] {')[1]
    .split('}')[0]
  expect(arrowRule).toContain('color: var(--text-muted)')
  expect(arrowRule).toContain('--btn-over: var(--btn-neutral)')
  expect(arrowRule).toContain('--btn-down: var(--btn-neutral)')

  const expandedArrowRule = indexCss
    .split('.outline-row .btn.btn-micro[aria-expanded="true"]:not(:hover, :active) {')[1]
    .split('}')[0]
  expect(expandedArrowRule).toContain('background: transparent')

  // 下拉菜单与浮层触发键仍保留展开态强调底色。
  expect(css).toContain('[aria-expanded="true"]')

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    act(() =>
      root.render(
        <OutlinePanel
          isOpen
          noteId="n1"
          currentIndex={0}
          headings={[
            { id: 'h1', level: 1, text: '第一章', line: 1 },
            { id: 'h2', level: 2, text: '第一节', line: 3 },
            { id: 'h3', level: 1, text: '第二章', line: 5 },
            { id: 'h4', level: 2, text: '第二节', line: 7 },
          ]}
          onSelectHeading={vi.fn()}
          onClose={vi.fn()}
        />,
      ),
    )
    const activeRow = host.querySelector('.outline-row[data-active="true"]')!
    expect(activeRow).not.toBeNull()
    expect(activeRow.querySelector('.heading-link.btn.btn-tool[aria-current="location"]')).not.toBeNull()
    const firstArrow = activeRow.querySelector('.btn.btn-micro[aria-expanded="true"]')!
    expect(firstArrow).not.toBeNull()

    const collapseSecond = host.querySelector<HTMLButtonElement>('button[aria-label="折叠 第二章"]')!
    act(() => collapseSecond.click())
    const collapsedArrow = host.querySelector('button[aria-label="展开 第二章"]')!
    expect(collapsedArrow.classList.contains('btn')).toBe(true)
    expect(collapsedArrow.classList.contains('btn-micro')).toBe(true)
    expect(collapsedArrow.getAttribute('aria-expanded')).toBe('false')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('固定尺寸图标按钮不承载可见文案', async () => {
  const ts = await import('typescript')
  const sources = import.meta.glob<string>(['../**/*.tsx', '!../**/__tests__/**'], {
    query: '?raw', import: 'default', eager: true,
  })
  const violations: string[] = []
  for (const [path, source] of Object.entries(sources)) {
    if (!/btn-micro|btn-icon|theme-dot|dict-right/.test(source)) continue
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest)
    function visit(node: import('typescript').Node) {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === 'button' &&
          /\b(btn-micro|btn-icon|theme-dot|dict-right)\b/.test(node.openingElement.getText(file))) {
        function check(child: import('typescript').Node) {
          if (ts.isJsxElement(child) && /\bsr-only\b/.test(child.openingElement.getText(file))) return
          if (ts.isJsxAttribute(child)) return
          if (ts.isConditionalExpression(child)) {
            check(child.whenTrue)
            check(child.whenFalse)
            return
          }
          if ((ts.isJsxText(child) || ts.isStringLiteral(child)) && /[\p{L}\p{N}]/u.test(child.text)) {
            violations.push(path + ' ' + child.text)
          }
          ts.forEachChild(child, check)
        }
        node.children.forEach(check)
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  expect(violations).toEqual([])
  expect(css).toMatch(/button\.btn\.btn-compact\s*\{[^}]*width: auto;[^}]*white-space: nowrap;[^}]*flex: none;/)
})

it('keeps touch actions separated and cleanup confirmation buttons full height', async () => {
  const storage = (await import('../components/StoragePanel.tsx?raw')).default
  expect(storage).toContain('{scan && <button className="btn btn-secondary"')
  expect(library).toMatch(/\.lib-short\s*\{\s*gap: 4px/)
  expect(library).toMatch(/\.lib-short button\.btn\.btn-micro\s*\{\s*width: 36px;\s*height: 36px/)
  expect(library.replaceAll('\r\n', '\n')).toContain('button[data-tone="danger"] {\n    margin-left: 8px')
  expect(css).toContain('.outline-actions { gap: 8px; }')
  expect(css).toContain('.outline-actions button.btn.btn-micro { width: 36px; height: 36px; }')
})

it('仅弹层大纲使用高层级，桌面并排大纲恢复自动层级', () => {
  expect(libraryCss).toMatch(/\.outline-float\s*\{[^}]*z-index: 83;/)
  expect(libraryCss).toMatch(/\.outline-float\.outline-clear\s*\{[^}]*z-index: auto;/)
})

it('顶栏菜单位于编辑器浮动工具之上、移动侧栏之下', () => {
  const layer = Number(top.match(/className="topbar-shell [^"]*?\bz-\[(\d+)\]/)?.[1])
  expect(layer).toBeGreaterThan(32)
  expect(layer).toBeLessThan(40)
})

it('侧栏和大纲遮罩固定覆盖整个视口', () => {
  expect(libraryCss).toMatch(/\.lib-mask,\s*\.outline-mask,\s*\.lib-modal::backdrop\s*\{[^}]*position: fixed;[^}]*inset: 0;/)
  expect(libraryCss).toMatch(/\.outline-mask\s*\{[^}]*z-index: 82;/)
})
