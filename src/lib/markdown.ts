import { columns, rowTokenizer, rowWeights } from './imageRow'
import { wikiExtension } from './wikilinks'
import { callouts, calloutPrefix, type Callout } from './callouts'
import { privateImagePattern, figureLayout } from './imageMarkdown'
import DOMPurify from 'dompurify'
import { Marked, Renderer, type TokenizerAndRendererExtension, type Tokens } from 'marked'
import type { HeadingItem } from '../types/note'
import { codePointBefore, scanAsteriskEmphasisFromStart } from './emphasisFlanking'
import { normalizeCodeLanguage, renderHighlightedCode } from './codeHighlight'
import {
  findHighlightRanges,
  findNextEqualsHighlightStart,
  isHighlightColor, normalizeHighlightColor,
  BADGE_SHAPES, BADGE_MODES,
  scanEqualsHighlightAt, scanMarkHighlightAt, mergeGlossHighlight, markPrefix,
} from './highlight'
import {
  type TextRange,
  findMathRanges,
  plainTextWithMath,
  findNextBlockMathStart,
  findNextInlineMathStart,
  matchBlockMathAt,
  renderKatexHtml,
  scanInlineMathAt,
} from './math'

export const emphasisTokenizer: NonNullable<import('marked').MarkedExtension['tokenizer']> = {
  emStrong(src: string, maskedSrc: string, prevChar = '') {
    if (!src || src.charCodeAt(0) !== 42 /* * */) {
      return false
    }

    let effectivePrev = prevChar
    if (
      effectivePrev.length === 1 &&
      effectivePrev.charCodeAt(0) >= 0xdc00 &&
      effectivePrev.charCodeAt(0) <= 0xdfff
    ) {
      const posInMasked = maskedSrc.length - src.length
      effectivePrev = codePointBefore(maskedSrc, posInMasked) || effectivePrev
    }

    const result = scanAsteriskEmphasisFromStart(src, effectivePrev)
    if (!result) return false

    if (!result.match) {
      const raw = src.slice(0, result.unmatchedPrefix)
      return {
        type: 'text',
        raw,
        text: raw,
      } as unknown as Tokens.Strong
    }

    const { openStart, closeEnd, size } = result.match
    const matchRaw = src.slice(openStart, closeEnd)
    const inner = src.slice(openStart + size, closeEnd - size)
    const emphasisToken: Tokens.Strong | Tokens.Em =
      size === 2
        ? {
            type: 'strong',
            raw: matchRaw,
            text: inner,
            tokens: this.lexer.inlineTokens(inner),
          }
        : {
            type: 'em',
            raw: matchRaw,
            text: inner,
            tokens: this.lexer.inlineTokens(inner),
          }

    if (result.unmatchedPrefix > 0) {
      const prefix = src.slice(0, result.unmatchedPrefix)
      const fullRaw = src.slice(0, closeEnd)
      return {
        type: 'text',
        raw: fullRaw,
        text: `${prefix}${inner}`,
        tokens: [
          { type: 'text', raw: prefix, text: prefix },
          emphasisToken,
        ],
      } as unknown as Tokens.Strong
    }

    return emphasisToken
  },
}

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

  DOMPurify.addHook('afterSanitizeAttributes', (node, _, config) => {
    const el = node as Element
    const inCard = config.FORBID_ATTR?.includes('data-shape')
    if (inCard) el.classList.remove('ink-badge-target', 'ink-badge', 'ink-gloss')
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') || ''
      if (href && !ALLOWED_URI_REGEXP.test(href)) {
        el.removeAttribute('href')
      } else if ((inCard && href) || /^https?:\/\//i.test(href)) {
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
    if (el.tagName === 'MARK' && el.getAttribute('data-mode') === 'gloss' && !el.hasAttribute('data-shape')) {
      el.setAttribute('data-shape', 'dot')
    }
    const shape = el.getAttribute('data-shape')
    const mode = el.getAttribute('data-mode')
    const id = el.getAttribute('data-id')
    if (el.tagName === 'MARK' && BADGE_SHAPES.some(v => v === shape) &&
      BADGE_MODES.some(v => v === mode) && (id === null || /^[\w-]{1,64}$/.test(id))) {
      el.classList.add('ink-badge-target')
    } else {
      for (const attr of ['data-shape','data-mode','data-id','data-body']) el.removeAttribute(attr)
    }
    for (const attr of ['data-badge-id','data-badge-mode','data-badge-from']) el.removeAttribute(attr)
    if (el.tagName === 'MARK') {
      const rawColor = el.getAttribute('data-color')
      if (rawColor !== null) {
        const normalized = normalizeHighlightColor(rawColor)
        if (isHighlightColor(normalized)) {
          el.setAttribute('data-color', normalized)
        } else {
          el.removeAttribute('data-color')
        }
      }
    } else if (el.hasAttribute('data-color')) {
      el.removeAttribute('data-color')
    }
  })
}

