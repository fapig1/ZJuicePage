import { it, expect, vi, afterEach } from 'vitest'
import { restoreMarkdownImages } from '../lib/importImages'
import { saveLocalImage } from '../lib/db'
import css from '../components/tiptap.css?raw'
import polish from '../styles/polish.css?raw'
vi.mock('../lib/db', () => ({ saveLocalImage: vi.fn(), getLocalImage: vi.fn() }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
it('restores exported and inline images once and keeps missing references', async () => {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close: vi.fn() }))
  const uri =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const result = await restoreMarkdownImages(
    'a![x][img-1] ![y](' + uri + ') ![z](local-img://missing)\n\n[img-1]: ' + uri + ' "title"\n',
  )
  expect(result.restored).toBe(1)
  expect(result.missing).toBe(1)
  expect(result.source).toMatch(/a!\[x\]\(local-img:\/\/.+ "title"\)/)
  expect(result.source).not.toContain('data:')
  expect(result.source).toContain('local-img://missing')
  expect(saveLocalImage).toHaveBeenCalledTimes(1)
})
it.each(['image/svg+xml;base64,AAAA', 'image/png;base64,YWJj', 'image/png;base64,%%%'])(
  'keeps invalid data %s',
  async (bad) => {
    const source = '![x][img-1]\n\n[img-1]: data:' + bad
    expect(await restoreMarkdownImages(source)).toEqual({ source, missing: 1, restored: 0 })
    expect(saveLocalImage).not.toHaveBeenCalled()
  },
)
it('keeps overlay CSS compatible', () => expect(css + polish).not.toMatch(/color-mix\(|100dvh/))
