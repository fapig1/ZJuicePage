import './shareWebApis.js'
import { markPrefix } from '../lib/highlight'
import type { SupabaseClient } from '@supabase/supabase-js'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import rawSchemaSql from '../../supabase/schema.sql?raw'

const dbMocks = vi.hoisted(() => ({
  getCachedImage: vi.fn(),
  putCachedImage: vi.fn(),
  getLocalImage: vi.fn(),
  saveLocalImage: vi.fn(),
  markLocalImageUploaded: vi.fn(),
  deleteLocalImage: vi.fn(),
}))

vi.mock('../lib/db', () => dbMocks)

import { SharedNoteView } from '../components/SharedNoteView'
import { ShareModal } from '../components/ShareModal'
import {
  MAX_LOCAL_SHARE_PAYLOAD_CHARS,
  SHARED_IMAGES_BUCKET,
  buildShareUrl,
  decodeLocalSharePayload,
  encodeLocalSharePayload,
  fetchSharedNoteByToken,
  forkSharedNoteToLocalNote,
  generateShareToken,
  isShareSchemaMissingError,
  parseShareFromLocation,
  publishOrUpdateCloudShare,
  revokeCloudShare,
  stripShareParamsFromUrl,
  stripUnresolvableImagesForLocalShare,
} from '../lib/share'
import { decodeCloudInvite } from '../lib/supabaseEnv'
import { SCHEMA_SQL } from '../lib/supabase'
import type { Note, OwnedShareRecord, SharedNoteSnapshot } from '../types/note'

const annotations = [
  markPrefix('blue', { id: 'g', mode: 'gloss', shape: 'dot', body: '含义' }) + '词</mark>',
  '请复习' + markPrefix('red', { id: 'n', mode: 'note', shape: 'heart', body: '留言内容' }) + '</mark>',
  '求解' + markPrefix(undefined, { id: 'a', mode: 'answer', shape: 'question',
    body: '**SECRET** $x^2$ <img src=x onerror="alert(1)">' }) + '</mark>',
].join('\n\n')

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: '量子笔记',
    content: '正文 $a^2 + b^2 = c^2$',
    folder: '学习',
    tags: ['数学', '笔记'],
    isPinned: false,
    isDeleted: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    localRevision: 3,
    serverVersion: 2,
    serverUpdatedAt: '2026-12-02T00:00:00.000Z',
    ownerId: 'owner-uid-1',
    isSeed: false,
    syncStatus: 'synced',
    lastSyncedAt: '2026-12-02T00:00:00.000Z',
    ...overrides,
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function flushPromises(delayMs = 0): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, delayMs))
}

async function waitForCondition(
  condition: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeoutMs) break
    await act(async () => {
      await flushPromises(10)
    })
  }
}

