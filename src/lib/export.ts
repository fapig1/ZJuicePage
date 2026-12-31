import {effectivePaper, type PaperPattern, type HighlightStyle} from '../styles/themes'
import { parser } from '@lezer/markdown'
import { readingOrder, type Branch } from './worktree'
import { imageAtUrl } from './imageMarkdown'
import { collectBadges, staticBadges, withBadgeBody } from './badges'
import { findDictionaryEntry, dictionaryLead } from './dictionary'
import type { LibraryMeta } from './libraryMeta'

import type { SupabaseClient } from '@supabase/supabase-js'
import katexCssUrl from 'katex/dist/katex.min.css?url'
import { buildExportCss } from '../styles/exportCss'
import type { FontMode, Note, ThemeMode } from '../types/note'
import { resolveExportImages } from './images'
import { extractOutlineHeadings, renderMarkdown, stripFigureLayout } from './markdown'
import { escapeHtml, sanitizeFilename } from './utils'

export function hydrateDictionaryGlosses(markdown: string, sourceFolder: string, allNotes: Note[], meta: LibraryMeta) {
  let result = '', start = 0
  for (const m of collectBadges(markdown)) {
    if (m.badge.mode !== 'gloss' || m.badge.body.trim() || m.innerFrom === m.innerTo) continue
    const entry = findDictionaryEntry(markdown.slice(m.innerFrom, m.innerTo), sourceFolder, allNotes, meta)
    const body = entry
      ? dictionaryLead(entry) || '词典词条暂无正文'
      : '对应词条暂未创建或已移入回收站'
    result += markdown.slice(start, m.from) + withBadgeBody(markdown, m, body)
    start = m.to
  }
  return result + markdown.slice(start)
}