ensureDomPurifyHooks()

interface MathSlotEntry {
  tex: string
  displayMode: boolean
  isBlock: boolean
}

function createMathNonce(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().replace(/-/g, '')
  }
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

export interface RenderMarkdownOptions {
  deferPrivateImages?:boolean
  interactiveCheckboxes?: boolean
  omitBadgeBodies?: boolean
  badgeBody?: boolean
}

export function renderMarkdown(markdown: string, options: RenderMarkdownOptions = {}): string {
  const { interactiveCheckboxes = false } = options
  let checkboxIndex = 0
  const nonce = createMathNonce()
  const mathSlots = new Map<string, MathSlotEntry>()
  const abortedCurrencySuffixes = new Set<string>()

  const registerSlot = (entry: MathSlotEntry): string => {
    const key = `${nonce}-${mathSlots.size}`
    mathSlots.set(key, entry)
    return key
  }

  const mathBlockExtension: TokenizerAndRendererExtension = {
    name: 'inkMathBlock',
    level: 'block',
    start(src: string) {
      const idx = findNextBlockMathStart(src, true)
      return idx >= 0 ? idx : undefined
    },
    tokenizer(src: string) {
      const match = matchBlockMathAt(src, 0, { allowBlockquote: false })
      if (!match) return undefined
      return {
        type: 'inkMathBlock',
        raw: src.slice(0, match.rawEnd),
        tex: match.tex,
      }
    },
    renderer(token) {
      const key = registerSlot({
        tex: String((token as { tex?: string }).tex ?? ''),
        displayMode: true,
        isBlock: true,
      })
      return `<div data-ink-math-slot="${key}"></div>\n`
    },
  }

  const mathInlineExtension: TokenizerAndRendererExtension = {
    name: 'inkMathInline',
    level: 'inline',
    start(src: string) {
      const idx = findNextInlineMathStart(src, abortedCurrencySuffixes)
      return idx >= 0 ? idx : undefined
    },
    tokenizer(src: string, tokens) {
      if (src[0] === '\\' && (tokens.at(-1)?.raw.endsWith('\\') || this.lexer.state.inRawBlock))
        return undefined
      if (abortedCurrencySuffixes.has(src)) return undefined
      const scan = scanInlineMathAt(src, 0)
      if (!scan.match) {
        if (scan.currencyAt !== undefined) {
          abortedCurrencySuffixes.add(src.slice(scan.currencyAt))
        }
        return undefined
      }
      return {
        type: 'inkMathInline',
        raw: src.slice(scan.match.from, scan.match.to),
        tex: scan.match.tex,
        displayMode: scan.match.displayMode,
      }
    },
    renderer(token) {
      const t = token as { tex?: string; displayMode?: boolean }
      const key = registerSlot({
        tex: String(t.tex ?? ''),
        displayMode: Boolean(t.displayMode),
        isBlock: false,
      })
      return `<span data-ink-math-slot="${key}"></span>`
    },
  }

  const highlightExtension: TokenizerAndRendererExtension = {
    name: 'inkHighlight',
    level: 'inline',
    start(src: string) {
      const idx = findNextEqualsHighlightStart(src)
      return idx >= 0 ? idx : undefined
    },
    tokenizer(src: string, tokens) {
      const equals = src.startsWith('==')
      if (equals && tokens[tokens.length - 1]?.raw?.endsWith('=')) return
      const outer = equals ? scanEqualsHighlightAt(src, 0)
        : src[0] === '<' ? scanMarkHighlightAt(src, 0) : null
      if (!outer) return
      // Leave ordinary HTML to Marked. Coextensive highlights need only one mark.
      const match = mergeGlossHighlight(src, outer)
      if (!equals && match === outer) return
      return {
        type: 'inkHighlight',
        raw: src.slice(0, match.to),
        prefix: markPrefix(match.color, match.badge),
        tokens: this.lexer.inlineTokens(src.slice(match.innerFrom, match.innerTo)),
      }
    },
    renderer(token) {
      return token.prefix + this.parser.parseInline(token.tokens ?? []) + '</mark>'
    },
  }

  const markedInstance = new Marked({ gfm: true, breaks: true })
  markedInstance.use({
    extensions: [{
      ...rowTokenizer,
      renderer(token) {
        const cells: string[] = token.cells
        const html = cells.map(cell => this.parser.parse(markedInstance.lexer(cell)))
        if (cells.length === 1) return html[0]
        const aspects = cells.map(cell => {
          const size = cell.split('\n').map(line => figureLayout.exec(line)).find(Boolean)
          return Number(size?.[3]) / Number(size?.[4])
        })
        const weights = rowWeights(token.mode, aspects)
        return '<div class="folio-row" data-row-mode="'+token.mode+'" data-columns="'+weights.join(':')+'">' +
          html.map(body => '<figure>'+body+'</figure>').join('') + '</div>'
      },
    }, mathBlockExtension, mathInlineExtension, highlightExtension, wikiExtension],
    tokenizer: emphasisTokenizer,
  })

  const renderer = new Renderer()
  if(options.deferPrivateImages){
    const image=renderer.image.bind(renderer)
    renderer.image=token=>/^(local|sb)-img:\/\//.test(token.href)
      ? image({...token,href:'#'}).replace('src="#"','data-private-image="'+encodeURIComponent(token.href)+'"')
      : image(token)
  }
  const defaultCode = renderer.code.bind(renderer)
  const renderTable = renderer.table.bind(renderer)

  const quote=renderer.blockquote.bind(renderer)
  renderer.blockquote=function(token){
    const match=calloutPrefix.exec(token.text)
    if(!match)return quote(token)
    const type=match[1].toUpperCase() as Callout
    return '<blockquote class="callout callout-'+type+'"><strong class="callout-label">'+callouts[type]+'</strong>'+this.parser.parse(markedInstance.lexer(token.text.slice(match[0].length)))+'</blockquote>'
  }
  renderer.code = function (token) {
    const language = normalizeCodeLanguage(token.lang)
    if (!language) {
      return defaultCode(token)
    }
    const code = token.text.replace(/\n$/, '') + '\n'
    return `<pre><code class="language-${language}">${renderHighlightedCode(
      code,
      language,
    )}</code></pre>\n`
  }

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

  const rawHtml = markedInstance.parse(visibleFigureCaptions(markdown || ''), {
    async: false,
    renderer,
  }) as string

  const sanitized = DOMPurify.sanitize(rawHtml, {
    ALLOWED_URI_REGEXP,
    ADD_ATTR: ['data-wiki', 'data-checkbox-index', 'target', 'rel', 'data-ink-math-slot', 'data-color', 'data-shape', 'data-mode', 'data-id', 'data-body'],
    // The element hook above only admits checkbox inputs. Keep their non-URL type.
    ADD_URI_SAFE_ATTR: ['start', 'type'],
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'svg'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'autofocus',
      ...(options.omitBadgeBodies ? ['data-body'] : []),
      ...(options.badgeBody ? ['data-shape', 'data-mode', 'data-id', 'data-body'] : [])],
  })

  // Only numeric tracks may cross the sanitizer boundary.
  const cleaned = sanitized.replace(/<div class="folio-row" data-row-mode="(auto|[\d:]+)" data-columns="([\d.e+:-]+)"/g, (attr, mode:string, value:string) => {
    const weights = value.split(':').map(Number)
    return weights.length >= 2 && weights.length <= 3 && weights.every(n => Number.isFinite(n) && n > 0)
      ? '<div class="folio-row" data-row-mode="'+mode+'" style="grid-template-columns:'+columns(weights)+'"' : attr
  }).replace(/\sdata-ink-math-slot="([^"]*)"/g, (full, key: string) => {
    return mathSlots.has(key) ? full : ''
  })

  if (mathSlots.size === 0) {
    return cleaned
  }

  return cleaned.replace(
    /<(div|span) data-ink-math-slot="([^"]+)"><\/\1>/g,
    (full, tag: string, key: string) => {
      const entry = mathSlots.get(key)
      if (!entry) return full
      if (entry.isBlock && tag === 'div') {
        return `<div class="ink-math-block">${renderKatexHtml(entry.tex, true)}</div>`
      }
      if (!entry.isBlock && tag === 'span') {
        return `<span class="ink-math-inline">${renderKatexHtml(entry.tex, entry.displayMode)}</span>`
      }
      return full
    },
  )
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

