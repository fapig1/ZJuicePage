import katex from 'katex'
import { escapeHtml } from './utils'

export interface TextRange {
  from: number
  to: number
}

export interface MathMatch {
  from: number
  to: number
  tex: string
  displayMode: boolean
  isBlock: boolean
  delimLen: 1 | 2
}

export interface BlockMathResult extends MathMatch {
  rawEnd: number
}

export type InlineMathScanResult =
  | { match: MathMatch; skipTo?: undefined }
  | { match: null; skipTo?: number; currencyAt?: number }

export function renderKatexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      trust: false,
      strict: 'ignore',
      maxExpand: 1000,
      maxSize: 100,
    })
  } catch {
    return `<span class="katex-error">${escapeHtml(tex)}</span>`
  }
}

export function isEscaped(text: string, index: number): boolean {
  let backslashes = 0
  let i = index - 1
  while (i >= 0 && text.charCodeAt(i) === 92 /* \ */) {
    backslashes += 1
    i -= 1
  }
  return backslashes % 2 === 1
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

function rangesOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom < bTo && aTo > bFrom
}

function isRangeExcluded(from: number, to: number, excludedRanges?: TextRange[]): boolean {
  if (!excludedRanges || excludedRanges.length === 0) return false
  for (const r of excludedRanges) {
    if (rangesOverlap(from, to, r.from, r.to)) return true
  }
  return false
}

function getLineEnd(text: string, lineStart: number): { contentEnd: number; nextLineStart: number } {
  const nl = text.indexOf('\n', lineStart)
  if (nl === -1) {
    const contentEnd =
      text.length > lineStart && text.charCodeAt(text.length - 1) === 13 ? text.length - 1 : text.length
    return { contentEnd, nextLineStart: text.length }
  }
  const contentEnd = nl > lineStart && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl
  return { contentEnd, nextLineStart: nl + 1 }
}

const BQ_PREFIX_RE = /^((?:[ \t]{0,3}>[ \t]?)*)/

function parseBlockquotePrefix(line: string): { prefixLen: number; depth: number } {
  const match = BQ_PREFIX_RE.exec(line)
  if (!match || !match[1]) return { prefixLen: 0, depth: 0 }
  let depth = 0
  for (let i = 0; i < match[1].length; i += 1) {
    if (match[1].charCodeAt(i) === 62 /* > */) depth += 1
  }
  return { prefixLen: match[1].length, depth }
}

function stripBlockquoteLevels(line: string, depth: number): string {
  if (depth <= 0) return line
  let pos = 0
  let remaining = depth
  while (remaining > 0 && pos < line.length) {
    let ws = 0
    while (ws < 3 && pos + ws < line.length) {
      const ch = line.charCodeAt(pos + ws)
      if (ch === 32 || ch === 9) {
        ws += 1
      } else {
        break
      }
    }
    if (pos + ws < line.length && line.charCodeAt(pos + ws) === 62 /* > */) {
      pos += ws + 1
      if (pos < line.length && (line.charCodeAt(pos) === 32 || line.charCodeAt(pos) === 9)) {
        pos += 1
      }
      remaining -= 1
    } else {
      break
    }
  }
  return line.slice(pos)
}

function leadingIndentWidth(line: string, startPos: number): number {
  let pos = startPos
  while (pos < line.length) {
    const ch = line.charCodeAt(pos)
    if (ch === 32) {
      pos += 1
    } else {
      break
    }
  }
  return pos - startPos
}

/**
 * Matches a standalone single-line or multi-line `$$ ... $$` block starting at `lineStart`.
 * Supports optional matching blockquote prefixes (`> `) when `allowBlockquote` is true.
 */
