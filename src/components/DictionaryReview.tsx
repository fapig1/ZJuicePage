import {
  getDictionarySubject,
  isDictionaryNote,
  reviewEntries,
  resolveDictionarySubjectColor,
} from '../lib/dictionary'
import { archived, colors, type LibraryMeta } from '../lib/libraryMeta'
import type { Note } from '../types/note'
import type { SearchHit } from '../lib/globalSearch'
import type { Split } from '../lib/split'

export function dictionaryReview(
  pane: Split | undefined,
  reference: Note | undefined,
  notes: Note[],
  meta: LibraryMeta,
) {
  if (pane?.mode !== 'note' || !reference || !isDictionaryNote(reference, meta)) return
  const subject = getDictionarySubject(reference.folder, meta)
  const { items, stats } = reviewEntries(
    notes.filter(
      (n) =>
        !n.isDeleted &&
        (!archived(meta, n) || n.id === reference.id) &&
        isDictionaryNote(n, meta) &&
        getDictionarySubject(n.folder, meta) === subject,
    ),
    notes,
    meta,
  )
  const index = items.findIndex((n) => n.id === reference.id)
  const links = stats.get(reference.id)?.references ?? []
  return { subject, items, index, links }
}
type Review = NonNullable<ReturnType<typeof dictionaryReview>>
export function DictionaryBar({
  review,
  meta,
  openReference,
}: {
  review: Review
  meta: LibraryMeta
  openReference: (id: string) => void
}) {
  return (
    <div className="dict-bar">
      <i
        style={{
          background:
            colors[resolveDictionarySubjectColor(review.subject, meta)] || 'var(--border-strong)',
        }}
      />
      词典 · {review.subject}
      {[-1, 1].map((step) => (
        <button className="btn btn-secondary"
          key={step}
          disabled={review.items.length < 2 || review.index < 0}
          onClick={() =>
            openReference(
              review.items[(review.index + step + review.items.length) % review.items.length].id,
            )
          }
        >
          {step < 0 ? '‹ 上一词' : '下一词 ›'}
        </button>
      ))}
    </div>
  )
}
export function DictionaryReferences({
  review,
  navigate,
}: {
  review: Review
  navigate: (id: string, hit: SearchHit) => void
}) {
  return (
    <details className="dict-refs">
      <summary>见于 {review.links.length} 篇讲义</summary>
      {review.links.map(({ note, badgeIndex, bodyTerm }) => (
        <button className="btn btn-tool"
          key={note.id}
          onClick={() =>
            navigate(note.id, {
              id: note.id,
              title: note.title,
              detail: '',
              group: '讲义',
              badgeIndex,
              bodyTerm,
            })
          }
        >
          {note.title} ↗
        </button>
      ))}
    </details>
  )
}

export function EmptyDictionary({ restore }: { restore?: () => void }) {
  return (
    <section className="mx-auto max-w-sm rounded-xl border border-[var(--border-subtle)] p-5 text-left space-y-3">
      <p>① 在任意笔记中划词，添加「词解」。</p>
      <p>② 点击浮窗「建入词典 ↗」，自动按学科收纳，在右侧分栏对照复习。</p>
      <button className="btn btn-tool px-2 py-1" onClick={restore}>
        加载互动示例体验词典
      </button>
    </section>
  )
}
