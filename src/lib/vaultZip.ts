import { resolveNoteImageBlob, ALLOWED_IMAGE_MIMES, MAX_RAW_BYTES } from './images'
import { privateImagePattern } from './imageMarkdown'
import { folderPlan, fresh, mime, raster, type Settings, type Plan } from './folderImport'
import type { Note, LocalImageRecord } from '../types/note'
import { generateId } from './utils'
import { colors } from './libraryMeta'

const max = 250 * 1024 * 1024
const encode = (s: string) => new TextEncoder().encode(s)
const decode = (bytes: Uint8Array) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
async function sha(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
const clean = (s: string) =>
  s
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '') || '未命名'
type Asset = {
  ref: string
  assetPath: string
  mime: string
  width?: number
  height?: number
  sha256: string
}
type Entry = Pick<
  Note,
  'id' | 'title' | 'tags' | 'folder' | 'createdAt' | 'updatedAt' | 'isDeleted'
> & { pinned: boolean; path: string; sha256: string; imageRefs: string[] }
type Manifest = {
  version: 1
  exportedAt: string
  notes: Entry[]
  assets: Asset[]
  missingImages: string[]
  libraryMeta: Settings
}
function strings(a: unknown): a is string[] {
  return Array.isArray(a) && a.every((s) => typeof s === 'string')
}
function settings(m: Settings): Settings {
  const {
    folderColors,
    pinnedFolders,
    archivedFolders,
    archivedNoteIds,
    dictionaryFolders = [],
  } = m
  if (![pinnedFolders, archivedFolders, archivedNoteIds, dictionaryFolders].every(strings))
    throw Error('目录配置损坏')
  return {
    folderColors: Object.fromEntries(
      Object.entries(folderColors).filter(
        ([, v]) => typeof v === 'string' && Object.hasOwn(colors, v),
      ),
    ),
    pinnedFolders,
    archivedFolders,
    archivedNoteIds,
    dictionaryFolders,
  }
}
export async function vaultZip(
  notes: Note[],
  meta: Settings,
  client: Parameters<typeof resolveNoteImageBlob>[1],
  online: boolean,
  read = resolveNoteImageBlob,
) {
  const { zipSync } = await import('fflate')
  const manifest: Manifest = {
    version: 1,
    exportedAt: new Date().toISOString(),
    notes: [],
    assets: [],
    missingImages: [],
    libraryMeta: settings(meta),
  }
  const files: Record<string, Uint8Array> = Object.create(null)
  const used = new Set<string>(),
    seen = new Set<string>(),
    paths = new Map<string, string>()
  for (const n of notes) {
    const { id, title, folder, tags, isDeleted, isPinned: pinned, createdAt, updatedAt } = n
    const dir =
      'notes/' +
      (isDeleted ? '_回收站/' : '') +
      (folder || '未分组').split('/').map(clean).join('/') +
      '/'
    const base = dir + clean(title)
    let path = base + '.md',
      i = 0
    while (used.has(path.toLowerCase()))
      path = base + '-' + clean(id.slice(0, 8)) + (i++ ? '-' + i : '') + '.md'
    used.add(path.toLowerCase())
    const bytes = encode(n.content)
    files[path] = bytes
    const imageRefs = new Set<string>()
    for (const [, scheme, value] of n.content.matchAll(privateImagePattern())) {
      const ref = scheme + '://' + value
      imageRefs.add(ref)
      if (seen.has(ref)) continue
      seen.add(ref)
      try {
        const img = await read(
          { kind: scheme === 'sb-img' ? 'sb' : 'local', value },
          client,
          online,
        )
        if (!img) throw Error()
        const data = new Uint8Array(await img.blob.arrayBuffer()),
          sha256 = await sha(data)
        const assetPath = paths.get(sha256) ?? 'assets/' + sha256 + '.' + clean(img.ext)
        paths.set(sha256, assetPath)
        files[assetPath] = data
        manifest.assets.push({
          ref,
          assetPath,
          mime: img.mimeType,
          width: img.width,
          height: img.height,
          sha256,
        })
      } catch {
        manifest.missingImages.push(ref)
      }
    }
    manifest.notes.push({
      id,
      title,
      folder,
      tags,
      pinned,
      isDeleted,
      createdAt,
      updatedAt,
      path,
      sha256: await sha(bytes),
      imageRefs: [...imageRefs],
    })
  }
  files['manifest.json'] = encode(JSON.stringify(manifest, null, 2))
  checkLimits(
    Object.keys(files).length,
    Object.values(files).reduce((sum, b) => sum + b.length, 0),
  )
  return { manifest, bytes: zipSync(files, { level: 4 }) }
}
function checkLimits(count: number, size: number) {
  if (count > 5000 || size > max) throw Error('压缩包超过 5,000 个条目或 250 MiB 解压上限')
}
const crcTable = Uint32Array.from({ length: 256 }, (_, v) => {
  for (let k = 0; k < 8; k++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0)
  return v
})
function crc(data: Uint8Array) {
  let v = -1
  for (let i = 0; i < data.length; i++) v = (v >>> 8) ^ crcTable[(v ^ data[i]) & 255]
  return ~v >>> 0
}
// Inspect both directory and local headers before allocating any output.
// A fixed output buffer with one sentinel byte bounds dishonest size fields.
export async function unpack(data: Uint8Array) {
  const bad = () => Error('ZIP 已损坏或格式不支持')
  const view = new DataView(data.buffer, data.byteOffset, data.length)
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true)
  let end = data.length - 22
  while (end >= 0 && end >= data.length - 65557 && u32(end) !== 0x06054b50) end--
  if (
    end < 0 ||
    u32(end) !== 0x06054b50 ||
    end + 22 + u16(end + 20) !== data.length ||
    u32(end + 4) !== 0
  )
    throw bad()
  const count = u16(end + 10),
    start = u32(end + 16)
  checkLimits(count, 0)
  if (start + u32(end + 12) !== end || count !== u16(end + 8)) throw bad()
  const entries = [],
    names = new Set<string>()
  let p = start,
    total = 0
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || u32(p) !== 0x02014b50) throw bad()
    const size = u32(p + 24),
      packed = u32(p + 20),
      method = u16(p + 10),
      pos = u32(p + 42),
      nameLen = u16(p + 28)
    checkLimits(i + 1, (total += size))
    const name = decode(data.subarray(p + 46, p + 46 + nameLen))
    if (!name || /^[\\/]|^[a-z]:|\0|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(name))
      throw Error('拒绝不安全的 ZIP 路径')
    if (method === 0 && packed !== size) throw bad()
    if (
      names.has(name) ||
      pos + 30 > start ||
      u32(pos) !== 0x04034b50 ||
      u16(pos + 8) !== method ||
      u16(p + 8) & 1 ||
      ![0, 8].includes(method)
    )
      throw bad()
    names.add(name)
    const offset = pos + 30 + u16(pos + 26) + u16(pos + 28)
    if (
      offset + packed > start ||
      decode(data.subarray(pos + 30, pos + 30 + u16(pos + 26))) !== name
    )
      throw bad()
    entries.push({
      name,
      size,
      method,
      checksum: u32(p + 16),
      input: data.subarray(offset, offset + packed),
    })
    p += 46 + nameLen + u16(p + 30) + u16(p + 32)
  }
  if (p !== end) throw bad()
  const { inflateSync } = await import('fflate')
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  for (const { name, size, method, checksum, input } of entries) {
    try {
      const bytes =
        method === 0 ? input.slice() : inflateSync(input, { out: new Uint8Array(size + 1) })
      if (bytes.length !== size || crc(bytes) !== checksum) throw bad()
      files.set(name, bytes)
    } catch {
      throw bad()
    }
  }
  return files
}
export async function previewZip(data: Uint8Array, owner: string | null): Promise<Plan> {
  const files = await unpack(data)
  const json = files.get('manifest.json')
  if (!json)
    return folderPlan(
      new Map(
        [...files]
          .filter(([p]) => raster.test(p) || /\.(md|markdown)$/i.test(p))
          .map(([p, b]) => [p, new File([b], p, { type: mime(p) })]),
      ),
      owner,
    )
  let m: Manifest
  try {
    m = JSON.parse(decode(json))
  } catch {
    throw Error('manifest.json 清单损坏')
  }
  if (
    m?.version !== 1 ||
    !Array.isArray(m.notes) ||
    !Array.isArray(m.assets) ||
    !strings(m.missingImages) ||
    !m.libraryMeta
  )
    throw Error('备份清单无效')
  if (m.notes.length > 5000) throw Error('笔记条目超过 5,000 上限')
  const meta = settings(m.libraryMeta)
  const plan: Plan = {
    notes: [],
    images: [],
    warnings: m.missingImages.map((s) => '缺少图片 · ' + s),
    meta,
  }
  const verified = new Map<string, string>()
  const images = new Map<string, LocalImageRecord>(),
    refs = new Map<string, string>(),
    ids = new Map<string, string>()
  for (const a of m.assets) {
    const bytes = files.get(a.assetPath)
    if (
      !bytes ||
      !ALLOWED_IMAGE_MIMES.has(a.mime) ||
      bytes.length > MAX_RAW_BYTES ||
      typeof a.ref !== 'string'
    ) {
      plan.warnings.push('图片无效 · ' + a.ref)
      continue
    }
    const digest = verified.get(a.assetPath) ?? (await sha(bytes))
    verified.set(a.assetPath, digest)
    if (digest !== a.sha256) throw Error('图片 SHA-256 校验失败 · ' + a.assetPath)
    let image = images.get(digest)
    if (!image) {
      image = {
        id: generateId(),
        blob: new Blob([bytes], { type: a.mime }),
        mimeType: a.mime,
        width: Number(a.width) || undefined,
        height: Number(a.height) || undefined,
        fileName: a.assetPath,
        createdAt: new Date().toISOString(),
      }
      images.set(digest, image)
      plan.images.push(image)
    }
    refs.set(a.ref, 'local-img://' + image.id)
  }
  const paths = new Set<string>()
  for (const n of m.notes) {
    const bytes = files.get(n.path)
    if (
      !bytes ||
      paths.has(n.path) ||
      ids.has(n.id) ||
      !strings([n.id, n.title, n.folder, n.createdAt, n.updatedAt]) ||
      !strings(n.tags) ||
      !Number.isFinite(Date.parse(n.updatedAt)) ||
      !Number.isFinite(Date.parse(n.createdAt))
    )
      throw Error('笔记清单损坏')
    paths.add(n.path)
    if ((await sha(bytes)) !== n.sha256) throw Error('笔记 SHA-256 校验失败 · ' + n.path)
    const content = decode(bytes).replace(privateImagePattern(), (token, scheme, key) => {
      const ref = scheme + '://' + key
      const local = refs.get(ref)
      if (!local) {
        if (!m.missingImages.includes(ref)) plan.warnings.push('缺少图片 · ' + ref)
        return token
      }
      return token.replace('](' + ref, '](' + local)
    })
    const note = {
      ...fresh(owner),
      content,
      title: n.title,
      folder: n.folder,
      tags: n.tags,
      isDeleted: !!n.isDeleted,
      isPinned: !!n.pinned,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    }
    ids.set(n.id, note.id)
    plan.notes.push(note)
  }
  meta.archivedNoteIds = meta.archivedNoteIds.flatMap((id) => ids.get(id) ?? [])
  return plan
}