function collectBlockMathLineIndices(markdown: string): Set<number> {
  const lines = markdown.split('\n')
  const excludedRanges: TextRange[] = []
  let fence: FenceState | null = null
  let offset = 0

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const strippedForFence = line.replace(/^(?:\s*>\s?)+/, '')
    const lineEnd = offset + line.length

    if (fence) {
      excludedRanges.push({ from: offset, to: lineEnd })
      if (isFenceClose(strippedForFence, fence)) {
        fence = null
      }
    } else {
      const openFence = parseFenceOpen(strippedForFence)
      if (openFence) {
        fence = openFence
        excludedRanges.push({ from: offset, to: lineEnd })
      }
    }

    offset = lineEnd + 1
  }

  const mathRanges = findMathRanges(markdown, excludedRanges)
  const blockMathLines = new Set<number>()
  const lineStarts: number[] = []
  let pos = 0
  for (const line of lines) {
    lineStarts.push(pos)
    pos += line.length + 1
  }

  const lineIndexAt = (index: number): number => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (lineStarts[mid] <= index) {
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    return Math.max(0, hi)
  }

  for (const m of mathRanges) {
    if (!m.isBlock) continue
    const startLn = lineIndexAt(m.from)
    const endLn = lineIndexAt(m.to)
    for (let ln = startLn; ln <= endLn; ln += 1) {
      blockMathLines.add(ln)
    }
  }

  return blockMathLines
}

