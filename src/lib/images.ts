import { markSessionLocalImage, protectedIds } from './storageHealth'
import { imageAtUrl } from './imageMarkdown'
import { dimensionsOf, measureImage } from './imageDimensions'
import type { ImageDimensions } from '../types/note'
import { ImageDownloadQueue, type ImagePriority } from './imageViewportManager'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Note } from '../types/note'
import {
  getCachedImage,
  getDb,
  getLocalImage,
  markLocalImageUploaded,
  putCachedImage,
  saveLocalImage,
} from './db'
import { extractMarkdownImageRefs } from './markdown'
import { generateId } from './utils'

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
])

export const MAX_RAW_BYTES = 10 * 1024 * 1024 // 10 MB
export const MAX_COMPRESSED_BYTES = 5 * 1024 * 1024 // 5 MB
const MAX_WIDTH = 1600
const STORAGE_BUCKET = 'note-images'

const inFlightImageUploads = new Map<string, Promise<string>>()
const inFlightImageDownloads = new WeakMap<
  SupabaseClient,
  ImageDownloadQueue<ImageDimensions & { blob: Blob; mimeType: string } | null>
>()

function inferImageMime(path: string, blobType: string): string {
  const normalized = (blobType || '').toLowerCase().trim()
  if (ALLOWED_IMAGE_MIMES.has(normalized)) {
    return normalized
  }
  const cleanPath = path.split('?')[0].split('#')[0]
  const ext = cleanPath.split('.').pop()?.toLowerCase()
  switch (ext) {
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    case 'avif':
      return 'image/avif'
    default:
      return 'image/jpeg'
  }
}

function mimeToExt(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    case 'image/avif':
      return 'avif'
    default:
      return 'jpg'
  }
}

export async function validateAndCompressImage(
  file: File,
): Promise<ImageDimensions & { blob: Blob; mimeType: string; ext: string }> {
  const mime = (file.type || '').toLowerCase()
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    if (mime === 'image/svg+xml') {
      throw new Error('出于安全考虑不支持 SVG 图片，请使用 PNG / JPG / WebP / GIF')
    }
    throw new Error('不支持的图片格式，仅支持 PNG、JPG、WebP、GIF、AVIF')
  }

  if (file.size > MAX_RAW_BYTES) {
    throw new Error('图片体积超过 10 MB 上限，请先裁剪或压缩后再插入')
  }

  let dimensions: ImageDimensions = {}
  // Keep animated GIFs intact and enforce the storage limit on every fallback.
  if (mime === 'image/gif' || typeof document === 'undefined') {
    if (file.size > MAX_COMPRESSED_BYTES) {
      throw new Error('GIF 图片体积超过 5 MB 上限')
    }
    return { ...await measureImage(file), blob: file, mimeType: mime, ext: mimeToExt(mime) }
  }

  try {
    const imgUrl = URL.createObjectURL(file)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('图片解码失败'))
        el.src = imgUrl
      })

      const { naturalWidth, naturalHeight } = img
      dimensions = { naturalWidth, naturalHeight, width: naturalWidth, height: naturalHeight }
      const needsResize = img.naturalWidth > MAX_WIDTH
      const needsCompress = file.size > 200 * 1024
      if (!needsResize && !needsCompress) {
        return { ...dimensions, blob: file, mimeType: mime, ext: mimeToExt(mime) }
      }

      const scale = needsResize ? MAX_WIDTH / img.naturalWidth : 1
      const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale))
      const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale))

      const canvas = document.createElement('canvas')
      canvas.width = targetWidth
      canvas.height = targetHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

      const targetMime = 'image/webp'
      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, targetMime, 0.84),
      )

      if (compressed?.type === targetMime && compressed.size < file.size) {
        if (compressed.size > MAX_COMPRESSED_BYTES) {
          throw new Error('压缩后图片仍超过 5 MB 上限，请换用更小的图片')
        }
        return {
          naturalWidth, naturalHeight, width: targetWidth, height: targetHeight,
          blob: compressed,
          mimeType: targetMime,
          ext: mimeToExt(targetMime),
        }
      }
    } finally {
      URL.revokeObjectURL(imgUrl)
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('5 MB')) {
      throw err
    }
    // Fallback to raw file if Canvas fails
  }

  if (file.size > MAX_COMPRESSED_BYTES) {
    throw new Error('图片压缩后仍超过 5 MB 上限，请换用更小的图片')
  }
  return { ...dimensions, blob: file, mimeType: mime, ext: mimeToExt(mime) }
}

export async function saveImageLocally(file: File): Promise<ImageDimensions & {
  id: string
  markdownToken: string
  ext: string
  mimeType: string
  blob: Blob
}> {
  const { blob, mimeType, ext, ...dimensions } = await validateAndCompressImage(file)
  const id = generateId()
  markSessionLocalImage(id)
  await saveLocalImage({
    ...dimensions,
    id,
    blob,
    mimeType,
    fileName: file.name || `image.${ext}`,
    createdAt: new Date().toISOString(),
  })

  return {
    ...dimensions,
    id,
    markdownToken: `![图片](local-img://${id})`,
    ext,
    mimeType,
    blob,
  }
}

