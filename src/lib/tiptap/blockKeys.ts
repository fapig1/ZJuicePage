import { Extension, type Command, type JSONContent } from '@tiptap/core'
import { Plugin, Selection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
export const trimHeading: Command = ({ tr }) => {
  const { $from } = tr.selection
  const block = $from.parent
  if (block.type.name !== 'heading') return true
  const value = block.textBetween(0, block.content.size, '', '\ufffc')
  const start = $from.start()
  const end = value.trimEnd().length
  if (end < value.length) tr.delete(start + end, $from.end())
  const leading = value.length - value.trimStart().length
  if (leading && end) tr.delete(start, start + leading)
  return true
}
function renew(node: JSONContent, ids = new Map<string, string>()) {
  if (node.attrs && ['glossBadge', 'anchorBadge', 'badgeAnchor'].includes(node.type ?? '')) {
    const old = node.attrs.id
    if (!old || !ids.has(old)) ids.set(old, crypto.randomUUID())
    node.attrs = { ...node.attrs, id: ids.get(old) }
  }
  for (const child of [...(node.content ?? []), ...(node.marks ?? [])]) renew(child, ids)
  return node
}
export const BlockKeys = Extension.create({
  name: 'blockKeys',
  priority: 1200,
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        props: {
          handleKeyDown(view, e) {
            if (e.isComposing || view.composing || !editor.isEditable || !view.hasFocus())
              return false
            const mod = e.ctrlKey || e.metaKey
            const digit = e.code.match(/^Digit([0-3])$/)?.[1] ?? e.key
            if (mod && !e.shiftKey && /^[0-3]$/.test(digit)) {
              const chain = editor.chain().command(({ tr }) => {
                closeHistory(tr)
                return true
              })
              if (digit === '0') chain.setParagraph().run()
              else chain.setHeading({ level: Number(digit) as 1 | 2 | 3 }).command(trimHeading).run()
              return true
            }
            const clone = mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'd'
            const up = e.key === 'ArrowUp'
            if (!clone && (mod || !e.altKey || e.shiftKey || (!up && e.key !== 'ArrowDown')))
              return false
            const { selection: sel, tr, schema } = view.state
            const p = sel.$from
            let depth = p.depth
            while (depth > 1 && !['listItem', 'taskItem'].includes(p.node(depth).type.name)) depth--
            const pos = depth ? p.before(depth) : p.pos
            const node = depth ? p.node(depth) : p.nodeAfter
            if (!node || sel.to > pos + node.nodeSize) return true
            const end = pos + node.nodeSize
            let delta = node.nodeSize
            closeHistory(tr)
            if (clone) tr.insert(end, schema.nodeFromJSON(renew(node.toJSON())))
            else {
              const peer = up ? tr.doc.resolve(pos).nodeBefore : tr.doc.resolve(end).nodeAfter
              if (!peer) return true
              delta = up ? -peer.nodeSize : peer.nodeSize
              if (up) tr.replaceWith(pos + delta, end, [node, peer])
              else tr.replaceWith(pos, end + delta, [peer, node])
            }
            const json = sel.toJSON()
            for (const k of ['anchor', 'head']) if (typeof json[k] === 'number') json[k] += delta
            tr.setSelection(Selection.fromJSON(tr.doc, json))
            view.dispatch(tr.scrollIntoView())
            return true
          },
        },
      }),
    ]
  },
})
