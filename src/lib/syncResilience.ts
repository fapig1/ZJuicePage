import type { Note, PendingHardDelete } from '../types/note'

export function pendingWork(owner: string | null, notes: Note[], deletes: PendingHardDelete[], dirty: Iterable<Note>) {
  const ids = new Set(notes.filter(n => n.ownerId === owner && !n.isSeed && n.syncStatus === 'pending').map(n => n.id))
  for (const note of dirty) if (note.ownerId === owner) ids.add(note.id)
  return ids.size + deletes.filter(item => item.ownerId === owner).length
}

export async function signOutConfirmation(
  owner: string | null, confirmed: boolean, flush: () => Promise<void>,
  loadNotes: () => Promise<Note[]>, loadDeletes: () => Promise<PendingHardDelete[]>,
  dirty: Map<string, Note>,
) {
  await flush()
  const [notes, deletes] = await Promise.all([loadNotes(), loadDeletes()])
  return confirmed ? 0 : pendingWork(owner, notes, deletes, dirty.values())
}

export type FailureInfo = { status?: number; code?: string; message?: string }

export function classify({ status, code, message = '' }: FailureInfo) {
  const key = String(status || code || '')
  if (key === 'OFFLINE') return 'offline'
  if (key === '429') return 'limited'
  if (key === '401') return 'expired'
  if (['403','404','42501','42P01','PGRST205','PGRST204','42703'].includes(key)) return 'schema'
  if (/^(502|503|504|520|522|524|TIMEOUT|NETWORK)$/.test(key) ||
    /failed to fetch|fetch failed|network ?error|network request failed|connection reset|proxy connection failed|ETIMEDOUT|load failed|ERR_(NETWORK|PROXY|CONNECTION)|ECONNRESET|timed? ?out|TimeoutError/i.test(message))
    return 'network_transient'
  if (key === 'EXPIRED' || /invalid refresh token|session expired|jwt expired/i.test(message)) return 'expired'
  return 'other'
}

export class SyncFault extends Error {
  constructor(readonly stage: string, readonly info: FailureInfo) {
    super(info.message)
  }
  get kind() { return classify(this.info) }
  get detail() {
    const reason = this.kind === 'network_transient' ? '网络暂不可达，已存本地，恢复后自动同步'
      : this.kind === 'limited' ? '请求限流，请稍后重试' : this.message
    const code = [this.info.status, this.info.code].filter(Boolean).join('/') || (this.kind === 'network_transient' ? 'NETWORK' : 'UNKNOWN')
    return reason + '（' + this.stage + ' · ' + code + '）'
  }
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish)
  })
}

// One controller per lifetime. Cancellation also invalidates late completions.
export class SyncFlight {
  private controller = new AbortController()
  private running?: Promise<void>
  private trailing?: boolean
  private timer?: ReturnType<typeof setTimeout>
  private compensation = 0

  get cancelled() { return this.controller.signal.aborted }

  cancel() {
    this.controller.abort()
    clearTimeout(this.timer)
  }

  request(silent: boolean, job: {
    valid: () => boolean
    pending: () => boolean
    run: (signal: AbortSignal, silent: boolean) => Promise<void>
    retrying: () => void
    failed: (err: unknown, silent: boolean) => void
  }, background = false): Promise<void> {
    const { signal } = this.controller
    const valid = () => !signal.aborted && job.valid()
    if (!valid()) return Promise.resolve()
    clearTimeout(this.timer)
    if (this.running) {
      this.trailing = (this.trailing ?? true) && silent
      return this.running
    }
    this.trailing = undefined
    this.running = Promise.resolve().then(async () => {
      try {
        do {
          if (!background) this.compensation = 0
          const delays = silent && !background ? [1500, 3500] : []
          for (let i = 0; valid(); i++) {
            try {
              await job.run(signal, silent)
              if (!valid()) return
              this.compensation = 0
              break
            } catch (err) {
              if (!valid()) return
              if (err instanceof Error && !(err instanceof SyncFault) && classify(err) === 'network_transient')
                err = new SyncFault('同步', { message: err.message })
              const network = err instanceof SyncFault && err.kind === 'network_transient'
              if (network && i < delays.length) {
                job.retrying()
                await wait(delays[i] + Math.random() * 200, signal)
                continue
              }
              job.failed(err, silent)
              if (network && silent && this.trailing === undefined && job.pending() && this.compensation < 3) {
                this.timer = setTimeout(() => {
                  if (valid() && job.pending()) void this.request(true, job, true)
                }, [15000,30000,60000][this.compensation++])
              }
              break
            }
          }
          if (this.trailing === undefined) break
          silent = this.trailing
          this.trailing = undefined
          background = false
        } while (valid())
      } finally { this.running = undefined }
    })
    return this.running
  }
}

export async function boundedFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input instanceof Request ? input.url : input)
  const storage = url.includes('/storage/v1/')
  if (!url.includes('/rest/v1/') && !(storage && /POST|PUT/.test(init?.method || '')))
    return fetch(input, init)
  const ctl = new AbortController()
  const parent = init?.signal
  parent?.throwIfAborted()
  const cancel = () => ctl.abort(parent?.reason)
  parent?.addEventListener('abort', cancel)
  const timer = setTimeout(() => ctl.abort(new DOMException('Request timeout', 'TimeoutError')), storage ? 45000 : 15000)
  try {
    const response = await fetch(input, { ...init, signal: ctl.signal })
    // Keep the deadline active through the JSON body, including stalled downloads.
    const method = init?.method ?? (input instanceof Request ? input.method : '')
    if (!response.body || [204, 205, 304].includes(response.status) || /^HEAD$/i.test(method)) {
      return response
    }
    return new Response(await response.arrayBuffer(), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', cancel)
  }
}
