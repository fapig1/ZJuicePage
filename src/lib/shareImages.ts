import type { SupabaseClient } from '@supabase/supabase-js'
import { privateImagePattern, transformOutsideFences } from './imageMarkdown'
import { replaceMarkdownImageRef, resolveNoteImageBlob } from './images'
import { extractMarkdownImageRefs } from './markdown'

export const SHARED_IMAGES_BUCKET = 'shared-images'

const CLOUD_SHARE_MISSING_IMG_PLACEHOLDER = '> *[图片未同步，分享快照中暂缺]*'

export function isShareSchemaMissingError(err: unknown): boolean {
  if (!err) return false
  let code = ''
  let haystack = ''

  if (typeof err === 'object') {
    const record = err as {
      code?: unknown
      message?: unknown
      details?: unknown
      hint?: unknown
    }
    code = typeof record.code === 'string' ? record.code.toUpperCase() : ''
    haystack = [record.message, record.details, record.hint]
      .filter((v): v is string => typeof v === 'string')
      .join(' ')
      .toLowerCase()
  } else if (typeof err === 'string') {
    haystack = err.toLowerCase()
  }

  if (
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST202' ||
    code === 'PGRST205'
  ) {
    return true
  }

  return (
    haystack.includes('does not exist') ||
    haystack.includes('could not find the') ||
    haystack.includes('bucket not found')
  )
}

interface Options {
  supabase: SupabaseClient
  userId: string
  shareToken: string
  isOnline: boolean
  bodies: string[]
  previousPaths: string[]
  strict: boolean
  progress?: (message: string) => void
}

type Ref = { kind: 'local' | 'sb'; value: string }
type ImageData = NonNullable<Awaited<ReturnType<typeof resolveNoteImageBlob>>>
type Job = { ref: Ref; path: string; image?: ImageData }

function collectRefs(bodies: string[]): Ref[] {
  const refs = bodies.map(extractMarkdownImageRefs)
  const local = new Set(refs.flatMap(({ localIds }) => localIds))
  const remote = new Set(refs.flatMap(({ sbPaths }) => sbPaths))
  return [
    ...Array.from(local, value => ({ kind: 'local' as const, value })),
    ...Array.from(remote, value => ({ kind: 'sb' as const, value })),
  ]
}

async function resolve(ref: Ref, options: Options) {
  const image = await resolveNoteImageBlob(ref, options.supabase, options.isOnline)
  if (!image) throw new Error('图片读取失败，请检查同步状态后重试')
  return image
}

const extensions = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif']
const encoder = new TextEncoder()

async function hash24(token: string, bytes: Uint8Array) {
  const prefix = encoder.encode(token + ':')
  const input = new Uint8Array(prefix.length + bytes.length)
  input.set(prefix)
  input.set(bytes, prefix.length)
  const digest = await crypto.subtle.digest('SHA-256', input)
  return Array.from(new Uint8Array(digest, 0, 12), b => b.toString(16).padStart(2, '0')).join('')
}

async function plan(ref: Ref, options: Options, previous: Set<string>): Promise<Job> {
  const { userId, shareToken } = options
  const root = `${userId}/${shareToken}/`
  if (ref.kind === 'local') {
    const image = await resolve(ref, options)
    const hash = await hash24(shareToken, new Uint8Array(await image.blob.arrayBuffer()))
    return { ref, image, path: root + hash + '.' + image.ext }
  }

  const stem = root + await hash24(shareToken, encoder.encode(ref.value)) + '.'
  const suffix = /\.([a-z]+)$/i.exec(ref.value)?.[1].toLowerCase()
  if (suffix && extensions.includes(suffix)) return { ref, path: stem + suffix }

  // A previous MIME-derived extension also avoids reading extensionless objects again.
  const known = extensions.find(ext => previous.has(stem + ext))
  if (known) return { ref, path: stem + known }
  const image = await resolve(ref, options)
  return { ref, image, path: stem + image.ext }
}

async function runWithConcurrency<T>(items: T[], work: (item: T) => Promise<void>, limit = 4) {
  let next = 0
  let stopped = false
  async function worker() {
    while (!stopped && next < items.length) {
      try {
        await work(items[next++])
      } catch (error) {
        stopped = true
        throw error
      }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, worker))
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason
  }
}

function rewrite(body: string, urls: Map<string, string>) {
  const pattern = privateImagePattern()
  return transformOutsideFences(body, line =>
    line.replace(pattern, (match, scheme, key) => {
      const ref = `${scheme}://${key}`
      const url = urls.get(ref)
      return url ? replaceMarkdownImageRef(match, ref, url) : CLOUD_SHARE_MISSING_IMG_PLACEHOLDER
    }),
  )
}

export async function publishShareImages<T>(
  options: Options,
  save: (bodies: string[], paths: string[]) => Promise<T>,
) {
  const { supabase, bodies, progress, strict } = options
  const previous = new Set(options.previousPaths)
  const uploaded = new Set<string>()
  const jobs = new Map<string, Job>()
  const refs = new Map<string, string>()

  async function cleanup(paths: string[]) {
    if (!paths.length) return
    try {
      await supabase.storage.from(SHARED_IMAGES_BUCKET).remove(paths)
    } catch {
      // Cleanup must never mask a failed publish or invalidate a committed snapshot.
    }
  }

  function handleFailure(error: unknown) {
    if (!strict && !isShareSchemaMissingError(error)) return
    if (error instanceof Error) throw error
    const message = (error as { message?: string })?.message ?? '图片上传失败'
    throw Object.assign(new Error(message), error)
  }

  const unique = collectRefs(bodies)
  for (const ref of unique) {
    try {
      const job = await plan(ref, options, previous)
      refs.set(`${ref.kind}-img://${ref.value}`, job.path)
      // Distinct local IDs may point to identical bytes.
      if (!previous.has(job.path)) jobs.set(job.path, job)
    } catch (error) {
      handleFailure(error)
    }
  }

  const reused = new Set(refs.values()).size - jobs.size
  const suffix = reused ? `（已复用 ${reused} 张）` : ''
  let completed = 0
  const finalPaths = new Set<string>()
  const urls = new Map<string, string>()
  let data: T
  try {
    await runWithConcurrency([...jobs.values()], async ({ ref, path, image }) => {
      try {
        const source = image ?? await resolve(ref, options)
        const { error } = await supabase.storage.from(SHARED_IMAGES_BUCKET)
          .upload(path, source.blob, { upsert: true, contentType: source.mimeType })
        if (error) throw error
        uploaded.add(path)
      } catch (error) {
        handleFailure(error)
      }
      progress?.(`上传图片 ${++completed} / ${jobs.size}${suffix}`)
    })

    for (const [ref, path] of refs) {
      if (!previous.has(path) && !uploaded.has(path)) continue
      finalPaths.add(path)
      urls.set(ref, supabase.storage.from(SHARED_IMAGES_BUCKET).getPublicUrl(path).data.publicUrl)
    }
    data = await save(bodies.map(body => rewrite(body, urls)), [...finalPaths])
  } catch (error) {
    await cleanup([...uploaded])
    throw error
  }
  await cleanup([...previous].filter(path => !finalPaths.has(path)))
  return { data, skippedImages: unique.length - urls.size }
}
