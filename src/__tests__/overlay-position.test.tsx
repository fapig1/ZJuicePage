import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { BadgeLayer } from '../components/BadgeLayer'
import { EditorToolbar } from '../components/EditorToolbar'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { collectBadges } from '../lib/badges'
import { markPrefix } from '../lib/highlight'
import {
  BUBBLE_GAP_DESKTOP,
  BUBBLE_GAP_TOUCH_ABOVE,
  BUBBLE_GAP_TOUCH_BELOW,
  BUBBLE_HEIGHT,
  calculateBadgePopoverPos,
  calculateSelectionBubblePos,
  calculateSubmenuPlacement,
  isTouchOrPenInput,
} from '../lib/overlayPosition'

const host = document.createElement('div')
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  document.body.append(host)
  root = createRoot(host)
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('overlayPosition helpers', () => {
  const badge = {
    rect: { left: 1080, right: 1104, top: 320, bottom: 344 },
    viewport: { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 },
    touch: false,
  }

  it('preserves the line-end anchor without an outline', () => {
    expect(calculateBadgePopoverPos({ ...badge, mode: 'note' }))
      .toEqual({ left: 1080, above: false, top: 344, paddingTop: 7 })
  })

  it.each(['gloss', 'note', 'answer'] as const)('keeps %s clear of the outline and line', mode => {
    const params = { ...badge, mode, outlineLeft: 1140 }
    const pos = calculateBadgePopoverPos(params)
    expect(pos.left + (mode === 'gloss' ? 276 : 288)).toBe(1128)
    expect(pos.left).toBeGreaterThanOrEqual(8)
    expect(pos.top).toBe(344)
    const above = calculateBadgePopoverPos({ ...params, rect: { ...badge.rect, top: 740, bottom: 764 } })
    expect(above.above).toBe(true)
    expect(above.bottom).toBe(Math.max(8, window.innerHeight - 740))
  })

  it('respects the left margin when the outline leaves too little space', () => {
    expect(calculateBadgePopoverPos({ ...badge, mode: 'note', outlineLeft: 90,
      viewport: { ...badge.viewport, right: 360, width: 360 } }).left).toBe(8)
  })

  it('detects touch and pen contexts while honoring explicit mouse input', () => {
    expect(isTouchOrPenInput('touch')).toBe(true)
    expect(isTouchOrPenInput('pen')).toBe(true)
    expect(isTouchOrPenInput('mouse')).toBe(false)

    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('any-pointer: coarse'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    expect(isTouchOrPenInput(null)).toBe(true)
    expect(isTouchOrPenInput('mouse')).toBe(false)

    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    vi.stubGlobal('navigator', { maxTouchPoints: 5 })
    expect(isTouchOrPenInput(null)).toBe(true)
    expect(isTouchOrPenInput('mouse')).toBe(false)

    vi.stubGlobal('navigator', { maxTouchPoints: 0 })
    expect(isTouchOrPenInput(null)).toBe(false)
  })

  it('places selection bubble below the word on desktop and leaves extra teardrop gap on touch/pen', () => {
    const desktop = calculateSelectionBubblePos({
      startCoords: { left: 320, right: 320, top: 200, bottom: 224 },
      endCoords: { left: 380, right: 380, top: 200, bottom: 224 },
      editorRect: { left: 200, right: 960 },
      viewport: { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 },
      touch: false,
    })
    expect(desktop.placement).toBe('below')
    expect(desktop.top).toBe(224 + BUBBLE_GAP_DESKTOP)
    expect(desktop.left).toBe(350)

    const tabletTouch = calculateSelectionBubblePos({
      startCoords: { left: 220, right: 220, top: 300, bottom: 326 },
      endCoords: { left: 290, right: 290, top: 300, bottom: 326 },
      editorRect: { left: 40, right: 780 },
      viewport: { left: 0, top: 0, right: 820, bottom: 1180, width: 820, height: 1180 },
      touch: true,
    })
    expect(tabletTouch.placement).toBe('below')
    expect(tabletTouch.top).toBe(326 + BUBBLE_GAP_TOUCH_BELOW)
    expect(tabletTouch.left).toBe(255)
  })

  it('falls back above the selection near the viewport bottom with extra clearance on touch', () => {
    const desktopFallback = calculateSelectionBubblePos({
      startCoords: { left: 300, right: 300, top: 830, bottom: 856 },
      endCoords: { left: 360, right: 360, top: 830, bottom: 856 },
      editorRect: { left: 200, right: 960 },
      viewport: { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 },
      touch: false,
    })
    expect(desktopFallback.placement).toBe('above')
    expect(desktopFallback.top).toBe(830 - BUBBLE_GAP_DESKTOP - BUBBLE_HEIGHT)

    const touchFallback = calculateSelectionBubblePos({
      startCoords: { left: 200, right: 200, top: 1100, bottom: 1126 },
      endCoords: { left: 270, right: 270, top: 1100, bottom: 1126 },
      editorRect: { left: 40, right: 780 },
      viewport: { left: 0, top: 0, right: 820, bottom: 1180, width: 820, height: 1180 },
      touch: true,
    })
    expect(touchFallback.placement).toBe('above')
    expect(touchFallback.top).toBe(1100 - BUBBLE_GAP_TOUCH_ABOVE - BUBBLE_HEIGHT)
    expect(1100 - (touchFallback.top + BUBBLE_HEIGHT)).toBeGreaterThanOrEqual(56)
  })

  it('respects visualViewport bottom (soft keyboard) when flipping above', () => {
    const withKeyboard = calculateSelectionBubblePos({
      startCoords: { left: 180, right: 180, top: 480, bottom: 506 },
      endCoords: { left: 260, right: 260, top: 480, bottom: 506 },
      editorRect: { left: 40, right: 780 },
      viewport: { left: 0, top: 0, right: 820, bottom: 560, width: 820, height: 560 },
      touch: true,
    })
    expect(withKeyboard.placement).toBe('above')
    expect(withKeyboard.top).toBe(480 - BUBBLE_GAP_TOUCH_ABOVE - BUBBLE_HEIGHT)
  })

  it('opens submenus downward when the bubble is placed below the selected word', () => {
    const colorsBelow = calculateSubmenuPlacement({
      bubbleTop: 354,
      bubblePlacement: 'below',
      menuHeight: 48,
      viewport: { left: 0, top: 0, right: 820, bottom: 1180, width: 820, height: 1180 },
    })
    expect(colorsBelow.openAbove).toBe(false)

    const moreBelow = calculateSubmenuPlacement({
      bubbleTop: 354,
      bubblePlacement: 'below',
      menuHeight: 248,
      viewport: { left: 0, top: 0, right: 820, bottom: 1180, width: 820, height: 1180 },
    })
    expect(moreBelow.openAbove).toBe(false)

    const moreWhenBubbleAbove = calculateSubmenuPlacement({
      bubbleTop: 1008,
      bubblePlacement: 'above',
      menuHeight: 248,
      viewport: { left: 0, top: 0, right: 820, bottom: 1180, width: 820, height: 1180 },
    })
    expect(moreWhenBubbleAbove.openAbove).toBe(true)
  })

  it('flips More to fit the entire H3 row and scrolls on the larger side in short views', () => {
    const params = {
      bubbleTop: 485.5,
      bubblePlacement: 'below' as const,
      menuHeight: 325,
      viewport: { left: 0, top: 0, right: 1280, bottom: 840, width: 1280, height: 840 },
    }
    const placement = calculateSubmenuPlacement(params)
    expect(placement.openAbove).toBe(true)
    expect(placement.maxHeight).toBeGreaterThanOrEqual(params.menuHeight)
    expect(calculateSubmenuPlacement({
      ...params,
      bubbleTop: 170,
      viewport: { ...params.viewport, bottom: 360, height: 360 },
    })).toEqual({ openAbove: true, maxHeight: 156 })
  })

  it('keeps gloss badge popovers below unless the viewport bottom forces a flip', () => {
    const below = calculateBadgePopoverPos({
      rect: { left: 100, right: 160, top: 400, bottom: 424 },
      mode: 'gloss',
      viewport: { left: 0, top: 0, right: 820, bottom: 600, width: 820, height: 600 },
      touch: true,
    })
    expect(below.above).toBe(false)
    expect(below.top).toBe(424)
    expect(below.paddingTop).toBe(12)
  })
})

describe('MarkdownEditor and EditorToolbar integration', () => {
  it('renders ink-bubble below the selected word and uses the tablet palette after touch pointerdown', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    vi.stubGlobal('navigator', { maxTouchPoints: 0 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })

    await act(async () => {
      root.render(
        <MarkdownEditor
          noteId="pos-test"
          title=""
          content="测试选词气泡位置"
          tags={[]}
          allTags={[]}
          editorMode="live"
          supabase={null}
          isOnline={false}
          onContentChange={vi.fn()}
          onTitleChange={vi.fn()}
          onAddTag={vi.fn()}
          onRemoveTag={vi.fn()}
          onUploadImageFile={vi.fn()}
        />,
      )
    })

    const view = EditorView.findFromDOM(host.querySelector('.cm-content')!)!
    vi.spyOn(view, 'coordsAtPos').mockImplementation((pos) => ({
      left: 300 + pos * 10,
      right: 300 + pos * 10,
      top: 220,
      bottom: 244,
    }))

    act(() => {
      view.focus()
      view.dispatch({ selection: { anchor: 0, head: 4 } })
    })

    const tools = host.querySelector<HTMLElement>('.ink-tools')!
    expect(tools).not.toBeNull()
    expect(tools.style.top).toBe(`${244 + BUBBLE_GAP_DESKTOP}px`)

    // Opening color picker or more menu expands downward instead of upward over the word
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="高亮颜色"]')!.click())
    const colors = host.querySelector<HTMLElement>('.ink-colors')!
    expect(colors.style.top).toBe('42px')
    expect(colors.style.bottom).toBe('')

    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="更多格式"]')!.click())
    const more = host.querySelector<HTMLElement>('.ink-more')!
    expect(more.style.top).toBe('42px')
    expect(more.style.bottom).toBe('')

    // Simulate touch pointerdown on a hybrid tablet reporting fine primary pointer
    act(() => {
      const ev = new Event('pointerdown', { bubbles: true })
      Object.defineProperty(ev, 'pointerType', { value: 'touch' })
      document.dispatchEvent(ev)
      view.dispatch({ selection: { anchor: 1, head: 5 } })
    })
    expect(host.querySelector('.ink-bubble')).toBeNull()
    expect(host.querySelectorAll('.ink-tablet .ink-dot')).toHaveLength(6)
  })

  it('opens EditorToolbar submenu upward when placement is above near the bottom edge', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    act(() => {
      root.render(
        <EditorToolbar
          top={800}
          left={200}
          placement="above"
          activeHighlightColor={null}
          lastHighlightColor="yellow"
          onFormat={vi.fn()}
          onHighlight={vi.fn()}
          onPickImage={vi.fn()}
        />,
      )
    })
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="更多格式"]')!.click())
    const more = host.querySelector<HTMLElement>('.ink-more')!
    expect(more.style.bottom).toBe('42px')
    expect(more.style.top).toBe('')
  })
})

