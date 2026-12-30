import { parseMarkOpen, scanEqualsHighlightAt, scanMarkHighlightAt } from './highlight'
import { isEscaped, scanInlineMathAt } from './math'

export type FlankMarker = '*' | '_' | '~'

const WHITESPACE_RE = /\s/u
const PUNCT_OR_SYMBOL_RE = /[\p{P}\p{S}]/u
const ASCII_WORD_RE = /[a-zA-Z0-9]/

/**
 * Scripts that do not separate words with spaces (Han/Chinese, Japanese Kana,
 * Korean Hangul, Bopomofo) plus fullwidth alphanumerics used inline in CJK prose.
 */
const CJK_CHAR_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3005-\u3007\u30FC\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFF9F]/u

/**
 * CJK / fullwidth punctuation and typographic quotes/dashes commonly written
 * directly adjacent to emphasis delimiters without surrounding spaces.
 * Intentionally excludes ASCII punctuation (such as `(` and `)`) so Latin math
 * like `a*(b+c) + d*(e+f)` or `x**(n+1) + y**(n+1)` is never misparsed.
 */
const CJK_PUNCT_RE =
  /[\u3001-\u303F\uFE10-\uFE1F\uFE30-\uFE6F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65\uFFE0-\uFFE6\u2013-\u2027\u00AB\u00BB\u00B7]/u

const OPENING_PUNCT_RE = /[\p{Ps}\p{Pi}]/u
const CLOSING_PUNCT_RE = /[\p{Pe}\p{Pf}]/u

const MARK_CLOSE_TAG_END_RE = /<\/mark\s*>$/i

const INLINE_HTML_TAG_RE =
  /^(?:<!--(?:-?>|[\s\S]*?-->)|<\/[a-zA-Z][\w:-]*\s*>|<[a-zA-Z][\w-]*(?:\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?)*\s*\/?>|<\?[\s\S]*?\?>|<![a-zA-Z]+\s[\s\S]*?>|<!\[CDATA\[[\s\S]*?\]\]>)/
