import { type TextRange, isEscaped, scanInlineMathAt } from './math'

export type HighlightColor = 'yellow' | 'red' | 'blue' | 'green' | 'purple' | 'orange'

export interface HighlightPaletteItem {
  id: HighlightColor
  label: string
  hint: string
  swatch: string
}

export const HIGHLIGHT_PALETTE: readonly HighlightPaletteItem[] = [
  { id: 'yellow', label: '荧光黄', hint: '重点', swatch: '#f5d24e' },
  { id: 'red', label: '珊瑚红', hint: '警示', swatch: '#f28b82' },
  { id: 'blue', label: '天空蓝', hint: '参考', swatch: '#7cb7f8' },
  { id: 'green', label: '薄荷绿', hint: '结论', swatch: '#7bd89f' },
  { id: 'purple', label: '丁香紫', hint: '灵感', swatch: '#b996f6' },
  { id: 'orange', label: '暖橘橙', hint: '备注', swatch: '#f7b267' },
]

export const ALLOWED_HIGHLIGHT_COLORS: ReadonlySet<HighlightColor> = new Set(
  HIGHLIGHT_PALETTE.map((item) => item.id),
)

export function isHighlightColor(v: string): v is HighlightColor {
  return ALLOWED_HIGHLIGHT_COLORS.has(v as HighlightColor)
}

export interface HighlightMatch {
  from: number
  to: number
  innerFrom: number
  innerTo: number
  color: HighlightColor
  syntax: 'equals' | 'mark'
}

const MARK_OPEN_TAG_RE =
  /^<mark(?:\s+data-color\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?\s*>/i
const MARK_NESTED_OPEN_RE = /^<mark(?:\s+[^>]*)?>/i
const MARK_CLOSE_TAG_RE = /^<\/mark\s*>/i

function rangesOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom < bTo && aTo > bFrom
}

function isRangeOverlappingExcluded(
  from: number,
  to: number,
  excludedRanges?: TextRange[],
): boolean {
  if (!excludedRanges || excludedRanges.length === 0) return false
  for (const r of excludedRanges) {
    if (rangesOverlap(from, to, r.from, r.to)) return true
  }
  return false
}

