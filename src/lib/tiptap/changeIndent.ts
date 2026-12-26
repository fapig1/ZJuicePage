import { createChainableState, type Editor } from '@tiptap/core'
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list'
import { TextSelection, type Transaction } from '@tiptap/pm/state'

// Markdown infers the wrapper from the checkboxes after a mixed list splits.
function normalizeLists(tr: Transaction) {
  const { bulletList, taskList } = tr.doc.type.schema.nodes
  const unordered = [bulletList, taskList]
  const joins: number[] = []
  const start = tr.before.content.findDiffStart(tr.doc.content)
  const end = tr.before.content.findDiffEnd(tr.doc.content)
  if (start == null || !end) return
  tr.doc.nodesBetween(
    Math.max(0, start - 1),
    Math.min(tr.doc.content.size, Math.max(start, end.b) + 1),
    (node, pos, parent, index) => {
      if (!unordered.includes(node.type)) return
      // A checkbox list and a plain list sharing a marker parse as one list.
      if (index && parent && unordered.includes(parent.child(index - 1).type)) joins.push(pos)
      const type = node.children.every((item) => item.type.name === 'taskItem')
        ? taskList
        : bulletList
      if (type !== node.type) tr.setNodeMarkup(pos, type)
    },
  )
  for (const pos of joins.reverse()) {
    const { nodeBefore, nodeAfter } = tr.doc.resolve(pos)
    if (nodeBefore?.type === taskList && nodeAfter?.type === bulletList)
      tr.setNodeMarkup(pos - nodeBefore.nodeSize, bulletList)
    tr.join(pos)
  }
}
export function changeIndent(editor: Editor, backwards: boolean, apply = false) {
  if (!editor.isEditable) return false
  const { state, schema, view } = editor
  const { selection, doc } = state
  if (!(selection instanceof TextSelection)) return false
  const { $from, $to, anchor, head } = selection
  const { paragraph, listItem, taskItem, bulletList, orderedList, taskList } = schema.nodes
  if ($from.parent.type !== paragraph || $to.parent.type !== paragraph) return false
  for (let depth = $from.depth - 1; depth > 0; depth--) {
    const type = $from.node(depth).type
    if (type.name === 'table') return false
    if (type === listItem || type === taskItem) {
      const command = (backwards ? liftListItem : sinkListItem)([listItem, taskItem])
      // A task-only parent must accept a lifted plain item before it becomes mixed again.
      const outer = depth - 3
      const mixed =
        backwards &&
        outer > 0 &&
        $from.node(outer).type === taskList &&
        $from.node(depth - 1).type === bulletList
      const target = mixed
        ? createChainableState({
            state,
            transaction: state.tr.setNodeMarkup($from.before(outer), bulletList),
          })
        : state
      return command(
        target,
        apply
          ? (tr) => {
              normalizeLists(tr)
              view.dispatch(tr)
            }
          : undefined,
      )
    }
  }
  const range = $from.blockRange($to)
  if (backwards || !range || range.depth !== $from.depth - 1 || $to.depth !== $from.depth)
    return false
  const { parent, startIndex, endIndex, start, end } = range
  const blocks = parent.children.slice(startIndex, endIndex)
  if (!blocks.every((block) => block.type === paragraph)) return false
  if (!apply) return true

  const previous = doc.resolve(start).nodeBefore
  const nested = previous && [bulletList, orderedList, taskList].includes(previous.type)
  const list = previous?.type === taskList ? taskList : bulletList
  const item = list === taskList ? taskItem : listItem
  const items = blocks.map((block) => item.create(null, block))
  // Inside the last item, reuse an existing child list when possible.
  const append = nested && previous.lastChild?.lastChild?.type === list
  const pos = nested ? start - (append ? 3 : 2) : start
  const content = append ? items : list.create(null, items)
  const tr = nested
    ? state.tr.delete(start, end).insert(pos, content)
    : state.tr.replaceWith(start, end, content)
  // Each additional item adds two boundary tokens before the next paragraph.
  const map = (p: number) =>
    pos + (append ? 1 : 2) + p - start + 2 * (doc.resolve(p).index(range.depth) - startIndex)
  tr.setSelection(TextSelection.create(tr.doc, map(anchor), map(head)))
  normalizeLists(tr)
  view.dispatch(tr.scrollIntoView())
  return true
}
