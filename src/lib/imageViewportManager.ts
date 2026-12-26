export type ImagePriority = 'viewport' | 'prefetch'

interface Job<T> {
  priority: ImagePriority
  promise: Promise<T>
  start(): void
  reject(error: unknown): void
}

// One queue per client. Promotion preserves the original promise and FIFO order.
export class ImageDownloadQueue<T> {
  private jobs = new Map<string, Job<T>>()
  private pending: Job<T>[] = []
  private active = 0

  constructor(readonly concurrency = 3) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('concurrency')
  }

  enqueue(key: string, load: () => Promise<T>, priority: ImagePriority = 'prefetch') {
    const existing = this.jobs.get(key)
    if (existing) {
      if (priority === 'viewport') existing.priority = priority
      return existing.promise
    }
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((ok, fail) => {
      resolve = ok
      reject = fail
    })
    const start = async () => {
      this.active++
      try {
        resolve(await load())
      } catch (error) {
        reject(error)
      } finally {
        this.active--
        this.jobs.delete(key)
        this.drain()
      }
    }
    const job = { priority, promise, start, reject }
    this.jobs.set(key, job)
    this.pending.push(job)
    this.drain()
    return promise
  }

  // Call only after the last consumer has left.
  cancelPending(key: string) {
    const job = this.jobs.get(key)
    if (!job || !this.pending.includes(job)) return
    this.pending.splice(this.pending.indexOf(job), 1)
    this.jobs.delete(key)
    job.reject(new DOMException('Cancelled', 'AbortError'))
  }

  private drain() {
    while (this.active < this.concurrency && this.pending.length) {
      const index = this.pending.findIndex((job) => job.priority === 'viewport')
      this.pending.splice(Math.max(index, 0), 1)[0].start()
    }
  }
}

interface Entry {
  url: string
  refs: number
  bytes: number
}

// A lease pins an image while mounted, dragged or displayed in the lightbox.
// Clear img.src before releasing. Size estimates use decoded RGBA pixels.
export class ImageViewportManager {
  private entries = new Map<string, Entry>()
  constructor(
    readonly maxLoaded = 24,
    readonly maxBytes = Infinity,
  ) {}

  acquire(key: string, blob: Blob, width = 0, height = 0) {
    if (!this.entries.has(key)) this.trim(1, width * height * 4)
    const entry = this.entries.get(key) ?? {
      url: URL.createObjectURL(blob),
      refs: 0,
      bytes: 0,
    }
    if (width && height) entry.bytes = width * height * 4
    entry.refs++
    this.entries.delete(key)
    this.entries.set(key, entry)
    this.trim()
    let released = false
    return {
      url: entry.url,
      release: () => {
        if (released) return
        released = true
        entry.refs--
        this.trim()
      },
    }
  }

  private trim(reserved = 0, additionalBytes = 0) {
    let bytes = additionalBytes
    for (const entry of this.entries.values()) bytes += entry.bytes
    for (const [key, entry] of this.entries) {
      if (this.entries.size + reserved <= this.maxLoaded && bytes <= this.maxBytes) break
      if (entry.refs) continue
      URL.revokeObjectURL(entry.url)
      this.entries.delete(key)
      bytes -= entry.bytes
    }
  }

  dispose() {
    for (const entry of this.entries.values()) URL.revokeObjectURL(entry.url)
    this.entries.clear()
  }
}

// Only offscreen images are eligible. Re-entering the preload area pins them again.
export class OffscreenImages {
  private entries = new Map<() => void, number>()
  private bytes = 0

  constructor(readonly limit: number, readonly budget: number) {}

  forget(release: () => void) {
    this.bytes -= this.entries.get(release) ?? 0
    this.entries.delete(release)
  }

  retain(release: () => void, bytes: number) {
    this.forget(release)
    this.entries.set(release, bytes)
    this.bytes += bytes
    while (this.entries.size > this.limit || this.bytes > this.budget) {
      const oldest = this.entries.keys().next().value
      if (!oldest) break
      this.forget(oldest)
      oldest()
    }
  }
}