const INLINE_AUTOLINK_RE =
  /^<(?:[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s\x00-\x1f<>]*|[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)>/

export function codePointBefore(text: string, index: number): string {
  if (index <= 0) return ''
  const lo = text.charCodeAt(index - 1)
  if (lo >= 0xdc00 && lo <= 0xdfff && index - 2 >= 0) {
    const hi = text.charCodeAt(index - 2)
    if (hi >= 0xd800 && hi <= 0xdbff) {
      return text.slice(index - 2, index)
    }
  }
  return text[index - 1]
}

export function codePointAtPos(text: string, index: number): string {
  if (index < 0 || index >= text.length) return ''
  const hi = text.charCodeAt(index)
  if (hi >= 0xd800 && hi <= 0xdbff && index + 1 < text.length) {
    const lo = text.charCodeAt(index + 1)
    if (lo >= 0xdc00 && lo <= 0xdfff) {
      return text.slice(index, index + 2)
    }
  }
  return text[index]
}

export function findMatchingBacktickClose(text: string, openPos: number): number | null {
  let tickCount = 0
  let p = openPos
  while (p < text.length && text.charCodeAt(p) === 96 /* ` */) {
    tickCount += 1
    p += 1
  }
  if (tickCount === 0) return null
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
 * Matches an inline Markdown link or image (`[label](dest)` / `![alt](dest)`) starting at `pos`.
 * Returns the exclusive end offset, or `null` if no valid inline link/image starts at `pos`.
 */
export function matchInlineLinkAt(text: string, pos: number): number | null {
  let i = pos
  if (i >= text.length) return null
  if (text.charCodeAt(i) === 33 /* ! */) {
    i += 1
  }
  if (i >= text.length || text.charCodeAt(i) !== 91 /* [ */) return null

  // Scan label `[...]`
  i += 1
  let bracketDepth = 1
  while (i < text.length && bracketDepth > 0) {
    const ch = text.charCodeAt(i)
    if (ch === 92 /* \ */) {
      i += 2
      continue
    }
    if (ch === 96 /* ` */) {
      const closeEnd = findMatchingBacktickClose(text, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < text.length && text.charCodeAt(i) === 96) i += 1
      continue
    }
    if (ch === 91 /* [ */) {
      bracketDepth += 1
    } else if (ch === 93 /* ] */) {
      bracketDepth -= 1
    }
    i += 1
  }
  if (bracketDepth !== 0) return null
  if (i >= text.length || text.charCodeAt(i) !== 40 /* ( */) return null

  // Scan destination `(...)`
  i += 1
  while (i < text.length && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) {
    i += 1
  }
  if (i >= text.length) return null

  if (text.charCodeAt(i) === 60 /* < */) {
    i += 1
    while (i < text.length) {
      const ch = text.charCodeAt(i)
      if (ch === 92 /* \ */) {
        i += 2
        continue
      }
      if (ch === 10 /* \n */ || ch === 60 /* < */) return null
      if (ch === 62 /* > */) {
        i += 1
        break
      }
      i += 1
    }
  } else {
    let parenDepth = 0
    while (i < text.length) {
      const ch = text.charCodeAt(i)
      if (ch === 92 /* \ */) {
        i += 2
        continue
      }
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        break
      }
      if (ch === 40 /* ( */) {
        parenDepth += 1
      } else if (ch === 41 /* ) */) {
        if (parenDepth === 0) {
          return i + 1
        }
        parenDepth -= 1
      }
      i += 1
    }
  }

  // Optional whitespace and title `"..."` / `'...'` / `(...)`
  let sawSpace = false
  while (i < text.length && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9 || text.charCodeAt(i) === 10)) {
    sawSpace = true
    i += 1
  }
  if (i < text.length && text.charCodeAt(i) === 41 /* ) */) {
    return i + 1
  }
  if (!sawSpace || i >= text.length) return null

  const quote = text.charCodeAt(i)
  if (quote !== 34 /* " */ && quote !== 39 /* ' */ && quote !== 40 /* ( */) {
    return null
  }
  const closeQuote = quote === 40 ? 41 : quote
  i += 1
  while (i < text.length) {
    const ch = text.charCodeAt(i)
    if (ch === 92 /* \ */) {
      i += 2
      continue
    }
    if (ch === closeQuote) {
      i += 1
      break
    }
    i += 1
  }
  while (i < text.length && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) {
    i += 1
  }
  if (i < text.length && text.charCodeAt(i) === 41 /* ) */) {
    return i + 1
  }
  return null
}

function getLineStartBefore(text: string, pos: number): number {
  const nl = text.lastIndexOf('\n', pos - 1)
  return nl === -1 ? 0 : nl + 1
}

function isInlineMarkupOpenAt(text: string, pos: number): boolean {
  if (pos < 0 || pos >= text.length) return false
  const ch = text.charCodeAt(pos)
  if (ch === 61 /* = */) {
    return scanEqualsHighlightAt(text, pos) !== null
  }
  if (ch === 60 /* < */) {
    return scanMarkHighlightAt(text, pos) !== null || !!parseMarkOpen(text.slice(pos))
  }
  if (ch === 126 /* ~ */) {
    return (
      pos + 1 < text.length &&
      text.charCodeAt(pos + 1) === 126 &&
      (pos + 2 >= text.length || text.charCodeAt(pos + 2) !== 126)
    )
  }
  if (ch === 96 /* ` */) {
    return findMatchingBacktickClose(text, pos) !== null
  }
  if (ch === 36 || ch === 92) {
    return scanInlineMathAt(text, pos).match !== null
  }
  if (ch === 91 /* [ */ || (ch === 33 /* ! */ && text.charCodeAt(pos + 1) === 91)) {
    return matchInlineLinkAt(text, pos) !== null
  }
  return false
}