describe('share URL helpers', () => {
  it.each(['runtime', 'env'])('shares notes and collections with the same public %s invite', (source) => {
    const key = 'inkflow_supabase_config'
    const config = { url: 'https://foliodemo.invalid', anonKey: 'sb_publishable_testing' }
    const previous = localStorage.getItem(key)
    try {
      vi.stubEnv('VITE_SUPABASE_URL', source === 'env' ? config.url : '')
      vi.stubEnv('VITE_SUPABASE_ANON_KEY', source === 'env' ? config.anonKey : '')
      localStorage.setItem(key, JSON.stringify(config))
      const base = 'https://example.org/ZJuicePage/'
      const links = ['note', 'collection'].map(token =>
        buildShareUrl({ mode: 'cloud', token }, base + '?share_data=old#old'))
      expect(links[0]).toContain('?share=note#foliotip-cloud:v1:')
      expect(links[1]).toBe(links[0].replace('share=note', 'share=collection'))
      expect(stripShareParamsFromUrl(links[0])).toBe(base)
      localStorage.removeItem(key)
      const hash = new URL(links[0]).hash.slice(1)
      expect(decodeCloudInvite(hash)).toMatchObject({ ...config, error: '' })
      expect(localStorage.getItem(key)).toBeNull()
      const own = JSON.stringify({ ...config, url: 'https://reader.invalid' })
      localStorage.setItem(key, own)
      expect(decodeCloudInvite(hash)).toMatchObject(config)
      expect(localStorage.getItem(key)).toBe(own)
    } finally {
      vi.unstubAllEnvs()
      if (previous === null) localStorage.removeItem(key)
      else localStorage.setItem(key, previous)
    }
  })

  it('parses, builds, and strips share params for root and /ZJuicePage/ subpath origins', () => {
    expect(parseShareFromLocation('?share=tok_1234567890abcdef')).toEqual({
      mode: 'cloud',
      token: 'tok_1234567890abcdef',
    })
    expect(parseShareFromLocation('?share_data=u.abc')).toEqual({
      mode: 'local',
      data: 'u.abc',
    })
    expect(parseShareFromLocation('?foo=bar')).toBeNull()
    expect(parseShareFromLocation('?share=   ')).toBeNull()

    const rootCloudUrl = buildShareUrl(
      { mode: 'cloud', token: 'tok_ABCDEF1234567890' },
      'https://inkflow.example.com/?share_data=stale&keep=1#sec',
    )
    expect(rootCloudUrl).toBe(
      'https://inkflow.example.com/?keep=1&share=tok_ABCDEF1234567890',
    )

    const subpathLocalUrl = buildShareUrl(
      { mode: 'local', data: 'z.xyz' },
      'https://user.github.io/ZJuicePage/?share=oldtoken&tab=notes#heading',
    )
    expect(subpathLocalUrl).toBe(
      'https://user.github.io/ZJuicePage/?tab=notes&share_data=z.xyz',
    )

    expect(
      stripShareParamsFromUrl(
        'https://user.github.io/ZJuicePage/?share=abc&share_data=def&keep=yes#top',
      ),
    ).toBe('https://user.github.io/ZJuicePage/?keep=yes#top')

    expect(stripShareParamsFromUrl('https://inkflow.example.com/?share=abc')).toBe(
      'https://inkflow.example.com/',
    )
  })

  it('generates high-entropy URL-safe share tokens', () => {
    const t1 = generateShareToken(24)
    const t2 = generateShareToken(24)
    expect(t1).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(t2).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(t1).not.toBe(t2)
  })
})

describe('local snapshot codec', () => {
  it('strips local-img:// and sb-img:// outside code fences while preserving fenced blocks', () => {
    const input = [
      '第一张 ![封面](local-img://loc-1 "标题")',
      '第二张 ![云图](sb-img://u1/pic.webp)',
      '```md',
      '![示例](local-img://inside-fence)',
      '![示例2](sb-img://u1/inside-fence.png)',
      '```',
      '~~~markdown',
      '![波浪](local-img://inside-tilde)',
      '~~~',
      '![外链](https://example.com/a.png)',
    ].join('\n')

    const res = stripUnresolvableImagesForLocalShare(input)
    expect(res.strippedCount).toBe(2)
    expect(res.content).toContain('> *[图片未包含在免云端快照中]*')
    expect(res.content).toContain('![示例](local-img://inside-fence)')
    expect(res.content).toContain('![示例2](sb-img://u1/inside-fence.png)')
    expect(res.content).toContain('![波浪](local-img://inside-tilde)')
    expect(res.content).toContain('![外链](https://example.com/a.png)')
  })

  it('roundtrips Chinese, LaTeX, tags, and authorLabel cleanly', async () => {
    const { encoded, strippedImages } = await encodeLocalSharePayload({
      title: '线性代数笔记',
      content: '公式：$ a + b = c $，矩阵乘法 ![本地图](local-img://abc)',
      tags: ['数学', ' 线代 ', '数学'],
      authorLabel: '林墨',
      createdAt: '2026-12-10T08:00:00.000Z',
    })

    expect(strippedImages).toBe(1)
    expect(encoded).toMatch(/^[zu]\.[A-Za-z0-9_-]+$/)

    const decoded = await decodeLocalSharePayload(encoded)
    expect(decoded).toEqual({
      mode: 'local',
      title: '线性代数笔记',
      content: '公式：$ a + b = c $，矩阵乘法 > *[图片未包含在免云端快照中]*',
      tags: ['数学', '线代'],
      authorLabel: '林墨',
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    })
  })

  it('rejects invalid or tampered payloads and enforces max URL payload cap', async () => {
    await expect(decodeLocalSharePayload('invalid')).rejects.toThrow(/无效|损坏/)
    await expect(decodeLocalSharePayload('u.!!!bad!!!')).rejects.toThrow(/损坏|篡改/)
    await expect(
      decodeLocalSharePayload(`u.${btoa(JSON.stringify({ v: 99 })).replace(/=+$/, '')}`),
    ).rejects.toThrow(/无效|缺失|不受支持/)

    const { encoded } = await encodeLocalSharePayload({
      title: '测试',
      content: '你好世界'.repeat(20),
      tags: [],
    })
    const tampered = `${encoded.slice(0, -2)}${encoded.endsWith('A') ? 'B' : 'A'}x`
    await expect(decodeLocalSharePayload(tampered)).rejects.toThrow()

    // High-entropy string resists deflate compression and exceeds MAX_LOCAL_SHARE_PAYLOAD_CHARS
    let pseudoRandom = ''
    let seed = 42
    while (pseudoRandom.length < MAX_LOCAL_SHARE_PAYLOAD_CHARS * 2) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      pseudoRandom += seed.toString(36)
    }
    await expect(
      encodeLocalSharePayload({
        title: '超长随机笔记',
        content: pseudoRandom,
        tags: [],
      }),
    ).rejects.toThrow(/云端分享链接/)
  })
})