export function matchBlockMathAt(
  text: string,
  lineStart: number,
  options: { allowBlockquote?: boolean; input?: boolean } = {},
): BlockMathResult | null {
  const { allowBlockquote = true } = options
  if (lineStart >= text.length) return null

  const { contentEnd, nextLineStart } = getLineEnd(text, lineStart)
  const firstLine = text.slice(lineStart, contentEnd)
  const bq = allowBlockquote ? parseBlockquotePrefix(firstLine) : { prefixLen: 0, depth: 0 }
  const indent = leadingIndentWidth(firstLine, bq.prefixLen)
  if (indent > 3) return null

  const afterIndent = bq.prefixLen + indent
  const bracket = firstLine.startsWith('\\[', afterIndent)
  // Persisted Markdown escapes ordinary brackets this way. Only explicit input
  // accepts same-line pairs. Trailing spaces may encode a Markdown hard break.
  if (bracket && !options.input && firstLine.length !== afterIndent + 2) return null
  // Validate the entire run before consuming one pair. Marked will ask for the next
  // token at rawEnd, giving every formula its own source snapshot and node.
  if (bracket && firstLine.slice(afterIndent + 2).trim()) {
    let pos = afterIndent
    let first: MathMatch | undefined
    let rawEnd = nextLineStart
    while (pos < firstLine.length) {
      if (!firstLine.startsWith('\\[', pos)) return null
      const pair = scanInlineMathAt(firstLine, pos, true).match
      if (!pair) return null
      pos = pair.to
      while (/[ \t]/.test(firstLine.charAt(pos))) pos++
      if (!first && pos < firstLine.length) rawEnd = lineStart + pos
      first ??= pair
    }
    if (!first) return null
    return {
      ...first,
      from: lineStart,
      to: rawEnd === nextLineStart ? contentEnd : rawEnd,
      displayMode: true,
      isBlock: true,
      rawEnd,
    }
  }
  if (!bracket && !firstLine.startsWith('$$', afterIndent)) return null

  // Case 1: standalone single-line `$$ ... $$`
  const afterOpen = afterIndent + 2
  const rest = firstLine.slice(afterOpen)
  if (rest.trim().length > 0) {
    // Reject `$$$` opening
    if (firstLine.charCodeAt(afterOpen) === 36) return null
    let i = afterOpen
    while (i + 1 < firstLine.length) {
      if (
        firstLine.charCodeAt(i) === 36 &&
        firstLine.charCodeAt(i + 1) === 36 &&
        !isEscaped(firstLine, i)
      ) {
        const inner = firstLine.slice(afterOpen, i)
        const trailing = firstLine.slice(i + 2)
        if (inner.trim().length > 0 && /^[ \t]*$/.test(trailing)) {
          return {
            from: lineStart,
            to: contentEnd,
            rawEnd: nextLineStart,
            tex: inner,
            displayMode: true,
            isBlock: true,
            delimLen: 2,
          }
        }
        // Either empty body or extra tokens after closing `$$` (e.g. `$$a$$ $$b$$`)
        return null
      }
      i += 1
    }
    return null
  }

  // Case 2: standalone multi-line `$$ ... $$`
  if (nextLineStart >= text.length) return null

  const bodyLines: string[] = []
  let cursor = nextLineStart
  while (cursor < text.length) {
    const lineInfo = getLineEnd(text, cursor)
    const line = text.slice(cursor, lineInfo.contentEnd)
    const lineBq = allowBlockquote ? parseBlockquotePrefix(line) : { prefixLen: 0, depth: 0 }

    if (lineBq.depth === bq.depth) {
      const closeIndent = leadingIndentWidth(line, lineBq.prefixLen)
      if (closeIndent <= 3) {
        const closePos = lineBq.prefixLen + closeIndent
        if (
          closePos + 1 < line.length &&
          line.startsWith(bracket ? '\\]' : '$$', closePos) &&
          /^[ \t]*$/.test(line.slice(closePos + 2))
        ) {
          const tex = bodyLines.join('\n')
          if (tex.trim().length === 0) return null
          return {
            from: lineStart,
            to: lineInfo.contentEnd,
            rawEnd: lineInfo.nextLineStart,
            tex,
            displayMode: true,
            isBlock: true,
            delimLen: 2,
          }
        }
      }
    } else if (bq.depth > 0 && lineBq.depth < bq.depth) {
      // Left the enclosing blockquote before closing `$$`
      return null
    }

    bodyLines.push(bq.depth > 0 ? stripBlockquoteLevels(line, bq.depth) : line)
    cursor = lineInfo.nextLineStart
  }

  return null
}

/**
 * Attempts to scan inline `$ ... $` or mid-line `$$ ... $$` starting at `start` in `text`.
 * Enforces currency non-swallowing guards: if an unescaped `$` immediately followed by `[0-9]`
 * is encountered while scanning a `$ ... $` candidate, the candidate is immediately aborted.
 */