function isInlineMarkupCloseBefore(text: string, pos: number): boolean {
  if (pos <= 0) return false
  const prev = text.charCodeAt(pos - 1)

  if (prev === 62 /* > */) {
    return MARK_CLOSE_TAG_END_RE.test(text.slice(Math.max(0, pos - 16), pos))
  }

  if (prev === 126 /* ~ */) {
    return (
      pos >= 2 &&
      text.charCodeAt(pos - 2) === 126 &&
      (pos < 3 || text.charCodeAt(pos - 3) !== 126) &&
      !isEscaped(text, pos - 2)
    )
  }

  const lineStart = getLineStartBefore(text, pos)

  if (prev === 61 /* = */) {
    if (pos - lineStart < 5) return false
    if (text.charCodeAt(pos - 2) !== 61) return false
    if (pos - 3 >= lineStart && text.charCodeAt(pos - 3) === 61) return false
    if (isEscaped(text, pos - 2)) return false
    let i = lineStart
    while (i < pos - 2) {
      const ch = text.charCodeAt(i)
      if (ch === 92 /* \ */) {
        const math = scanInlineMathAt(text, i).match
        if (math) {
          i = math.to
          continue
        }
        i += 2
        continue
      }
      if (ch === 96 /* ` */) {
        const closeEnd = findMatchingBacktickClose(text, i)
        i = closeEnd !== null ? closeEnd : i + 1
        continue
      }
      if (ch === 36 /* $ */) {
        const scan = scanInlineMathAt(text, i)
        if (scan.match) {
          i = scan.match.to
          continue
        }
        if (i + 1 < pos && text.charCodeAt(i + 1) === 36) {
          while (i < pos && text.charCodeAt(i) === 36) i += 1
          continue
        }
        i += 1
        continue
      }
      if (ch === 61 /* = */) {
        const m = scanEqualsHighlightAt(text, i)
        if (m) {
          if (m.to === pos) return true
          i = m.to
          continue
        }
        while (i < pos && text.charCodeAt(i) === 61) i += 1
        continue
      }
      i += 1
    }
    return false
  }

  if (prev === 96 /* ` */) {
    let i = lineStart
    while (i < pos) {
      const ch = text.charCodeAt(i)
      if (ch === 92 /* \ */) {
        i += 2
        continue
      }
      if (ch === 96 /* ` */) {
        const closeEnd = findMatchingBacktickClose(text, i)
        if (closeEnd !== null) {
          if (closeEnd === pos) return true
          i = closeEnd
          continue
        }
        while (i < pos && text.charCodeAt(i) === 96) i += 1
        continue
      }
      i += 1
    }
    return false
  }

  if (prev === 36 /* $ */) {
    let i = lineStart
    while (i < pos) {
      const ch = text.charCodeAt(i)
      if (ch === 92 /* \ */) {
        const math = scanInlineMathAt(text, i).match
        if (math) {
          i = math.to
          continue
        }
        i += 2
        continue
      }
      if (ch === 96 /* ` */) {
        const closeEnd = findMatchingBacktickClose(text, i)
        i = closeEnd !== null ? closeEnd : i + 1
        continue
      }
      if (ch === 36 /* $ */) {
        const scan = scanInlineMathAt(text, i)
        if (scan.match) {
          if (scan.match.to === pos) return true
          i = scan.match.to
          continue
        }
      }
      i += 1
    }
    return false
  }

  if (prev === 41 /* ) */) {
    let i = lineStart
    while (i < pos) {
      const ch = text.charCodeAt(i)
      if (ch === 92 /* \ */) {
        i += 2
        continue
      }
      if (ch === 96 /* ` */) {
        const closeEnd = findMatchingBacktickClose(text, i)
        i = closeEnd !== null ? closeEnd : i + 1
        continue
      }
      if (ch === 91 /* [ */ || (ch === 33 /* ! */ && text.charCodeAt(i + 1) === 91)) {
        const end = matchInlineLinkAt(text, i)
        if (end !== null) {
          if (end === pos) return true
          i = end
          continue
        }
      }
      i += 1
    }
    return false
  }

  return false
}

