import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TagBar } from '../components/TagBar'

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('TagBar manual tag UI', () => {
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

  it('renders existing tags, adds normalized tags, removes tags, and supports suggestions', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const onAddTag = vi.fn()
    const onRemoveTag = vi.fn()

    act(() => {
      root?.render(
        <TagBar
          tags={['工作']}
          allTags={['工作', '灵感', '日记']}
          onAddTag={onAddTag}
          onRemoveTag={onRemoveTag}
        />,
      )
    })

    expect(container.textContent).toContain('#工作')

    const removeBtn = container.querySelector(
      'button[aria-label="移除标签 工作"]',
    ) as HTMLButtonElement | null
    expect(removeBtn).not.toBeNull()
    act(() => {
      removeBtn?.click()
    })
    expect(onRemoveTag).toHaveBeenCalledWith('工作')

    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('添加标签'),
    )
    expect(addBtn).toBeDefined()
    act(() => {
      addBtn?.click()
    })

    const input = container.querySelector('input') as HTMLInputElement | null
    expect(input).not.toBeNull()

    // Existing unused suggestions should appear
    expect(container.textContent).toContain('#灵感')
    expect(container.textContent).toContain('#日记')

    const suggestionBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '#日记',
    )
    act(() => {
      suggestionBtn?.click()
    })
    expect(onAddTag).toHaveBeenCalledWith('日记')

    act(() => {
      if (input) {
        setNativeInputValue(input, '  ##复盘  ')
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      }
    })
    expect(onAddTag).toHaveBeenCalledWith('复盘')
  })
})