function getExcludedEndAt(pos: number, excludedRanges?: TextRange[]): number | null {
  if (!excludedRanges || excludedRanges.length === 0) return null
  let maxTo: number | null = null
  for (const r of excludedRanges) {
    if (pos >= r.from && pos < r.to) {
      if (maxTo === null || r.to > maxTo) {
        maxTo = r.to
      }
    }
  }
  return maxTo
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

function skipEqualsRun(text: string, start: number): number {
  let i = start
  while (i < text.length && text.charCodeAt(i) === 61 /* = */) {
    i += 1
  }
  return i
}

/**
 * Attempts to match a single-line `==...==` highlight starting at `start` in `src`.
 * Rejects escaped openers/closers (`\==`), runs of 3+ `=` (`===`, `====`), and empty/whitespace bodies.
 * Skips inline code spans and inline math spans inside the body.
 */
export function scanEqualsHighlightAt(src: string, start: number): HighlightMatch | null {
  if (start < 0 || start + 1 >= src.length) return null
  if (src.charCodeAt(start) !== 61 /* = */ || src.charCodeAt(start + 1) !== 61) return null
  if (isEscaped(src, start)) return null
  if (start > 0 && src.charCodeAt(start - 1) === 61) return null
  if (start + 2 < src.length && src.charCodeAt(start + 2) === 61) return null

  let i = start + 2
  while (i < src.length) {
    const ch = src.charCodeAt(i)
    if (ch === 10 /* \n */ || ch === 13 /* \r */) return null
    if (ch === 92 /* \ */) {
      if (i + 1 < src.length) {
        const nextCh = src.charCodeAt(i + 1)
        if (nextCh === 10 /* \n */ || nextCh === 13 /* \r */) return null
      }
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
      const scan = scanInlineMathAt(src, i)
      if (scan.match) {
        i = scan.match.to
        continue
      }
      if (i + 1 < src.length && src.charCodeAt(i + 1) === 36) {
        while (i < src.length && src.charCodeAt(i) === 36) {
          i += 1
        }
        continue
      }
      i += 1
      continue
    }
    if (ch === 61 /* = */) {
      const runEnd = skipEqualsRun(src, i)
      if (runEnd - i === 2) {
        const inner = src.slice(start + 2, i)
        if (inner.trim().length === 0) return null
        return {
          from: start,
          to: runEnd,
          innerFrom: start + 2,
          innerTo: i,
          color: 'yellow',
          syntax: 'equals',
        }
      }
      i = runEnd
      continue
    }
    i += 1
  }

  return null
}

/**
 * Finds the next valid `==...==` highlight start index in `src`,
 * skipping escaped characters, inline code spans, and inline math `$...$`.
 * Used by Marked's `inkHighlight.start(src)`.
 */
export function findNextEqualsHighlightStart(src: string): number {
  let i = 0
  while (i < src.length) {
    const ch = src.charCodeAt(i)
    if (ch === 92 /* \ */) {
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
      const scan = scanInlineMathAt(src, i)
      if (scan.match) {
        i = scan.match.to
        continue
      }
      if (i + 1 < src.length && src.charCodeAt(i + 1) === 36) {
        while (i < src.length && src.charCodeAt(i) === 36) {
          i += 1
        }
        continue
      }
      i += 1
      continue
    }
    if (ch === 61 /* = */) {
      const runEnd = skipEqualsRun(src, i)
      if (runEnd - i === 2 && scanEqualsHighlightAt(src, i)) {
        return i
      }
      i = runEnd
      continue
    }
    i += 1
  }
  return -1
}

/**
 * Attempts to match a single-line `<mark>...</mark>` or `<mark data-color="...">...</mark>`
 * starting at `start` in `src` (case-insensitive tag and attribute name).
 * Tracks nested `<mark>` tags so multi-span wraps stay balanced.
 */
export function scanMarkHighlightAt(src: string, start: number): HighlightMatch | null {
  if (start < 0 || start >= src.length) return null
  if (src.charCodeAt(start) !== 60 /* < */) return null
  if (isEscaped(src, start)) return null

  const openMatch = MARK_OPEN_TAG_RE.exec(src.slice(start))
  if (!openMatch) return null

  const rawAttr = openMatch[1] ?? openMatch[2] ?? openMatch[3]
  let color: HighlightColor = 'yellow'
  if (rawAttr !== undefined) {
    const normalized = rawAttr.trim().toLowerCase()
    if (!isHighlightColor(normalized)) return null
    color = normalized
  }

  const innerFrom = start + openMatch[0].length
  let i = innerFrom
  let depth = 1

  while (i < src.length) {
    const ch = src.charCodeAt(i)
    if (ch === 10 /* \n */ || ch === 13 /* \r */) return null
    if (ch === 92 /* \ */) {
      if (i + 1 < src.length) {
        const nextCh = src.charCodeAt(i + 1)
        if (nextCh === 10 /* \n */ || nextCh === 13 /* \r */) return null
      }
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
      const scan = scanInlineMathAt(src, i)
      if (scan.match) {
        i = scan.match.to
        continue
      }
      if (i + 1 < src.length && src.charCodeAt(i + 1) === 36) {
        while (i < src.length && src.charCodeAt(i) === 36) {
          i += 1
        }
        continue
      }
      i += 1
      continue
    }
    if (ch === 60 /* < */) {
      const tail = src.slice(i)
      const closeMatch = MARK_CLOSE_TAG_RE.exec(tail)
      if (closeMatch) {
        depth -= 1
        if (depth === 0) {
          const inner = src.slice(innerFrom, i)
          if (inner.trim().length === 0) return null
          return {
            from: start,
            to: i + closeMatch[0].length,
            innerFrom,
            innerTo: i,
            color,
            syntax: 'mark',
          }
        }
        i += closeMatch[0].length
        continue
      }
      const nestedOpenMatch = MARK_NESTED_OPEN_RE.exec(tail)
      if (nestedOpenMatch) {
        depth += 1
        i += nestedOpenMatch[0].length
        continue
      }
    }
    i += 1
  }

  return null
}

/**
 * Scans `docText` returning sorted, non-overlapping highlight matches (`==...==` and `<mark ...>...</mark>`)
 * whose opening and closing delimiters do not overlap any range in `excludedRanges`.
 * Highlights may cleanly enclose inline code, URLs, or inline math spans.
 */
export function findHighlightRanges(
  docText: string,
  excludedRanges: TextRange[] = [],
): HighlightMatch[] {
  const results: HighlightMatch[] = []
  let i = 0

  while (i < docText.length) {
    const excludedEnd = getExcludedEndAt(i, excludedRanges)
    if (excludedEnd !== null) {
      i = excludedEnd
      continue
    }
    const ch = docText.charCodeAt(i)
    if (ch === 92 /* \ */) {
      i += 2
      continue
    }
    if (ch === 96 /* ` */) {
      const closeEnd = findMatchingBacktickClose(docText, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < docText.length && docText.charCodeAt(i) === 96) {
        i += 1
      }
      continue
    }
    if (ch === 36 /* $ */) {
      const scan = scanInlineMathAt(docText, i)
      if (scan.match) {
        i = scan.match.to
        continue
      }
      if (i + 1 < docText.length && docText.charCodeAt(i + 1) === 36) {
        while (i < docText.length && docText.charCodeAt(i) === 36) {
          i += 1
        }
        continue
      }
      i += 1
      continue
    }
    if (ch === 61 /* = */) {
      const runEnd = skipEqualsRun(docText, i)
      if (runEnd - i === 2) {
        const match = scanEqualsHighlightAt(docText, i)
        if (match) {
          const openExcluded = isRangeOverlappingExcluded(
            match.from,
            match.innerFrom,
            excludedRanges,
          )
          const closeExcluded = isRangeOverlappingExcluded(
            match.innerTo,
            match.to,
            excludedRanges,
          )
          if (!openExcluded && !closeExcluded) {
            results.push(match)
            i = match.to
            continue
          }
          i += 1
          continue
        }
      }
      i = runEnd
      continue
    }
    if (ch === 60 /* < */) {
      const match = scanMarkHighlightAt(docText, i)
      if (match) {
        const openExcluded = isRangeOverlappingExcluded(
          match.from,
          match.innerFrom,
          excludedRanges,
        )
        const closeExcluded = isRangeOverlappingExcluded(
          match.innerTo,
          match.to,
          excludedRanges,
        )
        if (!openExcluded && !closeExcluded) {
          results.push(match)
          i = match.to
          continue
        }
        i += 1
        continue
      }
    }
    i += 1
  }

  return results
}
