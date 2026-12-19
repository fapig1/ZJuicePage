import DOMPurify from 'dompurify'
import { marked } from 'marked'
import type { HeadingItem } from '../types/note'

const ALLOWED_URI_REGEXP =
  /^(?:(?:https?|mailto|tel|blob):|data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,|\/(?!\/)|#)/i

let hooksRegistered = false

export function ensureDomPurifyHooks(): void {
  if (hooksRegistered) return
  hooksRegistered = true

  DOMPurify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'input') {
      const el = node as Element
      const inputType = el.getAttribute?.('type')?.toLowerCase()
      if (inputType !== 'checkbox') {
        el.parentNode?.removeChild(el)
      }
    }
  })

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') || ''
      if (href && !ALLOWED_URI_REGEXP.test(href)) {
        el.removeAttribute('href')
      } else if (/^https?:\/\//i.test(href)) {
        el.setAttribute('target', '_blank')
        el.setAttribute('rel', 'noopener noreferrer')
      }
    }
    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src') || ''
      if (src && !ALLOWED_URI_REGEXP.test(src)) {
        el.removeAttribute('src')
      }
    }
  })
}

ensureDomPurifyHooks()

export interface RenderMarkdownOptions {
  interactiveCheckboxes?: boolean
}

export function renderMarkdown(markdown: string, options: RenderMarkdownOptions = {}): string {
  const { interactiveCheckboxes = false } = options
  let checkboxIndex = 0
  const renderer = new marked.Renderer()
  const renderTable = renderer.table.bind(renderer)

  renderer.table = function (token) {
    // Wrap tables in a scroll container so wide tables scroll without
    // breaking the table layout (thead/tbody stay in one table box).
    return `<div class="ink-table-scroll">${renderTable(token)}</div>`
  }

  renderer.checkbox = function ({ checked }: { checked: boolean }) {
    const idx = checkboxIndex
    checkboxIndex += 1
    const checkedAttr = checked ? ' checked=""' : ''
    if (interactiveCheckboxes) {
      return `<input type="checkbox"${checkedAttr} data-checkbox-index="${idx}" /> `
    }
    return `<input type="checkbox"${checkedAttr} disabled="" /> `
  }

  const rawHtml = marked.parse(markdown || '', {
    gfm: true,
    breaks: true,
    async: false,
    renderer,
  }) as string

  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_URI_REGEXP,
    ADD_ATTR: ['data-checkbox-index', 'target', 'rel'],
    ADD_URI_SAFE_ATTR: ['start'],
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'svg'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'autofocus'],
  })
}

interface FenceState {
  char: '`' | '~'
  length: number
}

function parseFenceOpen(line: string): FenceState | null {
  const match = line.match(/^\s{0,3}(`{3,}|~{3,})/)
  if (!match) return null
  const seq = match[1]
  const char = seq[0] as '`' | '~'
  // Backtick info strings cannot contain backticks
  if (char === '`' && line.slice(match[0].length).includes('`')) {
    return null
  }
  return { char, length: seq.length }
}

function isFenceClose(line: string, fence: FenceState): boolean {
  const match = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
  if (!match) return false
  const seq = match[1]
  return seq[0] === fence.char && seq.length >= fence.length
}

/**
 * Toggles the N-th GFM task list checkbox while ignoring fenced code blocks
 * and supporting optional blockquote (`> `) prefixes.
 */
export function toggleCheckboxAtIndex(markdown: string, targetIndex: number): string {
  if (targetIndex < 0) return markdown
  const lines = markdown.split('\n')
  let fence: FenceState | null = null
  let currentIndex = 0

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const strippedForFence = line.replace(/^(?:\s*>\s?)+/, '')

    if (fence) {
      if (isFenceClose(strippedForFence, fence)) {
        fence = null
      }
      continue
    }

    const openFence = parseFenceOpen(strippedForFence)
    if (openFence) {
      fence = openFence
      continue
    }

    const taskMatch = line.match(/^((?:\s*>\s?)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\](?:\s|$).*)$/)
    if (taskMatch) {
      if (currentIndex === targetIndex) {
        const nextMark = taskMatch[2] === ' ' ? 'x' : ' '
        lines[i] = `${taskMatch[1]}${nextMark}${taskMatch[3]}`
        return lines.join('\n')
      }
      currentIndex += 1
    }
  }

  return markdown
}

