import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OutlinePanel } from '../components/OutlinePanel'
import { getFoldableOutlineKeys, getVisibleOutlineRows } from '../lib/outline'
import type { HeadingItem } from '../types/note'

function h(level: number, text: string, line: number): HeadingItem {
  return {
    id: `h-${line}`,
    level,
    text,
    line,
  }
}

describe('outline hierarchy and folding helpers', () => {
  it('computes canFold, descendantCount, and foldKeys for H1/H2/H3 including leaves', () => {
    const headings = [
      h(1, '第一章', 1),
      h(2, '第一节', 3),
      h(3, '小节 A', 5),
      h(2, '叶子第二节', 7),
      h(1, '叶子第二章', 9),
    ]

    const rows = getVisibleOutlineRows(headings, new Set())
    expect(rows.map((r) => ({
      text: r.heading.text,
      originalIndex: r.originalIndex,
      foldKey: r.foldKey,
      canFold: r.canFold,
      descendantCount: r.descendantCount,
      isCollapsed: r.isCollapsed,
    }))).toEqual([
      {
        text: '第一章',
        originalIndex: 0,
        foldKey: '1:第一章#0',
        canFold: true,
        descendantCount: 3,
        isCollapsed: false,
      },
      {
        text: '第一节',
        originalIndex: 1,
        foldKey: '2:第一节#0',
        canFold: true,
        descendantCount: 1,
        isCollapsed: false,
      },
      {
        text: '小节 A',
        originalIndex: 2,
        foldKey: '3:小节 A#0',
        canFold: false,
        descendantCount: 0,
        isCollapsed: false,
      },
      {
        text: '叶子第二节',
        originalIndex: 3,
        foldKey: '2:叶子第二节#0',
        canFold: false,
        descendantCount: 0,
        isCollapsed: false,
      },
      {
        text: '叶子第二章',
        originalIndex: 4,
        foldKey: '1:叶子第二章#0',
        canFold: false,
        descendantCount: 0,
        isCollapsed: false,
      },
    ])

    expect(getFoldableOutlineKeys(headings)).toEqual(['1:第一章#0', '2:第一节#0'])
  })

  it('supports skipped H1 -> H3 levels and orphan top-level H2 -> H3 headings', () => {
    const headings = [
      h(2, '孤儿二级', 1),
      h(3, '孤儿子级', 3),
      h(1, '跳级一级', 5),
      h(3, '跳级三级 A', 7),
      h(3, '跳级三级 B', 9),
      h(1, '后续一级', 11),
    ]

    expect(getFoldableOutlineKeys(headings)).toEqual(['2:孤儿二级#0', '1:跳级一级#0'])

    const collapsed = new Set(['2:孤儿二级#0', '1:跳级一级#0'])
    const rows = getVisibleOutlineRows(headings, collapsed)
    expect(rows.map((r) => [r.heading.text, r.originalIndex, r.descendantCount, r.isCollapsed])).toEqual([
      ['孤儿二级', 0, 1, true],
      ['跳级一级', 2, 2, true],
      ['后续一级', 5, 0, false],
    ])
  })

  it('assigns distinct foldKeys to duplicate headings and folds them independently', () => {
    const headings = [
      h(1, '总结', 1),
      h(2, '要点', 3),
      h(1, '总结', 5),
      h(2, '要点', 7),
      h(3, '细节', 9),
    ]

    expect(getFoldableOutlineKeys(headings)).toEqual([
      '1:总结#0',
      '1:总结#1',
      '2:要点#1',
    ])

    const rows = getVisibleOutlineRows(headings, new Set(['1:总结#0']))
    expect(rows.map((r) => [r.heading.text, r.foldKey, r.originalIndex, r.isCollapsed])).toEqual([
      ['总结', '1:总结#0', 0, true],
      ['总结', '1:总结#1', 2, false],
      ['要点', '2:要点#1', 3, false],
      ['细节', '3:细节#0', 4, false],
    ])
  })

  it('preserves originalIndex and nested H2 fold state across H1 collapse and expand', () => {
    const headings = [
      h(1, '一', 1),
      h(2, '一-1', 3),
      h(3, '一-1-a', 5),
      h(2, '一-2', 7),
      h(1, '二', 9),
    ]

    const foldedBoth = new Set(['1:一#0', '2:一-1#0'])
    expect(getVisibleOutlineRows(headings, foldedBoth).map((r) => [r.heading.text, r.originalIndex])).toEqual([
      ['一', 0],
      ['二', 4],
    ])

    const unfoldParent = new Set(foldedBoth)
    unfoldParent.delete('1:一#0')
    expect(
      getVisibleOutlineRows(headings, unfoldParent).map((r) => [
        r.heading.text,
        r.originalIndex,
        r.isCollapsed,
        r.descendantCount,
      ]),
    ).toEqual([
      ['一', 0, false, 3],
      ['一-1', 1, true, 1],
      ['一-2', 3, false, 0],
      ['二', 4, false, 0],
    ])
  })
})

