import 'fake-indexeddb/auto'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getDb, setMeta } from '../lib/db'
import { SEVEN_DAYS_MS } from '../lib/supabaseHealth'
import { saveSupabaseConfig } from '../lib/supabase'
import * as supabaseMod from '../lib/supabase'
import App from '../App'

describe('App cold-start 7-day paused Restore reminder', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null
  const originalGetClientRects = Range.prototype.getClientRects
  const originalGetBoundingClientRect = Range.prototype.getBoundingClientRect
  const originalResizeObserver = globalThis.ResizeObserver
  const originalMatchMedia = window.matchMedia

  beforeEach(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    sessionStorage.clear()
    const db = await getDb()
    await db.clear('notes')
    await db.clear('meta')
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
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    saveSupabaseConfig({ url: 'https://leaf.supabase.co', anonKey: 'sb_publishable_test' })
  })

  afterEach(() => {
    if (root) {
      act(() => root?.unmount())
      root = null
    }
    container?.remove()
    container = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
    sessionStorage.clear()
    Range.prototype.getClientRects = originalGetClientRects
    Range.prototype.getBoundingClientRect = originalGetBoundingClientRect
    globalThis.ResizeObserver = originalResizeObserver
    window.matchMedia = originalMatchMedia
  })

  async function waitFor(predicate: () => boolean, timeoutMs = 1500) {
    const start = Date.now()
    while (!predicate() && Date.now() - start < timeoutMs) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25))
      })
    }
  }

  async function mountWithSession(getSessionImpl: () => Promise<unknown>) {
    const getSession = vi.fn(getSessionImpl)
    const mockClient = {
      auth: {
        getSession,
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      removeAllChannels: async () => {},
    } as unknown as SupabaseClient
    vi.spyOn(supabaseMod, 'getSupabaseClient').mockReturnValue(mockClient)

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(createElement(App))
    })
    await waitFor(() => !container?.textContent?.includes('正在唤醒本地笔记库…'))
    return { getSession }
  }

  it('opens Restore dialog on cold start when lastSyncedAt >= 7d and session refresh fails', async () => {
    const nineDaysAgo = new Date(Date.now() - SEVEN_DAYS_MS - 2 * 24 * 60 * 60 * 1000).toISOString()
    await setMeta('lastOwnerId', 'user-a')
    await setMeta('lastSyncedAt', nineDaysAgo)

    const { getSession } = await mountWithSession(async () => ({
      data: { session: null },
      error: { message: 'Request failed with status 540' },
    }))
    await waitFor(() => !!container?.querySelector('dialog.cloud-paused-dialog'))

    expect(container?.querySelector('dialog.cloud-paused-dialog')).not.toBeNull()
    expect(container?.textContent).toContain('云端数据库可能已休眠')

    // Clicking "已唤醒，重新同步" retries getSession and opens CloudSyncModal when still unauthenticated
    const callsBefore = getSession.mock.calls.length
    await act(async () => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('dialog.cloud-paused-dialog button'))
        .find((b) => b.textContent?.includes('已唤醒，重新同步'))!
        .click()
    })
    await waitFor(() => !!container?.querySelector('dialog.cloud-sync-dialog'))
    expect(getSession.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(container?.querySelector('dialog.cloud-paused-dialog')).toBeNull()
    expect(container?.querySelector('dialog.cloud-sync-dialog')).not.toBeNull()
  })

  it('opens Restore dialog on cold start when getSession rejects with network error after 9 days', async () => {
    const nineDaysAgo = new Date(Date.now() - SEVEN_DAYS_MS - 2 * 24 * 60 * 60 * 1000).toISOString()
    await setMeta('lastOwnerId', 'user-a')
    await setMeta('lastSyncedAt', nineDaysAgo)

    await mountWithSession(async () => {
      throw new Error('Failed to fetch')
    })
    await waitFor(() => !!container?.querySelector('dialog.cloud-paused-dialog'))

    expect(container?.querySelector('dialog.cloud-paused-dialog')).not.toBeNull()
  })

  it('does NOT open Restore dialog when lastSyncedAt is only 2 days ago and session expired', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    await setMeta('lastOwnerId', 'user-a')
    await setMeta('lastSyncedAt', twoDaysAgo)

    await mountWithSession(async () => ({
      data: { session: null },
      error: null,
    }))

    expect(container?.querySelector('dialog.cloud-paused-dialog')).toBeNull()
  })
})