export function stripFencedCodeBlocks(markdown: string): string {
  const lines = (markdown || '').split('\n')
  const kept: string[] = []
  let fence: FenceState | null = null

  for (const line of lines) {
    if (fence) {
      if (isFenceClose(line, fence)) {
        fence = null
      }
      continue
    }
    const openFence = parseFenceOpen(line)
    if (openFence) {
      fence = openFence
      continue
    }
    kept.push(line)
  }

  return kept.join('\n')
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').trim().slice(0, 30).trim()
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const cleaned = normalizeTag(item)
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned)
      result.push(cleaned)
    }
  }
  return result
}

export function extractTags(content: string): string[] {
  const withoutFences = stripFencedCodeBlocks(content)
  // Remove inline code spans and URLs so `#anchor` or `#hex` in code aren't treated as tags
  const cleaned = withoutFences
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')

  const tags = new Set<string>()
  const lines = cleaned.split('\n')

  for (const line of lines) {
    // Ignore markdown ATX headings `# Title` (space after #)
    const regex = /(?:^|[\s(（【])#([\p{L}\p{N}_\-\/\u4e00-\u9fa5]{1,30})(?=$|[\s.,!?;:，。！？；：)）】])/gu
    let match: RegExpExecArray | null
    while ((match = regex.exec(line)) !== null) {
      const tag = match[1].trim()
      if (tag && !/^\d+$/.test(tag) && !/^#+$/.test(tag)) {
        tags.add(tag)
      }
    }
  }

  return Array.from(tags)
}

export function extractExcerpt(content: string, maxLen = 110): string {
  const plain = stripFencedCodeBlocks(content)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*(?:>\s?)+/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!plain) return '暂无正文内容'
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain
}

export function countWords(content: string): {
  chars: number
  words: number
  readingMinutes: number
} {
  const text = (content || '').trim()
  if (!text) {
    return { chars: 0, words: 0, readingMinutes: 0 }
  }
  const chars = text.replace(/\s+/g, '').length
  const cjkMatches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) || []
  const withoutCjk = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ')
  const latinWords = withoutCjk
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, ''))
    .filter(Boolean)

  const words = cjkMatches.length + latinWords.length
  const readingMinutes = Math.max(1, Math.ceil(words / 300))
  return { chars, words, readingMinutes }
}

export function extractMarkdownImageRefs(content: string): {
  localIds: string[]
  sbPaths: string[]
} {
  const withoutFences = stripFencedCodeBlocks(content)
  const localIds = new Set<string>()
  const sbPaths = new Set<string>()

  const regex = /!\[[^\]]*\]\((local-img|sb-img):\/\/([^)\s]+)(?:\s+"[^"]*")?\)/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(withoutFences)) !== null) {
    if (match[1] === 'local-img') {
      localIds.add(match[2])
    } else if (match[1] === 'sb-img') {
      sbPaths.add(match[2])
    }
  }

  return {
    localIds: Array.from(localIds),
    sbPaths: Array.from(sbPaths),
  }
}

export function extractOutlineHeadings(markdown: string): HeadingItem[] {
  const lines = (markdown || '').split('\n')
  const headings: HeadingItem[] = []
  let fence: FenceState | null = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (fence) {
      if (isFenceClose(line, fence)) {
        fence = null
      }
      continue
    }
    const openFence = parseFenceOpen(line)
    if (openFence) {
      fence = openFence
      continue
    }

    const match = line.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/)
    if (match) {
      const text = match[2].trim()
      if (text) {
        headings.push({
          id: `h-${i + 1}`,
          level: match[1].length,
          text,
          line: i + 1,
        })
      }
    }
  }

  return headings
}
