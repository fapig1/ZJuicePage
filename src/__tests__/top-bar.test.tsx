import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TopBar } from '../components/TopBar'
import type { Note } from '../types/note'

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note-1',
    title: '手机端测试笔记',
    content: '# 标题\n正文',
    folder: '随记',
    tags: [],
    isPinned: false,
    isDeleted: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    localRevision: 1,
    serverVersion: null,
    serverUpdatedAt: null,
    ownerId: null,
    isSeed: false,
    syncStatus: 'pending',
    lastSyncedAt: null,
    ...overrides,
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('TopBar mobile header and action menu', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
  })

  it('renders compact mobile controls and wires all overflow actions cleanly', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const callbacks = {
      shortcuts: vi.fn(),
      onLibrary: vi.fn(),
      onCreateNote: vi.fn(),
      onToggleSidebar: vi.fn(),
      onToggleOutline: vi.fn(),
      onChangeViewMode: vi.fn(),
      onToggleFocusMode: vi.fn(),
      onTogglePin: vi.fn(),
      onMoveNoteToFolder: vi.fn(),
      onMoveToTrash: vi.fn(),
      onRestoreFromTrash: vi.fn(),
      onPermanentDelete: vi.fn(),
      onOpenShare: vi.fn(),
      onExport: vi.fn(),
    }

    act(() => {
      root?.render(
        <TopBar
          note={makeNote()}
          folders={['工作', '随记']}
          headingCount={2}
          sidebarOpen={false}
          outlineOpen={false}
          focusMode={false}
          viewMode="live"
          {...callbacks}
        />,
      )
    })

    const help = container.querySelectorAll<HTMLButtonElement>('button[aria-label="快捷键与上手指南"]')
    expect(help).toHaveLength(2)
    for (const button of help) {
      expect(button.classList.contains('lib-help')).toBe(true)
      act(() => button.click())
    }
    expect(callbacks.shortcuts).toHaveBeenCalledTimes(2)

    const mobileHeader = container.querySelector('header.grid') as HTMLElement | null
    expect(mobileHeader).not.toBeNull()

    const sidebarBtn = mobileHeader?.querySelector(
      'button[aria-label="展开侧边栏"]',
    ) as HTMLButtonElement | null
    const createBtn = mobileHeader?.querySelector(
      'button[aria-label="新建笔记"]',
    ) as HTMLButtonElement | null
    const moreBtn = mobileHeader?.querySelector(
      'button[aria-label="更多操作"]',
    ) as HTMLButtonElement | null

    expect(sidebarBtn).not.toBeNull()
    expect(createBtn).not.toBeNull()
    expect(container.querySelector('button[aria-label="立即双向同步"], button[title="立即双向同步"]')).toBeNull()
    expect(container.textContent).not.toContain('立即双向同步')
    expect(moreBtn).not.toBeNull()

    const modeLabels = Array.from(mobileHeader?.querySelectorAll('button') || [])
      .map((b) => b.textContent?.trim())
      .filter((t): t is string => Boolean(t))
    expect(modeLabels).toEqual(['实时编辑', '纯净阅读'])
    expect(mobileHeader?.nextElementSibling?.querySelector('.lib-home')?.textContent).toBe('文库')
    expect(mobileHeader?.querySelector('.segmented')?.children).toHaveLength(2)

    act(() => {
      sidebarBtn?.click()
      createBtn?.click()
    })
    expect(callbacks.onToggleSidebar).toHaveBeenCalledTimes(1)
    expect(callbacks.onCreateNote).toHaveBeenCalledTimes(1)

    const findMenuButton = (label: string) =>
      Array.from(mobileHeader?.querySelectorAll('button') || []).find((b) =>
        b.textContent?.includes(label),
      )

    // Pin action
    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('置顶笔记')?.click()
    })
    expect(callbacks.onTogglePin).toHaveBeenCalledTimes(1)

    // Folder switch action
    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('所属分组')?.click()
    })
    act(() => {
      findMenuButton('工作')?.click()
    })
    expect(callbacks.onMoveNoteToFolder).toHaveBeenCalledWith('工作')

    // Folder quick-create action
    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('所属分组')?.click()
    })
    const folderInput = mobileHeader?.querySelector(
      'input[placeholder="新分组名称…"]',
    ) as HTMLInputElement | null
    expect(folderInput).not.toBeNull()
    act(() => {
      if (folderInput) {
        setNativeInputValue(folderInput, '日记')
        folderInput.form?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        )
      }
    })
    expect(callbacks.onMoveNoteToFolder).toHaveBeenCalledWith('日记')

    // Outline, Focus mode, Export (.md / .html / .pdf), and Move to Trash
    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('文档大纲')?.click()
    })
    expect(callbacks.onToggleOutline).toHaveBeenCalledTimes(1)

    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('专注模式')?.click()
    })
    expect(callbacks.onToggleFocusMode).toHaveBeenCalledTimes(1)

    for (const [label, fmt] of [
      ['导出 Markdown', 'md'],
      ['导出独立网页', 'html'],
      ['导出 PDF', 'pdf'],
    ] as const) {
      act(() => {
        moreBtn?.click()
      })
      act(() => {
        findMenuButton(label)?.click()
      })
      expect(callbacks.onExport).toHaveBeenCalledWith(fmt)
    }

    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('分享笔记')?.click()
    })
    expect(callbacks.onOpenShare).toHaveBeenCalledTimes(1)

    act(() => {
      moreBtn?.click()
    })
    act(() => {
      findMenuButton('移入回收站')?.click()
    })
    expect(callbacks.onMoveToTrash).toHaveBeenCalledTimes(1)
  })
})