describe('cloud share CRUD and schema detection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('detects missing schema errors accurately', () => {
    expect(isShareSchemaMissingError({ code: '42P01', message: 'err' })).toBe(true)
    expect(isShareSchemaMissingError({ code: '42883', message: 'err' })).toBe(true)
    expect(isShareSchemaMissingError({ code: 'PGRST202', message: 'err' })).toBe(true)
    expect(isShareSchemaMissingError({ code: 'PGRST205', message: 'err' })).toBe(true)
    expect(
      isShareSchemaMissingError(new Error('relation "public.shared_notes" does not exist')),
    ).toBe(true)
    expect(
      isShareSchemaMissingError(new Error('Could not find the function public.get_shared_note')),
    ).toBe(true)
    expect(isShareSchemaMissingError(new Error('Bucket not found'))).toBe(true)
    expect(isShareSchemaMissingError(new Error('network timeout'))).toBe(false)
  })

  it('publishes, updates with stale image cleanup, fetches via RPC, and revokes cloud share', async () => {
    const localBlob = new Blob(['png-data'], { type: 'image/png' })
    const sbBlob = new Blob(['webp-data'], { type: 'image/webp' })

    dbMocks.getLocalImage.mockImplementation(async (id: string) => {
      if (id === 'loc-1') {
        return {
          id: 'loc-1',
          blob: localBlob,
          mimeType: 'image/png',
          fileName: 'pic.png',
          createdAt: '2026-12-01T00:00:00.000Z',
        }
      }
      return undefined
    })
    dbMocks.getCachedImage.mockImplementation(async (path: string) => {
      if (path === 'owner-uid-1/cloud-1.webp') {
        return {
          path,
          blob: sbBlob,
          mimeType: 'image/webp',
          cachedAt: '2026-12-01T00:00:00.000Z',
          sizeBytes: sbBlob.size,
        }
      }
      return undefined
    })

    const uploadedPaths: Array<{ bucket: string; path: string }> = []
    const removedCalls: Array<{ bucket: string; paths: string[] }> = []
    let lastInsertedPayload: Record<string, unknown> | null = null
    let lastUpdatedPayload: Record<string, unknown> | null = null
    let rpcResult: unknown = null

    const mockSupabase = {
      storage: {
        from: vi.fn((bucket: string) => ({
          upload: vi.fn(async (path: string) => {
            uploadedPaths.push({ bucket, path })
            return { error: null }
          }),
          getPublicUrl: vi.fn((path: string) => ({
            data: {
              publicUrl: `https://proj.supabase.co/storage/v1/object/public/${bucket}/${path}`,
            },
          })),
          remove: vi.fn(async (paths: string[]) => {
            removedCalls.push({ bucket, paths })
            return { error: null }
          }),
        })),
      },
      from: vi.fn(() => ({
        delete: () => {
          const chain = { eq: () => chain, select: () => chain, single: () => ({ data: {} }) }
          return chain
        },
        insert: vi.fn((payload: Record<string, unknown>) => {
          lastInsertedPayload = payload
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: 'share-row-1',
                  share_token: payload.share_token,
                  source_note_id: payload.source_note_id,
                  title: payload.title,
                  content: payload.content,
                  tags: payload.tags,
                  author_label: payload.author_label,
                  shared_image_paths: payload.shared_image_paths,
                  is_active: true,
                  fork_count: 0,
                  created_at: '2026-12-02T00:00:00.000Z',
                  updated_at: '2026-12-02T00:00:00.000Z',
                },
                error: null,
              }),
            }),
          }
        }),
        update: vi.fn((payload: Record<string, unknown>) => {
          lastUpdatedPayload = payload
          const chain = {
            eq: () => chain,
            select: () => ({
              single: async () => ({
                data: {
                  id: 'share-row-1',
                  share_token: 'tok_EXISTING_123456789012',
                  source_note_id: '11111111-1111-4111-8111-111111111111',
                  title: payload.title ?? '',
                  content: payload.content ?? '',
                  tags: payload.tags ?? [],
                  author_label: payload.author_label ?? '',
                  shared_image_paths: payload.shared_image_paths ?? [],
                  is_active: payload.is_active ?? false,
                  fork_count: 5,
                  created_at: '2026-12-02T00:00:00.000Z',
                  updated_at: '2026-12-03T00:00:00.000Z',
                },
                error: null,
              }),
            }),
            then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
          }
          return chain
        }),
      })),
      rpc: vi.fn(async (fnName: string, args: { p_token: string }) => {
        if (fnName === 'get_shared_note') {
          expect(args.p_token).toBe('tok_EXISTING_123456789012')
          return { data: rpcResult, error: null }
        }
        return { data: null, error: null }
      }),
    } as unknown as SupabaseClient

    const noteWithImages = makeNote({
      content: [
        annotations,
        '![本地](local-img://loc-1)',
        '![云端](sb-img://owner-uid-1/cloud-1.webp)',
        '![缺失](local-img://missing-id)',
      ].join('\n'),
    })

    // 1. Initial publish
    const pub = await publishOrUpdateCloudShare({
      supabase: mockSupabase,
      userId: 'owner-uid-1',
      note: noteWithImages,
      authorLabel: ' 小明 ',
      isOnline: true,
    })

    expect(lastInsertedPayload?.['content']).toContain(annotations)
    expect(pub.skippedImages).toBe(1)
    expect(uploadedPaths).toHaveLength(2)
    expect(uploadedPaths[0].bucket).toBe(SHARED_IMAGES_BUCKET)
    expect(uploadedPaths[0].path).toMatch(
      /^owner-uid-1\/[A-Za-z0-9_-]{24}\/[a-f0-9]{24}\.png$/,
    )
    expect(uploadedPaths[1].path).toMatch(
      /^owner-uid-1\/[A-Za-z0-9_-]{24}\/[a-f0-9]{24}\.webp$/,
    )
    expect(String(lastInsertedPayload?.['content'])).toContain(
      `https://proj.supabase.co/storage/v1/object/public/${SHARED_IMAGES_BUCKET}/`,
    )
    expect(String(lastInsertedPayload?.['content'])).toContain(
      '> *[图片未同步，分享快照中暂缺]*',
    )
    expect(lastInsertedPayload?.['author_label']).toBe('小明')

    // 2. Update with fewer images -> cleans stale shared image path
    const stalePath = 'owner-uid-1/tok_EXISTING_123456789012/9-old.png'
    const existing: OwnedShareRecord = {
      ...pub.record,
      shareToken: 'tok_EXISTING_123456789012',
      sharedImagePaths: [
        'owner-uid-1/tok_EXISTING_123456789012/0-loc-1.png',
        stalePath,
      ],
    }

    const updated = await publishOrUpdateCloudShare({
      supabase: mockSupabase,
      userId: 'owner-uid-1',
      note: makeNote({ content: '![本地](local-img://loc-1)' }),
      authorLabel: '阿明',
      isOnline: true,
      existingShare: existing,
    })

    expect(updated.skippedImages).toBe(0)
    expect(lastUpdatedPayload?.['author_label']).toBe('阿明')
    expect(removedCalls).toEqual([
      { bucket: SHARED_IMAGES_BUCKET, paths: existing.sharedImagePaths },
    ])

    // 3. fetchSharedNoteByToken handles array response and empty/not-found
    rpcResult = [
      {
        share_token: 'tok_EXISTING_123456789012',
        title: '公开标题',
        content: '公开正文',
        tags: ['公开'],
        author_label: '阿明',
        fork_count: 5,
        created_at: '2026-12-02T00:00:00.000Z',
        updated_at: '2026-12-03T00:00:00.000Z',
      },
    ]
    const fetched = await fetchSharedNoteByToken(
      mockSupabase,
      'tok_EXISTING_123456789012',
    )
    expect(fetched?.title).toBe('公开标题')
    expect(fetched?.forkCount).toBe(5)

    rpcResult = []
    expect(
      await fetchSharedNoteByToken(mockSupabase, 'tok_EXISTING_123456789012'),
    ).toBeNull()

    // 4. revokeCloudShare deletes the row and deletes snapshot images
    removedCalls.length = 0
    await revokeCloudShare(mockSupabase, 'owner-uid-1', updated.record)
    expect(lastUpdatedPayload).not.toHaveProperty('is_active', false)
    expect(removedCalls).toEqual([
      {
        bucket: SHARED_IMAGES_BUCKET,
        paths: updated.record.sharedImagePaths,
      },
    ])
  })
})