export async function uploadLocalImageIdempotent(
  localId: string,
  userId: string,
  supabase: SupabaseClient,
): Promise<string> {
  markSessionLocalImage(localId)
  const dedupKey = `${userId}:${localId}`
  const existingPromise = inFlightImageUploads.get(dedupKey)
  if (existingPromise) {
    return existingPromise
  }

  const task = (async () => {
    const record = await getLocalImage(localId)
    if (!record) {
      throw new Error(`LOCAL_IMAGE_MISSING:${localId}`)
    }

    if (record.uploadedPath && record.uploadedPath.startsWith(`${userId}/`)) {
      // Ensure cached in image_cache too
      const cached = await getCachedImage(record.uploadedPath)
      if (!cached) {
        await putCachedImage({
          path: record.uploadedPath,
          ...dimensionsOf(record), blob: record.blob,
          mimeType: record.mimeType,
          cachedAt: new Date().toISOString(),
          sizeBytes: record.blob.size,
        })
      }
      return record.uploadedPath
    }

    const ext = mimeToExt(record.mimeType)
    const storagePath = `${userId}/${localId}.${ext}`

    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, record.blob, {
        upsert: true,
        contentType: record.mimeType,
      })

    if (error) {
      throw new Error(error.message)
    }

    await putCachedImage({
      path: storagePath,
      ...dimensionsOf(record), blob: record.blob,
      mimeType: record.mimeType,
      cachedAt: new Date().toISOString(),
      sizeBytes: record.blob.size,
    })
    await markLocalImageUploaded(localId, storagePath)
    return storagePath
  })().finally(() => {
    inFlightImageUploads.delete(dedupKey)
  })

  inFlightImageUploads.set(dedupKey, task)
  return task
}

export function replaceMarkdownImageRef(
  content: string,
  fromUrl: string,
  toUrl: string,
): string {
  return content.replace(imageAtUrl(fromUrl), (match, alt: string) => {
    const start = alt.length + 4
    return match.slice(0, start) + toUrl + match.slice(start + fromUrl.length)
  })
}

// Explicit deletion and completed uploads bypass the age and undo grace period.
// Check both unsaved in-memory edits and committed changes from other tabs.
export async function cleanupUnusedLocalImage(localId: string, allNotes: Note[]) {
  return cleanupUnusedLocalImages([localId], allNotes)
}

export async function cleanupUnusedLocalImages(localIds: Iterable<string>, allNotes: Note[]) {
  const candidates = new Set(localIds)
  if (!candidates.size) return
  const tx = (await getDb()).transaction(['notes', 'local_images'], 'readwrite')
  const stored = await tx.objectStore('notes').getAll()
  const keep = protectedIds([...allNotes, ...stored])
  for (const id of candidates) {
    if (!keep.has(id)) await tx.objectStore('local_images').delete(id)
  }
  await tx.done
}

async function resolveStorageBlob(
  storagePath: string,
  supabase: SupabaseClient | null,
  isOnline: boolean,
  priority: ImagePriority = 'prefetch',
): Promise<ImageDimensions & { blob: Blob; mimeType: string } | null> {
  try {
    const cached = await getCachedImage(storagePath)
    if (cached) {
      return { ...dimensionsOf(cached), blob: cached.blob, mimeType: cached.mimeType }
    }
  } catch {
    // Fall back to network download if IndexedDB read fails
  }

  if (!supabase || !isOnline) {
    return null
  }

  let clientDownloads = inFlightImageDownloads.get(supabase)
  if (!clientDownloads) {
    clientDownloads = new ImageDownloadQueue()
    inFlightImageDownloads.set(supabase, clientDownloads)
  }

  return clientDownloads.enqueue(storagePath, async () => {
    try {
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .download(storagePath)
      if (error || !data) {
        if (error) {
          console.warn('[FolioTip] Failed to download image:', storagePath, error.message)
        }
        return null
      }
      const dimensions = await measureImage(data)
      const mimeType = inferImageMime(storagePath, data.type)
      try {
        await putCachedImage({
          path: storagePath,
          ...dimensions, blob: data,
          mimeType,
          cachedAt: new Date().toISOString(),
          sizeBytes: data.size,
        })
      } catch {
        // Ignore IndexedDB cache write errors so the downloaded image still renders
      }
      return { ...dimensions, blob: data, mimeType }
    } catch {
      return null
    }
  }, priority)
}

