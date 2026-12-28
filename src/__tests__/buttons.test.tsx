import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Sidebar } from '../components/Sidebar'
import { DEFAULT_TYPOGRAPHY } from '../components/TypographyPopover'
import library from '../styles/library.css?raw'
import chapters from '../components/chapters.css?raw'
import top from '../components/TopBar.tsx?raw'
import glued from '../components/GluedReader.tsx?raw'
import gluedCss from '../components/glued.css?raw'
import outline from '../components/OutlinePanel.tsx?raw'
import scratch from '../components/ScratchpadWidget.tsx?raw'
import menus from '../components/editorMenus.css?raw'
import css from '../styles/buttons.css?raw'
import badge from '../components/BadgeEditorModal.tsx?raw'
import share from '../components/ShareModal.tsx?raw'
import backup from '../components/BackupModal.tsx?raw'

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
