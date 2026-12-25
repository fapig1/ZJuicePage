import { imageAtUrl } from './imageMarkdown'
import { staticBadges } from './badges'
import type { SupabaseClient } from '@supabase/supabase-js'
import katexCssUrl from 'katex/dist/katex.min.css?url'
import { buildExportCss } from '../styles/exportCss'
import type { FontMode, Note, ThemeMode } from '../types/note'
import { resolveExportImages } from './images'
import { renderMarkdown, stripFigureLayout } from './markdown'
import { escapeHtml, sanitizeFilename } from './utils'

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
  const { dataUriByRef, missingCount } = await resolveExportImages(
    note.content,
    supabase,
    isOnline,
  )

  let body = stripFigureLayout(staticBadges(note.content))
  const refLines: string[] = []
  let imgCounter = 0

  for (const [refUrl, dataUri] of dataUriByRef.entries()) {
    body = body.replace(imageAtUrl(refUrl), (_match, alt: string, title?: string) => {
      const refId = 'img-' + ++imgCounter
      refLines.push('[' + refId + ']: ' + dataUri + (title ? ' "' + title + '"' : ''))
      return '![' + (alt || '图片') + '][' + refId + ']'
    })
  }

  const trimmedStart = body.trimStart()
  const hasTopHeading = /^#\s+/.test(trimmedStart)
  const titleHeader = !hasTopHeading && note.title.trim() ? `# ${note.title.trim()}\n\n` : ''
  const footerRefs = refLines.length > 0 ? `\n\n${refLines.join('\n')}\n` : ''
  const finalMd = `${titleHeader}${body}${footerRefs}`

  const filename = `${sanitizeFilename(note.title)}.md`
  triggerBlobDownload(new Blob([finalMd], { type: 'text/markdown;charset=utf-8' }), filename)

  return { missingImages: missingCount }
}

export async function exportAsHtml(
  note: Note,
  theme: ThemeMode,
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
  const css = buildExportCss(theme, font, false)

  const doc = `<!doctype html>
<html lang="zh-CN">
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