function collectInlineCodeAndUrlRanges(text: string): TextRange[] {
  const ranges: TextRange[] = []
  const re = /`[^`\n]+`|https?:\/\/\S+/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    ranges.push({ from: match.index, to: match.index + match[0].length })
  }
  return ranges
}

function replaceMathRanges(text: string, replacer: (tex: string) => string): string {
  const excluded = collectInlineCodeAndUrlRanges(text)
  const matches = findMathRanges(text, excluded)
  if (matches.length === 0) return text
  let out = ''
  let last = 0
  for (const m of matches) {
    out += text.slice(last, m.from)
    out += replacer(m.tex)
    last = m.to
  }
  out += text.slice(last)
  return out
}

/**
 * Toggles the N-th GFM task list checkbox while ignoring fenced code blocks
 * and multi-line `$$ ... $$` math blocks, and supporting optional blockquote (`> `) prefixes.
 */
export function toggleCheckboxAtIndex(markdown: string, targetIndex: number): string {
  if (targetIndex < 0) return markdown
  const lines = markdown.split('\n')
  const blockMathLines = collectBlockMathLineIndices(markdown)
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

    if (blockMathLines.has(i)) {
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
  // Remove math spans, inline code spans, and URLs so `#` inside LaTeX/code/URLs aren't treated as tags
  const withoutMath = replaceMathRanges(withoutFences, () => ' ')
  const cleaned = withoutMath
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