/**
 * Computes CJK-friendly and inline-markup-aware emphasis/strikethrough flanking flags
 * for a delimiter run `[start, end)` within `text`.
 *
 * Shared across Marked preview rendering, CodeMirror 6 / Lezer Live Preview,
 * and the editor formatting state machine so all three stay 100% consistent.
 */
export function computeEmphasisFlanking(
  text: string,
  start: number,
  end: number,
  marker: FlankMarker,
  prevCharOverride?: string,
): { canOpen: boolean; canClose: boolean } {
  const before =
    start === 0 && prevCharOverride !== undefined
      ? prevCharOverride
      : codePointBefore(text, start)
  const after = codePointAtPos(text, end)

  const sBefore = before === '' || WHITESPACE_RE.test(before)
  const sAfter = after === '' || WHITESPACE_RE.test(after)
  const pBefore = before !== '' && PUNCT_OR_SYMBOL_RE.test(before)
  const pAfter = after !== '' && PUNCT_OR_SYMBOL_RE.test(after)

  if (marker === '_') {
    const rawLeft = !sAfter && (!pAfter || sBefore || pBefore)
    const rawRight = !sBefore && (!pBefore || sAfter || pAfter)
    return {
      canOpen: rawLeft && (!rawRight || pBefore) && !ASCII_WORD_RE.test(before),
      canClose: rawRight && (!rawLeft || pAfter) && !ASCII_WORD_RE.test(after),
    }
  }

  const cjkBefore = before !== '' && CJK_CHAR_RE.test(before)
  const cjkAfter = after !== '' && CJK_CHAR_RE.test(after)
  const cjkPunctBefore = before !== '' && CJK_PUNCT_RE.test(before)
  const cjkPunctAfter = after !== '' && CJK_PUNCT_RE.test(after)

  const leftByStandard = !pAfter || sBefore || pBefore
  const leftByCjk = cjkBefore || (cjkPunctAfter && !CLOSING_PUNCT_RE.test(after))
  const leftByMarkup = !leftByStandard && !leftByCjk && pAfter && isInlineMarkupOpenAt(text, end)

  const rightByStandard = !pBefore || sAfter || pAfter
  const rightByCjk = cjkAfter || (cjkPunctBefore && !OPENING_PUNCT_RE.test(before))
  const rightByMarkup =
    !rightByStandard && !rightByCjk && pBefore && isInlineMarkupCloseBefore(text, start)

  const canOpen = !sAfter && (leftByStandard || leftByCjk || leftByMarkup)
  const canClose = !sBefore && (rightByStandard || rightByCjk || rightByMarkup)

  return { canOpen, canClose }
}

export interface AsteriskEmphasisScanResult {
  /** Number of leading `*` characters at index 0 that could not be matched. */
  unmatchedPrefix: number
  /** The outermost matched emphasis span starting at `unmatchedPrefix`, if any. */
  match: {
    openStart: number
    closeEnd: number
    size: 1 | 2
  } | null
}

interface StackDelimiter {
  start: number
  end: number
  origLen: number
  rem: number
  canOpen: boolean
  canClose: boolean
}

/**
 * Resolves CommonMark + CJK-friendly + inline-markup-aware `*` emphasis starting
 * at index 0 of `src` using a true delimiter stack.
 *
 * Used by Marked's custom `emStrong` tokenizer to replace Marked's regex-based
 * asterisk matcher, ensuring exact parity with CodeMirror Live Preview.
 */
