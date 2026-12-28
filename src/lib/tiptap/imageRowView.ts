import type { NodeViewRenderer, Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { columns, percentages, resizePair, rowWeights } from '../imageRow'

export function rowAt(doc: PMNode, pos: number) {
  const at = doc.resolve(pos)
  if (at.parent.type.name === 'imageRow')
    return { row: at.parent, start: at.before(), index: at.index() }
}

export function focusSlot(editor: Editor, start: number) {
  const row = editor.view.nodeDOM(start)
  const slot = row instanceof HTMLElement && row.querySelector<HTMLElement>('.folio-slot .folio-frame')
  if (slot) slot.focus()
  else editor.view.focus()
}

export function insertImageRow(editor: Editor) {
  const before = editor.state.doc
  if (!editor.commands.insertContent({
    type: 'imageRow', content: [{ type: 'figureImage' }, { type: 'figureImage' }],
  })) return
  // Inserting a block may split or replace the current paragraph.
  const { doc } = editor.state
  const from = before.content.findDiffStart(doc.content)
  const end = before.content.findDiffEnd(doc.content)
  if (from === null || !end) return
  doc.nodesBetween(from, end.b, (node, pos) => {
    if (node.type.name === 'imageRow') {
      focusSlot(editor, pos)
      return false
    }
  })
}

export function changeRow(
  editor: Editor,
  pos: number,
  action: 'swap' | 'remove' | 'detach',
  target?: number,
) {
  const { doc, tr } = editor.state
  const group = rowAt(doc, pos)
  if (!group || !editor.isEditable) return
  const { row, start, index } = group
  const cells = [...row.children]
  const cell = cells[index]
  let mode = 'auto'
  if (action === 'swap') {
    const other = target ?? (index + 1) % row.childCount
    cells[index] = cells[other]
    cells[other] = cell
    if (row.attrs.mode !== 'auto') {
      const weights = row.attrs.mode.split(':')
      const weight = weights[index]
      weights[index] = weights[other]
      weights[other] = weight
      mode = weights.join(':')
    }
  } else cells.splice(index, 1)
  const result =
    cells.length === 1
      ? cells.filter((n) => n.attrs.src)
      : [row.type.create({ mode }, cells)]
  if (action === 'detach' && cell.attrs.src) result.push(cell)
  editor.view.dispatch(closeHistory(tr).replaceWith(start, start + row.nodeSize, result))
  editor.view.focus()
}

export function combine(editor: Editor, pos: number, source?: number, left = false) {
  const { doc, tr, schema } = editor.state
  const at = rowAt(doc, pos)
  const start = at?.start ?? pos
  const target = doc.nodeAt(start)
  if (!editor.isEditable || !target || source === pos) return
  if (source !== undefined && rowAt(doc, source)) {
    if (at && rowAt(doc, source)?.start === start) changeRow(editor, source, 'swap', at.index)
    return
  }
  const fill = at && !at.row.child(at.index).attrs.src
  if (at && !fill && at.row.childCount >= 3) return
  if (
    source === undefined &&
    doc.nodeAt(pos + 1)?.type.name === 'figureImage' &&
    doc.resolve(pos).parent === doc.resolve(pos + 1).parent
  )
    source = pos + 1
  const cell = source === undefined ? schema.nodes.figureImage.create() : doc.nodeAt(source)
  if (cell?.type.name !== 'figureImage') return
  const cells = at ? [...at.row.children] : [target]
  if (fill) cells[at.index] = cell
  else cells.splice((at?.index ?? 0) + (left ? 0 : 1), 0, cell)
  if (source !== undefined) tr.delete(source, source + 1)
  const mapped = tr.mapping.map(start)
  editor.view.dispatch(
    closeHistory(tr).replaceWith(
      mapped,
      mapped + target.nodeSize,
      schema.nodes.imageRow.create(fill ? at.row.attrs : null, cells),
    ),
  )
  if (source === undefined || fill) focusSlot(editor, mapped)
}

export function icon(title: string, path: string, run: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'btn btn-micro'
  button.title = title
  button.setAttribute('aria-label', title)
  button.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="' +
    path +
    '"/></svg>'
  button.onclick = run
  return button
}

export const imageRow: NodeViewRenderer = ({ node, editor, getPos, view }) => {
  const dom = document.createElement('div')
  dom.className = 'folio-row-wrap'
  const grid = document.createElement('div')
  grid.className = 'folio-row'
  dom.append(grid)
  let current = node,
    weights: number[] = [],
    frame = 0,
    dragging = false
  const handles: HTMLElement[] = []
  function paint(values: number[]) {
    grid.style.gridTemplateColumns = columns(values)
    const sum = values.reduce((a, b) => a + b, 0)
    handles.forEach((handle, i) => {
      const fraction = values.slice(0, i + 1).reduce((a, b) => a + b, 0) / sum
      handle.style.left =
        'calc(' +
        fraction * 100 +
        '% + var(--row-gap) * ' +
        (i + 0.5 - fraction * (values.length - 1)) +
        ')'
    })
  }
  function layout() {
    if (dragging) return
    const aspects = Array.from(grid.querySelectorAll<HTMLElement>('.folio-frame'), (el) => {
      const [w, h] = el.style.aspectRatio.split('/').map(Number)
      return w / h
    })
    if (aspects.length !== current.childCount) return
    weights = rowWeights(current.attrs.mode, aspects)
    paint(weights)
  }
  function commit(mode: string) {
    const pos = getPos()
    if (
      editor.isEditable &&
      pos !== undefined &&
      view.state.doc.nodeAt(pos) === current &&
      mode !== current.attrs.mode
    )
      view.dispatch(closeHistory(view.state.tr).setNodeMarkup(pos, undefined, { mode }))
    view.focus()
  }
  for (let i = 0; i < node.childCount - 1; i++) {
    const handle = document.createElement('div')
    handles.push(handle)
    handle.contentEditable = 'false'
    handle.className = 'folio-divider'
    handle.title = '拖动调整比例，双击恢复等高'
    const swap = icon('互换位置', 'M3 7h17l-4-4M21 17H4l4 4', () => {
      const pos = getPos()
      if (pos !== undefined) changeRow(editor, pos + 1 + i, 'swap', i + 1)
    })
    handle.append(swap)
    dom.append(handle)
    handle.ondblclick = (e) => {
      if (e.target === handle) commit('auto')
    }
    handle.onpointerdown = (e) => {
      if (!editor.isEditable || e.target !== handle || e.button !== 0 || dragging) return
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      dragging = true
      const initial = percentages(weights)
      const width =
        grid.clientWidth - parseFloat(getComputedStyle(grid).columnGap) * (weights.length - 1)
      let next: number[] | undefined
      handle.onpointermove = (move) => {
        if (Math.abs(move.clientX - e.clientX) < 2 && !next) return
        next = resizePair(initial, i, (100 * (move.clientX - e.clientX)) / width)
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          paint(next!)
          handle.dataset.ratio = next!.join(' : ')
        })
      }
      handle.onpointerup =
        handle.onpointercancel =
        handle.onlostpointercapture =
          (end) => {
            handle.onpointerup =
              handle.onpointercancel =
              handle.onlostpointercapture =
              handle.onpointermove =
                null
            cancelAnimationFrame(frame)
            dragging = false
            delete handle.dataset.ratio
            if (next && end.type === 'pointerup') commit(next.join(':'))
            layout()
          }
    }
  }
  const observer = new MutationObserver((records) => {
    if (records.some((r) => r.target !== grid || r.type === 'childList')) layout()
  })
  observer.observe(grid, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style'],
  })
  queueMicrotask(layout)
  return {
    dom,
    contentDOM: grid,
    stopEvent: (e) => !grid.contains(e.target as Node),
    ignoreMutation: (m) =>
      (m.target === grid && m.type === 'attributes') || !grid.contains(m.target),
    update(next) {
      if (next.type !== node.type || next.childCount !== node.childCount) return false
      current = next
      layout()
      return true
    },
    destroy() {
      observer.disconnect()
      cancelAnimationFrame(frame)
    },
  }
}