function stripHighlightDelimiters(text: string): string {
  let current = text
  for (let pass = 0; pass < 4; pass += 1) {
    const excluded = collectInlineCodeAndUrlRanges(current)
    const matches = findHighlightRanges(current, excluded)
    if (matches.length === 0) break
    let out = ''
    let last = 0
    for (const m of matches) {
      out += current.slice(last, m.from)
      out += current.slice(m.innerFrom, m.innerTo)
      last = m.to
    }
    out += current.slice(last)
    current = out
  }

  // Strip any remaining multi-line or invalid <mark ...> / </mark> tags outside inline code/URLs
  const excluded = collectInlineCodeAndUrlRanges(current)
  let out = ''
  let last = 0
  for (const r of excluded) {
    out += current.slice(last, r.from).replace(/<\/?mark(?:\s+[^>]*)?>/gi, '')
    out += current.slice(r.from, r.to)
    last = r.to
  }
  out += current.slice(last).replace(/<\/?mark(?:\s+[^>]*)?>/gi, '')
  return out
}

export function extractExcerpt(content: string, maxLen = 110): string {
  const withoutFences = stripFigureLayout(stripFencedCodeBlocks(content))
    .replace(/^<!--foliotip-empty:v1-->[ \t]*$/gm, '')
    .replace(/^[ \t]*(?=[^\n]*\|)\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, row => row.replace(/\|/g, ' '))
  const withoutHighlights = stripHighlightDelimiters(withoutFences.replace(/<\/?mark\b[^>]*>/gi,'').replace(/^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gim,''))
  const plain = plainTextWithMath(withoutHighlights, (text) =>
    text
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/!\[(?:\\.|[^\]\\])*\]\([^\s)]*(?:[ \t]+"(?:\\.|[^"\\])*")?\)/g, '[图片]')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^\s*(?:>\s?)+/gm, '')
      .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, '')
      .replace(/[`*_~]/g, ''),
  )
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
  const withoutFences = replaceMathRanges(stripFencedCodeBlocks(content), () => ' ')
  const localIds = new Set<string>()
  const sbPaths = new Set<string>()

  const regex = privateImagePattern()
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
  const source = markdown || ''
  const lines = source.split('\n')
  const blockMathLines = collectBlockMathLineIndices(source)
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
    if (blockMathLines.has(i)) {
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

// Layout comments belong only to an adjacent image, never to a code sample.
function visibleFigureCaptions(markdown: string) {
  if (!markdown.includes('caption=title-->')) return markdown
  let fence: FenceState | null = null
  const lines = markdown.split(/\r?\n/)
  return lines.map((line, i) => {
    if (fence) {
      if (isFenceClose(line, fence)) fence = null
      return line
    }
    fence = parseFenceOpen(line)
    if (figureLayout.exec(line.trim())?.[5] !== 'title') return line
    const match = /^!\[(?:\\.|[^\]\\])*\]\(\S+[ \t]+"((?:\\.|[^"\\])*)"\)[ \t]*$/.exec(lines[i-1] ?? '')
    if (!match) return line
    // Encode as text before parsing, so a caption cannot introduce Markdown or HTML.
    const text = match[1].replace(/\\(["\\])/g, '$1')
    return line + '\n\n*' + Array.from(text, ch => '&#' + ch.codePointAt(0) + ';').join('') + '*\n'
  }).join('\n')
}

export function stripFigureLayout(markdown: string) {
  let fence: FenceState | null = null
  const lines = markdown.split(/\r?\n/)
  return lines.filter((line,i) => {
    if (fence) {
      if (isFenceClose(line, fence)) fence = null
      return true
    }
    fence = parseFenceOpen(line)
    return !(figureLayout.test(line.trim()) && /^!\[.*\]\(.*\)\s*$/.test(lines[i-1] ?? ''))
  }).join('\n')
}
