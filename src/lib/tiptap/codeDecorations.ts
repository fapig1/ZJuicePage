import { chapters, hiddenAt } from './chapters'
import { Extension, getChangedRanges } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { tokenizeCode } from '../codeHighlight'

const key = new PluginKey<DecorationSet>('folioCode')

function update(
  doc: Node,
  set: DecorationSet,
  from: number,
  to: number,
  folds: ReturnType<typeof chapters.getState>,
) {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== 'codeBlock') return
    const start = pos + 1
    set = set.remove(set.find(start, start + node.content.size))
    if (hiddenAt(folds, pos)) return false
    const tokens = tokenizeCode(node.textContent, node.attrs.language)
    set = set.add(
      doc,
      tokens.map((t) =>
        Decoration.inline(start + t.from, start + t.to, { class: 'ink-code-' + t.kind }),
      ),
    )
    return false
  })
  return set
}

export const CodeDecorations = Extension.create({
  name: 'folioCode',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        state: {
          init: (_, state) =>
            update(
              state.doc,
              DecorationSet.empty,
              0,
              state.doc.content.size,
              chapters.getState(state),
            ),
          apply(tr, previous, _old, state) {
            const folds = chapters.getState(state)
            if (tr.getMeta(chapters))
              return update(tr.doc, DecorationSet.empty, 0, tr.doc.content.size, folds)
            if (!tr.docChanged) return previous
            let set = previous.map(tr.mapping, tr.doc)
            for (const { newRange, oldRange } of getChangedRanges(tr)) {
              // Also clear mapped tokens when converting code to a paragraph.
              tr.before.nodesBetween(oldRange.from, oldRange.to, (node, pos) => {
                if (node.type.name !== 'codeBlock') return
                const from = tr.mapping.map(pos + 1)
                const to = tr.mapping.map(pos + node.nodeSize - 1)
                set = set.remove(set.find(from, to))
              })
              set = update(tr.doc, set, newRange.from, newRange.to, folds)
            }
            return set
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ]
  },
})
