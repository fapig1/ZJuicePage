import type { SupabaseClient } from '@supabase/supabase-js'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Note, SyncStatusSummary } from '../types/note'

interface OpenDbCallbacks {
  upgrade?: (db: unknown) => void
  blocking?: (currentVersion: number, blockedVersion: number | null, event: Event) => void
  terminated?: () => void
}

interface MockDbHandle {
  closed: boolean
  failNextOpError: Error | null
  close: ReturnType<typeof vi.fn>
  getAll: ReturnType<typeof vi.fn>
  get: ReturnType<typeof vi.fn>
  put: ReturnType<typeof vi.fn>
  delete: ReturnType<typeof vi.fn>
  clear: ReturnType<typeof vi.fn>
  transaction: ReturnType<typeof vi.fn>
}

const mockOpenDB = vi.hoisted(() => vi.fn())

vi.mock('idb', () => ({
  openDB: (...args: unknown[]) => mockOpenDB(...args),
}))

import App from '../App'
import { Sidebar } from '../components/Sidebar'
import { StatusBar } from '../components/StatusBar'
import {
  LocalDbError,
  getAllNotes,
  getCachedImage,
  getMeta,
  getPendingHardDeletes,
  isLocalDbError,
  putNote,
  putNotes,
  recoveryKey,
  resetDbConnection,
  saveLocalImage,
  setMeta,
} from '../lib/db'
import { SyncCoordinator } from '../lib/sync'

function makeClosingError(): DOMException {
  return new DOMException(
    "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.",
    'InvalidStateError',
  )
}

function makeNote(overrides: Partial<Note> = {}): Note {
  const now = '2026-12-22T04:00:00.000Z'
  return {
    id: 'note-1',
    title: '初始标题',
    content: '初始内容',
    folder: '',
    tags: [],
    isPinned: false,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    localRevision: 1,
    serverVersion: null,
    serverUpdatedAt: null,
    ownerId: null,
    isSeed: false,
    syncStatus: 'pending',
    lastSyncedAt: null,
    ...overrides,
  }
}

function createMemoryStore() {
  const stores: Record<string, Map<string, unknown>> = {
    notes: new Map(),
    local_images: new Map(),
    image_cache: new Map(),
    pending_hard_deletes: new Map(),
    meta: new Map(),
  }

  const keyFor = (storeName: string, value: Record<string, unknown>): string => {
    if (storeName === 'image_cache') return String(value.path)
    if (storeName === 'meta') return String(value.key)
    return String(value.id)
  }

  const createHandle = (): MockDbHandle => {
    const handle: MockDbHandle = {
      closed: false,
      failNextOpError: null,
      close: vi.fn(() => {
        handle.closed = true
      }),
      getAll: vi.fn(async (storeName: string) => {
        if (handle.failNextOpError) throw handle.failNextOpError
        if (handle.closed) throw makeClosingError()
        return Array.from(stores[storeName].values())
      }),
      get: vi.fn(async (storeName: string, key: string) => {
        if (handle.failNextOpError) throw handle.failNextOpError
        if (handle.closed) throw makeClosingError()
        return stores[storeName].get(key)
      }),
      put: vi.fn(async (storeName: string, value: Record<string, unknown>) => {
        if (handle.failNextOpError) throw handle.failNextOpError
        if (handle.closed) throw makeClosingError()
        stores[storeName].set(keyFor(storeName, value), value)
        return keyFor(storeName, value)
      }),
      delete: vi.fn(async (storeName: string, key: string) => {
        if (handle.failNextOpError) throw handle.failNextOpError
        if (handle.closed) throw makeClosingError()
        stores[storeName].delete(key)
      }),
      clear: vi.fn(async (storeName: string) => {
        if (handle.failNextOpError) throw handle.failNextOpError
        if (handle.closed) throw makeClosingError()
        stores[storeName].clear()
      }),
      transaction: vi.fn((storeName: string) => {
        if (handle.failNextOpError) throw handle.failNextOpError
        if (handle.closed) throw makeClosingError()
        return {
          objectStore: (name: string) => ({
            getAll: () => handle.getAll(name),
            get: (key: string) => handle.get(name, key),
            delete: (key: string) => handle.delete(name, key),
            put: (value: Record<string, unknown>) => handle.put(name, value),
            add: (value: Record<string, unknown>) => handle.put(name, value),
          }),
          store: {
            get: async (key: string) => stores[storeName].get(key),
            put: async (value: Record<string, unknown>) => {
              if (handle.closed) throw makeClosingError()
              await handle.put(storeName, value)
            },
            delete: async (key: string) => {
              if (handle.closed) throw makeClosingError()
              stores[storeName].delete(key)
            },
          },
          done: Promise.resolve(),
        }
      }),
    }
    return handle
  }

  return { stores, createHandle }
}