export function scanInlineMathAt(text: string, start: number, input = false): InlineMathScanResult {
  if (start < 0 || start >= text.length) return { match: null }
  if (text[start] === '\\' && text[start - 1] !== '\\') {
    const close = input && text[start + 1] === '[' ? ']' : text[start + 1] === '(' ? ')' : ''
    if (!close) return { match: null }
    for (let i = start + 2; i < text.length && !/[\r\n]/.test(text[i]); i++) {
      if (text[i] !== '\\' || text[i + 1] !== close || isEscaped(text, i)) continue
      const tex = text.slice(start + 2, i)
      if (!tex.trim()) break
      return {
        match: { from: start, to: i + 2, tex, displayMode: false, isBlock: false, delimLen: 2 },
      }
    }
    return { match: null }
  }
  if (text.charCodeAt(start) !== 36 /* $ */) return { match: null }
  if (isEscaped(text, start)) return { match: null }

  const isDouble = start + 1 < text.length && text.charCodeAt(start + 1) === 36
  if (isDouble) {
    // Reject `$$$`
    if (start + 2 < text.length && text.charCodeAt(start + 2) === 36) {
      return { match: null }
    }
    let i = start + 2
    while (i + 1 < text.length) {
      const ch = text.charCodeAt(i)
      if (ch === 10 /* \n */) return { match: null }
      if (ch === 36 && text.charCodeAt(i + 1) === 36 && !isEscaped(text, i)) {
        const tex = text.slice(start + 2, i)
        if (tex.trim().length === 0) return { match: null }
        return {
          match: {
            from: start,
            to: i + 2,
            tex,
            displayMode: true,
            isBlock: false,
            delimLen: 2,
          },
        }
      }
      i += 1
    }
    return { match: null }
  }

  // Single `$ ... $` (single-line only, spaces inside delimiters allowed)
  let i = start + 1
  while (i < text.length) {
    const ch = text.charCodeAt(i)
    if (ch === 10 /* \n */) return { match: null }
    if (ch === 36 && !isEscaped(text, i)) {
      const nextCode = i + 1 < text.length ? text.charCodeAt(i + 1) : -1
      // Currency non-swallowing guard: abort immediately on unescaped `$` followed by `[0-9]`
      if (nextCode !== -1 && isAsciiDigit(nextCode)) {
        return { match: null, skipTo: i + 1, currencyAt: i }
      }
      // Closing `$` must not be followed by another `$`
      if (nextCode === 36) {
        return { match: null }
      }
      // If preceded by whitespace and immediately followed by an ASCII letter or `\`,
      // treat `i` as the opener of a subsequent math span (e.g. `It costs $5. Formula: $a$.`).
      if (i > start + 1 && nextCode !== -1) {
        const prevCode = text.charCodeAt(i - 1)
        const isPrevWhitespace = prevCode === 32 /* space */ || prevCode === 9 /* tab */
        const isNextOpener =
          (nextCode >= 65 && nextCode <= 90) /* A-Z */ ||
          (nextCode >= 97 && nextCode <= 122) /* a-z */ ||
          nextCode === 92 /* \ */
        if (isPrevWhitespace && isNextOpener) {
          return { match: null, skipTo: i }
        }
      }
      const tex = text.slice(start + 1, i)
      if (tex.trim().length === 0) {
        return { match: null }
      }
      return {
        match: {
          from: start,
          to: i + 1,
          tex,
          displayMode: false,
          isBlock: false,
          delimLen: 1,
        },
      }
    }
    i += 1
  }

  return { match: null }
}

function findMatchingBacktickClose(text: string, openPos: number): number | null {
  let tickCount = 0
  let p = openPos
  while (p < text.length && text.charCodeAt(p) === 96 /* ` */) {
    tickCount += 1
    p += 1
  }
  while (p < text.length) {
    if (text.charCodeAt(p) === 96) {
      let run = 0
      while (p + run < text.length && text.charCodeAt(p + run) === 96) {
        run += 1
      }
      if (run === tickCount) {
        return p + run
      }
      p += run
    } else {
      p += 1
    }
  }
  return null
}

/**
 * Finds the next valid inline math start index in `src`, skipping escaped characters,
 * inline code spans, and aborted currency `$` suffixes.
 * Used by Marked's `mathInline.start(src)`.
 */
