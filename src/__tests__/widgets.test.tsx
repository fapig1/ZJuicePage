import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SCRATCHPAD_STORAGE_KEY,
  ScratchpadWidget,
  parseScratchpadToNote,
} from '../components/ScratchpadWidget'
import {
  DEFAULT_TYPOGRAPHY,
  TypographyPopover,
} from '../components/TypographyPopover'
import type { TypographySettings } from '../types/note'

function setNativeTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )
  descriptor?.set?.call(textarea, value)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('TypographyPopover and ScratchpadWidget', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    vi.useRealTimers()
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
    localStorage.removeItem(SCRATCHPAD_STORAGE_KEY)
  })

  it('opens TypographyPopover, updates all settings, and resets back to default', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const onChangeSpy = vi.fn()

    function Harness() {
      const [settings, setSettings] = useState<TypographySettings>(DEFAULT_TYPOGRAPHY)
      return (
        <TypographyPopover
          typography={settings}
          onChange={(next) => {
            setSettings(next)
            onChangeSpy(next)
          }}
        />
      )
    }

    act(() => {
      root?.render(<Harness />)
    })

    const trigger = container.querySelector(
      'button[aria-label="排版微调"]',
    ) as HTMLButtonElement | null
    expect(trigger).not.toBeNull()

    act(() => {
      trigger?.click()
    })

    const dialog = container.querySelector('div[role="dialog"]')
    expect(dialog).not.toBeNull()

    const findButton = (text: string) =>
      Array.from(dialog?.querySelectorAll('button') || []).find(
        (b) => b.textContent?.trim() === text,
      )

    expect(findButton('恢复默认')).toBeUndefined()

    act(() => {
      findButton('衬线体')?.click()
    })
    act(() => {
      findButton('大')?.click()
    })
    act(() => {
      findButton('宽松')?.click()
    })
    act(() => {
      findButton('宽')?.click()
    })

    expect(onChangeSpy).toHaveBeenLastCalledWith({
      font: 'serif',
      fontSize: 'lg',
      lineHeight: 'relaxed',
      contentWidth: 'wide',
    })

    const resetBtn = Array.from(dialog?.querySelectorAll('button') || []).find((b) =>
      b.textContent?.includes('恢复默认'),
    )
    expect(resetBtn).toBeDefined()

    act(() => {
      resetBtn?.click()
    })
    expect(onChangeSpy).toHaveBeenLastCalledWith(DEFAULT_TYPOGRAPHY)
  })

  it('parses scratchpad text into note title and content cleanly', () => {
    expect(parseScratchpadToNote('   \n  ')).toBeNull()
    expect(parseScratchpadToNote('# 临时灵感\n第一条想法\n第二条想法')).toEqual({
      title: '临时灵感',
      content: '第一条想法\n第二条想法',
    })
    const longSingleLine = '这是一个超过二十四个字符的单独一行超长随手笔记内容用于测试自动截断标题'
    expect(parseScratchpadToNote(longSingleLine)).toEqual({
      title: `${longSingleLine.slice(0, 24)}…`,
      content: longSingleLine,
    })
  })

  it('persists scratchpad text, supports clear + undo, and converts into a note', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const onConvert = vi.fn()

    function ScratchHarness() {
      const [open, setOpen] = useState(false)
      return (
        <ScratchpadWidget
          isOpen={open}
          onToggle={() => setOpen((v) => !v)}
          onClose={() => setOpen(false)}
          onConvertToNote={onConvert}
        />
      )
    }

    act(() => {
      root?.render(<ScratchHarness />)
    })

    const fab = container.querySelector(
      'button[aria-label="打开灵感便签"]',
    ) as HTMLButtonElement | null
    expect(fab).not.toBeNull()

    act(() => {
      fab?.click()
    })

    const textarea = container.querySelector('textarea') as HTMLTextAreaElement | null
    expect(textarea).not.toBeNull()

    act(() => {
      if (textarea) {
        setNativeTextareaValue(textarea, '周报要点\n- 完成小组件')
      }
    })
    expect(localStorage.getItem(SCRATCHPAD_STORAGE_KEY)).toBe('周报要点\n- 完成小组件')

    const findBtn = (label: string) =>
      Array.from(container?.querySelectorAll('button') || []).find((b) =>
        b.textContent?.includes(label),
      )

    // Clear + undo
    act(() => {
      findBtn('清空')?.click()
    })
    expect(localStorage.getItem(SCRATCHPAD_STORAGE_KEY)).toBeNull()

    act(() => {
      findBtn('撤销清空')?.click()
    })
    expect(localStorage.getItem(SCRATCHPAD_STORAGE_KEY)).toBe('周报要点\n- 完成小组件')

    // Convert to note triggers closing animation before unmounting
    vi.useFakeTimers()
    act(() => {
      findBtn('转为笔记')?.click()
    })
    expect(onConvert).toHaveBeenCalledWith('周报要点', '- 完成小组件')
    expect(localStorage.getItem(SCRATCHPAD_STORAGE_KEY)).toBeNull()

    const closingDialog = container.querySelector('section[role="dialog"]')
    expect(closingDialog?.getAttribute('data-state')).toBe('closing')
    expect(closingDialog?.className).toContain('ink-popover-down-out')

    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.querySelector('button[aria-label="打开灵感便签"]')).not.toBeNull()

    // Re-open and close via close button
    act(() => {
      (
        container?.querySelector('button[aria-label="打开灵感便签"]') as HTMLButtonElement | null
      )?.click()
    })
    expect(container.querySelector('section[role="dialog"]')?.getAttribute('data-state')).toBe(
      'open',
    )

    act(() => {
      (
        container?.querySelector('button[aria-label="收起灵感便签"]') as HTMLButtonElement | null
      )?.click()
    })
    expect(container.querySelector('section[role="dialog"]')?.getAttribute('data-state')).toBe(
      'closing',
    )
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(container.querySelector('section[role="dialog"]')).toBeNull()
  })
})
