import { privateImagePattern, imageAtUrl } from './imageMarkdown'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { LocalImageRecord, Note, OwnedShareRecord, SharedNoteSnapshot } from '../types/note'
import { saveLocalImage } from './db'
import {
  ALLOWED_IMAGE_MIMES,
  MAX_COMPRESSED_BYTES,
  replaceMarkdownImageRef,
  resolveNoteImageBlob,
} from './images'
import { extractMarkdownImageRefs, normalizeTags } from './markdown'
import { generateId } from './utils'

export const SHARE_QUERY_PARAM = 'share'
export const SHARE_DATA_QUERY_PARAM = 'share_data'
export const MAX_LOCAL_SHARE_PAYLOAD_CHARS = 24000
export const SHARED_IMAGES_BUCKET = 'shared-images'

const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024 // 2 MB anti-bomb cap
const TOKEN_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
const MIN_CLOUD_TOKEN_LENGTH = 16

const LOCAL_SHARE_MISSING_IMG_PLACEHOLDER = '> *[图片未包含在免云端快照中]*'
const CLOUD_SHARE_MISSING_IMG_PLACEHOLDER = '> *[图片未同步，分享快照中暂缺]*'
const FORK_UNTRUSTED_IMG_PLACEHOLDER = '> *[无效的内部图片引用已移除]*'

export type ShareTarget =
  | { mode: 'cloud'; token: string }
  | { mode: 'local'; data: string }

interface LocalSharePayloadV1 {
  v: 1
  t: string
  c: string
  g: string[]
  a: string
  d: string
}

interface SharedNoteRow {
  id: string
  share_token: string
  source_note_id: string
  owner_id?: string
  title: string
  content: string
  tags: string[]
  author_label: string
  shared_image_paths: string[]
  is_active: boolean
  fork_count: number
  created_at: string
  updated_at: string
}

interface FenceState {
  char: '`' | '~'
  length: number
}

