import { parser } from '@lezer/markdown'
import { getLocalImage, saveLocalImage } from './db'
import { generateId } from './utils'

// Keep the original bytes. Neither a MIME label nor a valid Base64 envelope proves
// this is an image, so require both a matching signature and browser decoding.
async function storeRaster(uri: string) {
  const match = /^data:image\/(png|jpg|jpeg|webp|gif);base64,([a-z0-9+/]+={0,2})$/i.exec(uri)
  if (!match) throw Error('format')
  const format = match[1].toLowerCase().replace(/^jpg$/, 'jpeg')
  const raw = atob(match[2])
  if (btoa(raw) !== match[2]) throw Error('base64')
  const valid = {
    png: raw.startsWith('\x89PNG\r\n\x1a\n'),
    jpeg: raw.startsWith('\xff\xd8\xff'),
    gif: /^GIF8[79]a/.test(raw),
    webp: raw.startsWith('RIFF') && raw.slice(8, 12) === 'WEBP',
  }
  if (!valid[format as keyof typeof valid]) throw Error('signature')
  const mimeType = 'image/' + format
  const blob = new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], { type: mimeType })
  const bitmap = await createImageBitmap(blob)
  const { width, height } = bitmap
  bitmap.close()
  const id = generateId()
  await saveLocalImage({
    id,
    blob,
    width,
    height,
    mimeType,
    fileName: id + '.' + format,
    createdAt: new Date().toISOString(),
  })
  return 'local-img://' + id
}

export async function restoreMarkdownImages(source: string) {
  if (!/data:image\/|local-img:\/\/|\]\[img-\d+\]/i.test(source))
    return { source, missing: 0, restored: 0 }
  const lines = source.split(/(?<=\n)/)
  const defs = new Map<string, { index: number; uri: string; title: string }>()
  const duplicates = new Set<string>()
  // Export definitions are a contiguous suffix. Do not interpret examples in fences.
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trimEnd()
    if (!line) continue
    const def = /^\[(img-\d+)\]:[ \t]+(data:\S+)([ \t]+"(?:[^"\\]|\\.)*")?$/i.exec(line)
    if (!def) break
    if (defs.has(def[1])) duplicates.add(def[1])
    defs.set(def[1], { index: i, uri: def[2], title: def[3] || '' })
  }
  const body = lines
    .slice(0, Math.min(lines.length, ...Array.from(defs.values(), (d) => d.index)))
    .join('')
  const images: { from: number; to: number }[] = []
  parser.parse(body).iterate({
    enter(n) {
      if (n.name === 'Image') {
        images.push({ from: n.from, to: n.to })
        return false
      }
    },
  })
  const saved = new Map<string, string>()
  const used = new Set<string>()
  let result = '',
    last = 0,
    missing = 0
  for (const { from, to } of images) {
    const raw = body.slice(from, to)
    const ref = /\]\[(img-\d+)\]$/i.exec(raw)
    const direct = /\]\((data:[^\s)]+|local-img:\/\/[^\s)]+)/i.exec(raw)
    if (!ref && !direct) continue
    const def = ref ? defs.get(ref[1]) : undefined
    const uri = def?.uri || direct?.[1]
    try {
      if (!uri || (ref && duplicates.has(ref[1]))) throw Error('missing')
      if (uri.startsWith('local-img://')) {
        if (!(await getLocalImage(uri.slice(12)))) missing++
        continue
      }
      const local = saved.get(uri) ?? (await storeRaster(uri))
      saved.set(uri, local)
      result += body.slice(last, from)
      if (ref && def) {
        result += raw.slice(0, ref.index) + '](' + local + def.title + ')'
        used.add(ref[1])
      } else result += raw.replace(uri, local)
      last = to
    } catch {
      missing++
    }
  }
  result += body.slice(last)
  for (const key of used) {
    if (!result.toLowerCase().includes('[' + key.toLowerCase() + ']'))
      lines[defs.get(key)!.index] = ''
  }
  return { source: result + lines.join('').slice(body.length), missing, restored: saved.size }
}
