import { BadgeLayer, usePreviewBadges } from './BadgeLayer'
import { useMemo, useState, useRef } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GluedReader } from './GluedReader'
import { SplitActions } from './SplitActions'
import { type Collection, forkCollection } from '../lib/collection'
import { type LibraryMeta, type FolderColorId, colors } from '../lib/libraryMeta'
import { titleKey } from '../lib/wikilinks'
import { renderMarkdown } from '../lib/markdown'
import { extractDictionaryLead } from '../lib/dictionary'
import { incrementSharedNoteForkBestEffort } from '../lib/share'
import type { Note, SharedNoteSnapshot } from '../types/note'

function EntryBody({ content }: { content: string }) {
  const host = useRef<HTMLElement>(null)
  const html = useMemo(() => renderMarkdown(content, { omitBadgeBodies: true }), [content])
  const { matches, articleHtml } = usePreviewBadges(host, content, html)
  return (
    <>
      <article ref={host} className="markdown-prose" dangerouslySetInnerHTML={articleHtml} />
      <BadgeLayer reading host={host} matches={matches} />
    </>
  )
}

export function SharedCollection({
  book,
  snapshot,
  client,
  owner,
  meta,
  back,
  done,
  origin,
}: {
  book: Collection
  snapshot: SharedNoteSnapshot
  client: SupabaseClient
  owner: string | null
  meta: LibraryMeta
  back: () => void
  done: (notes: Note[], color?: FolderColorId) => void
  origin: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [entry, open] = useState<Collection['entries'][number]>()
  const chapters = useMemo(
    () => book.chapters.map((page, i) => ({ ...page, id: 'chapter-' + i })),
    [book],
  )
  const find = (word: string) => book.entries.find((e) => titleKey(word) === titleKey(e.title))
  async function fork() {
    setBusy(true)
    try {
      const notes = await forkCollection(book, snapshot, owner, origin, meta)
      if (snapshot.shareToken) void incrementSharedNoteForkBestEffort(client, snapshot.shareToken)
      done(notes, book.color)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试')
      setBusy(false)
    }
  }
  return (
    <div className="app-height flex flex-col overflow-hidden text-[var(--text-primary)]">
      <SplitActions.Provider
        value={{
          readingVolume: true,
          note: () => {},
          gloss: () => {},
          block: () => {},
          picker: () => {},
          dictionary: (word) => open(find(word)),
          definition: (word) => {
            const e = find(word)
            if (e)
              return {
                title: e.title,
                subject: book.folder.split('/')[0],
                id: e.title,
                color: book.color ? colors[book.color] : 'var(--accent)',
                lead: extractDictionaryLead(e.content, e.title),
              }
          },
        }}
      >
        <GluedReader
          notes={chapters}
          start={{ kind: 'glued', folder: book.folder }}
          home={back}
          exit={back}
          save={() => {}}
          client={null}
          online
          actions={
            <button className="btn btn-primary" disabled={busy} onClick={() => void fork()}>
              {busy ? '正在保存整卷…' : '整卷 Fork 到我的文库'}
            </button>
          }
        />
      </SplitActions.Provider>
      {entry && (
        <div className="folio-scrim" onClick={() => open(undefined)}>
          <aside
            className="collection-detail"
            role="dialog"
            aria-label="词典详情"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="btn btn-secondary float-right" onClick={() => open(undefined)}>
              关闭
            </button>
            <h2 className="text-xl font-semibold mb-5">{entry.title}</h2>
            <EntryBody content={entry.content} />
          </aside>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 p-3">
          {error}
          <button className="btn btn-micro" aria-label="关闭错误提示" onClick={() => setError('')}>×</button>
        </div>
      )}
    </div>
  )
}