export function scanAsteriskEmphasisFromStart(
  src: string,
  prevChar: string,
): AsteriskEmphasisScanResult | null {
  if (!src || src.charCodeAt(0) !== 42 /* * */) return null

  let firstEnd = 1
  while (firstEnd < src.length && src.charCodeAt(firstEnd) === 42) {
    firstEnd += 1
  }

  const firstFlank = computeEmphasisFlanking(src, 0, firstEnd, '*', prevChar)
  if (!firstFlank.canOpen) {
    return { unmatchedPrefix: firstEnd, match: null }
  }

  const root: StackDelimiter = {
    start: 0,
    end: firstEnd,
    origLen: firstEnd,
    rem: firstEnd,
    canOpen: true,
    canClose: firstFlank.canClose,
  }
  const openers: StackDelimiter[] = [root]
  let rootOutermost: { openStart: number; closeEnd: number; size: 1 | 2 } | null = null

  let i = firstEnd
  while (i < src.length && root.rem > 0) {
    const ch = src.charCodeAt(i)

    if (ch === 92 /* \ */) {
      const math = scanInlineMathAt(src, i).match
      if (math) {
        i = math.to
        continue
      }
      if (i + 1 < src.length && src.charCodeAt(i + 1) !== 10 /* \n */) {
        i += 2
      } else {
        i += 1
      }
      continue
    }

    if (ch === 96 /* ` */) {
      const closeEnd = findMatchingBacktickClose(src, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < src.length && src.charCodeAt(i) === 96) i += 1
      continue
    }

    if (ch === 36 /* $ */) {
      const scan = scanInlineMathAt(src, i)
      if (scan.match) {
        i = scan.match.to
        continue
      }
      if (i + 1 < src.length && src.charCodeAt(i + 1) === 36) {
        while (i < src.length && src.charCodeAt(i) === 36) i += 1
        continue
      }
      i += 1
      continue
    }

    if (ch === 60 /* < */) {
      const tail = src.slice(i)
      const autoMatch = INLINE_AUTOLINK_RE.exec(tail)
      if (autoMatch) {
        i += autoMatch[0].length
        continue
      }
      const tagMatch = INLINE_HTML_TAG_RE.exec(tail)
      if (tagMatch) {
        i += tagMatch[0].length
        continue
      }
      i += 1
      continue
    }

    if (ch === 91 /* [ */ || (ch === 33 /* ! */ && src.charCodeAt(i + 1) === 91)) {
      const linkEnd = matchInlineLinkAt(src, i)
      if (linkEnd !== null) {
        i = linkEnd
        continue
      }
      i += 1
      continue
    }

    if (ch === 42 /* * */) {
      let runEnd = i + 1
      while (runEnd < src.length && src.charCodeAt(runEnd) === 42) {
        runEnd += 1
      }
      const origLen = runEnd - i
      const flank = computeEmphasisFlanking(src, i, runEnd, '*')
      const token: StackDelimiter = {
        start: i,
        end: runEnd,
        origLen,
        rem: origLen,
        canOpen: flank.canOpen,
        canClose: flank.canClose,
      }

      if (token.canClose && openers.length > 0) {
        while (token.rem > 0 && openers.length > 0) {
          let matchedIdx = -1
          for (let s = openers.length - 1; s >= 0; s -= 1) {
            const opener = openers[s]
            if (opener.rem <= 0) continue
            if (
              (opener.canClose || token.canOpen) &&
              (opener.origLen + token.origLen) % 3 === 0 &&
              (opener.origLen % 3 !== 0 || token.origLen % 3 !== 0)
            ) {
              continue
            }
            matchedIdx = s
            break
          }
          if (matchedIdx < 0) break

          const opener = openers[matchedIdx]
          const use: 1 | 2 = Math.min(2, opener.rem, token.rem) === 2 ? 2 : 1
          const openStart = opener.start + opener.rem - use
          const closeStart = token.end - token.rem
          const closeEnd = closeStart + use

          opener.rem -= use
          token.rem -= use
          token.start = closeEnd

          // Discard any unmatched openers that were between `opener` and `token`
          openers.length = opener.rem === 0 ? matchedIdx : matchedIdx + 1

          if (opener === root) {
            rootOutermost = { openStart, closeEnd, size: use }
            if (root.rem === 0) break
          }
        }
      }

      if (root.rem > 0 && token.rem > 0 && token.canOpen) {
        openers.push(token)
      }

      i = runEnd
      continue
    }

    i += 1
  }

  return {
    unmatchedPrefix: root.rem,
    match: rootOutermost,
  }
}