function parseFenceOpen(line: string): FenceState | null {
  const match = line.match(/^\s{0,3}(`{3,}|~{3,})/)
  if (!match) return null
  const seq = match[1]
  const char = seq[0] as '`' | '~'
  if (char === '`' && line.slice(match[0].length).includes('`')) {
    return null
  }
  return { char, length: seq.length }
}

function isFenceClose(line: string, fence: FenceState): boolean {
  const match = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
  if (!match) return false
  const seq = match[1]
  return seq[0] === fence.char && seq.length >= fence.length
}

function transformOutsideFences(
  content: string,
  transformLine: (line: string) => string,
): string {
  const lines = (content || '').split('\n')
  let fence: FenceState | null = null

  const out = lines.map((rawLine) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const cr = rawLine.endsWith('\r') ? '\r' : ''
    const strippedForFence = line.replace(/^(?:\s*>\s?)+/, '')

    if (fence) {
      if (isFenceClose(strippedForFence, fence)) {
        fence = null
      }
      return rawLine
    }

    const openFence = parseFenceOpen(strippedForFence)
    if (openFence) {
      fence = openFence
      return rawLine
    }

    return `${transformLine(line)}${cr}`
  })

  return out.join('\n')
}

function toShareError(err: unknown): Error & { code?: string } {
  if (err && typeof err === 'object') {
    const record = err as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown }
    const message =
      typeof record.message === 'string' && record.message.trim()
        ? record.message
        : err instanceof Error
          ? err.message
          : String(err)
    const wrapped = new Error(message) as Error & { code?: string }
    if (typeof record.code === 'string') {
      wrapped.code = record.code
    }
    return wrapped
  }
  return new Error(typeof err === 'string' ? err : '分享操作失败')
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(input: string): Uint8Array {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new Error('无效的 Base64URL 编码')
  }
  const mod = input.length % 4
  if (mod === 1) {
    throw new Error('无效的 Base64URL 长度')
  }
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + (mod === 0 ? '' : '='.repeat(4 - mod))
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function readStreamBytes(
  readable: ReadableStream<Uint8Array>,
  maxBytes?: number,
): Promise<Uint8Array> {
  const reader = readable.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (maxBytes !== undefined && total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new Error('分享链接解压后内容过大，已拒绝解析')
    }
    chunks.push(value)
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

async function transformWithStream(
  input: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  maxBytes?: number,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter()
  const copy = new Uint8Array(input.byteLength)
  copy.set(input)

  const readPromise = readStreamBytes(
    stream.readable as ReadableStream<Uint8Array>,
    maxBytes,
  )
  const writePromise = (async () => {
    await writer.write(copy)
    await writer.close()
  })()

  const [, output] = await Promise.all([writePromise, readPromise])
  return output
}

function rowToOwnedShareRecord(row: SharedNoteRow): OwnedShareRecord {
  return {
    id: row.id,
    shareToken: row.share_token,
    sourceNoteId: row.source_note_id,
    title: typeof row.title === 'string' ? row.title : '',
    content: typeof row.content === 'string' ? row.content : '',
    tags: normalizeTags(row.tags),
    authorLabel: typeof row.author_label === 'string' ? row.author_label : '',
    sharedImagePaths: Array.isArray(row.shared_image_paths)
      ? row.shared_image_paths.filter((p): p is string => typeof p === 'string')
      : [],
    isActive: Boolean(row.is_active),
    forkCount: Number.isFinite(Number(row.fork_count)) ? Number(row.fork_count) : 0,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export function parseShareFromLocation(search: string): ShareTarget | null {
  const params = new URLSearchParams(search || '')
  const token = (params.get(SHARE_QUERY_PARAM) || '').trim()
  if (token) {
    return { mode: 'cloud', token }
  }
  const data = (params.get(SHARE_DATA_QUERY_PARAM) || '').trim()
  if (data) {
    return { mode: 'local', data }
  }
  return null
}

export function buildShareUrl(target: ShareTarget, baseHref?: string): string {
  const fallback =
    typeof window !== 'undefined' ? window.location.href : 'https://inkflow.local/'
  const url = new URL(baseHref ?? fallback)
  url.searchParams.delete(SHARE_QUERY_PARAM)
  url.searchParams.delete(SHARE_DATA_QUERY_PARAM)
  url.hash = ''
  if (target.mode === 'cloud') {
    url.searchParams.set(SHARE_QUERY_PARAM, target.token)
  } else {
    url.searchParams.set(SHARE_DATA_QUERY_PARAM, target.data)
  }
  return url.toString()
}

export function stripShareParamsFromUrl(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(SHARE_QUERY_PARAM)
  url.searchParams.delete(SHARE_DATA_QUERY_PARAM)
  if(url.hash.startsWith('#foliotip-cloud:v1:')) url.hash=''
  return url.toString()
}

export function generateShareToken(length = 24): string {
  const size = Math.max(MIN_CLOUD_TOKEN_LENGTH, length)
  const bytes = new Uint8Array(size)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    throw new Error('当前环境不支持安全随机数生成，无法创建分享令牌')
  }
  let token = ''
  for (let i = 0; i < size; i += 1) {
    token += TOKEN_ALPHABET[bytes[i] & 63]
  }
  return token
}

export function stripUnresolvableImagesForLocalShare(content: string): {
  content: string
  strippedCount: number
} {
  let strippedCount = 0
  const regex = privateImagePattern()

  const next = transformOutsideFences(content, (line) =>
    line.replace(regex, () => {
      strippedCount += 1
      return LOCAL_SHARE_MISSING_IMG_PLACEHOLDER
    }),
  )

  return { content: next, strippedCount }
}

export async function encodeLocalSharePayload(input: {
  title: string
  content: string
  tags: string[]
  authorLabel?: string
  createdAt?: string
}): Promise<{ encoded: string; strippedImages: number }> {
  const stripped = stripUnresolvableImagesForLocalShare(input.content || '')
  const payload: LocalSharePayloadV1 = {
    v: 1,
    t: input.title ?? '',
    c: stripped.content,
    g: normalizeTags(input.tags),
    a: (input.authorLabel ?? '').trim(),
    d: input.createdAt || new Date().toISOString(),
  }

  const rawBytes = new TextEncoder().encode(JSON.stringify(payload))
  let encoded = `u.${bytesToBase64Url(rawBytes)}`

  if (typeof CompressionStream === 'function') {
    try {
      const compressed = await transformWithStream(
        rawBytes,
        new CompressionStream('deflate-raw'),
      )
      const candidate = `z.${bytesToBase64Url(compressed)}`
      if (candidate.length < encoded.length) {
        encoded = candidate
      }
    } catch {
      // Fallback to uncompressed u.<base64url> when deflate-raw is unsupported
    }
  }

  if (encoded.length > MAX_LOCAL_SHARE_PAYLOAD_CHARS) {
    throw new Error(
      `笔记内容较长，超出免云端快照链接上限（${MAX_LOCAL_SHARE_PAYLOAD_CHARS} 字符）。请登录云同步后改用「云端分享链接」，无长度限制且支持图片。`,
    )
  }

  return { encoded, strippedImages: stripped.strippedCount }
}

export async function decodeLocalSharePayload(
  encoded: string,
): Promise<SharedNoteSnapshot> {
  const trimmed = (encoded || '').trim()
  if (!trimmed.startsWith('z.') && !trimmed.startsWith('u.')) {
    throw new Error('分享链接数据格式无效或已损坏')
  }

  const mode = trimmed[0]
  const body = trimmed.slice(2)

  let bytes: Uint8Array
  try {
    bytes = base64UrlToBytes(body)
  } catch {
    throw new Error('分享链接数据已损坏或被篡改，无法解析')
  }

  if (mode === 'z') {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持解压免云端快照链接，请升级浏览器')
    }
    try {
      bytes = await transformWithStream(
        bytes,
        new DecompressionStream('deflate-raw'),
        MAX_DECOMPRESSED_BYTES,
      )
    } catch (err) {
      if (err instanceof Error && err.message.includes('过大')) {
        throw err
      }
      throw new Error('分享链接数据已损坏或被篡改，无法解压')
    }
  }

  let parsed: unknown
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error('分享链接数据已损坏或被篡改，无法解析')
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('分享链接数据结构无效')
  }

  const obj = parsed as Partial<LocalSharePayloadV1>
  if (
    obj.v !== 1 ||
    typeof obj.t !== 'string' ||
    typeof obj.c !== 'string' ||
    !Array.isArray(obj.g) ||
    !obj.g.every((item) => typeof item === 'string') ||
    typeof obj.a !== 'string' ||
    typeof obj.d !== 'string' ||
    Number.isNaN(new Date(obj.d).getTime())
  ) {
    throw new Error('分享链接数据字段缺失或版本不受支持')
  }

  return {
    mode: 'local',
    title: obj.t,
    content: obj.c,
    tags: normalizeTags(obj.g),
    authorLabel: obj.a.trim(),
    createdAt: obj.d,
    updatedAt: obj.d,
  }
}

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

export async function getActiveShareForNote(
  supabase: SupabaseClient,
  userId: string,
  sourceNoteId: string,
): Promise<OwnedShareRecord | null> {
  const { data, error } = await supabase
    .from('shared_notes')
    .select('*')
    .eq('owner_id', userId)
    .eq('source_note_id', sourceNoteId)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)

  if (error) {
    throw toShareError(error)
  }

  const row = (Array.isArray(data) ? data[0] : data) as SharedNoteRow | null | undefined
  if (!row || typeof row !== 'object') {
    return null
  }
  return rowToOwnedShareRecord(row)
}

