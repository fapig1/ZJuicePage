import './shareWebApis.js'
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareCollection, parseCollection, forkCollection, collectionId } from '../lib/collection'
import { loadLibrary } from '../lib/libraryMeta'
import { sampleNote } from '../lib/onboardingSamples'
import { getAllNotes, putNote, insertCollection, updateLibraryNotes, hardDeleteNotes, getNote, saveLocalImage } from '../lib/db'
import { fetchSharedNoteByToken, publishOrUpdateCloudShare, revokeCloudShare } from '../lib/share'
import { rewritePath } from '../lib/worktree'
import { SyncCoordinator } from '../lib/sync'
import * as images from '../lib/images'
import { Library } from '../components/Library'
import { SharedCollection } from '../components/SharedCollection'

const meta = loadLibrary()
const make = (title: string, content: string, folder = '系统') => ({
  ...sampleNote(0),
  isSeed: false,
  title,
  content,
  folder,
  tags: ['tag'],
})
const chapter = make(
  '第2章',
  '## 表示\n\n<mark data-mode="gloss">CPU</mark> <mark data-mode="answer" data-shape="question" data-body="答案"></mark>',
)
const notes = [
  make('第10章', '## 寻址'),
  chapter,
  make('CPU', '处理器\n\n长文', '词典/系统'),
  make('CPU', 'private', '词典/其他'),
  make('GPU', 'secret', '词典/系统'),
]
const draft = prepareCollection('系统', notes, meta)
const snapshot = {
  ...chapter,
  mode: 'cloud' as const,
  authorLabel: '',
  content: draft.encode(draft.bodies),
}
it('round trips only referenced subject entries and leaves legacy shares alone', async () => {
  expect(parseCollection(chapter.content)).toBeNull()
  expect(parseCollection('<!-- foliotip-collection-v1 -->\n{}')).toBeNull()
  expect(snapshot.content).not.toMatch(/private|secret|ownerId|serverVersion/)
  const book = parseCollection(snapshot.content)!
  expect(book.chapters.map((p) => p.title)).toEqual(['第2章', '第10章'])
  expect(book.chapters[0].content).toContain(encodeURIComponent('处理器'))
  expect(book.chapters[0].content).toContain('data-body="答案"')
  expect(book.entries).toHaveLength(1)
  expect(await collectionId('系统')).toMatch(/^[a-f0-9]{8}-.{4}-8.{3}-8.{3}-.{12}$/)
})
it('preserves literal image schemes and fenced examples but rejects private images', () => {
  const content = '`sb-img://`\n\n~~~md\nlocal-img://example\n![a](sb-img://example)\n~~~'
  const sample = prepareCollection('系统', [make('示例', content)], meta)
  const text = sample.encode(sample.bodies)
  expect(sample.count).toBe(0)
  expect(parseCollection(text)?.chapters[0].content).toBe(content)
  expect(() => sample.encode(['![a](local-img://x)'])).toThrow('私有图片')
  expect(parseCollection(text.replace('`sb-img://`', '![a](sb-img://x)'))).toBeNull()
})
it('prefers the subject and only falls back to referenced uncategorized entries', () => {
  const sample = prepareCollection(
    '系统',
    [
      make('CPU', 'fallback', '词典/未分类'),
      make('公共', 'common', '词典/未分类'),
      make('无关', 'secret', '词典/未分类'),
      make('跨科', 'private', '词典/其他'),
      make('CPU', 'specific', '词典/系统'),
      make('章节', '[[CPU]] [[跨科]] <mark data-mode="gloss">公共</mark>'),
    ],
    meta,
  )
  expect(sample.book.entries.map((e) => e.content).sort()).toEqual(['common', 'specific'])
  expect(sample.book.chapters[0].content).toContain('data-body="common"')
})
it('deduplicates across chapters before uploading and encodes after replacement', async () => {
  const media = prepareCollection(
    '系统',
    [make('1', '![a](local-img://x "图")'), make('2', '![b](local-img://x) ![c](sb-img://u/y)')],
    meta,
  )
  expect(media.count).toBe(2)
  const spy = vi
    .spyOn(images, 'resolveNoteImageBlob')
    .mockResolvedValue({ blob: new Blob(['x']), mimeType: 'image/png', ext: 'png' })
  const upload = vi.fn(async () => ({ error: null }))
  const supabase = {
    storage: {
      from: () => ({
        upload,
        getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://example.org/' + path } }),
      }),
    },
    from: () => ({ insert: (data: unknown) => ({ select: () => ({ single: () => ({ data }) }) }) }),
  } as unknown as SupabaseClient
  try {
    const { record } = await publishOrUpdateCloudShare({
      supabase,
      userId: 'u',
      note: chapter,
      authorLabel: '',
      isOnline: true,
      collection: { ...media, progress: vi.fn() },
    })
    expect(upload).toHaveBeenCalledTimes(2)
    expect(record.sharedImagePaths).toHaveLength(2)
    for (const path of record.sharedImagePaths) {
      expect(path).toMatch(/^u\/[A-Za-z0-9_-]{24}\/[a-f0-9]{24}\.png$/)
    }
    const pages = parseCollection(record.content)!.chapters
    expect(pages[0].content).toContain(' "图"')
    expect(pages[1].content.match(/https:/g)).toHaveLength(2)
    expect(record.content).not.toContain('-img://')
  } finally {
    spy.mockRestore()
  }
})
it('fork reserves a unique subject and aborts all writes on a duplicate key', async () => {
  await putNote(chapter)
  const rows = await forkCollection(draft.book, snapshot, 'reader', '', meta)
  expect(rows.map((n) => n.folder)).toEqual(['系统 (2)', '系统 (2)', '词典/系统 (2)'])
  expect(rows.every((n) => n.ownerId === 'reader' && n.syncStatus === 'pending')).toBe(true)
  const before = await getAllNotes()
  await expect(insertCollection(() => [make('rollback', ''), chapter], [])).rejects.toThrow()
  expect(await getAllNotes()).toEqual(before)
})
it('shows a read-only volume with cross chapter navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SharedCollection
          book={draft.book}
          snapshot={snapshot}
          client={{} as SupabaseClient}
          owner={null}
          meta={meta}
          back={vi.fn()}
          done={vi.fn()}
          origin=""
        />,
      ),
    )
    expect(host.textContent).not.toContain('编辑本章')
    expect(host.textContent).toContain('整卷 Fork')
    const jump = Array.from(host.querySelectorAll<HTMLButtonElement>('.outline-row button')).find(
      (b) => b.textContent === '寻址',
    )
    act(() => jump!.click())
    expect(host.querySelector('.glued > header')?.textContent).toContain('第10章')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