describe('forkSharedNoteToLocalNote independence and security', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    dbMocks.saveLocalImage.mockResolvedValue(undefined)
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('keeps a local link’s highlights and all three annotation types through offline Fork', async () => {
    const content = '==重点==\n\n' + annotations
    const { encoded } = await encodeLocalSharePayload({ title: '精读', content, tags: [] })
    const snapshot = await decodeLocalSharePayload(encoded)
    const { note } = await forkSharedNoteToLocalNote({ snapshot, ownerId: null, isOnline: false })
    expect(note.content).toBe(content)
  })

  it('creates an independent note copy, clones valid PNG, rejects SVG MIME, and leaves snapshot unmutated', async () => {
    const pngUrl =
      'https://proj.supabase.co/storage/v1/object/public/shared-images/u1/tok/0-good.png'
    const svgUrl =
      'https://proj.supabase.co/storage/v1/object/public/shared-images/u1/tok/1-evil.svg'
    const fencedUrl =
      'https://proj.supabase.co/storage/v1/object/public/shared-images/u1/tok/2-code.png'

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === pngUrl) {
        return new Response(new Blob(['png-bytes'], { type: 'image/png' }), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
      }
      if (url === svgUrl) {
        return new Response(
          new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }),
          {
            status: 200,
            headers: { 'content-type': 'image/svg+xml' },
          },
        )
      }
      return new Response(null, { status: 404 })
    }) as typeof fetch

    const snapshot: SharedNoteSnapshot = {
      mode: 'cloud',
      shareToken: 'tok_SHARE_12345678901234',
      title: '原笔记标题',
      content: [
        annotations,
        `![好图](${pngUrl})`,
        `![坏图](${svgUrl})`,
        '```md',
        `![代码块](${fencedUrl})`,
        '```',
      ].join('\n'),
      tags: ['分享', '安全'],
      authorLabel: '原作者',
      forkCount: 2,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    }

    const { note, clonedImages, failedImages } = await forkSharedNoteToLocalNote({
      snapshot,
      ownerId: 'recipient-uid-2',
      isOnline: true,
    })

    expect(note.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
    expect(note.content).toContain(annotations)
    expect(note.serverVersion).toBeNull()
    expect(note.serverUpdatedAt).toBeNull()
    expect(note.ownerId).toBe('recipient-uid-2')
    expect(note.syncStatus).toBe('pending')
    expect(note.isSeed).toBe(false)
    expect(note.folder).toBe('')
    expect(note.isPinned).toBe(false)
    expect(note.isDeleted).toBe(false)

    expect(clonedImages).toBe(1)
    expect(failedImages).toBe(1)
    expect(dbMocks.saveLocalImage).toHaveBeenCalledTimes(1)
    const savedRecord = dbMocks.saveLocalImage.mock.calls[0][0]
    expect(savedRecord.mimeType).toBe('image/png')
    expect(note.content).toContain(`![好图](local-img://${savedRecord.id})`)
    // SVG must NOT have been cloned
    expect(note.content).toContain(`![坏图](${svgUrl})`)
    // Fenced code block URL must remain untouched
    expect(note.content).toContain(`![代码块](${fencedUrl})`)

    // Mutating forked note never mutates original snapshot
    note.title = '修改后的标题'
    note.tags.push('我的新标签')
    expect(snapshot.title).toBe('原笔记标题')
    expect(snapshot.tags).toEqual(['分享', '安全'])
  })

  it('strips untrusted internal image refs outside fences and enforces HTTPS + allowedOrigin', async () => {
    const allowedPngUrl =
      'https://trusted.supabase.co/storage/v1/object/public/shared-images/u1/tok/0-ok.png'
    const httpUrl =
      'http://trusted.supabase.co/storage/v1/object/public/shared-images/u1/tok/1-insecure.png'
    const evilOriginUrl =
      'https://evil.example.com/storage/v1/object/public/shared-images/u1/tok/2-evil.png'

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(allowedPngUrl)
      return new Response(new Blob(['png-bytes'], { type: 'image/png' }), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    })
    globalThis.fetch = fetchMock as typeof fetch

    const snapshot: SharedNoteSnapshot = {
      mode: 'local',
      title: '恶意载荷测试',
      content: [
        '![本地偷窥](local-img://victim-local-1 "t")',
        '![私有云偷窥](sb-img://victim-uid/secret.png)',
        `![明文HTTP](${httpUrl})`,
        `![第三方域](${evilOriginUrl})`,
        `![合法可信](${allowedPngUrl})`,
        '```md',
        '![示例代码](local-img://keep-in-fence)',
        '![示例代码2](sb-img://keep/in-fence.png)',
        '```',
      ].join('\n'),
      tags: [],
      authorLabel: '',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }

    const { note, clonedImages, failedImages } = await forkSharedNoteToLocalNote({
      snapshot,
      ownerId: 'recipient-uid-2',
      isOnline: true,
      allowedOrigin: 'https://trusted.supabase.co/',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(allowedPngUrl, { redirect: 'error', signal: expect.any(AbortSignal) })
    expect(clonedImages).toBe(1)
    expect(failedImages).toBe(0)

    expect(note.content).not.toContain('local-img://victim-local-1')
    expect(note.content).not.toContain('sb-img://victim-uid/secret.png')
    expect(note.content).toContain('> *[无效的内部图片引用已移除]*')
    expect(note.content).toContain('![示例代码](local-img://keep-in-fence)')
    expect(note.content).toContain('![示例代码2](sb-img://keep/in-fence.png)')
    expect(note.content).toContain(`![明文HTTP](${httpUrl})`)
    expect(note.content).toContain(`![第三方域](${evilOriginUrl})`)

    const savedRecord = dbMocks.saveLocalImage.mock.calls[0][0]
    expect(note.content).toContain(`![合法可信](local-img://${savedRecord.id})`)
  })
})

