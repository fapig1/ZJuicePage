// @vitest-environment node
vi.mock('../lib/markdown', () => ({}))
import { expect, it, vi } from 'vitest'
import { zipSync, unzipSync, strToU8 } from 'fflate'
import { vaultZip, previewZip, unpack } from '../lib/vaultZip'
import { fresh } from '../lib/folderImport'

const meta = {
  folderColors: {},
  dictionaryFolders: ['课程'],
  archivedFolders: [],
  pinnedFolders: ['课程'],
  archivedNoteIds: ['one'],
  token: 'secret',
}
const note = {
  ...fresh('private-owner'),
  folder: '课程/系统',
  id: 'one',
  title: '进程:?*',
  tags: ['概念'],
  isPinned: true,
  content:
    '<mark data-body="答案">问题</mark> [[引用]] ![a](local-img://a) ![b](sb-img://cloud/b) ![c](local-img://lost)',
}
async function make() {
  return vaultZip(
    [note, { ...note, id: 'two' }, { ...note, id: 'three', isDeleted: true }],
    meta,
    null,
    true,
    async (ref) =>
      ref.value === 'lost'
        ? null
        : { blob: new Blob(['same']), mimeType: 'image/png', width: 300, height: 200, ext: 'png' },
  )
}
it('round trips private text, hierarchy, archive, tags and deduplicated assets with fresh IDs', async () => {
  const { manifest, bytes } = await make()
  expect(JSON.stringify(manifest)).not.toMatch(
    /private-owner|secret|token|serverVersion|pendingHardDeletes/,
  )
  expect(manifest.missingImages).toEqual(['local-img://lost'])
  expect(Object.keys(unzipSync(bytes)).filter((p) => p.startsWith('assets/'))).toHaveLength(1)
  expect(manifest.notes[1].path).toBe('notes/课程/系统/进程___-two.md')
  const p = await previewZip(bytes, null)
  expect(p.images).toHaveLength(1)
  expect(p.images[0]).toMatchObject({ width: 300, height: 200 })
  expect(p.notes[0].id).not.toBe('one')
  expect(p.notes[0]).toMatchObject({
    content: note.content
      .replace('local-img://a', 'local-img://' + p.images[0].id)
      .replace('sb-img://cloud/b', 'local-img://' + p.images[0].id),
    tags: note.tags,
    folder: note.folder,
    isPinned: true,
  })
  expect(p.notes[2].isDeleted).toBe(true)
  expect(p.meta?.dictionaryFolders).toEqual(['课程'])
  expect(p.meta?.archivedNoteIds).toEqual([p.notes[0].id])
})
it.each(['../evil.md', '/etc/passwd', 'C:/a', '\\x', 'a\\..\\b', 'x\0y'])(
  'rejects %s',
  async (path) => {
    await expect(unpack(zipSync({ [path]: strToU8('x') }))).rejects.toThrow('路径')
  },
)
it('rejects excessive declared size before inflation', async () => {
  const b = zipSync({ x: strToU8('abc') })
  const v = new DataView(b.buffer)
  v.setUint32(v.getUint32(b.length - 6, true) + 24, 250 * 1024 * 1024 + 1, true)
  await expect(unpack(b)).rejects.toThrow('上限')
})
it('rejects a false low size', async () => {
  const b = zipSync({ x: strToU8('abc'.repeat(1000)) })
  const v = new DataView(b.buffer)
  v.setUint32(v.getUint32(b.length - 6, true) + 24, 2, true)
  await expect(unpack(b)).rejects.toThrow('损坏')
})
it('rejects excessive entries', async () => {
  const b = zipSync({})
  new DataView(b.buffer).setUint16(10, 5001, true)
  await expect(unpack(b)).rejects.toThrow('上限')
})
it('rejects invalid ZIP and JSON', async () => {
  await expect(previewZip(new Uint8Array(8), null)).rejects.toThrow('损坏')
  await expect(previewZip(zipSync({ 'manifest.json': strToU8('{') }), null)).rejects.toThrow('清单')
})
it('detects modified notes even if the ZIP CRC is valid', async () => {
  const { bytes, manifest } = await make(),
    files = unzipSync(bytes)
  files[manifest.notes[0].path] = strToU8('changed')
  await expect(previewZip(zipSync(files), null)).rejects.toThrow('SHA-256')
})
it('accepts ordinary Markdown archives', async () => {
  const p = await previewZip(zipSync({ '目录/书.md': strToU8('# hi') }), null)
  expect(p.notes[0]).toMatchObject({ folder: '目录', title: '书', content: '# hi' })
})