describe('IndexedDB connection resilience, recovery, and UI error separation', () => {
  beforeEach(() => {
    mockOpenDB.mockReset()
    resetDbConnection()
    localStorage.clear()
  })

  afterEach(() => {
    resetDbConnection()
    vi.useRealTimers()
  })

  it('rejects the entire folder batch if a later snapshot has changed', async () => {
    const { createHandle } = createMemoryStore()
    mockOpenDB.mockResolvedValue(createHandle())
    const originals = [makeNote(), makeNote({ id: 'second' })]
    await putNotes(originals)
    await putNote({ ...originals[1], localRevision: 2 })
    const changed = originals.map(n => ({ ...n, folder: 'new' }))
    await expect(putNotes(changed, originals)).rejects.toThrow()
    expect((await getAllNotes()).map(n => n.folder)).toEqual(['', ''])
  })

  it('auto-reopens and retries when an existing IndexedDB connection closes unexpectedly', async () => {
    const { createHandle } = createMemoryStore()
    const handles: MockDbHandle[] = []

    mockOpenDB.mockImplementation(async () => {
      const h = createHandle()
      handles.push(h)
      return h
    })

    const note = makeNote()
    await putNote(note)
    expect(mockOpenDB).toHaveBeenCalledTimes(1)

    // Simulate the connection entering closing state (as in Chromium/WebKit repro)
    handles[0].close()

    // Read, write, batch write, image write, pending deletes, and meta should all self-heal
    const loaded = await getAllNotes()
    expect(loaded).toHaveLength(1)
    expect(loaded[0].title).toBe('初始标题')
    expect(mockOpenDB).toHaveBeenCalledTimes(2)

    handles[1].close()
    await putNote({ ...note, title: '重连后写入', localRevision: 2 })
    expect(mockOpenDB).toHaveBeenCalledTimes(3)

    handles[2].close()
    await putNotes([{ ...note, title: '批量重连写入', localRevision: 3 }])
    expect(mockOpenDB).toHaveBeenCalledTimes(4)

    handles[3].close()
    await saveLocalImage({
      id: 'img-1',
      blob: new Blob(['png'], { type: 'image/png' }),
      mimeType: 'image/png',
      fileName: 'a.png',
      createdAt: '2026-12-22T04:00:00.000Z',
    })
    expect(mockOpenDB).toHaveBeenCalledTimes(5)

    handles[4].close()
    await setMeta('seeded', 'true')
    expect(await getMeta('seeded')).toBe('true')
    expect(mockOpenDB).toHaveBeenCalledTimes(6)
  })

  it('clears cached connection on terminated and blocking callbacks without waiting for a failed tx', async () => {
    const { createHandle } = createMemoryStore()
    const callbacksList: OpenDbCallbacks[] = []
    const handles: MockDbHandle[] = []

    mockOpenDB.mockImplementation(async (_name: string, _ver: number, cbs: OpenDbCallbacks) => {
      callbacksList.push(cbs)
      const h = createHandle()
      handles.push(h)
      return h
    })

    await getAllNotes()
    expect(mockOpenDB).toHaveBeenCalledTimes(1)

    // Browser fires `close` -> idb invokes `terminated()`
    callbacksList[0].terminated?.()

    await getAllNotes()
    expect(mockOpenDB).toHaveBeenCalledTimes(2)

    // Another tab triggers `versionchange` -> idb invokes `blocking()`
    const closeSpy = vi.fn()
    callbacksList[1].blocking?.(1, 2, { target: { close: closeSpy } } as unknown as Event)
    expect(closeSpy).toHaveBeenCalledTimes(1)

    await getAllNotes()
    expect(mockOpenDB).toHaveBeenCalledTimes(3)
  })

  it('does not cache a rejected openDB promise forever and recovers on the next call', async () => {
    const { createHandle } = createMemoryStore()
    let calls = 0
    mockOpenDB.mockImplementation(async () => {
      calls += 1
      if (calls === 1) {
        throw new Error('temporary storage lock')
      }
      return createHandle()
    })

    await expect(getAllNotes()).rejects.toThrow(LocalDbError)
    const notes = await getAllNotes()
    expect(notes).toEqual([])
    expect(mockOpenDB).toHaveBeenCalledTimes(2)
  })

  it('throws a clearly labeled LocalDbError when reconnect retry also fails and avoids unhandled LRU rejection', async () => {
    const { stores, createHandle } = createMemoryStore()
    mockOpenDB.mockImplementation(async () => {
      const h = createHandle()
      h.close()
      return h
    })

    let caught: unknown
    try {
      await getPendingHardDeletes()
    } catch (err) {
      caught = err
    }
    expect(isLocalDbError(caught)).toBe(true)
    expect((caught as LocalDbError).code).toBe('connection_closed')
    expect((caught as LocalDbError).message).toContain('本地浏览器数据库')
    expect((caught as LocalDbError).message).toContain('The database connection is closing')
    expect(mockOpenDB).toHaveBeenCalledTimes(2)

    // getCachedImage should never leak an unhandled rejection if background LRU put fails
    resetDbConnection()
    stores.image_cache.set('u1/a.png', {
      path: 'u1/a.png',
      blob: new Blob(['x'], { type: 'image/png' }),
      mimeType: 'image/png',
      cachedAt: '2026-12-22T04:00:00.000Z',
      sizeBytes: 1,
    })
    const lruHandle = createHandle()
    lruHandle.put.mockRejectedValueOnce(makeClosingError())
    mockOpenDB.mockResolvedValueOnce(lruHandle)

    const cached = await getCachedImage('u1/a.png')
    expect(cached?.path).toBe('u1/a.png')
    await Promise.resolve()
  })

  it('allows SyncCoordinator.fullSync to recover from a closed local DB and throws LocalDbError before calling Supabase if DB stays down', async () => {
    const { createHandle } = createMemoryStore()
    const handles: MockDbHandle[] = []
    mockOpenDB.mockImplementation(async () => {
      const h = createHandle()
      handles.push(h)
      return h
    })

    await getAllNotes()
    handles[0].close()

    const fromSpy = vi.fn(() => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            range: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    }))
    const mockSupabase = { from: fromSpy } as unknown as SupabaseClient

    const coordinator = new SyncCoordinator()
    const outcome = await coordinator.fullSync({ supabase: mockSupabase, userId: 'u1' })
    expect(outcome.syncedCount).toBe(0)
    expect(fromSpy).toHaveBeenCalledTimes(1)
    expect(mockOpenDB).toHaveBeenCalledTimes(2)

    // Persistent local DB failure: fails with LocalDbError and never contacts Supabase
    resetDbConnection()
    fromSpy.mockClear()
    mockOpenDB.mockImplementation(async () => {
      const h = createHandle()
      h.close()
      return h
    })

    await expect(
      coordinator.fullSync({ supabase: mockSupabase, userId: 'u1' }),
    ).rejects.toSatisfy((err: unknown) => isLocalDbError(err))
    expect(fromSpy).not.toHaveBeenCalled()
  })

  describe('UI distinction and App draft preservation', () => {
    let container: HTMLDivElement | null = null
    let root: ReturnType<typeof createRoot> | null = null
    const originalGetClientRects = Range.prototype.getClientRects
    const originalGetBoundingClientRect = Range.prototype.getBoundingClientRect
    const originalResizeObserver = globalThis.ResizeObserver
    const originalMatchMedia = window.matchMedia

    beforeEach(() => {
      ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
      if (!Range.prototype.getClientRects) {
        Range.prototype.getClientRects = () =>
          ({
            length: 0,
            item: () => null,
            [Symbol.iterator]: function* () {},
          }) as unknown as DOMRectList
      }
      if (!Range.prototype.getBoundingClientRect) {
        Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
      }
      if (!globalThis.ResizeObserver) {
        globalThis.ResizeObserver = class {
          observe() {}
          unobserve() {}
          disconnect() {}
        }
      }
      if (!window.matchMedia) {
        window.matchMedia = () =>
          ({
            matches: false,
            media: '',
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          }) as unknown as MediaQueryList
      }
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
      Range.prototype.getClientRects = originalGetClientRects
      Range.prototype.getBoundingClientRect = originalGetBoundingClientRect
      globalThis.ResizeObserver = originalResizeObserver
      window.matchMedia = originalMatchMedia
    })

    it('distinguishes local save failure and cloud sync error in StatusBar and Sidebar', () => {
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)

      const note = makeNote()
      const openCloud = vi.fn()
      const errorSummary: SyncStatusSummary = {
        mode: 'cloud',
        state: 'error',
        pendingCount: 1,
        lastSyncedAt: null,
        errorMessage: '云端同步失败：network down',
        userEmail: 'test@example.com',
        userId: 'u1',
      }

      act(() => {
        root?.render(
          createElement(StatusBar, {
            onOpenCloudSync: openCloud,
            note,
            isOnline: true,
            isSavingLocally: false,
            localSaveError: '保存本地笔记失败（本地浏览器数据库）：连接已关闭',
            isUploadingImage: false,
            syncSummary: errorSummary,
          }),
        )
      })

      const cloudBtn = container.querySelector<HTMLButtonElement>('footer button[title="打开云同步设置"]')!
      expect(cloudBtn.className).toContain('min-h-7')
      cloudBtn.click()
      expect(openCloud).toHaveBeenCalledOnce()
      expect(container.textContent).toContain('本地保存失败')
      expect(container.textContent).not.toContain('正在保存…')
      expect(container.textContent).toContain('同步异常')
      expect(container.textContent).not.toContain('云端已同步')

      act(() => {
        root?.render(
          createElement(Sidebar, {
            isOpen: true,
            width: 260,
            notes: [note],
            allActiveNotesCount: 1,
            ungroupedCount: 1,
            folderCounts: {},
            folders: [],
            selectedFolder: null,
            activeNoteId: note.id,
            searchQuery: '',
            filter: 'all',
            selectedTag: null,
            allTags: [],
            theme: 'light',
            typography: { font: 'sans', fontSize: 'md', lineHeight: 'normal', contentWidth: 'normal' },
            syncSummary: errorSummary,
            onCloseMobile: () => {},
            onCollapseDesktop: () => {},
            onCreateNote: () => {},
            onSelectNote: () => {},
            onChangeSearch: () => {},
            onChangeFilter: () => {},
            onSelectFolder: () => {},
            onCreateFolder: () => {},
            onRenameFolder: () => {},
            onDeleteFolder: () => {},
            onSelectTag: () => {},
            onEmptyTrash: () => {},
            onChangeTheme: () => {},
            onChangeTypography: () => {},
            onOpenSyncModal: () => {},
          }),
        )
      })

      expect(container.textContent).toContain('同步异常 · 点击查看')
    })

    it('renders boot recovery screen instead of hanging forever when local IndexedDB fails on cold start', async () => {
      const { createHandle } = createMemoryStore()
      let shouldFail = true
      mockOpenDB.mockImplementation(async () => {
        if (shouldFail) {
          throw makeClosingError()
        }
        return createHandle()
      })

      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)

      await act(async () => {
        root?.render(createElement(App))
        await new Promise((r) => setTimeout(r, 20))
      })

      expect(container.textContent).not.toContain('正在唤醒本地笔记库…')
      expect(container.textContent).toContain('无法打开本地浏览器数据库')
      expect(container.textContent).toContain('重试连接本地库')

      // Recover IndexedDB and click retry
      shouldFail = false
      const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('重试连接本地库'),
      )
      expect(retryBtn).toBeDefined()

      await act(async () => {
        retryBtn?.click()
        await new Promise((r) => setTimeout(r, 30))
      })

      expect(container.textContent).not.toContain('无法打开本地浏览器数据库')
      await act(async () => { await import('../components/TiptapEditor') })
      expect(container.querySelector('input[placeholder="无标题笔记"]')).not.toBeNull()
    })

    it('restores the sidebar preference and navigates between library, breadcrumbs and canvas', async () => {
      const { stores, createHandle } = createMemoryStore()
      const seed = makeNote({ id: 'course', folder: '课程/实验', title: '实验记录' })
      stores.notes.set(seed.id, seed)
      stores.meta.set('seeded', { key: 'seeded', value: 'true' })
      mockOpenDB.mockImplementation(async () => createHandle())
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
      await act(async () => { root?.render(createElement(App)) })
      await act(async () => { await import('../components/TiptapEditor') })
      const click = async (selector: string) => {
        await act(async () => { container!.querySelector<HTMLButtonElement>(selector)!.click() })
      }
      expect(container.querySelector('.note-tabs')).toBeTruthy()
      expect(container.querySelector('.outline-float')).toBeNull()
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true }))
      })
      expect(localStorage.getItem('inkflow_left_pinned')).toBe('true')
      await click('.lib-home')
      expect(container.querySelector('.library')).toBeTruthy()
      await click('.lib-card')
      await click('.lib-crumbs button:last-child')
      expect(container.querySelector('.lib-row[aria-current=true]')?.textContent).toContain('实验')
      await click('.lib-card')
      await click('.note-tabs .current button:last-child')
      expect(container.querySelector('.library')).toBeTruthy()
      expect(JSON.parse(localStorage.getItem('inkflow_open_tabs_v1')!).ids).toEqual([])
    })

    it('never empties filtered trash and confirms both canvas deletion actions', async () => {
      const { stores, createHandle } = createMemoryStore()
      for (const note of [makeNote(), makeNote({ id: 'a', title: '甲', isDeleted: true }),
        makeNote({ id: 'b', title: '乙', isDeleted: true })]) stores.notes.set(note.id, note)
      stores.meta.set('seeded', { key: 'seeded', value: 'true' })
      mockOpenDB.mockResolvedValue(createHandle())
      localStorage.setItem('inkflow_left_pinned', 'true')
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
      const original = HTMLDialogElement.prototype.showModal
      HTMLDialogElement.prototype.showModal = vi.fn()
      try {
        await act(async () => { root?.render(createElement(App)) })
        await act(async () => { await import('../components/TiptapEditor') })
        const button = (text: string) => Array.from(container!.querySelectorAll('button'))
          .find(b => b.textContent?.trim() === text)
        const click = async (text: string) => { await act(async () => { button(text)!.click() }) }
        await click('回收站')
        const search = container.querySelector<HTMLInputElement>('aside input[type="text"]')!
        act(() => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '甲')
          search.dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(container.querySelectorAll('.sidebar-note')).toHaveLength(1)
        expect(button('清空回收站')).toBeUndefined()
        act(() => container!.querySelector<HTMLButtonElement>('[aria-label="清空搜索"]')!.click())
        await click('清空回收站')
        expect(container.querySelector('dialog')?.textContent).toContain('2 篇')
        await click('取消')
        expect(stores.notes.size).toBe(3)
        await act(async () => { container!.querySelector<HTMLButtonElement>('.sidebar-note button')!.click() })
        await click('彻底删除')
        expect(container.querySelector('dialog')?.textContent).toContain('1 篇')
        expect(stores.notes.size).toBe(3)
        await click('永久删除')
        expect(stores.notes.size).toBe(2)
        await click('清空回收站')
        await click('永久删除')
        expect([...stores.notes.keys()]).toEqual(['note-1'])
      } finally {
        HTMLDialogElement.prototype.showModal = original
      }
    })

    it('extracts a chapter atomically and opens its editable reference', async () => {
      const { stores, createHandle } = createMemoryStore()
      const seed = makeNote({ id: 'course', folder: '课', content: '## 术语\n\n定义\n\n## 例题\n\n练习' })
      stores.notes.set(seed.id, seed)
      stores.meta.set('seeded', { key: 'seeded', value: 'true' })
      mockOpenDB.mockImplementation(async () => createHandle())
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
      const original = HTMLDialogElement.prototype.showModal
      HTMLDialogElement.prototype.showModal = vi.fn()
      try {
        await act(async () => { root?.render(createElement(App)) })
        await act(async () => { await import('../components/TiptapEditor') })
        const click = async (selector: string) => {
          await act(async () => { container!.querySelector<HTMLButtonElement>(selector)!.click() })
        }
        await act(async () => {
          container!.querySelector('.tiptap h2')!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
        })
        await click('.split-grip > button')
        await click('.split-menu button:last-child')
        await click('.split-confirm')
        const entry = Array.from(stores.notes.values()).find(n => (n as Note).id !== seed.id)
        expect(entry).toMatchObject({ title: '术语', content: '## 术语\n\n定义', folder: '课' })
        expect(stores.notes.get(seed.id)).toMatchObject({ content: '[[术语]]\n\n## 例题\n\n练习' })
        expect(container.querySelector('.split-pane .tiptap[contenteditable=true]')).toBeTruthy()
        expect(container.querySelector('.main-document .wiki-chip')).toBeTruthy()
      } finally {
        HTMLDialogElement.prototype.showModal = original
      }
    })

    it.each([false, true])('protects unsaved edits when writes fail (recovery unavailable %s)', async unavailable => {
      const { stores, createHandle } = createMemoryStore()
      const seed = makeNote({ id: 'n-keep', title: '旧标题', content: '旧正文' })
      stores.notes.set(seed.id, seed)
      stores.meta.set('seeded', { key: 'seeded', value: 'true' })

      let failWrites = false
      mockOpenDB.mockImplementation(async () => {
        const h = createHandle()
        const origPut = h.put
        h.put = vi.fn(async (storeName: string, value: Record<string, unknown>) => {
          if (failWrites && storeName === 'notes') {
            throw makeClosingError()
          }
          return origPut(storeName, value)
        })
        return h
      })

      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)

      await act(async () => {
        root?.render(createElement(App))
        await new Promise((r) => setTimeout(r, 30))
      })

      await act(async () => { await import('../components/TiptapEditor') })
      const titleInput = container.querySelector(
        'input[placeholder="无标题笔记"]',
      ) as HTMLInputElement | null
      expect(titleInput).not.toBeNull()
      expect(titleInput?.value).toBe('旧标题')

      // Now simulate persistent IndexedDB write failure
      failWrites = true
      const original = Storage.prototype.setItem
      const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (unavailable && key === recoveryKey) throw new DOMException('quota', 'QuotaExceededError')
        original.call(this, key, value)
      })

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(titleInput, '绝不能丢失的新标题')
        titleInput?.dispatchEvent(new Event('input', { bubbles: true }))
        // Wait past the 250ms debounce autosave timer
        await new Promise((r) => setTimeout(r, 320))
      })

      // Status bar must show local save failure rather than being stuck on "正在保存…"
      const footer = container.querySelector('footer')
      expect(footer?.textContent).toContain('本地保存失败')
      expect(footer?.textContent).not.toContain('正在保存…')
      if (unavailable) {
        expect(container.textContent).toContain('请立即复制或导出')
        expect(container.textContent).not.toContain('草稿已暂存')
        expect(localStorage.getItem(recoveryKey)).toBeNull()
        const leave = new Event('beforeunload', { cancelable: true })
        await act(async () => { window.dispatchEvent(leave) })
        expect(leave.defaultPrevented).toBe(true)
        storage.mockRestore()
        failWrites = false
        await act(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }))
          await new Promise(r => setTimeout(r, 40))
        })
        expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
        return
      }
      storage.mockRestore()
      // Unsaved draft MUST be backed up in localStorage recovery buffer
      const rawRecovery = localStorage.getItem(recoveryKey)
      expect(rawRecovery).not.toBeNull()
      const recovery = JSON.parse(rawRecovery!) as Record<string, Note>
      expect(recovery['n-keep']?.title).toBe('绝不能丢失的新标题')

      await act(async () => {
        container!.querySelector<HTMLButtonElement>('button[title="分享笔记"]')!.click()
        await new Promise(r=>setTimeout(r,30))
      })
      expect(container.textContent).toContain('保存失败，未打开分享')
      expect(container.querySelector('[role="dialog"][aria-label="分享笔记"]')).toBeNull()

      // Even after pagehide fires, recovery draft stays intact
      act(() => {
        window.dispatchEvent(new Event('pagehide'))
      })
      const afterPageHide = JSON.parse(
        localStorage.getItem(recoveryKey) || '{}',
      ) as Record<string, Note>
      expect(afterPageHide['n-keep']?.title).toBe('绝不能丢失的新标题')

      // Once DB recovers and user triggers Ctrl+S, preserved dirty note writes through cleanly
      failWrites = false
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }))
        await new Promise((r) => setTimeout(r, 40))
      })

      expect((stores.notes.get('n-keep') as Note).title).toBe('绝不能丢失的新标题')
      expect(localStorage.getItem(recoveryKey)).toBeNull()
      expect(container.querySelector('footer')?.textContent).not.toContain('本地保存失败')
      expect(container.querySelector('footer')?.textContent).toContain('已保存')
    })
  })
})