export async function publishOrUpdateCloudShare(params: {
  supabase: SupabaseClient
  userId: string
  note: Note
  authorLabel: string
  isOnline: boolean
  collection?: {
    bodies: string[]
    encode: (contents: string[]) => string
    progress: (message: string) => void
  }
  existingShare?: OwnedShareRecord | null
}): Promise<{ record: OwnedShareRecord; skippedImages: number }> {
  const { supabase, userId, note, authorLabel, isOnline, existingShare } = params
  const shareToken = existingShare?.shareToken || generateShareToken(24)

  const { collection } = params
  let bodies = collection?.bodies ?? [note.content]
  const images = bodies.map(extractMarkdownImageRefs)
  const localIds = [...new Set(images.flatMap((i) => i.localIds))]
  const sbPaths = [...new Set(images.flatMap((i) => i.sbPaths))]
  const refs: Array<{ kind: 'local' | 'sb'; value: string; refUrl: string }> = [
    ...localIds.map((id) => ({
      kind: 'local' as const,
      value: id,
      refUrl: `local-img://${id}`,
    })),
    ...sbPaths.map((path) => ({
      kind: 'sb' as const,
      value: path,
      refUrl: `sb-img://${path}`,
    })),
  ]

  const uploadedPaths: string[] = []
  const newlyUploadedPaths: string[] = []
  const previousPathSet = new Set(existingShare?.sharedImagePaths ?? [])
  let skippedImages = 0
  let snapshotContent = note.content

  const replaceOutsideFences = (
    content: string,
    fromUrl: string,
    replacement: string,
    isPlaceholder: boolean,
  ): string => {
    const imgPattern = imageAtUrl(fromUrl)
    return transformOutsideFences(content, (line) =>
      isPlaceholder
        ? line.replace(imgPattern, replacement)
        : replaceMarkdownImageRef(line, fromUrl, replacement),
    )
  }

  try {
    for (let idx = 0; idx < refs.length; idx += 1) {
      collection?.progress('正在公开图片 ' + (idx + 1) + ' / ' + refs.length)
      const ref = refs[idx]
      const resolved = await resolveNoteImageBlob(
        { kind: ref.kind, value: ref.value },
        supabase,
        isOnline,
      )

      if (!resolved) {
        if (collection) throw Error('图片读取失败，请检查同步状态后重试')
        skippedImages += 1
        snapshotContent = replaceOutsideFences(
          snapshotContent,
          ref.refUrl,
          CLOUD_SHARE_MISSING_IMG_PLACEHOLDER,
          true,
        )
        continue
      }

      const safeId = collection
        ? generateShareToken()
        : ref.value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(-64) || `img${idx}`
      const path = `${userId}/${shareToken}/${idx}-${safeId}.${resolved.ext}`

      const { error: uploadError } = await supabase.storage
        .from(SHARED_IMAGES_BUCKET)
        .upload(path, resolved.blob, {
          upsert: true,
          contentType: resolved.mimeType,
        })

      if (uploadError) {
        if (collection || isShareSchemaMissingError(uploadError)) throw toShareError(uploadError)
        skippedImages += 1
        snapshotContent = replaceOutsideFences(
          snapshotContent,
          ref.refUrl,
          CLOUD_SHARE_MISSING_IMG_PLACEHOLDER,
          true,
        )
        continue
      }

      uploadedPaths.push(path)
      if (!previousPathSet.has(path)) {
        newlyUploadedPaths.push(path)
      }

      const publicUrl = supabase.storage.from(SHARED_IMAGES_BUCKET).getPublicUrl(path)
        .data.publicUrl

      if (collection)
        bodies = bodies.map((body) =>
          body.includes(ref.refUrl)
            ? replaceOutsideFences(body, ref.refUrl, publicUrl, false)
            : body,
        )
      else snapshotContent = replaceOutsideFences(snapshotContent, ref.refUrl, publicUrl, false)
    }
    if (collection) {
      collection.progress('正在保存合卷…')
      snapshotContent = collection.encode(bodies)
    }
  } catch (error) {
    if (newlyUploadedPaths.length)
      await supabase.storage
        .from(SHARED_IMAGES_BUCKET)
        .remove(newlyUploadedPaths)
        .catch(() => {})
    throw error
  }

  const rowPayload = {
    title: note.title,
    content: snapshotContent,
    tags: normalizeTags(note.tags),
    author_label: authorLabel.trim(),
    shared_image_paths: uploadedPaths,
    is_active: true,
  }

  const result = existingShare
    ? await supabase
        .from('shared_notes')
        .update(rowPayload)
        .eq('id', existingShare.id)
        .eq('owner_id', userId)
        .select()
        .single()
    : await supabase
        .from('shared_notes')
        .insert({
          ...rowPayload,
          share_token: shareToken,
          source_note_id: note.id,
          owner_id: userId,
        })
        .select()
        .single()

  if (result.error || !result.data) {
    if (newlyUploadedPaths.length > 0) {
      try {
        await supabase.storage.from(SHARED_IMAGES_BUCKET).remove(newlyUploadedPaths)
      } catch {
        // Ignore rollback cleanup errors
      }
    }
    throw toShareError(result.error || new Error('保存分享快照失败'))
  }

  if (existingShare) {
    const nextPathSet = new Set(uploadedPaths)
    const stalePaths = existingShare.sharedImagePaths.filter((p) => !nextPathSet.has(p))
    if (stalePaths.length > 0) {
      try {
        await supabase.storage.from(SHARED_IMAGES_BUCKET).remove(stalePaths)
      } catch {
        // Best-effort stale snapshot cleanup
      }
    }
  }

  return {
    record: rowToOwnedShareRecord(result.data as SharedNoteRow),
    skippedImages,
  }
}

