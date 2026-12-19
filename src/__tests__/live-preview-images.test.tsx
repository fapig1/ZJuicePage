import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { SupabaseClient } from '@supabase/supabase-js'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const imageMocks = vi.hoisted(() => ({
  resolveImageUrlMap: vi.fn(),
}))

vi.mock('../lib/images', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/images')>()
  return {
    ...actual,
    resolveImageUrlMap: imageMocks.resolveImageUrlMap,
  }
})

import { MarkdownEditor } from '../components/MarkdownEditor'
import { MarkdownPreview } from '../components/MarkdownPreview'
import {
  createLivePreviewExtension,
  imageMapField,
  setImageMapEffect,
} from '../lib/cmLivePreview'

const SAMPLE_PATH =
  '1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5/0b91798f-834e-4d61-b288-64bc69c49539.webp'
const SAMPLE_REF = `sb-img://${SAMPLE_PATH}`
const SAMPLE_MD = `第一行\n\n![图片](${SAMPLE_REF})\n`

describe('live preview and markdown image rendering', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null
  let view: EditorView | null = null
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  const originalGetClientRects = Range.prototype.getClientRects
  const originalGetBoundingClientRect = Range.prototype.getBoundingClientRect
  const originalResizeObserver = globalThis.ResizeObserver

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.clearAllMocks()

    if (!Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({
          length: 0,
          item: () => null,
          [Symbol.iterator]: function* () {},
        }) as unknown as DOMRectList
    }
    if (!Range.prototype.getBoundingClientRect) {
      Range.prototype.getBoundingClientRect = () =>
        new DOMRect(0, 0, 0, 0)
    }
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }

    URL.createObjectURL = vi.fn(() => 'blob:https://inkflow.test/mock')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    if (view) {
      view.destroy()
      view = null
    }
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    Range.prototype.getClientRects = originalGetClientRects
    Range.prototype.getBoundingClientRect = originalGetBoundingClientRect
    globalThis.ResizeObserver = originalResizeObserver
  })

  it('cmLivePreview renders placeholder before resolution and <img> after setImageMapEffect', () => {
    container = document.createElement('div')
    document.body.appendChild(container)

    const state = EditorState.create({
      doc: SAMPLE_MD,
      selection: { anchor: 0 },
      extensions: [
        markdown({ base: markdownLanguage }),
        createLivePreviewExtension(true),
      ],
    })
    view = new EditorView({ state, parent: container })

    const placeholderBefore = container.querySelector('.cm-md-image-placeholder')
    expect(placeholderBefore?.textContent).toContain('加载中或离线未缓存')
    expect(container.querySelector('.cm-md-image-card img')).toBeNull()

    const blobUrl = 'blob:https://inkflow.test/img-1'
    view.dispatch({
      effects: setImageMapEffect.of(new Map([[SAMPLE_REF, blobUrl]])),
    })

    expect(view.state.field(imageMapField, false)?.get(SAMPLE_REF)).toBe(blobUrl)
    expect(container.querySelector('.cm-md-image-placeholder')).toBeNull()
    const imgOffLine = container.querySelector(
      '.cm-md-image-card img',
    ) as HTMLImageElement | null
    expect(imgOffLine).not.toBeNull()
    expect(imgOffLine?.getAttribute('src')).toBe(blobUrl)

    // Move cursor onto the image line: preview widget should still render the resolved <img>
    const imageLineStart = SAMPLE_MD.indexOf('![图片]')
    view.dispatch({ selection: { anchor: imageLineStart + 2 } })
    expect(container.querySelector('.cm-md-image-placeholder')).toBeNull()
    const imgOnLine = container.querySelector(
      '.cm-md-image-card img',
    ) as HTMLImageElement | null
    expect(imgOnLine?.getAttribute('src')).toBe(blobUrl)
  })

  it('cmLivePreview renders standalone images as block widgets, inline images with inline class, and remeasures on load/error', () => {
    container = document.createElement('div')
    document.body.appendChild(container)

    const doc = [
      '![standalone](https://example.com/a.png)',
      '',
      'before ![inline](https://example.com/b.png) after',
      '',
      '| A | B |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      'tail',
    ].join('\n')

    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [
        markdown({ base: markdownLanguage }),
        createLivePreviewExtension(true),
      ],
    })
    view = new EditorView({ state, parent: container })

    const wraps = Array.from(
      container.querySelectorAll('.cm-md-image-wrap'),
    ) as HTMLElement[]
    expect(wraps).toHaveLength(2)
    // Standalone image is a direct child of .cm-content (block widget, not wrapped in .cm-line)
    expect(wraps[0].parentElement?.classList.contains('cm-content')).toBe(true)
    expect(wraps[0].classList.contains('cm-md-image-inline')).toBe(false)
    // Inline image stays inside .cm-line with the inline modifier class
    expect(wraps[1].parentElement?.classList.contains('cm-line')).toBe(true)
    expect(wraps[1].classList.contains('cm-md-image-inline')).toBe(true)

    // Table renders outer block widget + inner hover container
    expect(container.querySelector('.cm-md-table-widget .cm-md-table-inner table')).not.toBeNull()

    // Image load and error events request CM6 re-measurement
    const measureSpy = vi.spyOn(view, 'requestMeasure')
    const imgs = container.querySelectorAll('.cm-md-image-card img')
    imgs[0].dispatchEvent(new Event('load'))
    imgs[1].dispatchEvent(new Event('error'))
    expect(measureSpy).toHaveBeenCalledTimes(2)
  })

  it('MarkdownEditor resolves images, keeps them across source<->live toggles and typing, re-resolves on login, and revokes on unmount', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const fakeSupabase = {} as SupabaseClient
    const blob1 = 'blob:https://inkflow.test/editor-1'
    const blob2 = 'blob:https://inkflow.test/editor-2'

    imageMocks.resolveImageUrlMap
      .mockResolvedValueOnce({ urlMap: new Map(), objectUrls: [] })
      .mockResolvedValueOnce({
        urlMap: new Map([[SAMPLE_REF, blob2]]),
        objectUrls: [blob2],
      })

    const baseProps = {
      noteId: 'note-1',
      title: '测试笔记',
      tags: [],
      allTags: [],
      supabase: fakeSupabase,
      isOnline: true,
      onTitleChange: vi.fn(),
      onContentChange: vi.fn(),
      onAddTag: vi.fn(),
      onRemoveTag: vi.fn(),
      onUploadImageFile: vi.fn(async () => {}),
    }

    // 1. Mount signed-out (userId = null): fails to resolve -> placeholder shown
    await act(async () => {
      root?.render(
        <MarkdownEditor
          {...baseProps}
          content={SAMPLE_MD}
          editorMode="live"
          userId={null}
        />,
      )
      await Promise.resolve()
    })

    expect(imageMocks.resolveImageUrlMap).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.cm-md-image-placeholder')).not.toBeNull()

    // 2. User signs in (userId changes while supabase reference stays identical) -> re-resolves and displays <img>
    await act(async () => {
      root?.render(
        <MarkdownEditor
          {...baseProps}
          content={SAMPLE_MD}
          editorMode="live"
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
        />,
      )
      await Promise.resolve()
    })

    expect(imageMocks.resolveImageUrlMap).toHaveBeenCalledTimes(2)
    expect(container.querySelector('.cm-md-image-placeholder')).toBeNull()
    expect(
      container.querySelector('.cm-md-image-card img')?.getAttribute('src'),
    ).toBe(blob2)

    // 3. Typing non-image text does NOT re-resolve or revoke active blob URL
    await act(async () => {
      root?.render(
        <MarkdownEditor
          {...baseProps}
          content={`${SAMPLE_MD}\n新增普通文字`}
          editorMode="live"
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
        />,
      )
      await Promise.resolve()
    })

    expect(imageMocks.resolveImageUrlMap).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()

    // 4. Toggling source -> live preserves imageMapField and renders <img>
    await act(async () => {
      root?.render(
        <MarkdownEditor
          {...baseProps}
          content={`${SAMPLE_MD}\n新增普通文字`}
          editorMode="source"
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
        />,
      )
    })
    expect(container.querySelector('.cm-md-image-card img')).toBeNull()

    await act(async () => {
      root?.render(
        <MarkdownEditor
          {...baseProps}
          content={`${SAMPLE_MD}\n新增普通文字`}
          editorMode="live"
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
        />,
      )
    })
    expect(
      container.querySelector('.cm-md-image-card img')?.getAttribute('src'),
    ).toBe(blob2)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()

    // 5. Resetting with a new note resolves fresh blob and revokes previous blob; unmount revokes final blob
    imageMocks.resolveImageUrlMap.mockResolvedValueOnce({
      urlMap: new Map([[SAMPLE_REF, blob1]]),
      objectUrls: [blob1],
    })
    await act(async () => {
      root?.render(
        <MarkdownEditor
          {...baseProps}
          noteId="note-2"
          content={SAMPLE_MD}
          editorMode="live"
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
        />,
      )
      await Promise.resolve()
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(blob2)

    await act(async () => {
      root?.unmount()
      root = null
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(blob1)
  })

  it('MarkdownPreview re-resolves on login and keeps blob URLs alive across non-image edits', async () => {
    vi.useFakeTimers()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const fakeSupabase = {} as SupabaseClient
    const previewBlob = 'blob:https://inkflow.test/preview-1'

    imageMocks.resolveImageUrlMap
      .mockResolvedValueOnce({ urlMap: new Map(), objectUrls: [] })
      .mockResolvedValueOnce({
        urlMap: new Map([[SAMPLE_REF, previewBlob]]),
        objectUrls: [previewBlob],
      })

    await act(async () => {
      root?.render(
        <MarkdownPreview
          noteId="note-1"
          title="预览测试"
          content={SAMPLE_MD}
          tags={[]}
          supabase={fakeSupabase}
          userId={null}
          isOnline={true}
        />,
      )
      await Promise.resolve()
    })

    expect(imageMocks.resolveImageUrlMap).toHaveBeenCalledTimes(1)
    expect(container.querySelector('article img')?.getAttribute('src')).toBeNull()

    // Sign in -> userId changes -> re-resolves
    await act(async () => {
      root?.render(
        <MarkdownPreview
          noteId="note-1"
          title="预览测试"
          content={SAMPLE_MD}
          tags={[]}
          supabase={fakeSupabase}
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
          isOnline={true}
        />,
      )
      await Promise.resolve()
    })

    expect(imageMocks.resolveImageUrlMap).toHaveBeenCalledTimes(2)
    expect(container.querySelector('article img')?.getAttribute('src')).toBe(
      previewBlob,
    )

    // Edit non-image text and flush 100ms debounce
    await act(async () => {
      root?.render(
        <MarkdownPreview
          noteId="note-1"
          title="预览测试"
          content={`${SAMPLE_MD}\n更多正文内容`}
          tags={[]}
          supabase={fakeSupabase}
          userId="1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5"
          isOnline={true}
        />,
      )
    })
    await act(async () => {
      vi.advanceTimersByTime(150)
      await Promise.resolve()
    })

    expect(imageMocks.resolveImageUrlMap).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(container.querySelector('article img')?.getAttribute('src')).toBe(
      previewBlob,
    )
    expect(container.textContent).toContain('更多正文内容')

    await act(async () => {
      root?.unmount()
      root = null
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(previewBlob)
  })
})