it('revocation removes the snapshot and anonymous lookup returns no result', async () => {
  let active = true
  const query = { eq: () => query, select: () => query, single: () => ({ data: {} }) }
  const db = {
    from: () => ({
      delete: () => {
        active = false
        return query
      },
    }),
    rpc: async () => ({ data: active ? [snapshot] : [] }),
  } as unknown as SupabaseClient
  const token = '1234567890123456'
  expect(await fetchSharedNoteByToken(db, token)).toBeTruthy()
  await revokeCloudShare(db, 'u', {
    ...snapshot,
    id: 's',
    shareToken: token,
    sourceNoteId: 'a',
    isActive: true,
    sharedImagePaths: [],
    forkCount: 0,
  })
  expect(await fetchSharedNoteByToken(db, token)).toBeNull()
})

it.each(['folder', 'individual'])('recycles a multi-image fork during sync (%s)', async (mode) => {
  const folder = 'Volume-' + mode
  const original = make('original', 'keep', folder + '/nested')
  await putNote(original)
  const origin = 'https://example.org'
  const chapters = Array.from({ length: 6 }, (_, i) => ({
    ...draft.book.chapters[0],
    title: 'Chapter ' + i,
    content: Array.from({ length: 10 }, (_, j) =>
      '![image](' + origin + '/storage/v1/object/public/shared-images/' + i + '-' + j + '.png)',
    ).join('\n'),
  }))
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(new Blob(['image'], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } }),
  ))
  try {
    const rows = await forkCollection({ folder, chapters, entries: [] }, snapshot, 'reader', origin, meta)
    expect(rows).toHaveLength(6)
    for (const row of rows) {
      expect(row.folder).toBe(folder + ' (2)')
      expect(row.content.match(/local-img:/g)).toHaveLength(10)
    }
    // Five migrations have committed, but the library still holds the original rows.
    for (const row of rows.slice(1)) {
      await putNote({
        ...row, content: row.content.replaceAll('local-img:', 'sb-img:'),
        localRevision: 2, serverVersion: 1, syncStatus: 'synced',
      })
    }
    const recycle = (items: typeof rows) => updateLibraryNotes(items, (live) => ({
      ...live, isDeleted: true, localRevision: live.localRevision + 1, syncStatus: 'pending',
    }))
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const showModal = HTMLDialogElement.prototype.showModal
    HTMLDialogElement.prototype.showModal = vi.fn()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('confirm', () => true)
    const edit = vi.fn()
    try {
      act(() => root.render(
        <Library permanentDelete={vi.fn()}
          notes={[original, ...rows]} folders={[folder, original.folder, rows[0].folder]}
          meta={meta} initial={rows[0].folder} current={rows[0]} edit={edit}
          save={vi.fn()} open={vi.fn()} create={vi.fn()} newFolder={vi.fn()}
          forgetFolder={vi.fn()} rename={vi.fn()} exportBook={vi.fn()}
        />,
      ))
      if (mode === 'folder') {
        act(() => host.querySelector<HTMLButtonElement>('[title="' + rows[0].folder + ' · 更多"]')!.click())
        act(() => host.querySelector<HTMLButtonElement>('dialog [data-tone="danger"]')!.click())
      } else {
        const buttons = host.querySelectorAll<HTMLButtonElement>('[title="移入回收站"]')
        expect(buttons).toHaveLength(6)
        buttons.forEach(button => act(() => button.click()))
      }
      expect(edit).toHaveBeenCalledTimes(mode === 'folder' ? 1 : 6)
      for (const [items, patch] of edit.mock.calls) {
        await updateLibraryNotes(items, live => ({
          ...live, ...patch(live), localRevision: live.localRevision + 1, syncStatus: 'pending',
        }))
      }
    } finally {
      act(() => root.unmount())
      host.remove()
      HTMLDialogElement.prototype.showModal = showModal
    }
    const deleted = await Promise.all(rows.map(async row => (await getNote(row.id))!))
    expect(deleted.every(row => row.isDeleted && row.syncStatus === 'pending')).toBe(true)
    expect(deleted.slice(1).every(row =>
      row.serverVersion === 1 && row.localRevision === 3 && row.content.includes('sb-img:'),
    )).toBe(true)
    const restored = await updateLibraryNotes(deleted, live => ({ ...live, isDeleted: false }))
    expect(restored.every(row => !row.isDeleted)).toBe(true)
    await recycle(restored)
    await hardDeleteNotes(rows.map(row => row.id))
    expect(await getNote(original.id)).toEqual(original)
    expect((await getAllNotes()).some(row => row.folder === folder + ' (2)')).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('rejects a changed folder atomically and preserves recycling across a late push', async () => {
  const a = { ...make('a', ''), ownerId: 'reader' }
  const b = make('b', '')
  await putNote(a)
  await putNote({ ...b, folder: 'moved' })
  await expect(updateLibraryNotes([a, b], live => ({ ...live, isDeleted: true }))).rejects.toThrow('刷新')
  expect(await getNote(a.id)).toEqual(a)
  const single = async () => {
    await updateLibraryNotes([a], live => ({ ...live, isDeleted: true, localRevision: live.localRevision + 1 }))
    return { data: { version: 1, updated_at: new Date().toISOString() } }
  }
  const client = {
    from: () => ({ insert: () => ({ select: () => ({ single }) }) }),
  } as unknown as SupabaseClient
  await new SyncCoordinator().pushSingleNoteCAS(a, client, 'reader')
  expect(await getNote(a.id)).toMatchObject({ isDeleted: true, serverVersion: 1, syncStatus: 'pending' })
})

function syncClient(onInsert: (id: string) => Promise<void>) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }),
      }),
      insert: ({ id }: { id: string }) => ({
        select: () => ({
          single: async () => {
            await onInsert(id)
            return { data: { version: 1, updated_at: new Date().toISOString() }, error: null }
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient
}

it.each(['renamed', ''])('changes a folder to "%s" after migration but before push returns', async dest => {
  const ownerId = 'rename-' + dest
  const row = { ...make('chapter', '![x](local-img://figure)', 'volume/sub'), ownerId }
  await putNote(row)
  await saveLocalImage({
    id: 'figure', blob: new Blob(['x']), mimeType: 'image/png', fileName: 'figure.png',
    createdAt: row.createdAt, uploadedPath: ownerId + '/figure.png',
  })
  const supabase = syncClient(async () => {
    await updateLibraryNotes([row], live => ({
      ...live,
      folder: rewritePath(live.folder, 'volume', dest),
      localRevision: live.localRevision + 1,
    }))
  })
  const result = await new SyncCoordinator().fullSync({ supabase, userId: ownerId })
  expect(result.syncedCount).toBe(1)
  expect(await getNote(row.id)).toMatchObject({
    folder: dest ? 'renamed/sub' : '', content: '![x](sb-img://' + ownerId + '/figure.png)',
    localRevision: 3, syncStatus: 'pending', serverVersion: 1,
  })
})

it.each(['migration', 'push'])('continues full sync after hard deletion during %s', async phase => {
  const ownerId = 'delete-' + phase
  const first = {
    ...make('first', phase === 'migration' ? '![x](local-img://disappearing)' : ''),
    id: ownerId + '-1', ownerId,
  }
  const second = { ...make('second', ''), id: ownerId + '-2', ownerId }
  await putNote(first)
  await putNote(second)
  await saveLocalImage({
    id: 'disappearing', blob: new Blob(['x']), mimeType: 'image/png',
    fileName: 'image.png', createdAt: first.createdAt,
  })
  const upload = vi.spyOn(images, 'uploadLocalImageIdempotent').mockImplementation(async () => {
    await hardDeleteNotes([first.id])
    return ownerId + '/image.png'
  })
  try {
    const inserted: string[] = []
    const supabase = syncClient(async id => {
      inserted.push(id)
      if (phase === 'push' && id === first.id) await hardDeleteNotes([id])
    })
    const onNotePushed = vi.fn()
    const result = await new SyncCoordinator().fullSync({ supabase, userId: ownerId, onNotePushed })
    expect(inserted).toEqual(phase === 'push' ? [first.id, second.id] : [second.id])
    expect(result.syncedCount).toBe(1)
    expect(onNotePushed).toHaveBeenCalledTimes(1)
    expect(await getNote(first.id)).toBeUndefined()
    expect(await getNote(second.id)).toMatchObject({ serverVersion: 1, syncStatus: 'synced' })
    await expect(updateLibraryNotes([first], live => live)).rejects.toThrow('已删除')
  } finally {
    upload.mockRestore()
  }
})
