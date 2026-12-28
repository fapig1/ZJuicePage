// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { boundedFetch, classify, SyncFault, SyncFlight } from '../lib/syncResilience'
import { fetchAllRemoteNotes } from '../lib/sync'
import { probe, shouldShowPausedHint } from '../lib/supabaseHealth'
import type { SupabaseClient } from '@supabase/supabase-js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

function job(run: () => Promise<void>) {
  const states: string[] = []
  return {
    states, valid: () => true, pending: () => true,
    run: vi.fn(async () => { await run(); states.push('synced') }),
    retrying: () => states.push('retrying'),
    failed: (err: unknown) => states.push((err as SyncFault).detail),
  }
}

const reset = new TypeError('Failed to fetch')
const authProbe = (auth: object) => probe(2, {url:'', anonKey:''}, {
  auth: {getSession: async () => ({data:{session:{}}}), ...auth},
} as SupabaseClient, new AbortController().signal)

it.each([1, 2])('recovers after %i dropped writes without an error state', async n => {
  const j = job(async () => { if (n-- > 0) throw reset })
  const done = new SyncFlight().request(true, j)
  await vi.runAllTimersAsync()
  await done
  expect(j.states).toEqual([...Array(j.run.mock.calls.length - 1).fill('retrying'), 'synced'])
  expect(n).toBe(-1)
})

it('retries getUser and preserves refresh network errors', async () => {
  const getUser = vi.fn().mockResolvedValueOnce({error: reset}).mockResolvedValue({data:{user:{}}})
  const j = job(async () => {
    const result = await authProbe({getUser})
    if (result.state !== '通过') throw new SyncFault('会话', result)
  })
  const done = new SyncFlight().request(true, j)
  await vi.runAllTimersAsync()
  await done
  expect(j.states).toEqual(['retrying','synced'])
  const result = await authProbe({getUser: async () => ({error:{status:401}}),
    refreshSession: async () => ({error:reset})})
  expect(result.code).toBe('NETWORK')
})

it.each(['401','403','429','404','42P01','PGRST205','OFFLINE','EXPIRED'])('does not retry %s', async code => {
  const j = job(async () => { throw new SyncFault('验证', {code}) })
  await new SyncFlight().request(true, j)
  expect(j.run).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it.each([502,503,504,520,522,524])('classifies gateway %i', status => {
  expect(classify({status})).toBe('network_transient')
})

it('caps pending compensation and avoids misleading diagnostics', async () => {
  const j = job(async () => { throw reset })
  const done = new SyncFlight().request(true, j)
  await vi.advanceTimersByTimeAsync(6000)
  await done
  expect(j.states[2]).toContain('网络暂不可达，已存本地')
  expect(j.states[2]).not.toMatch(/检查|登录|notes/)
  expect(shouldShowPausedHint({hasConfig:true,isOnline:true,alreadyShown:false,
    explicitPaused:false,unreachable:true,lastSyncedAt:new Date().toISOString()})).toBe(false)
  await vi.runAllTimersAsync()
  expect(j.run).toHaveBeenCalledTimes(6)
})

it('coalesces triggers into one trailing run', async () => {
  const flight = new SyncFlight()
  const j = job(async () => {})
  await Promise.all(Array.from({length:8}, () => flight.request(true, j)))
  expect(j.run).toHaveBeenCalledTimes(2)
})

it.each([100, 6000])('cancels retries and compensation at %i ms', async ms => {
  const flight = new SyncFlight()
  const j = job(async () => {throw reset})
  const done = flight.request(true,j)
  await vi.advanceTimersByTimeAsync(ms)
  flight.cancel()
  await done
  expect(vi.getTimerCount()).toBe(0)
})

it('ignores late failures after cancellation', async () => {
  const flight = new SyncFlight()
  const j = job(async () => { flight.cancel(); throw reset })
  await flight.request(true,j)
  expect(j.states).toEqual([])
})

it.each([['rest',15000],['storage',45000]] as const)('aborts stalled %s requests', async (api, ms) => {
  vi.stubGlobal('fetch', (_: unknown, init: RequestInit) => new Promise((_, reject) => {
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
  }))
  const result = expect(boundedFetch('/'+api+'/v1/test',{method:'POST'})).rejects.toMatchObject({name:'TimeoutError'})
  await vi.advanceTimersByTimeAsync(ms)
  await result
  expect(vi.getTimerCount()).toBe(0)
})

it('stops compensation after a successful edit sync', async () => {
  const flight = new SyncFlight()
  let broken = true
  const j = job(async () => { if (broken) throw reset })
  const first = flight.request(true, j)
  await vi.advanceTimersByTimeAsync(6000)
  await first
  broken = false
  await flight.request(true, j)
  await vi.runAllTimersAsync()
  expect(j.run).toHaveBeenCalledTimes(4)
  expect(j.states.at(-1)).toBe('synced')
})

it('does not queue compensation without pending writes', async () => {
  const j = job(async () => { throw reset })
  j.pending = () => false
  const done = new SyncFlight().request(true, j)
  await vi.runAllTimersAsync()
  await done
  expect(j.run).toHaveBeenCalledTimes(3)
})

it.each([[204, 'DELETE'], [205, 'PATCH'], [304, 'GET'], [200, 'head']] as const)(
  'passes through %i %s even when the runtime exposes a body stream', async (status, method) => {
    const response = { status, body: new ReadableStream(), arrayBuffer: vi.fn() }
    vi.stubGlobal('fetch', async () => response)
    expect(await boundedFetch('/rest/v1/notes', { method })).toBe(response)
    expect(response.arrayBuffer).not.toHaveBeenCalled()
  },
)

it.each(['TimeoutError', 'TypeError'])('keeps structured pull failures for %s', async name => {
  const query = {
    select: () => query, eq: () => query, order: () => query,
    range: async () => { throw new DOMException('请求中断', name) },
  }
  const client = { from: () => query } as unknown as SupabaseClient
  const { fault, complete } = await fetchAllRemoteNotes(client, 'owner')
  expect(complete).toBe(false)
  expect(fault?.info.code).toBe(name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK')
  expect(fault?.kind).toBe('network_transient')
  expect(fault?.stage).toBe('拉取')
})

it('does not convert an intentional pull cancellation into a network fault', async () => {
  const ctl = new AbortController()
  ctl.abort()
  await expect(fetchAllRemoteNotes({} as SupabaseClient, 'owner', ctl.signal))
    .rejects.toMatchObject({ name: 'AbortError' })
})

it('renews the compensation budget for a new edit after prolonged outage', async () => {
  const flight = new SyncFlight()
  const j = job(async () => { throw reset })
  for (const count of [6, 12]) {
    const done = flight.request(true, j)
    await vi.runAllTimersAsync()
    await done
    expect(j.run).toHaveBeenCalledTimes(count)
    expect(vi.getTimerCount()).toBe(0)
  }
})

it('treats a disconnected refresh after 403 as a network failure', async () => {
  const refreshSession = vi.fn().mockResolvedValue({ error: reset })
  const result = await authProbe({ getUser: async () => ({ error: { status: 403 } }), refreshSession })
  expect(refreshSession).toHaveBeenCalledOnce()
  expect(result.code).toBe('NETWORK')
})