function resolveKatexStylesheetUrl(): string {
  try {
    return new URL(katexCssUrl, window.location.href).href
  } catch {
    return katexCssUrl
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function exportAsMarkdown(
  note: Note,
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{ missingImages: number }> {
  const { finalMd, missingImages } = await markdownFile(note, supabase, isOnline)
  triggerBlobDownload(
    new Blob([finalMd], { type: 'text/markdown;charset=utf-8' }),
    sanitizeFilename(note.title) + '.md',
  )
  return { missingImages }
}

// Apply edits backwards so all offsets refer to the unmodified chapter.
function bookChapter(markdown: string, index: number) {
  const source = staticBadges(markdown)
  const tree = parser.parse(source)
  const labels = new Set<string>()
  const edits: { at: number; text: string }[] = []
  const prefix = 'ch-' + (index + 1) + '-'
  tree.iterate({
    enter(node) {
      if (node.name === 'LinkLabel' && node.node.parent?.name === 'LinkReference') {
        labels.add(source.slice(node.from + 1, node.to - 1).toLowerCase())
      }
    },
  })
  if (labels.size)
    tree.iterate({
      enter(node) {
        if (
          node.name === 'LinkLabel' &&
          labels.has(source.slice(node.from + 1, node.to - 1).toLowerCase())
        ) {
          edits.push({ at: node.from + 1, text: prefix })
        }
        if (
          (node.name === 'Link' || node.name === 'Image') &&
          !node.node.getChild('LinkLabel') &&
          !node.node.getChild('URL')
        ) {
          const word = source.slice(node.from + (node.name === 'Image' ? 2 : 1), node.to - 1)
          if (labels.has(word.toLowerCase()))
            edits.push({ at: node.to, text: '[' + prefix + word + ']' })
        }
      },
    })
  const lines = source.split('\n')
  const levels = new Set(extractOutlineHeadings(source).map((h) => h.line))
  let offset = 0
  lines.forEach((line, i) => {
    if (levels.has(i + 1)) edits.push({ at: offset, text: '##' })
    offset += line.length + 1
  })
  let result = source
  for (const { at, text } of edits.sort((a, b) => b.at - a.at))
    result = result.slice(0, at) + text + result.slice(at)
  return result
}

export function directoryBook(node: Branch): Note {
  const chapters = readingOrder(node)
  const depth = node.path ? node.path.split('/').length : 0
  const content = [
    '# ' + node.name,
    ...chapters.map((n, index) => {
      const subpath = n.folder
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(depth)
      const title = [...subpath, n.title || '无标题笔记'].join(' / ')
      return '## ' + title + '\n\n' + bookChapter(n.content, index)
    }),
  ].join('\n\n')
  return { ...chapters[0], title: node.name, content }
}

export async function markdownFile(note: Note, supabase: SupabaseClient | null, isOnline: boolean) {
  const { dataUriByRef, missingCount } = await resolveExportImages(note.content, supabase, isOnline)

  let body = stripFigureLayout(staticBadges(note.content))
  const refLines: string[] = []
  const seen = new Map<string, string>()

  for (const [refUrl, dataUri] of dataUriByRef.entries()) {
    body = body.replace(imageAtUrl(refUrl), (_match, alt: string, title?: string) => {
      const target = dataUri + (title ? ' "' + title + '"' : '')
      let refId = seen.get(target)
      if (!refId) {
        refId = 'img-' + (seen.size + 1)
        seen.set(target, refId)
        refLines.push('[' + refId + ']: ' + target)
      }
      return '![' + (alt || '图片') + '][' + refId + ']'
    })
  }

  const trimmedStart = body.trimStart()
  const hasTopHeading = /^#\s+/.test(trimmedStart)
  const titleHeader = !hasTopHeading && note.title.trim() ? `# ${note.title.trim()}\n\n` : ''
  const footerRefs = refLines.length > 0 ? `\n\n${refLines.join('\n')}\n` : ''
  const finalMd = `${titleHeader}${body}${footerRefs}`

  return { finalMd, missingImages: missingCount }
}

export async function exportAsHtml(
  note: Note,
  theme: ThemeMode,
  font: FontMode,
  supabase: SupabaseClient | null,
  isOnline: boolean,
  paper: PaperPattern='auto',
  highlight: HighlightStyle='theme',
): Promise<{ missingImages: number }> {
  const { resolvedMarkdown, missingCount } = await resolveExportImages(
    note.content,
    supabase,
    isOnline,
  )
  const htmlBody = renderMarkdown(staticBadges(resolvedMarkdown, { printGloss: true }), { interactiveCheckboxes: false })
  const safeTitle = escapeHtml(note.title.trim() || '无标题笔记')
  const updatedStr = escapeHtml(new Date(note.updatedAt).toLocaleString('zh-CN'))
  const css = buildExportCss(theme, font, false, highlight)

  const doc = `<!doctype html>
<html lang="zh-CN" data-theme="${theme}" data-paper="${effectivePaper(theme,paper)}" data-hl-style="${highlight}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <title>${safeTitle}</title>
  <style>${css}</style>
</head>
<body>
  <main class="doc-container">
    <h1 class="doc-title">${safeTitle}</h1>
    <div class="doc-meta">更新于 ${updatedStr} · 由 FolioTip · 叶笺 导出</div>
    <article class="markdown-prose">${htmlBody}</article>
  </main>
</body>
</html>`

  const filename = `${sanitizeFilename(note.title)}.html`
  triggerBlobDownload(new Blob([doc], { type: 'text/html;charset=utf-8' }), filename)

  return { missingImages: missingCount }
}

export async function exportAsPdf(
  note: Note,
  font: FontMode,
  supabase: SupabaseClient | null,
  isOnline: boolean,
): Promise<{ missingImages: number }> {
  const { resolvedMarkdown, missingCount } = await resolveExportImages(
    note.content,
    supabase,
    isOnline,
  )
  const htmlBody = renderMarkdown(staticBadges(resolvedMarkdown, { printGloss: true }), { interactiveCheckboxes: false })
  const safeTitle = escapeHtml(note.title.trim() || '无标题笔记')
  const updatedStr = escapeHtml(new Date(note.updatedAt).toLocaleString('zh-CN'))
  const css = buildExportCss('light', font, true)
  const katexHref = resolveKatexStylesheetUrl()

  const printDoc = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="referrer" content="no-referrer" />
  <title>${safeTitle}</title>
  <link rel="stylesheet" href="${escapeHtml(katexHref)}" />
  <style>${css}</style>
</head>
<body>
  <main class="doc-container">
    <h1 class="doc-title">${safeTitle}</h1>
    <div class="doc-meta">更新于 ${updatedStr}</div>
    <article class="markdown-prose">${htmlBody}</article>
  </main>
</body>
</html>`

  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  iframe.setAttribute('aria-hidden', 'true')
  document.body.appendChild(iframe)

  const cleanup = () => {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe)
    }
  }

  await new Promise<void>((resolve) => {
    iframe.onload = () => resolve()
    iframe.srcdoc = printDoc
  })

  const doc = iframe.contentDocument
  if (doc) {
    const pending: Promise<unknown>[] = []
    const imgs = Array.from(doc.querySelectorAll('img'))
    if (imgs.length > 0) {
      pending.push(
        Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((res) => {
                  img.addEventListener('load', () => res(), { once: true })
                  img.addEventListener('error', () => res(), { once: true })
                }),
          ),
        ),
      )
    }
    if (doc.fonts?.ready) {
      pending.push(doc.fonts.ready.catch(() => {}))
    }
    if (pending.length > 0) {
      const timeout = new Promise<void>((res) => setTimeout(res, 5000))
      await Promise.race([Promise.all(pending), timeout])
    }
  }

  const win = iframe.contentWindow
  if (win) {
    win.addEventListener('afterprint', cleanup, { once: true })
    setTimeout(cleanup, 60_000)
    win.focus()
    win.print()
  } else {
    cleanup()
  }

  return { missingImages: missingCount }
}
