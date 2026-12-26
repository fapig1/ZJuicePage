import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { MarkdownEditor } from '../components/MarkdownEditor'
import { collectBadges } from '../lib/badges'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('639px') || query.includes('coarse'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountMobileEditor(initialContent: string) {
  const onContentChange = vi.fn()
  await act(async () => {
    root.render(
      <MarkdownEditor
        noteId="mobile-sel-note"
        title=""
        content={initialContent}
        tags={[]}
        allTags={[]}
        editorMode="live"
        supabase={null}
        isOnline={false}
        onContentChange={onContentChange}
        onTitleChange={vi.fn()}
        onAddTag={vi.fn()}
        onRemoveTag={vi.fn()}
        onUploadImageFile={vi.fn()}
      />,
    )
  })
  const view = EditorView.findFromDOM(host.querySelector('.cm-content')!)!
  vi.spyOn(view, 'coordsAtPos').mockReturnValue({ left: 100, right: 140, top: 120, bottom: 144 })
  act(() => {
    view.focus()
  })
  return { view, onContentChange }
}

/**
 * Simulates real mobile touch tap timing:
 * pointerdown + touchstart -> editor blur (activeElement becomes body) + CM6 selection collapsed to doc end -> click
 */
function simulateMobileTapWithCollapse(
  target: HTMLElement,
  view: EditorView,
  options?: { simulateHostMouseDown?: boolean },
) {
  let pointerDownEvent!: Event
  let touchStartEvent!: Event
  act(() => {
    pointerDownEvent = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.defineProperty(pointerDownEvent, 'pointerType', { value: 'touch' })
    target.dispatchEvent(pointerDownEvent)

    touchStartEvent = new Event('touchstart', { bubbles: true, cancelable: true })
    target.dispatchEvent(touchStartEvent)

    // Simulate mobile browser blurring contentDOM without focusing the <button> (iOS Safari)
    // and collapsing CM6 selection to the end of the document before click fires.
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    view.contentDOM.dispatchEvent(new FocusEvent('blur'))
    view.dispatch({ selection: { anchor: view.state.doc.length } })

    if (options?.simulateHostMouseDown) {
      const cmHost = host.querySelector<HTMLElement>('.ink-cm-host')!
      cmHost.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    }

    const touchEndEvent = new Event('touchend', { bubbles: true, cancelable: true })
    target.dispatchEvent(touchEndEvent)
    const pointerUpEvent = new Event('pointerup', { bubbles: true, cancelable: true })
    target.dispatchEvent(pointerUpEvent)

    target.click()
  })
  return { pointerDownEvent, touchStartEvent }
}

describe('Mobile selection preservation across touch blur/collapse', () => {
  it('wraps original selected word with bold and italic even after blur and selection collapse to end', async () => {
    const doc = '前文 中断 后文还有很多内容'
    const { view } = await mountMobileEditor(doc)
    const from = doc.indexOf('中断')
    const to = from + 2

    act(() => {
      view.dispatch({ selection: { anchor: from, head: to } })
    })
    const boldBtn = host.querySelector<HTMLButtonElement>('.ink-dock button[aria-label="加粗"]')!
    expect(boldBtn).not.toBeNull()

    const { pointerDownEvent, touchStartEvent } = simulateMobileTapWithCollapse(boldBtn, view, {
      simulateHostMouseDown: true,
    })
    expect(pointerDownEvent.defaultPrevented).toBe(true)
    expect(touchStartEvent.defaultPrevented).toBe(false)
    expect(view.state.doc.toString()).toBe('前文 **中断** 后文还有很多内容')
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe('中断')

    // Chained italic tap after another blur/collapse still wraps the preserved selected word
    const italicBtn = host.querySelector<HTMLButtonElement>('.ink-dock button[aria-label="斜体"]')!
    simulateMobileTapWithCollapse(italicBtn, view)
    expect(view.state.doc.toString()).toBe('前文 ***中断*** 后文还有很多内容')
  })

  it('keeps horizontal dock scrolling unblocked when touching non-button dock area', async () => {
    const { view } = await mountMobileEditor('测试滚动')
    act(() => {
      view.dispatch({ selection: { anchor: 0, head: 2 } })
    })
    const dock = host.querySelector<HTMLElement>('.ink-dock')!
    const pointerDownEvent = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.defineProperty(pointerDownEvent, 'pointerType', { value: 'touch' })
    act(() => {
      dock.dispatchEvent(pointerDownEvent)
    })
    expect(pointerDownEvent.defaultPrevented).toBe(false)
  })

  it('preserves selection across two-step highlighter menu open and color swatch tap', async () => {
    const doc = '理解 操作系统 原理与实现'
    const { view } = await mountMobileEditor(doc)
    const from = doc.indexOf('操作系统')
    const to = from + 4

    act(() => {
      view.dispatch({ selection: { anchor: from, head: to } })
    })

    const hlBtn = host.querySelector<HTMLButtonElement>('.ink-dock button[aria-label="高亮颜色"]')!
    simulateMobileTapWithCollapse(hlBtn, view)

    // Dock & submenu remain mounted after blur
    const colorsMenu = host.querySelector<HTMLElement>('.ink-colors')
    expect(colorsMenu).not.toBeNull()

    // Second tap on color swatch with another blur/collapse sequence
    const redSwatch = colorsMenu!.querySelector<HTMLButtonElement>('button[aria-label="高亮 珊瑚红"]')!
    simulateMobileTapWithCollapse(redSwatch, view)

    expect(view.state.doc.toString()).toBe('理解 <mark data-color="red">操作系统</mark> 原理与实现')
    expect(host.querySelector('.ink-colors')).toBeNull()
  })

  it('preserves selection across two-step more menu for strike, link, and clear format', async () => {
    const doc = '这是 重点 文本与尾巴'
    const { view } = await mountMobileEditor(doc)
    const from = doc.indexOf('重点')
    const to = from + 2

    const clickMoreItem = (label: string) => {
      const moreBtn = host.querySelector<HTMLButtonElement>('.ink-dock button[aria-label="更多格式"]')!
      simulateMobileTapWithCollapse(moreBtn, view)
      const menu = host.querySelector<HTMLElement>('.ink-more')!
      expect(menu).not.toBeNull()
      const item = Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.trim() === label,
      )!
      expect(item).toBeTruthy()
      simulateMobileTapWithCollapse(item, view)
    }

    act(() => {
      view.dispatch({ selection: { anchor: from, head: to } })
    })
    clickMoreItem('删除线')
    expect(view.state.doc.toString()).toBe('这是 ~~重点~~ 文本与尾巴')

    clickMoreItem('清除格式')
    expect(view.state.doc.toString()).toBe('这是 重点 文本与尾巴')

    clickMoreItem('超链接')
    expect(view.state.doc.toString()).toBe('这是 [重点](https://) 文本与尾巴')
  })

  it('opens gloss modal attached to the original word and saves even if focus collapses while modal is open', async () => {
    const doc = '关于 中断（Interrupt）的说明'
    const { view, onContentChange } = await mountMobileEditor(doc)
    const from = doc.indexOf('中断')
    const to = from + 2

    act(() => {
      view.dispatch({ selection: { anchor: from, head: to } })
    })

    const badgeBtn = host.querySelector<HTMLButtonElement>('.ink-dock button[aria-label="词解/标记"]')!
    simulateMobileTapWithCollapse(badgeBtn, view)

    const dialog = host.querySelector('dialog.badge-modal')
    expect(dialog).not.toBeNull()
    expect(dialog!.querySelector('.badge-modes [aria-pressed="true"]')?.textContent).toBe('词解')

    // Simulate mobile dialog textarea focus collapsing CM6 selection to doc end before submit
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } })
      const textarea = dialog!.querySelector('textarea')!
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(textarea, '暂停当前任务')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })

    act(() => {
      dialog!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const nextDoc = view.state.doc.toString()
    expect(onContentChange).toHaveBeenCalledWith(nextDoc)
    const matches = collectBadges(nextDoc)
    expect(matches).toHaveLength(1)
    expect(matches[0].badge.mode).toBe('gloss')
    expect(matches[0].badge.body).toBe('暂停当前任务')
    expect(nextDoc.slice(matches[0].innerFrom, matches[0].innerTo)).toBe('中断')
    expect(nextDoc).toContain('（Interrupt）的说明')
    expect(host.querySelector('dialog.badge-modal')).toBeNull()
  })

  it('clears preserved snapshot when user explicitly places a collapsed cursor in editor and opens anchor note mode', async () => {
    const doc = '关于 中断 的说明'
    const { view } = await mountMobileEditor(doc)
    const from = doc.indexOf('中断')
    const to = from + 2

    // Select a word first (populates preserved selection snapshot)
    act(() => {
      view.dispatch({ selection: { anchor: from, head: to } })
    })

    // User taps in editor content to place a collapsed cursor at end
    act(() => {
      const pointerDown = new Event('pointerdown', { bubbles: true })
      Object.defineProperty(pointerDown, 'pointerType', { value: 'touch' })
      view.contentDOM.dispatchEvent(pointerDown)
      view.focus()
      view.dispatch({ selection: { anchor: doc.length } })
    })

    // Standalone tap on badge button opens anchor note mode (not gloss attached to old word)
    const badgeBtn = host.querySelector<HTMLButtonElement>('.ink-dock button[aria-label="词解/标记"]')!
    simulateMobileTapWithCollapse(badgeBtn, view)

    const dialog = host.querySelector('dialog.badge-modal')
    expect(dialog).not.toBeNull()
    expect(dialog!.querySelector('.badge-modes [aria-pressed="true"]')?.textContent).toBe('留言')
    act(() => {
      const area = dialog!.querySelector('textarea')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, '课堂留言')
      area.dispatchEvent(new Event('input', { bubbles: true }))
    })

    act(() => {
      dialog!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    const matches = collectBadges(view.state.doc.toString())
    expect(matches).toHaveLength(1)
    expect(matches[0].badge.mode).toBe('note')
    expect(matches[0].innerFrom).toBe(matches[0].innerTo)
  })
})