export async function revokeCloudShare(
  supabase: SupabaseClient,
  userId: string,
  share: OwnedShareRecord,
): Promise<void> {
  const { error } = await supabase
    .from('shared_notes')
    .update({
      is_active: false,
      shared_image_paths: [],
    })
    .eq('id', share.id)
    .eq('owner_id', userId)

  if (error) {
    throw toShareError(error)
  }

  if (share.sharedImagePaths.length > 0) {
    try {
      await supabase.storage
        .from(SHARED_IMAGES_BUCKET)
        .remove(share.sharedImagePaths)
    } catch {
      // Best-effort snapshot image cleanup
    }
  }
}

export async function fetchSharedNoteByToken(
  supabase: SupabaseClient,
  token: string,
): Promise<SharedNoteSnapshot | null> {
  const trimmed = (token || '').trim()
  if (trimmed.length < MIN_CLOUD_TOKEN_LENGTH) {
    return null
  }

  const { data, error } = await supabase.rpc('get_shared_note', {
    p_token: trimmed,
  })

  if (error) {
    throw toShareError(error)
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | Partial<SharedNoteRow>
    | null
    | undefined
  if (!row || typeof row !== 'object') {
    return null
  }

  const createdAt =
    typeof row.created_at === 'string'
      ? row.created_at
      : new Date().toISOString()

  return {
    mode: 'cloud',
    shareToken:
      typeof row.share_token === 'string' ? row.share_token : trimmed,
    title: typeof row.title === 'string' ? row.title : '',
    content: typeof row.content === 'string' ? row.content : '',
    tags: normalizeTags(row.tags),
    authorLabel: typeof row.author_label === 'string' ? row.author_label : '',
    forkCount: Number.isFinite(Number(row.fork_count))
      ? Number(row.fork_count)
      : 0,
    createdAt,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : createdAt,
  }
}

export async function incrementSharedNoteForkBestEffort(
  supabase: SupabaseClient,
  token: string,
): Promise<void> {
  const trimmed = (token || '').trim()
  if (trimmed.length < MIN_CLOUD_TOKEN_LENGTH) return
  try {
    await supabase.rpc('increment_shared_note_fork', { p_token: trimmed })
  } catch {
    // Best-effort fork count increment
  }
}

function fileNameFromUrl(urlString: string, fallbackExt = 'png'): string {
  try {
    const parsed = new URL(urlString)
    const last = parsed.pathname.split('/').pop() || ''
    const decoded = decodeURIComponent(last).trim()
    return decoded || `shared-image.${fallbackExt}`
  } catch {
    return `shared-image.${fallbackExt}`
  }
}

function mimeToDefaultExt(mimeType: string): string {
  switch (mimeType) {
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

export async function forkSharedNoteToLocalNote(params: {
  snapshot: SharedNoteSnapshot
  ownerId: string | null
  isOnline: boolean
  stageImage?: (image:LocalImageRecord)=>Promise<void>
  allowedOrigin?: string
}): Promise<{ note: Note; clonedImages: number; failedImages: number }> {
  const { snapshot, ownerId, isOnline, allowedOrigin } = params

  // Strip untrusted internal image refs outside code fences so crafted share
  // payloads cannot probe or resolve the recipient's local/private images.
  const untrustedInternalImgRegex = privateImagePattern()
  const sanitizedContent = transformOutsideFences(snapshot.content, (line) =>
    line.replace(untrustedInternalImgRegex, () => FORK_UNTRUSTED_IMG_PLACEHOLDER),
  )

  let normalizedAllowedOrigin: string | null = null
  if (allowedOrigin !== undefined) {
    try {
      const parsedAllowed = new URL(allowedOrigin)
      normalizedAllowedOrigin =
        parsedAllowed.protocol === 'https:' ? parsedAllowed.origin : ''
    } catch {
      normalizedAllowedOrigin = ''
    }
  }

  // Only allow HTTPS shared-images URLs (never plain HTTP)
  const sharedImgRegex =
    /!\[[^\]]*\]\((https:\/\/[^)\s]+\/storage\/v1\/object\/public\/shared-images\/[^)\s]+)(?:\s+"[^"]*")?\)/g

  const uniqueUrls = new Set<string>()
  transformOutsideFences(sanitizedContent, (line) => {
    let match: RegExpExecArray | null
    sharedImgRegex.lastIndex = 0
    while ((match = sharedImgRegex.exec(line)) !== null) {
      const candidateUrl = match[1]
      if (normalizedAllowedOrigin !== null) {
        try {
          if (new URL(candidateUrl).origin !== normalizedAllowedOrigin) {
            continue
          }
        } catch {
          continue
        }
      }
      uniqueUrls.add(candidateUrl)
    }
    return line
  })

  const replacementMap = new Map<string, string>()
  let clonedImages = 0
  let failedImages = 0
  const now = new Date().toISOString()

  for (const url of uniqueUrls) {
    if (!isOnline) {
      failedImages += 1
      continue
    }

    try {
      const response = await fetch(url)
      if (!response.ok) {
        failedImages += 1
        continue
      }

      const headerMime = (response.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase()
      const blob = await response.blob()
      const blobMime = (blob.type || '').split(';')[0].trim().toLowerCase()

      if (headerMime === 'image/svg+xml' || blobMime === 'image/svg+xml') {
        failedImages += 1
        continue
      }

      const mimeType = headerMime || blobMime
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        failedImages += 1
        continue
      }

      if (blob.size <= 0 || blob.size > MAX_COMPRESSED_BYTES) {
        failedImages += 1
        continue
      }

      const newLocalId = generateId()
      await (params.stageImage ?? saveLocalImage)({
        id: newLocalId,
        blob,
        mimeType,
        fileName: fileNameFromUrl(url, mimeToDefaultExt(mimeType)),
        createdAt: now,
      })
      replacementMap.set(url, `local-img://${newLocalId}`)
      clonedImages += 1
    } catch {
      failedImages += 1
    }
  }

  let forkedContent = sanitizedContent
  if (replacementMap.size > 0) {
    forkedContent = transformOutsideFences(forkedContent, (line) => {
      let next = line
      for (const [fromUrl, toUrl] of replacementMap.entries()) {
        next = replaceMarkdownImageRef(next, fromUrl, toUrl)
      }
      return next
    })
  }

  const note: Note = {
    id: generateId(),
    title: snapshot.title,
    content: forkedContent,
    folder: '',
    tags: normalizeTags(snapshot.tags),
    isPinned: false,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    localRevision: 1,
    serverVersion: null,
    serverUpdatedAt: null,
    ownerId,
    isSeed: false,
    syncStatus: 'pending',
    lastSyncedAt: null,
  }

  return { note, clonedImages, failedImages }
}
