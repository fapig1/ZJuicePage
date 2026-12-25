import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dbMocks = vi.hoisted(() => ({
  getCachedImage: vi.fn(),
  putCachedImage: vi.fn(),
  getLocalImage: vi.fn(),
  saveLocalImage: vi.fn(),
  markLocalImageUploaded: vi.fn(),
  deleteLocalImage: vi.fn(),
}))

vi.mock('../lib/db', () => dbMocks)

import { replaceMarkdownImageRef, resolveImageUrlMap } from '../lib/images'
import { exportAsMarkdown } from '../lib/export'
import { stripUnresolvableImagesForLocalShare } from '../lib/share'
import type { Note } from '../types/note'
import { extractMarkdownImageRefs } from '../lib/markdown'

describe('images and markdown image ref helpers', () => {
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  let urlCounter = 0

  beforeEach(() => {
    vi.clearAllMocks()
    urlCounter = 0
    URL.createObjectURL = vi.fn(() => {
      urlCounter += 1
      return `blob:https://inkflow.test/${urlCounter}`
    })
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    vi.restoreAllMocks()
  })

  it('exports titled private images without leaving private paths or layout comments', async () => {
    const content = '![图](local-img://abc "说明")\n<!--foliotip-figure:v1 width=mid align=center caption=title-->'
    dbMocks.getLocalImage.mockResolvedValueOnce({ blob: new Blob(['png'], { type: 'image/png' }) })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    let exported!: Blob
    URL.createObjectURL = vi.fn((value: Blob | MediaSource) => {
      exported = value as Blob
      return 'blob:export'
    })
    await exportAsMarkdown({ content, title: '' } as Note, null, false)
    const text = await new Promise<string>(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(exported)
    })
    expect(text).toContain('data:image/png;base64,')
    expect(text).toContain('"说明"')
    expect(text).not.toMatch(/local-img|foliotip-figure/)
    expect(stripUnresolvableImagesForLocalShare(content).content).not.toContain('local-img')
  })

  it('extracts and replaces markdown image refs with optional titles', () => {
    const md = [
      '![图1](sb-img://u1/pic1.webp "封面图")',
      '![图2](local-img://local-99 "草稿")',
      '```md',
      '![ignored](sb-img://u1/ignored.png "代码块")',
      '```',
    ].join('\n')

    expect(extractMarkdownImageRefs(md)).toEqual({
      localIds: ['local-99'],
      sbPaths: ['u1/pic1.webp'],
    })

    const replaced = replaceMarkdownImageRef(
      md,
      'sb-img://u1/pic1.webp',
      'blob:https://inkflow.test/resolved-1',
    )
    expect(replaced).toContain(
      '![图1](blob:https://inkflow.test/resolved-1 "封面图")',
    )
    expect(replaced).toContain('![图2](local-img://local-99 "草稿")')
  })

  it('downloads from Supabase Storage on cache miss, deduplicates concurrent requests, and survives cache write failure', async () => {
    const path =
      '1e24ff53-88a7-4f1f-8ba2-1b5ff327a4e5/0b91798f-834e-4d61-b288-64bc69c49539.webp'
    const markdown = `![图片](sb-img://${path})`

    dbMocks.getCachedImage.mockResolvedValue(undefined)
    dbMocks.putCachedImage.mockRejectedValue(new Error('QuotaExceededError'))

    let resolveDownload!: (val: { data: Blob | null; error: null }) => void
    const downloadMock = vi.fn(
      () =>
        new Promise<{ data: Blob | null; error: null }>((resolve) => {
          resolveDownload = resolve
        }),
    )
    const fakeSupabase = {
      storage: {
        from: vi.fn(() => ({
          download: downloadMock,
        })),
      },
    } as unknown as SupabaseClient

    const p1 = resolveImageUrlMap(markdown, fakeSupabase, true)
    const p2 = resolveImageUrlMap(markdown, fakeSupabase, true)

    await vi.waitFor(() => {
      expect(downloadMock).toHaveBeenCalledTimes(1)
    })

    const fakeBlob = new Blob(['webp-bytes'], { type: '' })
    resolveDownload({ data: fakeBlob, error: null })

    const [res1, res2] = await Promise.all([p1, p2])
    expect(res1.urlMap.get(`sb-img://${path}`)).toMatch(/^blob:/)
    expect(res2.urlMap.get(`sb-img://${path}`)).toMatch(/^blob:/)
    expect(res1.objectUrls).toHaveLength(1)
    expect(res2.objectUrls).toHaveLength(1)
    expect(dbMocks.putCachedImage).toHaveBeenCalledWith(
      expect.objectContaining({
        path,
        mimeType: 'image/webp',
        blob: fakeBlob,
      }),
    )
  })
})
