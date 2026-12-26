import { it, expect, vi, afterEach } from 'vitest'
import { ImageDownloadQueue, ImageViewportManager, OffscreenImages } from '../lib/imageViewportManager'
import {
  validateAndCompressImage,
  saveImageLocally,
  uploadLocalImageIdempotent,
  resolveNoteImageBlob,
} from '../lib/images'
import * as db from '../lib/db'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('../lib/db', () => ({
  saveLocalImage: vi.fn(),
  getLocalImage: vi.fn(),
  getCachedImage: vi.fn(),
  putCachedImage: vi.fn(),
  markLocalImageUploaded: vi.fn(),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function urls() {
  let counter = 0
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:' + ++counter)
      static revokeObjectURL = vi.fn()
    },
  )
}
it('evicts inactive URLs in LRU order, respects leases and nearby images', () => {
  urls()
  const pool = new ImageViewportManager(2)
  const blob = new Blob()
  const a = pool.acquire('a', blob)
  const same = pool.acquire('a', blob)
  expect(same.url).toBe(a.url)
  a.release()
  a.release()
  const b = pool.acquire('b', blob)
  const c = pool.acquire('c', blob)
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  same.release()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(a.url)
  c.release()
  b.release()
  pool.acquire('d', blob)
  expect(URL.revokeObjectURL).toHaveBeenLastCalledWith('blob:2')
  pool.dispose()
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(4)
})
it('enforces the decoded pixel budget', () => {
  urls()
  const pool = new ImageViewportManager(24, 400)
  pool.acquire('a', new Blob(), 10, 10).release()
  pool.acquire('b', new Blob(), 10, 10)
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
})
it('limits parallel downloads, promotes duplicates and isolates failures', async () => {
  const queue = new ImageDownloadQueue<string>()
  const starts: string[] = []
  const releases: Array<() => void> = []
  const enqueue = (key: string) =>
    queue.enqueue(key, async () => {
      starts.push(key)
      await new Promise<void>((resolve) => releases.push(resolve))
      if (key === 'b') throw new Error('offline')
      return key
    })
  const tasks = ['a', 'b', 'c', 'd', 'e'].map(enqueue)
  const settled = Promise.allSettled(tasks)
  expect(starts).toEqual(['a', 'b', 'c'])
  expect(queue.enqueue('e', async () => '', 'viewport')).toBe(tasks[4])
  releases[1]()
  await vi.waitFor(() => expect(starts[3]).toBe('e'))
  releases[0]()
  await vi.waitFor(() => expect(starts[4]).toBe('d'))
  releases.forEach((fn) => fn())
  expect((await settled).filter((r) => r.status === 'rejected')).toHaveLength(1)
})
function canvas(width: number, output = new Blob(['webp'], { type: 'image/webp' })) {
  urls()
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = width
      naturalHeight = width / 2
      onload!: () => void
      set src(_: string) {
        this.onload()
      }
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  return vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(output))
}
const file = (size: number, type = 'image/jpeg') =>
  new File([new Uint8Array(size)], 'test.jpg', { type })
it.each([
  [1600, 204801],
  [2000, 1000],
])('compresses %i px %i bytes and persists dimensions', async (width, size) => {
  const encode = canvas(width)
  const result = await saveImageLocally(file(size))
  expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.84)
  expect(result.ext).toBe('webp')
  const record = vi.mocked(db.saveLocalImage).mock.calls[0][0]
  expect(record).toMatchObject({ naturalWidth: width, width: 1600, height: 800 })
  vi.mocked(db.getLocalImage).mockResolvedValue(record)
  const client = {
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
  } as unknown as SupabaseClient
  await uploadLocalImageIdempotent(record.id, 'user', client)
  expect(db.putCachedImage).toHaveBeenCalledWith(
    expect.objectContaining({ width: 1600, height: 800 }),
  )
})
it('retains legacy records without dimensions', async () => {
  const blob = file(10)
  vi.mocked(db.getLocalImage).mockResolvedValue({
    id: 'a',
    blob,
    mimeType: blob.type,
    fileName: 'a.jpg',
    createdAt: '',
  })
  expect(await resolveNoteImageBlob({ kind: 'local', value: 'a' }, null, false)).toMatchObject({
    blob,
    ext: 'jpg',
  })
})
it('checks both strict thresholds, MIME, size and safety limits', async () => {
  const encode = canvas(1600, new Blob(['bad'], { type: 'image/png' }))
  const small = file(204800)
  expect((await validateAndCompressImage(small)).blob).toBe(small)
  expect(encode).not.toHaveBeenCalled()
  const big = file(204801)
  expect((await validateAndCompressImage(big)).blob).toBe(big)
  encode.mockImplementation((cb) => cb(new Blob([big], { type: 'image/webp' })))
  expect((await validateAndCompressImage(big)).blob).toBe(big)
  await expect(validateAndCompressImage(file(6 * 1024 * 1024, 'image/gif'))).rejects.toThrow('5 MB')
  await expect(validateAndCompressImage(file(1, 'image/svg+xml'))).rejects.toThrow('SVG')
})

it('pins returning images and evicts by both decoded bytes and recency', () => {
  const cache = new OffscreenImages(2, 100)
  const [a, b, c] = [vi.fn(), vi.fn(), vi.fn()]
  cache.retain(a, 30)
  cache.retain(b, 30)
  cache.forget(a)
  cache.retain(a, 30)
  cache.retain(c, 30)
  expect(b).toHaveBeenCalledOnce()
  cache.forget(c)
  cache.retain(b, 80)
  expect(a).toHaveBeenCalledOnce()
  expect(c).not.toHaveBeenCalled()
})
