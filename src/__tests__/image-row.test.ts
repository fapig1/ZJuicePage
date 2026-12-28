import { pasteIntoRow, createMedia } from '../lib/tiptap/mediaViews'
import { expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { folioExtensions } from '../lib/tiptap/extensions'
import { insertImageRow, imageRow, changeRow, combine } from '../lib/tiptap/imageRowView'
import { markdownToTiptap, tiptapToMarkdown, fallbackReason } from '../lib/tiptap/markdownCodec'
import { renderMarkdown, extractMarkdownImageRefs } from '../lib/markdown'
import { percentages, resizePair, rowWeights, writeRow } from '../lib/imageRow'

const images = ['![a](local-img://one)', '![b](sb-img://two)', '![c](https://example.org/c.jpg)']
it.each(['auto', '40:60', '30:40:30'])(
  'round trips %s even without the source snapshot',
  (mode) => {
    const md = writeRow(mode, images.slice(0, mode === '30:40:30' ? 3 : 2))
    const doc = markdownToTiptap(md)
    expect(fallbackReason(doc)).toBeUndefined()
    expect(doc.content![0].type).toBe('imageRow')
    expect(tiptapToMarkdown({ content: doc.content })).toBe(md)
    expect(JSON.stringify(extractMarkdownImageRefs(md))).toContain('two')
  },
)
it('prunes slots and unwraps a single real image', () => {
  const doc = markdownToTiptap(writeRow('auto', images))
  const cells = doc.content![0].content!
  cells[2].attrs!.src = ''
  expect(tiptapToMarkdown(doc)).toBe(writeRow('auto', images.slice(0, 2)))
  cells[1].attrs!.src = ''
  expect(tiptapToMarkdown(doc)).toBe(images[0])
  cells[0].attrs!.src = ''
  expect(tiptapToMarkdown(doc)).toBe('')
  const single = '<!-- folio:row auto -->\n' + images[0] + '\n<!-- /folio:row -->'
  expect(tiptapToMarkdown(markdownToTiptap(single))).toBe(images[0])
})
it('retains caption, size and manual layout in public and private HTML', () => {
  const doc = markdownToTiptap(writeRow('40:60', images.slice(0, 2)))
  const cells = doc.content![0].content!
  Object.assign(cells[0].attrs!, { caption: 'Example', naturalWidth: 400, naturalHeight: 240 })
  cells[1].attrs!.caption = 'Quoted "caption"'
  const md = tiptapToMarkdown(doc)
  const html = renderMarkdown(md, { deferPrivateImages: true })
  expect(html).toContain('grid-template-columns:minmax(0,40fr)')
  expect(html.match(/data-private-image/g)).toHaveLength(2)
  expect(html).toContain('Example')
  expect(html).toContain('Quoted')
  expect(renderMarkdown(md.replace(/(local|sb)-img:/g, 'https:')).match(/<figure>/g)).toHaveLength(
    2,
  )
})
it('uses natural widths and constrains manual resizing', () => {
  expect(rowWeights('auto', [2, 0.5])).toEqual([2, 0.5])
  expect(rowWeights('auto', [2, 0])).toEqual([1, 1])
  expect(percentages([1, 99])).toEqual([20, 80])
  expect(resizePair([40, 60], 0, 8)).toEqual([50, 50])
  expect(resizePair([30, 40, 30], 1, 28)).toEqual([30, 50, 20])
})
it('merges, swaps, undoes, detaches and refuses a fourth image', () => {
  const e = new Editor({
    extensions: folioExtensions(),
    content: markdownToTiptap([...images, images[0]].join('\n\n')),
  })
  combine(e, 0)
  changeRow(e, 1, 'swap')
  expect(e.state.doc.nodeAt(1)?.attrs.alt).toBe('b')
  e.commands.undo()
  expect(e.state.doc.nodeAt(1)?.attrs.alt).toBe('a')
  combine(e, 2, 4)
  combine(e, 3, 5)
  expect(e.state.doc.firstChild?.childCount).toBe(3)
  changeRow(e, 1, 'remove')
  changeRow(e, 1, 'detach')
  expect(e.state.doc.firstChild?.type.name).toBe('figureImage')
  e.destroy()
})
it('previews pointer moves locally and records a single undoable resize', async () => {
  const e = new Editor({
    extensions: folioExtensions({
      imageRow,
      figureImage: () => {
        const dom = document.createElement('figure')
        const frame = document.createElement('button')
        frame.className = 'folio-frame'
        frame.style.aspectRatio = '1 / 1'
        dom.append(frame)
        return { dom }
      },
    }),
    content: markdownToTiptap(writeRow('auto', images.slice(0, 2))),
  })
  await Promise.resolve()
  const grid = e.view.dom.querySelector<HTMLElement>('.folio-row')!
  grid.style.columnGap = '12px'
  Object.defineProperty(grid, 'clientWidth', { value: 512 })
  const handle = e.view.dom.querySelector<HTMLElement>('.folio-divider')!
  handle.setPointerCapture = () => {}
  let writes = 0
  e.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) writes++
  })
  // jsdom does not dispatch native PointerEvents.
  const fire = (type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number) => {
    const event = new MouseEvent(type, { clientX }) as PointerEvent
    Object.defineProperty(event, 'target', { value: handle })
    handle[('on' + type) as 'onpointerdown']!.call(handle, event)
  }
  fire('pointerdown', 250)
  fire('pointermove', 220)
  fire('pointermove', 200)
  expect(writes).toBe(0)
  fire('pointerup', 200)
  expect(writes).toBe(1)
  expect(e.state.doc.firstChild?.attrs.mode).toBe('40:60')
  e.commands.undo()
  expect(e.state.doc.firstChild?.attrs.mode).toBe('auto')
  e.destroy()
})

