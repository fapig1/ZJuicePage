import './shareWebApis.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as images from '../lib/images'
import { publishShareImages } from '../lib/shareImages'

afterEach(() => { vi.restoreAllMocks() })

const remote = (id: number) => `![photo](sb-img://private-folder/note-title-${id}.png)`
const photos = (count: number) => Array.from({ length: count }, (_, i) => remote(i))
const delay = () => new Promise(resolve => setTimeout(resolve, 10))

function setup() {
  const download = vi.spyOn(images, 'resolveNoteImageBlob').mockImplementation(async ref => ({
    blob: new Blob([ref.kind === 'local' ? 'same bytes' : ref.value]),
    mimeType: 'image/png', ext: 'png',
  }))
  const upload = vi.fn(async (_path: string): Promise<{ error: Error | null }> => ({ error: null }))
  const remove = vi.fn(async (_paths: string[]) => ({ error: null }))
  const bucket = {
    upload, remove,
    getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://public.test/' + path } }),
  }
  const progress = vi.fn()
  const save = vi.fn(async (bodies: string[], paths: string[]) => ({ bodies, paths }))
  const publish = (bodies: string[], previousPaths: string[] = [], strict = true) =>
    publishShareImages({
      supabase: { storage: { from: () => bucket } } as unknown as SupabaseClient,
      userId: 'owner', shareToken: 'token', isOnline: true, strict, progress, bodies, previousPaths,
    }, save)
  return { download, upload, remove, publish, save, progress }
}

it('uploads 40 images four at a time and rewrites every chapter in input order', async () => {
  const { publish, upload, progress } = setup()
  let active = 0
  let peak = 0
  upload.mockImplementation(async () => {
    peak = Math.max(peak, ++active)
    await delay()
    active--
    return { error: null }
  })
  const { data } = await publish(photos(40))
  expect(peak).toBe(4)
  expect(upload).toHaveBeenCalledTimes(40)
  expect(data.paths).toHaveLength(40)
  expect(data.paths[0]).toBe('owner/token/ba53c1870a77734ae165563c.png')
  expect(data.bodies).toEqual(data.paths.map(path => `![photo](https://public.test/${path})`))
  for (const path of data.paths) expect(path).toMatch(/^owner\/token\/[a-f0-9]{24}\.png$/)
  expect(progress).toHaveBeenLastCalledWith('上传图片 40 / 40')
})

it('bypasses resolution for 35 old photos and deletes only the removed photo after save', async () => {
  const { publish, upload, download, remove, save, progress } = setup()
  const { data: old } = await publish(photos(36))
  vi.clearAllMocks()
  const { data } = await publish([...photos(35), remote(36), remote(37)], old.paths)
  expect(download.mock.calls.map(([ref]) => ref.value)).toEqual([
    'private-folder/note-title-36.png', 'private-folder/note-title-37.png',
  ])
  expect(upload.mock.calls.map(([path]) => path)).toEqual(data.paths.slice(35))
  expect(data.paths.slice(0, 35)).toEqual(old.paths.slice(0, 35))
  expect(progress).toHaveBeenLastCalledWith('上传图片 2 / 2（已复用 35 张）')
  expect(remove).toHaveBeenCalledExactlyOnceWith([old.paths[35]])
  expect(save).toHaveBeenCalledBefore(remove)
})

it('drains all in-flight uploads on failure before rolling back only new successes', async () => {
  const { publish, upload, remove, save } = setup()
  const { data: old } = await publish([remote(0)])
  vi.clearAllMocks()
  const completed: string[] = []
  upload.mockImplementation(async path => {
    if (upload.mock.calls.length === 3) return { error: new Error('third failed') }
    await delay()
    completed.push(path)
    return { error: null }
  })
  const atRemoval: string[] = []
  remove.mockImplementation(async () => {
    atRemoval.push(...completed)
    return { error: null }
  })
  await expect(publish(photos(40), old.paths)).rejects.toThrow('third failed')
  expect(upload).toHaveBeenCalledTimes(4)
  expect(atRemoval).toHaveLength(3)
  expect(atRemoval).not.toContain(old.paths[0])
  expect(remove).toHaveBeenCalledExactlyOnceWith(atRemoval)
  expect(save).not.toHaveBeenCalled()
})

it('keeps the prior snapshot intact if the database write rejects', async () => {
  const { publish, upload, remove, save } = setup()
  const { data: old } = await publish(photos(2))
  save.mockRejectedValueOnce(new Error('write failed'))
  await expect(publish([remote(0), remote(3)], old.paths)).rejects.toThrow('write failed')
  expect(remove).toHaveBeenCalledExactlyOnceWith([upload.mock.calls[2][0]])
})

it('shares one byte-derived path across local IDs and reuses it on update', async () => {
  const { publish, upload } = setup()
  const bodies = ['![](local-img://secret-id)', '![](local-img://another-id)']
  const { data } = await publish(bodies)
  expect(data.paths).toEqual(['owner/token/4e86fdf6ba0775c2c43682df.png'])
  expect(data.paths[0]).toMatch(/^owner\/token\/[a-f0-9]{24}\.png$/)
  expect(data.bodies[0]).toBe(data.bodies[1])
  await publish(bodies, data.paths)
  expect(upload).toHaveBeenCalledTimes(1)
})

it('degrades a single photo but propagates missing storage schema', async () => {
  const { publish, upload } = setup()
  upload.mockRejectedValueOnce(new Error('offline'))
  const result = await publish(photos(2), [], false)
  expect(result.skippedImages).toBe(1)
  expect(result.data.bodies[0]).toContain('图片未同步')
  upload.mockRejectedValueOnce(new Error('Bucket not found'))
  await expect(publish(photos(1), [], false)).rejects.toThrow('Bucket not found')
})

it('infers unknown extensions once and never publishes an untrusted suffix', async () => {
  const { publish, upload, download } = setup()
  const bodies = ['![](sb-img://private/photo.exe)']
  const { data } = await publish(bodies)
  expect(data.paths[0]).toMatch(/\.png$/)
  await publish(bodies, data.paths)
  expect(download).toHaveBeenCalledTimes(1)
  expect(upload).toHaveBeenCalledTimes(1)
})
it('deduplicates equal local row images while rewriting the remote cell', async () => {
  const {publish,upload} = setup()
  const {data}=await publish(['<!-- folio:row auto -->\n![a](local-img://one)\n![b](local-img://two)\n'+remote(1)+'\n<!-- /folio:row -->'])
  expect(upload).toHaveBeenCalledTimes(2)
  expect(data.bodies[0].match(/https:\/\/public.test/g)).toHaveLength(3)
  expect(data.bodies[0]).toContain('<!-- folio:row auto -->')
})