export function findNextInlineMathStart(
  src: string,
  abortedCurrencySuffixes?: Set<string>,
): number {
  let i = 0
  while (i < src.length) {
    const ch = src.charCodeAt(i)
    if (ch === 92 /* \ */) {
      const match = scanInlineMathAt(src, i).match
      if (match) return i
      i += 2
      continue
    }
    if (ch === 96 /* ` */) {
      const closeEnd = findMatchingBacktickClose(src, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < src.length && src.charCodeAt(i) === 96) {
        i += 1
      }
      continue
    }
    if (ch === 36 /* $ */) {
      if (abortedCurrencySuffixes?.has(src.slice(i))) {
        i += 1
        continue
      }
      const scan = scanInlineMathAt(src, i)
      if (scan.match) {
        return i
      }
      if (scan.currencyAt !== undefined) {
        abortedCurrencySuffixes?.add(src.slice(scan.currencyAt))
      }
      if (scan.skipTo !== undefined) {
        i = scan.skipTo
        continue
      }
      // If `$$` failed, skip the run of `$` so we don't try inside `$$$`
      if (i + 1 < src.length && src.charCodeAt(i + 1) === 36) {
        while (i < src.length && src.charCodeAt(i) === 36) {
          i += 1
        }
        continue
      }
    }
    i += 1
  }
  return -1
}