export async function resolveNoteImageBlob(
  ref: { kind: 'local' | 'sb'; value: string },
  supabase: SupabaseClient | null,
  isOnline: boolean,
  priority: ImagePriority = 'prefetch',
): Promise<ImageDimensions & { blob: Blob; mimeType: string; ext: string } | null> {
  if (ref.kind === 'local') {
    try {
      markSessionLocalImage(ref.value)
      const record = await getLocalImage(ref.value)
      if (!record) return null
      const mimeType = inferImageMime(
        record.fileName || '',
        record.mimeType || record.blob.type,
      )
      return {
        ...dimensionsOf(record), blob: record.blob,
        mimeType,
        ext: mimeToExt(mimeType),
      }
    } catch {
      return null
    }
  }

  const resolved = await resolveStorageBlob(ref.value, supabase, isOnline, priority)
  if (!resolved) return null
  return {
    ...dimensionsOf(resolved), blob: resolved.blob,
    mimeType: resolved.mimeType,
    ext: mimeToExt(resolved.mimeType),
  }
}

export async function resolveImageUrlMap(
  markdown: string,
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{ urlMap: Map<string, string>; objectUrls: string[] }> {
  const { localIds, sbPaths } = extractMarkdownImageRefs(markdown)
  const urlMap = new Map<string, string>()
  const objectUrls: string[] = []
  if (localIds.length === 0 && sbPaths.length === 0) {
    return { urlMap, objectUrls }
  }

  const [localResults, sbResults] = await Promise.all([
    Promise.all(
      localIds.map(async (id) => {
        try {
          markSessionLocalImage(id)
          const record = await getLocalImage(id)
          return record ? ([`local-img://${id}`, record.blob] as const) : null
        } catch {
          return null
        }
      }),
    ),
    Promise.all(
      sbPaths.map(async (path) => {
        const resolved = await resolveStorageBlob(path, supabase, isOnline)
        return resolved ? ([`sb-img://${path}`, resolved.blob] as const) : null
      }),
    ),
  ])

  for (const entry of [...localResults, ...sbResults]) {
    if (!entry) continue
    const [ref, blob] = entry
    const objUrl = URL.createObjectURL(blob)
    objectUrls.push(objUrl)
    urlMap.set(ref, objUrl)
  }

  return { urlMap, objectUrls }
}

export async function resolvePreviewImages(
  markdown: string,
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{ resolvedMarkdown: string; objectUrls: string[] }> {
  const { urlMap, objectUrls } = await resolveImageUrlMap(
    markdown,
    supabase,
    isOnline,
  )
  if (urlMap.size === 0) {
    return { resolvedMarkdown: markdown, objectUrls: [] }
  }

  let next = markdown
  for (const [refUrl, objUrl] of urlMap.entries()) {
    next = replaceMarkdownImageRef(next, refUrl, objUrl)
  }
  return { resolvedMarkdown: next, objectUrls }
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('无法读取图片数据'))
      }
    }
    reader.onerror = () => reject(new Error('读取图片数据失败'))
    reader.readAsDataURL(blob)
  })
}

export async function resolveExportImages(
  markdown: string,
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{
  resolvedMarkdown: string
  dataUriByRef: Map<string, string>
  missingCount: number
}> {
  const { localIds, sbPaths } = extractMarkdownImageRefs(markdown)
  const dataUriByRef = new Map<string, string>()
  let missingCount = 0
  let next = markdown

  for (const id of localIds) {
    const ref = `local-img://${id}`
    markSessionLocalImage(id)
    const record = await getLocalImage(id)
    if (record) {
      const dataUri = await blobToDataUri(record.blob)
      dataUriByRef.set(ref, dataUri)
      next = replaceMarkdownImageRef(next, ref, dataUri)
    } else {
      missingCount += 1
    }
  }

  for (const path of sbPaths) {
    const ref = `sb-img://${path}`
    const resolved = await resolveStorageBlob(path, supabase, isOnline)
    if (resolved) {
      const dataUri = await blobToDataUri(resolved.blob)
      dataUriByRef.set(ref, dataUri)
      next = replaceMarkdownImageRef(next, ref, dataUri)
    } else {
      missingCount += 1
      next = next.replace(
        imageAtUrl(ref),
        '> *[图片未缓存，当前离线无法加载]*',
      )
    }
  }

  return { resolvedMarkdown: next, dataUriByRef, missingCount }
}

export function findOrphanImagePaths(
  candidatePaths: string[],
  survivingNotes: Note[],
): string[] {
  if (candidatePaths.length === 0) return []
  const activeSet = new Set<string>()
  for (const note of survivingNotes) {
    const refs = extractMarkdownImageRefs(note.content)
    for (const p of refs.sbPaths) {
      activeSet.add(p)
    }
  }
  return Array.from(new Set(candidatePaths)).filter((path) => !activeSet.has(path))
}

export async function deleteCloudImagesBestEffort(
  paths: string[],
  supabase: SupabaseClient,
): Promise<void> {
  if (paths.length === 0) return
  try {
    await supabase.storage.from(STORAGE_BUCKET).remove(paths)
  } catch {
    // Best-effort orphan cleanup; ignore transient errors
  }
}
