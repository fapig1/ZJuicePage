import type { SupabaseClient } from '@supabase/supabase-js'
import type { Note } from '../types/note'
import {
  deleteLocalImage,
  getCachedImage,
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
const MAX_WIDTH = 1920
const STORAGE_BUCKET = 'note-images'

const inFlightImageUploads = new Map<string, Promise<string>>()
const inFlightImageDownloads = new WeakMap<
  SupabaseClient,
  Map<string, Promise<{ blob: Blob; mimeType: string } | null>>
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function validateAndCompressImage(
  file: File,
): Promise<{ blob: Blob; mimeType: string; ext: string }> {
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

  // Keep animated GIF or small images intact unless huge
  if (mime === 'image/gif' || typeof document === 'undefined') {
    if (file.size > MAX_COMPRESSED_BYTES) {
      throw new Error('GIF 图片体积超过 5 MB 上限')
    }
    return { blob: file, mimeType: mime, ext: mimeToExt(mime) }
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

      const needsResize = img.naturalWidth > MAX_WIDTH
      const needsCompress = file.size > 1.5 * 1024 * 1024
      if (!needsResize && !needsCompress) {
        return { blob: file, mimeType: mime, ext: mimeToExt(mime) }
      }

      const scale = needsResize ? MAX_WIDTH / img.naturalWidth : 1
      const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale))
      const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale))

      const canvas = document.createElement('canvas')
      canvas.width = targetWidth
      canvas.height = targetHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        return { blob: file, mimeType: mime, ext: mimeToExt(mime) }
      }
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

      const targetMime = mime === 'image/png' ? 'image/webp' : 'image/jpeg'
      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, targetMime, 0.85),
      )

      if (compressed && compressed.size < file.size) {
        if (compressed.size > MAX_COMPRESSED_BYTES) {
          throw new Error('压缩后图片仍超过 5 MB 上限，请换用更小的图片')
        }
        return {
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
  return { blob: file, mimeType: mime, ext: mimeToExt(mime) }
}

export async function saveImageLocally(file: File): Promise<{
  id: string
  markdownToken: string
  ext: string
  mimeType: string
  blob: Blob
}> {
  const { blob, mimeType, ext } = await validateAndCompressImage(file)
  const id = generateId()
  await saveLocalImage({
    id,
    blob,
    mimeType,
    fileName: file.name || `image.${ext}`,
    createdAt: new Date().toISOString(),
  })

  return {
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
          blob: record.blob,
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
      blob: record.blob,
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
  const escaped = escapeRegExp(fromUrl)
  const regex = new RegExp(`(!\\[[^\\]]*\\]\\()${escaped}((?:\\s+"[^"]*")?\\))`, 'g')
  return content.replace(regex, `$1${toUrl}$2`)
}

export async function cleanupUnusedLocalImage(
  localId: string,
  allNotes: Note[],
): Promise<void> {
  const stillReferenced = allNotes.some((note) => {
    const refs = extractMarkdownImageRefs(note.content)
    return refs.localIds.includes(localId)
  })
  if (!stillReferenced) {
    await deleteLocalImage(localId)
  }
}

async function resolveStorageBlob(
  storagePath: string,
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{ blob: Blob; mimeType: string } | null> {
  try {
    const cached = await getCachedImage(storagePath)
    if (cached) {
      return { blob: cached.blob, mimeType: cached.mimeType }
    }
  } catch {
    // Fall back to network download if IndexedDB read fails
  }

  if (!supabase || !isOnline) {
    return null
  }

  let clientDownloads = inFlightImageDownloads.get(supabase)
  if (!clientDownloads) {
    clientDownloads = new Map()
    inFlightImageDownloads.set(supabase, clientDownloads)
  }

  const existingDownload = clientDownloads.get(storagePath)
  if (existingDownload) {
    return existingDownload
  }

  const downloadTask = (async () => {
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
      const mimeType = inferImageMime(storagePath, data.type)
      try {
        await putCachedImage({
          path: storagePath,
          blob: data,
          mimeType,
          cachedAt: new Date().toISOString(),
          sizeBytes: data.size,
        })
      } catch {
        // Ignore IndexedDB cache write errors so the downloaded image still renders
      }
      return { blob: data, mimeType }
    } catch {
      return null
    } finally {
      clientDownloads?.delete(storagePath)
    }
  })()

  clientDownloads.set(storagePath, downloadTask)
  return downloadTask
}

export async function resolveNoteImageBlob(
  ref: { kind: 'local' | 'sb'; value: string },
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{ blob: Blob; mimeType: string; ext: string } | null> {
  if (ref.kind === 'local') {
    try {
      const record = await getLocalImage(ref.value)
      if (!record) return null
      const mimeType = inferImageMime(
        record.fileName || '',
        record.mimeType || record.blob.type,
      )
      return {
        blob: record.blob,
        mimeType,
        ext: mimeToExt(mimeType),
      }
    } catch {
      return null
    }
  }

  const resolved = await resolveStorageBlob(ref.value, supabase, isOnline)
  if (!resolved) return null
  return {
    blob: resolved.blob,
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
        new RegExp(`!\\[([^\\]]*)\\]\\(${escapeRegExp(ref)}\\)`, 'g'),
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