describe('OutlinePanel heading folding UI', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  function mount(element: React.ReactElement) {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    if (!container) {
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
    }
    act(() => {
      root?.render(element)
    })
  }

  function getDesktopPanel(): HTMLElement {
    const el = container?.querySelector('.outline-float') as HTMLElement | null
    expect(el).not.toBeNull()
    return el!
  }

  function getHeadingTexts(panel: HTMLElement): string[] {
    return Array.from(panel.querySelectorAll('.outline-row button[title]'))
      .filter(
        (btn) =>
          !btn.hasAttribute('aria-expanded') &&
          btn.getAttribute('aria-label') !== '全部折叠' &&
          btn.getAttribute('aria-label') !== '全部展开',
      )
      .map((btn) => btn.getAttribute('title') || '')
  }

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

  it('only shows shape filters under marks and filters entries by the selected shape', () => {
    const content = '<mark data-shape="star" data-mode="note" data-body="A">Alpha</mark> ' +
      '<mark data-shape="dot" data-mode="note" data-body="B">Beta</mark>'
    mount(<OutlinePanel isOpen content={content} headings={[h(1,'章节',1)]} onSelectHeading={vi.fn()} onClose={vi.fn()} />)
    const panel = getDesktopPanel()
    expect(panel.querySelector('[aria-current="location"]')?.textContent).toBe('章节')
    expect(panel.querySelector('.outline-shapes')).toBeNull()
    const tabs = panel.querySelectorAll<HTMLButtonElement>('.outline-head button[aria-pressed]')
    act(() => tabs[1].click())
    expect(panel.querySelectorAll('.outline-shapes button[aria-pressed=false]')).toHaveLength(6)
    expect(panel.querySelectorAll('.mark-entry')).toHaveLength(2)
    const star = panel.querySelector<HTMLButtonElement>('button[aria-label="star"]')!
    act(() => star.click())
    expect(star.getAttribute('aria-pressed')).toBe('true')
    expect(panel.querySelectorAll('.mark-entry')).toHaveLength(1)
    expect(panel.querySelector('.mark-entry')?.textContent).toContain('Alpha')
    act(() => star.click())
    expect(star.getAttribute('aria-pressed')).toBe('false')
    expect(panel.querySelectorAll('.mark-entry')).toHaveLength(2)
    act(() => tabs[0].click())
    expect(panel.querySelector('.outline-shapes')).toBeNull()
  })

  it('folds H1 and H2 independently, updates aria attributes and badge, and avoids nested buttons', () => {
    const headings = [
      h(1, '第一章', 1),
      h(2, '第一节', 3),
      h(3, '小节 A', 5),
      h(2, '第二节', 7),
      h(1, '第二章', 9),
    ]
    const onSelectHeading = vi.fn()
    const onClose = vi.fn()

    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-a"
        headings={headings}
        onSelectHeading={onSelectHeading}
        onClose={onClose}
      />,
    )

    const panel = getDesktopPanel()
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第一节', '小节 A', '第二节', '第二章'])
    expect(container!.querySelector('button button')).toBeNull()

    // Collapse H2 first
    const foldH2 = panel.querySelector('button[aria-label="折叠 第一节"]') as HTMLButtonElement
    expect(foldH2.getAttribute('aria-expanded')).toBe('true')
    act(() => {
      foldH2.click()
    })

    expect(onSelectHeading).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第一节', '第二节', '第二章'])
    const expandH2 = panel.querySelector('button[aria-label="展开 第一节"]') as HTMLButtonElement
    expect(expandH2.getAttribute('aria-expanded')).toBe('false')
    expect(panel.querySelector('[aria-label="已折叠 1 个子标题"]')?.textContent).toBe('1')

    // Collapse H1, hiding both H2 siblings and H3
    const foldH1 = panel.querySelector('button[aria-label="折叠 第一章"]') as HTMLButtonElement
    act(() => {
      foldH1.click()
    })

    expect(onSelectHeading).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])
    const expandH1 = panel.querySelector('button[aria-label="展开 第一章"]') as HTMLButtonElement
    expect(expandH1.getAttribute('aria-expanded')).toBe('false')
    expect(panel.querySelector('[aria-label="已折叠 3 个子标题"]')?.textContent).toBe('3')
    expect(container!.querySelector('button button')).toBeNull()

    // Selecting heading after collapsed section must pass exact full-list originalIndex (4)
    const secondChapterBtn = panel.querySelector('button[title="第二章"]') as HTMLButtonElement
    act(() => {
      secondChapterBtn.click()
    })
    expect(secondChapterBtn.getAttribute("aria-current")).toBe("location")
    expect(onSelectHeading).toHaveBeenCalledWith(headings[4], 4)

    // Expanding H1 restores H2 still collapsed
    act(() => {
      expandH1.click()
    })
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第一节', '第二节', '第二章'])
    expect(
      panel.querySelector('button[aria-label="展开 第一节"]')?.getAttribute('aria-expanded'),
    ).toBe('false')
  })

  it('keeps collapsed sections folded when line numbers and ids shift', () => {
    const initial = [h(1, '第一章', 1), h(2, '子标题', 3), h(1, '第二章', 5)]
    const shifted = [h(1, '第一章', 11), h(2, '子标题', 13), h(1, '第二章', 15)]

    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-shift"
        headings={initial}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    const panel = getDesktopPanel()
    const firstRowBefore = panel.querySelector('button[title="第一章"]')?.parentElement
    act(() => {
      ;(panel.querySelector('button[aria-label="折叠 第一章"]') as HTMLButtonElement).click()
    })
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])

    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-shift"
        headings={shifted}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])
    expect(
      panel.querySelector('button[aria-label="展开 第一章"]')?.getAttribute('aria-expanded'),
    ).toBe('false')
    expect(panel.querySelector('button[title="第一章"]')?.parentElement).toBe(firstRowBefore)
  })

  it('isolates fold state per noteId and restores previous note state when switching back', () => {
    const headings = [h(1, '第一章', 1), h(2, '子标题', 3), h(1, '第二章', 5)]

    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-1"
        headings={headings}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    const panel = getDesktopPanel()
    act(() => {
      ;(panel.querySelector('button[aria-label="折叠 第一章"]') as HTMLButtonElement).click()
    })
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])

    // Switching to note-2 starts expanded
    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-2"
        headings={headings}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(getHeadingTexts(panel)).toEqual(['第一章', '子标题', '第二章'])

    // Switching back to note-1 restores its collapsed state
    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-1"
        headings={headings}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])
  })

  it('toggles all foldable headings from header button and hides button when none are foldable', () => {
    const foldableHeadings = [
      h(1, '第一章', 1),
      h(2, '第一节', 3),
      h(3, '小节 A', 5),
      h(1, '第二章', 7),
      h(2, '第二节', 9),
    ]

    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-all"
        headings={foldableHeadings}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    const panel = getDesktopPanel()
    const collapseAllBtn = panel.querySelector(
      'button[aria-label="全部折叠"]',
    ) as HTMLButtonElement | null
    expect(collapseAllBtn).not.toBeNull()

    act(() => {
      collapseAllBtn?.click()
    })
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])

    const expandAllBtn = panel.querySelector(
      'button[aria-label="全部展开"]',
    ) as HTMLButtonElement | null
    expect(expandAllBtn).not.toBeNull()

    act(() => {
      expandAllBtn?.click()
    })
    expect(getHeadingTexts(panel)).toEqual(['第一章', '第一节', '小节 A', '第二章', '第二节'])

    // No foldable headings (only leaf H1 and H3) -> header toggle button hidden
    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-flat"
        headings={[h(1, '唯一一级', 1), h(1, '另一个一级', 3)]}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(panel.querySelector('button[aria-label="全部折叠"]')).toBeNull()
    expect(panel.querySelector('button[aria-label="全部展开"]')).toBeNull()
  })

  it('flips header button to 全部展开 when all visible top-level H1s are manually folded with hidden H2s', () => {
    const headings = [
      h(1, '第一章', 1),
      h(2, '第一节', 3),
      h(3, '小节 A', 5),
      h(1, '第二章', 7),
      h(2, '第二节', 9),
      h(3, '小节 B', 11),
    ]

    mount(
      <OutlinePanel
        isOpen={true}
        noteId="note-nested-all"
        headings={headings}
        onSelectHeading={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    const panel = getDesktopPanel()
    expect(panel.querySelector('button[aria-label="全部折叠"]')).not.toBeNull()

    // Manually fold only top-level H1 headings, leaving nested H2 keys absent from collapsedSet
    act(() => {
      ;(panel.querySelector('button[aria-label="折叠 第一章"]') as HTMLButtonElement).click()
    })
    expect(panel.querySelector('button[aria-label="全部折叠"]')).not.toBeNull()

    act(() => {
      ;(panel.querySelector('button[aria-label="折叠 第二章"]') as HTMLButtonElement).click()
    })

    expect(getHeadingTexts(panel)).toEqual(['第一章', '第二章'])
    expect(panel.querySelector('button[aria-label="全部折叠"]')).toBeNull()

    const expandAllBtn = panel.querySelector(
      'button[aria-label="全部展开"]',
    ) as HTMLButtonElement | null
    expect(expandAllBtn).not.toBeNull()

    act(() => {
      expandAllBtn?.click()
    })
    expect(getHeadingTexts(panel)).toEqual([
      '第一章',
      '第一节',
      '小节 A',
      '第二章',
      '第二节',
      '小节 B',
    ])
    expect(panel.querySelector('button[aria-label="全部折叠"]')).not.toBeNull()
  })
})
