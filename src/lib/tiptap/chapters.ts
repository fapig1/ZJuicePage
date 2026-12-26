import { Extension, getChangedRanges } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { getMeta, setMeta } from '../db'

type Heading = { pos: number; end: number; id: string; level: number; size: number }
interface Folds {
  headings: Heading[]
  closed: Set<string>
  decorations: DecorationSet
}
export const chapters = new PluginKey<Folds>('chapters')
export function hiddenAt(folds: Folds | undefined, pos: number) {
  return (
    folds?.headings.some((h) => folds.closed.has(h.id) && pos >= h.pos + h.size && pos < h.end) ??
    false
  )
}

function layout(doc: Node, saved?: Set<string>): Folds {
  const headings: Heading[] = []
  const counts = new Map<string, number>()
  doc.forEach((node, pos) => {
    if (node.type.name !== 'heading' || node.attrs.level > 2) return
    const level = node.attrs.level
    const key = level + '-' + node.textContent
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    for (let i = headings.length - 1; i >= 0; i--) {
      const h = headings[i]
      if (h.level < level) break
      if (h.end === doc.content.size) h.end = pos
      if (h.level === level) break
    }
    headings.push({ pos, level, id: key + '-' + count, end: doc.content.size, size: node.nodeSize })
  })
  const closed =
    saved ??
    new Set(
      doc.content.size > 20000
        ? headings
            .filter((h) => h.level === 1)
            .slice(1)
            .map((h) => h.id)
        : [],
    )
  const decorations: Decoration[] = []
  const folds = { headings, closed, decorations: DecorationSet.empty }
  if (closed.size)
    doc.forEach((node, pos) => {
      if (hiddenAt(folds, pos))
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'folio-folded' }))
    })
  for (const h of headings) {
    const shut = closed.has(h.id)
    decorations.push(
      Decoration.widget(
        h.pos + 1,
        (view) => {
          const button = document.createElement('button')
          button.type = 'button'
          button.tabIndex = -1
          button.className = 'folio-fold'
          button.setAttribute('aria-expanded', String(!shut))
          button.title = shut ? '展开章节' : '折叠章节'
          button.textContent = shut ? '▸' : '▾'
          button.onmousedown = (e) => e.preventDefault()
          button.onclick = (e) => {
            e.preventDefault()
            const state = chapters.getState(view.state)!
            const target = state.headings.find((x) => x.id === h.id)
            if (!target) return
            const next = new Set(state.closed)
            if (shut) next.delete(h.id)
            else next.add(h.id)
            const tr = view.state.tr
            if (
              !shut &&
              tr.selection.head >= target.pos + target.size &&
              tr.selection.head < target.end
            )
              tr.setSelection(TextSelection.create(tr.doc, target.pos + 1))
            view.dispatch(tr.setMeta(chapters, next).setMeta('addToHistory', false))
          }
          return button
        },
        { key: h.id + shut, side: -1, stopEvent: () => true },
      ),
    )
    if (shut)
      decorations.push(
        Decoration.node(h.pos, h.pos + h.size, {
          'data-summary': '已折叠 · ' + Math.max(0, h.end - h.pos - h.size) + ' 字符',
        }),
      )
  }
  folds.decorations = DecorationSet.create(doc, decorations)
  return folds
}

export function reveal(view: EditorView, pos: number) {
  const state = chapters.getState(view.state)
  if (!state || !hiddenAt(state, pos)) return
  const next = new Set(state.closed)
  for (const h of state.headings) if (h.pos < pos && pos < h.end) next.delete(h.id)
  view.dispatch(view.state.tr.setMeta(chapters, next).setMeta('addToHistory', false))
}

const recentFolds = new Map<string, Set<string>>()
export function chapterExtension(key: string, refresh: (view: EditorView) => void, temporary = false) {
  return Extension.create({
    name: 'folioChapters',
    priority: 1200,
    addProseMirrorPlugins() {
      return [
        new Plugin<Folds>({
          key: chapters,
          state: {
            init: (_, state) => layout(state.doc, temporary ? new Set<string>() : recentFolds.get(key)),
            apply(tr, prev) {
              const saved = tr.getMeta(chapters)
              if (saved) return layout(tr.doc, saved)
              if (!tr.docChanged) return prev
              // A text edit in a non-heading paragraph only shifts stored positions.
              const structural = getChangedRanges(tr).some(({ newRange, oldRange }) => {
                const a = tr.doc.resolve(newRange.from),
                  b = tr.before.resolve(oldRange.from)
                return (
                  !a.depth ||
                  !b.depth ||
                  a.node(1).type.name === 'heading' ||
                  b.node(1).type.name === 'heading' ||
                  a.end(1) < newRange.to ||
                  b.end(1) < oldRange.to
                )
              })
              if (structural) return layout(tr.doc, prev.closed)
              const map = (p: number) => tr.mapping.map(p)
              return {
                ...prev,
                headings: prev.headings.map((h) => ({ ...h, pos: map(h.pos), end: map(h.end) })),
                decorations: prev.decorations.map(tr.mapping, tr.doc),
              }
            },
          },
          props: { decorations: (state) => chapters.getState(state)?.decorations },
          view(view) {
            let alive = true,
              changed = false
            if (!temporary && !recentFolds.has(key))
              void getMeta(key)
                .then((value) => {
                  if (!alive || changed || !value) return
                  const ids: unknown = JSON.parse(value)
                  if (Array.isArray(ids) && ids.every((x) => typeof x === 'string'))
                    view.dispatch(
                      view.state.tr.setMeta(chapters, new Set(ids)).setMeta('addToHistory', false),
                    )
                })
                .catch(() => {})
            refresh(view)
            return {
              update(v, old) {
                const current = chapters.getState(v.state),
                  before = chapters.getState(old)
                if (!temporary && current?.closed !== before?.closed && current) {
                  changed = true
                  recentFolds.set(key, current.closed)
                  if (recentFolds.size > 16) recentFolds.delete(recentFolds.keys().next().value!)
                  void setMeta(key, JSON.stringify([...current.closed])).catch(() => {})
                }
                if (
                  current?.closed !== before?.closed ||
                  v.state.doc.childCount !== old.doc.childCount ||
                  current?.headings.length !== before?.headings.length
                )
                  refresh(v)
              },
              destroy() {
                alive = false
              },
            }
          },
        }),
      ]
    },
  })
}