it.each([
  ['40:60', '60:40', 1],
  ['30:50:20', '20:50:30', 2],
] as const)('moves manual widths with images and undoes both for %s', (mode, swapped, other) => {
  const e = new Editor({
    extensions: folioExtensions(),
    content: markdownToTiptap(writeRow(mode, images.slice(0, other + 1))),
  })
  const before = e.state.doc
  if (other === 1) changeRow(e, 1, 'swap')
  else combine(e, other + 1, 1)
  const row = e.state.doc.firstChild!
  expect(row.attrs.mode).toBe(swapped)
  expect(row.child(other).attrs.alt).toBe('a')
  expect(row.child(0).attrs.alt).toBe(before.firstChild!.child(other).attrs.alt)
  expect(tiptapToMarkdown(e.getJSON())).toContain('folio:row ' + swapped)
  e.commands.undo()
  expect(e.state.doc.eq(before)).toBe(true)
  e.destroy()
})

it('accepts center drops only on empty slots and pastes image items without files', () => {
  const host = document.createElement('div')
  const upload = vi.fn()
  const media = createMedia(host, () => ({
    supabase: null,
    isOnline: false,
    lightbox: vi.fn(),
    math: vi.fn(),
    upload,
  }))
  const picture = (src = '') => ({ type: 'figureImage', attrs: { src } })
  const e = new Editor({
    element: host,
    extensions: folioExtensions(media.views),
    content: {
      type: 'doc',
      content: [picture('/a.jpg'), { type: 'imageRow', content: [picture('/b.jpg'), picture()] }],
    },
  })
  try {
    const [source, occupied, slot] = host.querySelectorAll<HTMLButtonElement>('.folio-frame')
    const file = new File(['png'], 'capture.png', { type: 'image/png' })
    const paste = new Event('paste', { cancelable: true })
    Object.defineProperty(paste, 'clipboardData', {
      value: {
        files: [],
        items: [{ type: 'text/plain' }, { type: file.type, getAsFile: () => file }],
      },
    })
    slot.onpaste!.call(slot, paste as ClipboardEvent)
    expect(upload).toHaveBeenCalledWith(file, expect.any(Function))
    const drag = (type: string) =>
      new MouseEvent(type, { clientX: 50, cancelable: true }) as DragEvent
    source.ondragstart!.call(source, drag('dragstart'))
    for (const frame of [occupied, slot]) {
      frame.getBoundingClientRect = () => new DOMRect(0, 0, 100, 80)
      const over = drag('dragover')
      frame.ondragover!.call(frame, over)
      expect(over.defaultPrevented).toBe(frame === slot)
    }
    expect(slot.dataset.edge).toBe('fill')
    slot.ondragleave!.call(slot, drag('dragleave'))
    expect(slot.dataset.edge).toBeUndefined()
    slot.ondragover!.call(slot, drag('dragover'))
    source.ondragend!.call(source, drag('dragend'))
    expect(slot.dataset.edge).toBeUndefined()
    source.ondragstart!.call(source, drag('dragstart'))
    slot.ondragover!.call(slot, drag('dragover'))
    slot.ondrop!.call(slot, drag('drop'))
    expect(slot.dataset.edge).toBeUndefined()
    expect(e.state.doc.childCount).toBe(1)
    expect(e.state.doc.firstChild!.children.map((n) => n.attrs.src)).toEqual(['/b.jpg', '/a.jpg'])
  } finally {
    e.destroy()
    media.destroy()
  }
})


it.each(['frame', 'row', 'cell'])('routes paste through %s and advances focus', route => {
  const host = document.body.appendChild(document.createElement('div'))
  const picker = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
  const media = createMedia(host, () => ({
    supabase: null, isOnline: false, lightbox: vi.fn(), math: vi.fn(),
    upload: (file, done) => done({ src: '/' + file.name, alt: '', naturalWidth: 80, naturalHeight: 40 }),
  }))
  const e = new Editor({
    element: host, extensions: folioExtensions(media.views),
    editorProps: { handlePaste: pasteIntoRow },
  })
  try {
    insertImageRow(e)
    const [left, right] = host.querySelectorAll<HTMLButtonElement>('.folio-slot .folio-frame')
    expect(document.activeElement).toBe(left)
    right.click()
    expect(document.activeElement).toBe(right)
    expect(picker).not.toHaveBeenCalled()
    host.querySelector<HTMLButtonElement>('.folio-pick')!.click()
    expect(picker).toHaveBeenCalledTimes(1)
    left.click()
    const paste = (name: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true })
      const files = name ? [new File(['png'], name, { type: 'image/png' })] : []
      Object.defineProperty(event, 'clipboardData', { value: { files, getData: () => 'https://example.org' } })
      document.activeElement!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    paste('')
    expect(host.querySelectorAll('.folio-slot')).toHaveLength(2)
    if (route !== 'frame') {
      e.commands.setNodeSelection(route === 'row' ? 0 : 1)
      e.view.focus()
    }
    paste('left.png')
    expect(document.activeElement).toBe(right)
    paste('right.png')
    expect(document.activeElement).toBe(e.view.dom)
    expect(e.state.doc.firstChild!.children.map(n => n.attrs.src)).toEqual(['/left.png', '/right.png'])
    expect(host.querySelectorAll('.folio-figure')).toHaveLength(2)
  } finally {
    picker.mockRestore()
    e.destroy()
    media.destroy()
    host.remove()
  }
})