describe('SharedNoteView and ShareModal DOM behavior', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null
  const originalClipboard = navigator.clipboard

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.clearAllMocks()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    })
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  })

  it('SharedNoteView renders Markdown + LaTeX, blocks XSS, triggers fork CTA, and shows error state', async () => {
    const { encoded } = await encodeLocalSharePayload({
      title: '分享的公式笔记',
      content:
        annotations +
        '\n\n![图](https://example.org/a.png "分享图注")\n<!--foliotip-figure:v1 width=mid align=center caption=title-->\n\n核心公式 $E = mc^2$ 和 \\(x\\)\n\n\\[\na\n\\]\n\n$$b$$\n\n<script>window.__xss=1</script><img src="x" onerror="window.__xss=2" />',
      tags: ['物理'],
      authorLabel: '爱因斯坦',
    })

    const onForkNote = vi.fn(async () => undefined)
    const onBackToNotes = vi.fn()
    const onOpenCloudSync = vi.fn()

    await act(async () => {
      root?.render(
        createElement(SharedNoteView, {
          target: { mode: 'local', data: encoded },
          supabase: null,
          isCloudConfigured: true,
          userId: 'u-recipient',
          userEmail: 'me@inkflow.test',
          isOnline: true,
          onBackToNotes,
          onOpenCloudSync,
          onForkNote,
        }),
      )
      await flushPromises()
    })

    await waitForCondition(
      () => Boolean(container?.textContent?.includes('分享的公式笔记')),
    )

    expect(container?.textContent).toContain('分享的公式笔记')
    expect(container?.textContent).toContain('爱因斯坦')
    expect(container?.textContent).toContain(
      '这是他人分享的笔记快照 · 移植后会创建属于你的独立副本，任意修改都不会影响原作者',
    )
    expect(container?.querySelector('.katex')).not.toBeNull()
    expect(container?.querySelectorAll('.ink-math-block')).toHaveLength(2)
    expect(container?.querySelector('script')).toBeNull()
    expect(container?.querySelector('[onerror]')).toBeNull()

    expect((await decodeLocalSharePayload(encoded)).content).toContain(annotations)
    expect(container?.querySelector('article em')?.textContent).toBe('分享图注')
    expect(container?.querySelector('[data-short-gloss=true]')?.textContent).toBe('词')
    expect(container?.querySelectorAll('.ink-badge')).toHaveLength(2)
    expect(container?.innerHTML).not.toContain('SECRET')
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="留言"]')!.click())
    expect(document.querySelector('.badge-card')?.textContent).toContain('留言内容')
    expect(document.body.textContent).not.toContain('SECRET')
    const orb = container!.querySelector<HTMLButtonElement>('[aria-label="揭晓答案"]')!
    act(() => orb.click())
    const card = document.querySelector('.badge-card')!
    expect(card.querySelector('strong')?.textContent).toBe('SECRET')
    expect(card.querySelector('.katex')).toBeTruthy()
    expect(card.querySelector('[onerror],[aria-label="编辑"],[aria-label="删除"]')).toBeNull()
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(document.body.textContent).not.toContain('SECRET')
    const forkBtn = Array.from(container?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.includes('移植到我的账号'),
    )
    expect(forkBtn).not.toBeUndefined()

    await act(async () => {
      forkBtn?.click()
      await flushPromises()
    })
    expect(onForkNote).toHaveBeenCalledTimes(1)

    // Corrupted local payload -> friendly error state
    await act(async () => {
      root?.render(
        createElement(SharedNoteView, {
          target: { mode: 'local', data: 'bad_payload' },
          supabase: null,
          isCloudConfigured: false,
          userId: null,
          userEmail: null,
          isOnline: true,
          onBackToNotes,
          onOpenCloudSync,
          onForkNote,
        }),
      )
      await flushPromises()
    })
    await waitForCondition(
      () => Boolean(container?.textContent?.includes('无法打开该分享笔记')),
    )
    expect(container?.textContent).toContain('无法打开该分享笔记')
  })

  it('ShareModal supports local-mode link generation', async () => {
    await act(async () => {
      root?.render(
        createElement(ShareModal, {
          isOpen: true,
          note: makeNote({ content: '你好 ![图](local-img://temp-1)' }),
          supabase: null,
          userId: null,
          isOnline: true,
          isCloudConfigured: false,
          onClose: vi.fn(),
          onOpenCloudSync: vi.fn(),
        }),
      )
      await flushPromises()
    })

    const authorInput = container?.querySelector(
      '#share-author-label',
    ) as HTMLInputElement | null
    expect(authorInput).not.toBeNull()

    await act(async () => {
      if (authorInput) setNativeInputValue(authorInput, '小墨')
    })

    const generateBtn = Array.from(container?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.includes('生成快照分享链接'),
    )
    expect(generateBtn).not.toBeUndefined()

    await act(async () => {
      generateBtn?.click()
      await flushPromises()
    })

    await waitForCondition(
      () => Boolean(container?.querySelector('input[aria-label="快照分享链接"]')),
    )

    const urlInput = container?.querySelector(
      'input[aria-label="快照分享链接"]',
    ) as HTMLInputElement | null
    expect(urlInput?.value).toContain('?share_data=')
    expect(container?.textContent).toContain('1 张本地或私有图片无法嵌入免云端快照链接')
  })

  it('ShareModal supports cloud publish, update, revoke, and schema-missing fallback', async () => {
    let currentRow: Record<string, unknown> | null = null
    let failWithSchemaMissing = false

    const mockSupabase = {
      from: vi.fn(() => ({
        delete: () => {
          const chain = { eq: () => chain, select: () => chain, single: () => ({ data: {} }) }
          return chain
        },
        select: () => {
          const chain = {
            eq: () => chain,
            order: () => chain,
            limit: async () => {
              if (failWithSchemaMissing) {
                return {
                  data: null,
                  error: { code: '42P01', message: 'relation "shared_notes" does not exist' },
                }
              }
              return { data: currentRow ? [currentRow] : [], error: null }
            },
          }
          return chain
        },
        insert: (payload: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              currentRow = {
                id: 'share-1',
                share_token: payload.share_token,
                source_note_id: payload.source_note_id,
                title: payload.title,
                content: payload.content,
                tags: payload.tags,
                author_label: payload.author_label,
                shared_image_paths: [],
                is_active: true,
                fork_count: 3,
                created_at: '2026-12-01T00:00:00.000Z',
                updated_at: '2026-12-02T00:00:00.000Z',
              }
              return { data: currentRow, error: null }
            },
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          const chain = {
            eq: () => chain,
            select: () => ({
              single: async () => {
                currentRow = {
                  ...(currentRow ?? {}),
                  ...payload,
                  updated_at: '2026-12-03T00:00:00.000Z',
                }
                return { data: currentRow, error: null }
              },
            }),
            then: (resolve: (v: { error: null }) => void) => {
              currentRow = null
              resolve({ error: null })
            },
          }
          return chain
        },
      })),
    } as unknown as SupabaseClient

    const note = makeNote()

    // Publish -> Update -> Revoke
    await act(async () => {
      root?.render(
        createElement(ShareModal, {
          isOpen: true,
          note,
          supabase: mockSupabase,
          userId: 'owner-uid-1',
          isOnline: true,
          isCloudConfigured: true,
          onClose: vi.fn(),
          onOpenCloudSync: vi.fn(),
        }),
      )
      await flushPromises()
    })

    const publishBtn = Array.from(container?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.includes('生成云端分享链接'),
    )
    expect(publishBtn).not.toBeUndefined()

    await act(async () => {
      publishBtn?.click()
      await flushPromises()
    })

    const urlInput = container?.querySelector(
      'input[aria-label="分享链接"]',
    ) as HTMLInputElement | null
    expect(urlInput?.value).toContain('?share=')
    expect(container?.textContent).toContain('已被移植 3 次')

    const updateBtn = Array.from(container?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.includes('更新分享快照'),
    )
    await act(async () => {
      updateBtn?.click()
      await flushPromises()
    })
    expect(container?.textContent).toContain('分享快照已更新')

    // Two-step revoke confirmation
    const revokeBtn = Array.from(container?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.trim() === '停止分享',
    )
    await act(async () => {
      revokeBtn?.click()
    })
    const confirmRevokeBtn = Array.from(
      container?.querySelectorAll('button') || [],
    ).find((b) => b.textContent?.includes('确认停止分享'))
    expect(confirmRevokeBtn).not.toBeUndefined()

    await act(async () => {
      confirmRevokeBtn?.click()
      await flushPromises()
    })
    expect(container?.textContent).toContain('已停止分享')

    // Schema-missing fallback to local snapshot
    failWithSchemaMissing = true
    await act(async () => {
      root?.render(
        createElement(ShareModal, {
          isOpen: true,
          note: makeNote({ id: '22222222-2222-4222-8222-222222222222' }),
          supabase: mockSupabase,
          userId: 'owner-uid-1',
          isOnline: true,
          isCloudConfigured: true,
          onClose: vi.fn(),
          onOpenCloudSync: vi.fn(),
        }),
      )
      await flushPromises()
    })

    expect(container?.textContent).toContain('云端分享数据表尚未初始化')
    const fallbackBtn = Array.from(container?.querySelectorAll('button') || []).find(
      (b) => b.textContent?.includes('改用免云端快照链接'),
    )
    expect(fallbackBtn).not.toBeUndefined()
    await act(async () => {
      fallbackBtn?.click()
    })
    expect(container?.textContent).toContain('生成快照分享链接')
  })

  it('ShareModal opened while signed-in and offline skips getActiveShareForNote and shows offline notice without error box', async () => {
    const fromSpy = vi.fn(() => {
      throw new Error('should not query shared_notes while offline')
    })
    const offlineSupabase = { from: fromSpy } as unknown as SupabaseClient

    await act(async () => {
      root?.render(
        createElement(ShareModal, {
          isOpen: true,
          note: makeNote(),
          supabase: offlineSupabase,
          userId: 'owner-uid-1',
          isOnline: false,
          isCloudConfigured: true,
          onClose: vi.fn(),
          onOpenCloudSync: vi.fn(),
        }),
      )
      await flushPromises(20)
    })

    expect(fromSpy).not.toHaveBeenCalled()
    expect(container?.textContent).toContain('当前处于离线状态，无法创建云端分享链接。')
    expect(container?.textContent).toContain('改用免云端快照链接')
    expect(container?.textContent).not.toContain('Failed to fetch')
    expect(container?.textContent).not.toContain('读取分享状态失败')
    expect(container?.querySelector('.bg-rose-500\\/10')).toBeNull()
  })
})

describe('Supabase schema parity', () => {
  it('keeps SCHEMA_SQL identical to supabase/schema.sql and includes all share objects', () => {
    const normalize = (s: string) => s.replace(/\r\n/g, '\n').trim()
    expect(normalize(SCHEMA_SQL)).toBe(normalize(rawSchemaSql))
    expect(SCHEMA_SQL).toContain('shared_notes')
    expect(SCHEMA_SQL).toContain('get_shared_note')
    expect(SCHEMA_SQL).toContain('increment_shared_note_fork')
    expect(SCHEMA_SQL).toContain('shared-images')
    expect(SCHEMA_SQL).toContain('inkflow.allow_fork_increment')
  })
})
