import { privateImagePattern } from './imageMarkdown'
import { getDb } from './db'
import { validateAndCompressImage } from './images'
import { generateId } from './utils'
import type { LocalImageRecord, Note } from '../types/note'
import type { LibraryMeta } from './libraryMeta'

export type Settings = Pick<
  LibraryMeta,
  'folderColors' | 'pinnedFolders' | 'archivedFolders' | 'archivedNoteIds' | 'dictionaryFolders'
>
export interface Plan {
  notes: Note[]
  images: LocalImageRecord[]
  warnings: string[]
  meta?: Settings
}
export function fresh(ownerId: string | null): Note {
  const now = new Date().toISOString()
  return {
    ownerId,
    id: generateId(),
    title: '',
    content: '',
    tags: [],
    folder: '',
    createdAt: now,
    updatedAt: now,
    localRevision: 1,
    isPinned: false,
    isDeleted: false,
    isSeed: false,
    syncStatus: 'pending',
    lastSyncedAt: null,
    serverVersion: null,
    serverUpdatedAt: null,
  }
}
export async function commitPlan(plan: Plan, signal?: AbortSignal) {
  const db = await getDb()
  signal?.throwIfAborted()
  const tx = db.transaction(['notes', 'local_images'], 'readwrite')
  const abort = () => {
    try {
      tx.abort()
    } catch {
      /* already complete */
    }
  }
  signal?.addEventListener('abort', abort)
  try {
    await Promise.all([
      tx.done,
      ...plan.notes.map((n) => tx.objectStore('notes').add(n)),
      ...plan.images.map((i) => tx.objectStore('local_images').add(i)),
    ])
    return { noteIds: plan.notes.map((n) => n.id), imageIds: plan.images.map((i) => i.id) }
  } catch (e) {
    abort()
    throw e
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}
export type Batch = Awaited<ReturnType<typeof commitPlan>>
export async function undoPlan(batch: Batch) {
  const db = await getDb()
  const tx = db.transaction(['notes', 'local_images', 'pending_hard_deletes'], 'readwrite')
  void tx.done.catch(() => {})
  try {
    for (const id of batch.noteIds) {
      const n = await tx.objectStore('notes').get(id)
      if (n?.ownerId)
        await tx.objectStore('pending_hard_deletes').put({
          id,
          ownerId: n.ownerId,
          expectedServerVersion: n.serverVersion,
          deletedAt: new Date().toISOString(),
          candidateImagePaths: Array.from(n.content.matchAll(privateImagePattern()))
            .filter((m) => m[1] === 'sb-img')
            .map((m) => m[2]),
        })
      await tx.objectStore('notes').delete(id)
    }
    for (const id of batch.imageIds) await tx.objectStore('local_images').delete(id)
    await tx.done
  } catch (e) {
    try {
      tx.abort()
    } catch {
      /* transaction already aborted */
    }
    throw e
  }
}
export const raster = /\.(png|jpe?g|webp|gif|avif)$/i
export function mime(path: string) {
  return 'image/' + path.split('.').pop()!.toLowerCase().replace(/^jpg$/, 'jpeg')
}
function resolve(dir: string[], raw: string) {
  const parts = [...dir]
  for (const part of raw.split('/')) {
    if (part === '..') {
      if (!parts.length) return ''
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}
export async function folderPlan(
  files: Map<string, File>,
  owner: string | null,
  prefix = '',
  signal?: AbortSignal,
): Promise<Plan> {
  const plan: Plan = { notes: [], images: [], warnings: [] }
  const names = new Map<string, string[]>(),
    saved = new Map<string, string>()
  for (const path of files.keys())
    if (raster.test(path)) {
      const name = path.split('/').pop()!
      names.set(name, [...(names.get(name) ?? []), path])
    }
  for (const [path, file] of files) {
    signal?.throwIfAborted()
    if (!/\.(md|markdown)$/i.test(path)) continue
    const dir = path.split('/'),
      title = dir.pop()!.replace(/\.(md|markdown)$/i, '')
    const source = await file.text()
    const yaml =
      source.startsWith('---') && source.match(/^---[ \t]*\r?\n[\s\S]*?^(?:---|\.\.\.)[ \t]*\r?$/m)
    const headerEnd = yaml && yaml.index === 0 ? yaml[0].length : 0
    let content = '',
      at = 0
    const tokens =
      /^(?:\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^(?:\x60{3,}|~{3,})[ \t]*\r?$|\x60[^\x60\n]*\x60|!\[\[([^\]|\n]+)(?:\|(\d+))?\]\]|!\[((?:\\.|[^\]\\\n])*)\]\((<[^>\n]+>|[^\n)]+?)(\s+"[^"\n]*")?\)/gm
    for (const m of source.matchAll(tokens)) {
      const [, wiki, width, alt, url, suffix] = m
      if (m.index! < headerEnd || (!wiki && !url)) continue
      let raw = (wiki || url).replace(/^<|>$/g, '')
      try {
        raw = decodeURIComponent(raw)
      } catch {
        /* preserve literal percent */
      }
      if (/^(?:https?:|data:|\/\/)/i.test(raw)) continue
      if (wiki && !raster.test(raw) && !raw.endsWith('.svg')) continue
      let key = resolve(dir, raw)
      const hits = names.get(raw) ?? []
      if (key && !files.has(key) && hits.length === 1) key = hits[0]
      const image = files.get(key)
      if (!image || !raster.test(key)) {
        plan.warnings.push(
          path +
            ' · ' +
            (hits.length > 1 ? '同名图片有歧义' : /\.svg$/i.test(raw) ? '不支持 SVG' : '缺少图片') +
            ' · ' +
            raw,
        )
        continue
      }
      if (!saved.has(key)) {
        try {
          if (/<svg[\s>]/i.test(await image.slice(0, 512).text())) throw Error('不支持 SVG')
          const data = await validateAndCompressImage(
            image.type ? image : new File([image], key, { type: mime(key) }),
          )
          const id = generateId()
          plan.images.push({ ...data, id, fileName: key, createdAt: new Date().toISOString() })
          saved.set(key, id)
        } catch (e) {
          plan.warnings.push(key + ' · ' + String(e))
          continue
        }
      }
      content +=
        source.slice(at, m.index) +
        '![' +
        (wiki ? raw.split('/').pop() + (width ? '|' + width : '') : alt) +
        '](local-img://' +
        saved.get(key) +
        (suffix ?? '') +
        ')'
      at = m.index! + m[0].length
    }
    plan.notes.push({
      ...fresh(owner),
      folder: [prefix.trim().replace(/^\/+|\/+$/g, ''), ...dir].filter(Boolean).join('/'),
      title,
      content: content + source.slice(at),
    })
  }
  return plan
}
