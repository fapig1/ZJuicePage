import { themeIds, themes, papers, styles, type PaperPattern, type HighlightStyle } from '../styles/themes'
import type { Note } from '../types/note'
import { collectBadges } from './badges'
import { visibleText } from './wikilinks'

// The editor's slash menu uses fixed aliases. Use ICU for arbitrary user text.
const collator = new Intl.Collator('zh-CN-u-co-pinyin')
const boundaries = Array.from('阿八嚓搭俄发噶哈击咖垃妈拿噢趴七然仨他挖夕丫匝')
const initials = 'abcdefghjklmnopqrstwxyz'
const cache = new Map<string, string>()
function initial(c: string) {
  if (!/[\u3400-\u9fff]/.test(c)) return c
  if (cache.has(c)) return cache.get(c)!
  let lo = 0,
    hi = boundaries.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (collator.compare(c, boundaries[mid]) < 0) hi = mid
    else lo = mid
  }
  cache.set(c, initials[lo])
  return initials[lo]
}
export function matchAt(value: string, query: string) {
  const lower = value.toLowerCase(),
    q = query.trim().toLowerCase()
  const direct = lower.indexOf(q)
  if (direct >= 0 || !/^[a-z]+$/.test(q)) return direct
  return lower.replace(/[\u3400-\u9fff]/g, initial).indexOf(q)
}
export const commands = [
  ['new', '新建笔记'],
  ['view', '切换列表 / 目录树'],
  ['mode', '切换实时编辑 / 纯净阅读'],
  ...themeIds.map(id => [id, '切换'+themes[id].name+'主题'] as const),
  ...(Object.keys(papers) as PaperPattern[]).map(id => [id, '纸面 · '+papers[id]] as const),
  ...(Object.keys(styles) as HighlightStyle[]).map(id => [id, '高亮 · '+styles[id]] as const),
  ['split', '按一级标题拆章'],
  ['import', '导入本地 .md'],
  ['export', '导出当前笔记 .md'],
] as const
export type Command = (typeof commands)[number][0]
export interface SearchHit {
  group: string
  title: string
  detail: string
  id?: string
  command?: Command
  badgeIndex?: number
  bodyTerm?: string
}
function snippet(text: string, at: number) {
  return (
    (at > 28 ? '…' : '') +
    text.slice(Math.max(0, at - 28), at + 65) +
    (text.length > at + 65 ? '…' : '')
  )
}
const documents = new WeakMap<
  Note,
  { text: string; annotations: { title: string; detail: string }[] }
>()
function index(note: Note) {
  let doc = documents.get(note)
  if (!doc) {
    const annotations = collectBadges(note.content).map((m) => {
      if (m.badge.mode === 'answer') return { title: '参考答案（点击定位查看）', detail: '' }
      const term = visibleText(note.content.slice(m.innerFrom, m.innerTo))
      return {
        title: term || (m.badge.mode === 'gloss' ? '词解' : '留言'),
        detail: visibleText(m.badge.body),
      }
    })
    doc = { text: visibleText(note.content), annotations }
    documents.set(note, doc)
  }
  return doc
}
function noteMeta(n: Note) {
  return {
    id: n.id,
    title: n.title || '无标题笔记',
    detail: [n.folder, ...n.tags.map((t) => '#' + t)].filter(Boolean).join(' · '),
  }
}
export function matchesNote(note: Note, input: string): boolean {
  const q = input.trim()
  if (!q) return true
  const row = noteMeta(note)
  if (matchAt(row.title + ' ' + row.detail, q) >= 0) return true
  const doc = index(note)
  if (matchAt(doc.text, q) >= 0) return true
  return doc.annotations.some(({ title, detail }) => matchAt(title, q) >= 0 || matchAt(detail, q) >= 0)
}
export function searchNotes(notes: Note[], input: string): SearchHit[] {
  const q = input.trim()
  const term = q.replace(/^>\s*/, '')
  const actions = commands
    .filter(([id, title]) => matchAt(title, term) >= 0 || id.includes(term.toLowerCase()))
    .map(([command, title]) => ({ group: '快捷命令', title, command, detail: '' }))
  if (q.startsWith('>')) return actions
  const live = notes.filter((n) => !n.isDeleted)
  const summary = noteMeta
  if (!q)
    return [
      ...live
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map((n) => ({ ...summary(n), group: '最近编辑' })),
      ...actions,
    ]
  const dictionary: SearchHit[] = [],
    titles: SearchHit[] = [],
    body: SearchHit[] = []
  for (const n of live) {
    const row = summary(n)
    const doc = index(n)
    doc.annotations.forEach(({ title, detail }, badgeIndex) => {
      const at = matchAt(detail, q)
      if (matchAt(title, q) < 0 && at < 0) return
      dictionary.push({
        group: '词解与留言',
        title,
        detail: [snippet(detail, Math.max(0, at)), row.title].filter(Boolean).join(' · '),
        id: n.id,
        badgeIndex,
      })
    })
    if (matchAt(row.title + ' ' + row.detail, q) >= 0) titles.push({ ...row, group: '笔记与目录' })
    const at = matchAt(doc.text, q)
    if (at >= 0) body.push({ ...row, bodyTerm: q, detail: snippet(doc.text, at), group: '正文命中' })
  }
  return [...dictionary, ...titles, ...body, ...actions]
}