function parseFenceMarker(line: string): { char: '`' | '~'; length: number } | null {
  const match = line.match(/^(?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3}(`{3,}|~{3,})/)
  if (!match) return null
  const seq = match[1]
  const char = seq[0] as '`' | '~'
  if (char === '`' && line.slice(match[0].length).includes('`')) return null
  return { char, length: seq.length }
}

function isFenceClosingLine(line: string, fence: { char: '`' | '~'; length: number }): boolean {
  const match = line.match(/^(?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/)
  if (!match) return false
  const seq = match[1]
  return seq[0] === fence.char && seq.length >= fence.length
}

/**
 * Finds all valid inline math matches on a single textblock string, skipping escaped
 * characters, inline backtick code spans, and aborted currency `$` suffixes.
 */
export function findInlineMathMatches(text: string, input = false): MathMatch[] {
  const results: MathMatch[] = []
  const abortedCurrencySuffixes = new Set<string>()
  let i = 0
  while (i < text.length) {
    const ch = text.charCodeAt(i)
    if (ch === 92 /* \ */) {
      const match = scanInlineMathAt(text, i, input).match
      if (match) {
        results.push(match)
        i = match.to
        continue
      }
      i += 2
      continue
    }
    if (ch === 96 /* ` */) {
      const closeEnd = findMatchingBacktickClose(text, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < text.length && text.charCodeAt(i) === 96) {
        i += 1
      }
      continue
    }
    if (ch === 36 /* $ */) {
      if (abortedCurrencySuffixes.has(text.slice(i))) {
        i += 1
        continue
      }
      const scan = scanInlineMathAt(text, i)
      if (scan.match) {
        results.push(scan.match)
        i = scan.match.to
        continue
      }
      if (scan.currencyAt !== undefined) {
        abortedCurrencySuffixes.add(text.slice(scan.currencyAt))
      }
      if (scan.skipTo !== undefined) {
        i = scan.skipTo
        continue
      }
      if (i + 1 < text.length && text.charCodeAt(i + 1) === 36) {
        while (i < text.length && text.charCodeAt(i) === 36) {
          i += 1
        }
        continue
      }
    }
    i += 1
  }
  return results
}

/**
 * Finds the next valid standalone block math start index in `src`, skipping fenced code blocks.
 * Used by Marked's `mathBlock.start(src)`.
 */
export function findNextBlockMathStart(
  src: string,
  skipPartialLine = false,
  input = false,
): number {
  let lineStart = 0
  let fence: { char: '`' | '~'; length: number } | null = null

  while (lineStart < src.length) {
    const { contentEnd, nextLineStart } = getLineEnd(src, lineStart)
    const line = src.slice(lineStart, contentEnd)

    if (fence) {
      if (isFenceClosingLine(line, fence)) {
        fence = null
      }
      lineStart = nextLineStart
      continue
    }

    const openFence = parseFenceMarker(line)
    if (openFence) {
      fence = openFence
      lineStart = nextLineStart
      continue
    }

    const match = matchBlockMathAt(src, lineStart, { allowBlockquote: false, input })
    // Marked passes the paragraph suffix without its first character.
    if (match && (!skipPartialLine || lineStart > 0)) {
      return lineStart
    }

    lineStart = nextLineStart
  }

  return -1
}

/**
 * Scans `docText` and returns all non-overlapping block and inline LaTeX math ranges
 * that do not overlap any range in `excludedRanges`.
 */
export function findMathRanges(
  docText: string,
  excludedRanges: TextRange[] = [],
  input = false,
): MathMatch[] {
  const results: MathMatch[] = []
  let lineStart = 0

  let fence: ReturnType<typeof parseFenceMarker> = null
  const protectedRanges: TextRange[] = []
  for (const hit of docText.matchAll(
    /<(pre|code|div|section|article|aside|details|summary|table|ul|ol|li|p|h[1-6]|header|footer|nav|main|blockquote|script|style|textarea)\b[^>]*>[\s\S]*?<\/\1>|\]\((?:<[^<>\n]*>|(?:\\.|[^\\)\s])+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)/gi,
  )) {
    protectedRanges.push({ from: hit.index!, to: hit.index! + hit[0].length })
  }
  const protectedStart = (pos: number) => isRangeExcluded(pos, pos + 1, protectedRanges)
  let afterBlank = true
  let indentedCode = false
  while (lineStart < docText.length) {
    const { contentEnd, nextLineStart } = getLineEnd(docText, lineStart)

    const line = docText.slice(lineStart, contentEnd)
    const openFence = parseFenceMarker(line)
    indentedCode =
      (afterBlank || indentedCode) &&
      /^(?:    |\t)/.test(line) &&
      !/^\s*(?:[-*+]|\d+[.)])\s/.test(line)
    afterBlank = !line.trim()
    if (fence || openFence || indentedCode) {
      fence = fence ? (isFenceClosingLine(line, fence) ? null : fence) : openFence
      lineStart = nextLineStart
      continue
    }
    // Try standalone block math first (single-line or multi-line, optional blockquote prefix)
    const blockMatch = matchBlockMathAt(docText, lineStart, { allowBlockquote: true, input })
    if (
      blockMatch &&
      !protectedStart(blockMatch.from) &&
      !isRangeExcluded(blockMatch.from, blockMatch.to, excludedRanges)
    ) {
      results.push({
        from: blockMatch.from,
        to: blockMatch.to,
        tex: blockMatch.tex,
        displayMode: true,
        isBlock: true,
        delimLen: 2,
      })
      lineStart = blockMatch.rawEnd
      continue
    }

    // Scan current line for inline `$ ... $` and mid-line `$$ ... $$`
    let i = lineStart
    while (i < contentEnd) {
      if (docText.charCodeAt(i) === 96 && !isEscaped(docText, i)) {
        const end = findMatchingBacktickClose(docText.slice(0, contentEnd), i)
        if (end !== null) i = end
        else while (docText.charCodeAt(i) === 96) i++
        continue
      }
      if (docText[i] === '$' || docText[i] === '\\') {
        const scan = scanInlineMathAt(docText, i, input)
        if (scan.match && scan.match.to <= contentEnd) {
          if (
            !protectedStart(i) &&
            !isRangeExcluded(scan.match.from, scan.match.to, excludedRanges)
          ) {
            results.push(scan.match)
            i = scan.match.to
            continue
          }
          // Skip past the excluded opening `$` (don't swallow valid math after an excluded span)
          i += 1
          continue
        }
        if (scan.skipTo !== undefined && scan.skipTo <= contentEnd) {
          // Only jump past currency `$` if the candidate opening `$` itself wasn't excluded
          if (!isRangeExcluded(i, i + 1, excludedRanges)) {
            i = scan.skipTo
            continue
          }
        }
        if (docText[i] === '$' && i + 1 < contentEnd && docText.charCodeAt(i + 1) === 36) {
          while (i < contentEnd && docText.charCodeAt(i) === 36) {
            i += 1
          }
          continue
        }
      }
      i += 1
    }

    lineStart = nextLineStart
  }

  return results
}

/** Keep TeX opaque while removing prose markup from snippets and search text. */
export function plainTextWithMath(source: string, clean: (text: string) => string): string {
  const ranges = findMathRanges(source)
  if (!ranges.length) return clean(source)
  // A link/image cleanup can discard a whole slot. Restore by index, not order.
  let sentinel = '\uE000'
  while (source.includes(sentinel)) sentinel += sentinel
  let masked = ''
  let last = 0
  for (const [index, match] of ranges.entries()) {
    const slot = sentinel + index + sentinel
    masked += source.slice(last, match.from) + (match.isBlock ? ' ' + slot + ' ' : slot)
    last = match.to
  }
  return clean(masked + source.slice(last)).replace(
    new RegExp(sentinel + '(\\d+)' + sentinel, 'g'),
    (raw, index) => ranges[Number(index)]?.tex.trim() ?? raw,
  )
}
