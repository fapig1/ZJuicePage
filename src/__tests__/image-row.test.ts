import { expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { folioExtensions } from '../lib/tiptap/extensions'
import { imageRow, changeRow, combine } from '../lib/tiptap/imageRowView'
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
