import { useState, useMemo, useRef, useLayoutEffect, useEffect, type ReactNode } from 'react'
import type { Note } from '../types/note'
import type { Volume } from '../lib/navHistory'
import { volumeImages } from '../lib/gluedImages'
import { renderMarkdown, extractOutlineHeadings } from '../lib/markdown'
import { collectBadges, type BadgeMatch } from '../lib/badges'
import { alignHeading } from '../lib/alignHeading'
import { BadgeLayer, usePreviewBadges } from './BadgeLayer'
import { OutlinePanel } from './OutlinePanel'
import type { SupabaseClient } from '@supabase/supabase-js'


type Chapter=Pick<Note,'id'|'title'|'content'>
interface Props {
  notes: Chapter[]
  start: Volume
  history?: ReactNode
  exit: () => void
  home: () => void
  actions?: ReactNode
  edit?: (id: string) => void
  save: (position: Volume) => void
  client: SupabaseClient | null
  online: boolean
}
function Article({
  note,
  matches,
  images,
  shared,
  client,
  online,
}: { shared:boolean; note: Chapter; matches: BadgeMatch[]; images: ReturnType<typeof volumeImages> } & Pick<
  Props,
  'client' | 'online'
>) {
  const ref = useRef<HTMLElement>(null)
  const html = useMemo(
    () => renderMarkdown(note.content, { interactiveCheckboxes:false, deferPrivateImages: !shared, omitBadgeBodies: true }),
    [note.content, shared],
  )
  const { articleHtml } = usePreviewBadges(ref, note.content, html, undefined, matches)
  useLayoutEffect(() => shared ? undefined : images(ref.current!, client, online), [shared, images, client, online, articleHtml])
  return <article className="markdown-prose" ref={ref} dangerouslySetInnerHTML={articleHtml} />
}
export function GluedReader({
  notes,
  start,
  history,
  exit,
  home,
  actions,
  edit,
  save,
  client,
  online,
}: Props) {
  const [mobile, setMobile] = useState(innerWidth < 640)
  useEffect(() => {
    const resize = () => setMobile(innerWidth < 640)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const images = useMemo(() => volumeImages(mobile), [mobile])
  const [heights] = useState(() => new Map<string, number>())
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      notes.findIndex((n) => n.id === start.chapterId),
    ),
  )
  const active = Math.min(index, notes.length - 1)
  const [outline, toggle] = useState(!edit && innerWidth >= 1000)
  const root = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLDivElement>(null)
  const [target, aim] = useState<{ i: number; heading?: number; offset?: number; badge?: number }>({
    i: active,
    offset: start.offset,
  })
  const rows = useMemo(
    () =>
      notes.flatMap((n, i) => [
        { text: n.title || '无标题', id: n.id, line: 0, level: 1, i, heading: -1 },
        ...extractOutlineHeadings(n.content).map((h, heading) => ({
          ...h,
          text: h.text.replace(/<mark\b[^>]*>.*?<\/mark>/gi, '…'),
          level: h.level + 1,
          id: n.id + h.id,
          i,
          heading,
        })),
      ]),
    [notes],
  )
  const chapterRows = useMemo(
    () => rows.flatMap((row, index) => (row.heading === -1 ? [index] : [])),
    [rows],
  )
  const [currentIndex, setCurrentIndex] = useState(chapterRows[active])
  // BadgeLayer uses a single coordinate space. Reserve each chapter's range without
  // parsing its annotations until the chapter or the marks panel is mounted.
  const indexed = useMemo(() => {
    let offset = 0
    return notes.map((n, i) => {
      const base = offset
      offset += n.content.length + 1
      let cache: (BadgeMatch & { i: number; label: string })[] | undefined
      return () =>
        (cache ??= collectBadges(n.content).map((m) => ({
          ...m,
          from: m.from + base,
          to: m.to + base,
          i,
          label: n.content.slice(m.innerFrom, m.innerTo),
        })))
    })
  }, [notes])
  const marks = useMemo(() => (outline ? indexed.flatMap((get) => get()) : []), [outline, indexed])
  const badges = useMemo(() => {
    const groups = new Map<string, BadgeMatch[]>()
    for (let i = Math.max(0, active - 1); i <= Math.min(notes.length - 1, active + 1); i++)
      groups.set(notes[i].id, indexed[i]())
    return { groups, all: [...groups.values()].flat() }
  }, [notes, active, indexed])
  const anchor = useRef<{ i: number; y: number } | null>(null)
  function measure() {
    if (!root.current) return
    for (const el of root.current.querySelectorAll<HTMLElement>('[data-live]')) {
      const h = el.getBoundingClientRect().height
      if (h) heights.set(el.dataset.chapterId!, h)
    }
  }
  function jump(i: number, heading = -1, badge?: number) {
    if (!notes[i]) return
    measure()
    anchor.current = null
    setIndex(i)
    aim({ i, heading, badge })
  }
  // Refresh the heading list when virtualization mounts another chapter.
  useLayoutEffect(() => {
    const el = root.current!
    if (!outline) return
    const headings = el.children[active].querySelectorAll('article h1,article h2,article h3')
    const start = chapterRows[active]
    const end = chapterRows[active + 1] ?? rows.length
    function trackHeading() {
      const threshold = el.getBoundingClientRect().top + 96
      let index = start
      for (const heading of headings) {
        if (index + 1 >= end || heading.getBoundingClientRect().top > threshold) break
        index++
      }
      setCurrentIndex(index)
    }
    trackHeading()
    el.addEventListener('scroll', trackHeading)
    return () => el.removeEventListener('scroll', trackHeading)
  }, [active, chapterRows, rows, outline])
  function track() {
    if (!root.current) return
    const el = root.current
    const y = el.getBoundingClientRect().top
    let lo = 0,
      hi = notes.length - 1
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (el.children[mid].getBoundingClientRect().top <= y + 50) lo = mid
      else hi = mid - 1
    }
    const top = el.children[lo].getBoundingClientRect().top
    save({
      kind: 'glued',
      folder: start.folder,
      chapterId: notes[lo].id,
      scrollTop: el.scrollTop,
      offset: y - top,
    })
    bar.current!.style.transform =
      'scaleX(' + el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight) + ')'
    if (lo !== active) {
      measure()
      anchor.current = { i: lo, y: top }
      setIndex(lo)
    }
  }
  useLayoutEffect(() => {
    const el = root.current!
    const a = anchor.current
    if (a && a.i === active) {
      el.scrollTop += el.children[active].getBoundingClientRect().top - a.y
      anchor.current = null
    }
    measure()
    // Keep the same chapter inset when earlier content reflows.
    const preceding = el.children[active - 1]
    let previous = preceding?.getBoundingClientRect().height ?? 0
    function resized() {
      const next = preceding?.getBoundingClientRect().height ?? 0
      if (previous !== next) el.scrollTop += next - previous
      previous = next
      measure()
    }
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resized)
    el.querySelectorAll('[data-live]').forEach((s) => ro?.observe(s))
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            () => {
              if (el.clientHeight) track()
            },
            { root: el, rootMargin: Math.round(el.clientHeight * 1.2) + 'px 0px' },
          )
    for (const section of el.children) io?.observe(section)
    return () => {
      ro?.disconnect()
      io?.disconnect()
    }
  }, [active, notes])
  useLayoutEffect(() => {
    const el = root.current!
    const section = el.children[target.i]
    if (!section) return
    const node =
      target.badge !== undefined
        ? section.querySelector('[data-badge-from="' + target.badge + '"]')
        : target.heading !== undefined && target.heading >= 0
          ? section.querySelectorAll('article h1,article h2,article h3')[target.heading]
          : section
    // Chapter shells already include top padding. Only headings and badges need the extra inset.
    const offset = target.offset ?? (node === section ? 0 : -48)
    const getTop = () => (node ?? section).getBoundingClientRect().top + offset + 48
    el.scrollTop = Math.max(0, el.scrollTop + getTop() - el.getBoundingClientRect().top - 48)
    return alignHeading(el, () => (node?.isConnected ? getTop() : undefined))
  }, [target])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        document.querySelector('dialog[open],.badge-card,[role=dialog]') ||
        (e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true]')
      )
        return
      switch (e.key.toLowerCase()) {
        case '[':
          jump(active - 1)
          break
        case ']':
          jump(active + 1)
          break
        case 'o':
          toggle(!outline)
          break
        case 'e':
          edit?.(notes[active].id)
          break
        case 'escape':
          if (!outline) exit()
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  return (
    <main className="glued" style={edit ? undefined : {minHeight:0}}>
      <header>
        <button className="btn btn-tool" onClick={home}>返回文库</button>
        {history}
        <span>
          {start.folder || '未分组'} · {notes[active].title}（第 {active + 1} / {notes.length} 章）
        </span>
        {actions}
        {edit && <button className="btn btn-tool" onClick={() => edit(notes[active].id)}>编辑本章</button>}
        <button className="btn btn-tool" aria-pressed={outline} onClick={() => toggle(!outline)}>目录大纲</button>
        {edit && <button className="btn btn-tool" onClick={exit}>退出合卷</button>}
        <div ref={bar} />
      </header>
      <div className="flex min-h-0 flex-1 relative">
        <div ref={root} className="glued-scroll outline-scroll" onScroll={track}>
          {notes.map((n, i) => {
            const matches = badges.groups.get(n.id)
            return (
              <section
                key={n.id}
                data-chapter-id={n.id}
                data-live={matches ? '' : undefined}
                className="glued-chapter"
                style={
                  matches
                    ? undefined
                    : { height: heights.get(n.id) ?? 200 + Math.ceil(n.content.length / 40) * 34 }
                }
              >
                <header>
                  <small>第 {i + 1} 章</small>
                  <h2>{n.title || '无标题'}</h2>
                </header>
                {matches && (
                  <Article
                    note={n}
                    matches={matches}
                    images={images}
                    shared={!edit}
                    client={client}
                    online={online}
                  />
                )}
              </section>
            )
          })}
        </div>
        <BadgeLayer reading host={root} matches={badges.all} />
        <OutlinePanel
          isOpen={outline}
          headings={rows}
          currentIndex={currentIndex}
          noteId={start.folder}
          badges={marks}
          onSelectBadge={(m) => {
            const i = marks.find((b) => b === m)?.i
            if (i !== undefined) {
              jump(i, -1, m.from)
              if (innerWidth < 768) toggle(false)
            }
          }}
          onClose={() => toggle(false)}
          onSelectHeading={(_, k) => {
            jump(rows[k].i, rows[k].heading)
            if (innerWidth < 768) toggle(false)
          }}
        />
      </div>
    </main>
  )
}