describe('BadgeLayer selection suppression', () => {
  it('suppresses opening a gloss popover while document text is selected and closes when selection starts', () => {
    const content = markPrefix(undefined, { shape: 'star', mode: 'gloss', body: '释义', id: 'g1' }) + '词语</mark>'
    const matches = collectBadges(content)
    const articleHost = document.createElement('div')
    const mark = document.createElement('mark')
    mark.dataset.badgeFrom = String(matches[0].from)
    mark.dataset.badgeMode = 'gloss'
    mark.dataset.badgeId = 'g1'
    mark.textContent = '词语'
    articleHost.append(mark)
    document.body.append(articleHost)

    let selectionMock: Selection | null = null
    vi.spyOn(window, 'getSelection').mockImplementation(() => selectionMock)

    try {
      act(() => {
        root.render(
          <BadgeLayer host={{ current: articleHost }} matches={matches} noteId="n1" />,
        )
      })

      // Non-empty selection inside articleHost suppresses click popover
      selectionMock = {
        isCollapsed: false,
        rangeCount: 1,
        anchorNode: mark.firstChild,
        focusNode: mark.firstChild,
        toString: () => '词语',
      } as unknown as Selection

      act(() => {
        mark.click()
      })
      expect(document.body.querySelector('[role=group][aria-label=词解]')).toBeNull()

      // Collapsed selection allows normal tap/click popover
      selectionMock = {
        isCollapsed: true,
        rangeCount: 0,
        anchorNode: null,
        focusNode: null,
        toString: () => '',
      } as unknown as Selection

      act(() => {
        mark.click()
      })
      expect(document.body.querySelector('[role=group][aria-label=词解]')).not.toBeNull()

      // Starting a selection inside the article closes the open popover
      selectionMock = {
        isCollapsed: false,
        rangeCount: 1,
        anchorNode: mark.firstChild,
        focusNode: mark.firstChild,
        toString: () => '词',
      } as unknown as Selection

      act(() => {
        document.dispatchEvent(new Event('selectionchange'))
      })
      expect(document.body.querySelector('[role=group][aria-label=词解]')).toBeNull()
    } finally {
      articleHost.remove()
    }
  })
})
