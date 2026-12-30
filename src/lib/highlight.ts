import { type TextRange, isEscaped, scanInlineMathAt } from './math'

export type HighlightColor = 'yellow' | 'red' | 'blue' | 'green' | 'purple' | 'orange'

export interface HighlightPaletteItem {
  id: HighlightColor
  label: string
  hint: string
  swatch: string
  legacyHex: string
}

export const HIGHLIGHT_PALETTE: readonly HighlightPaletteItem[] = [
  { id: 'yellow', label: '荧光黄', hint: '重点', swatch: 'var(--hl-yellow-ink)', legacyHex: '#f5d24e' },
  { id: 'red', label: '珊瑚红', hint: '警示', swatch: 'var(--hl-red-ink)', legacyHex: '#f28b82' },
  { id: 'blue', label: '天空蓝', hint: '参考', swatch: 'var(--hl-blue-ink)', legacyHex: '#7cb7f8' },
  { id: 'green', label: '薄荷绿', hint: '结论', swatch: 'var(--hl-green-ink)', legacyHex: '#7bd89f' },
  { id: 'purple', label: '丁香紫', hint: '灵感', swatch: 'var(--hl-purple-ink)', legacyHex: '#b996f6' },
  { id: 'orange', label: '暖橘橙', hint: '备注', swatch: 'var(--hl-orange-ink)', legacyHex: '#f7b267' },
]

export const ALLOWED_HIGHLIGHT_COLORS: ReadonlySet<HighlightColor> = new Set(
  HIGHLIGHT_PALETTE.map((item) => item.id),
)

export function normalizeHighlightColor(raw: string) {
  const value = raw.trim().toLowerCase()
  return HIGHLIGHT_PALETTE.find(p => p.legacyHex === value)?.id ?? value
}

export function highlightInk(color?: HighlightColor) {
  return HIGHLIGHT_PALETTE.find(p => p.id === color)?.swatch ?? 'var(--accent)'
}

export function isHighlightColor(v: string): v is HighlightColor {
  return ALLOWED_HIGHLIGHT_COLORS.has(v as HighlightColor)
}

export interface HighlightMatch {
  badge?: Badge
  explicitColor?: boolean
  from: number
  to: number
  innerFrom: number
  innerTo: number
  color: HighlightColor
  syntax: 'equals' | 'mark'
}

export const BADGE_SHAPES = ['triangle','star','heart','dot','diamond','question'] as const
export const BADGE_MODES = ['gloss','note','answer'] as const
export interface Badge {
  shape: typeof BADGE_SHAPES[number]
  mode: typeof BADGE_MODES[number]
  body: string
  id?: string
}

export function uniqueBadgeId(used: Set<string>, preferred?: string): string {
  let id = preferred
  while (!id || !/^[\w-]{1,64}$/.test(id) || used.has(id)) {
    id = crypto.randomUUID().slice(0, 8)
  }
  used.add(id)
  return id
}

export function markPrefix(color?: HighlightColor, badge?: Badge) {
  let tag = color ? '<mark data-color="' + color + '"' : '<mark'
  if (badge) {
    tag += ' data-shape="' + badge.shape + '" data-mode="' + badge.mode + '"'
    if (badge.id) tag += ' data-id="' + badge.id + '"'
    tag += ' data-body="' + encodeURIComponent(badge.body.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')).replaceAll("'", '%27') + '"'
  }
  return tag + '>'
}

export function parseMarkOpen(src: string) {
  if (!/^<mark\b/i.test(src)) return null
  const attr = /[ \t\r\n]+data-(color|shape|mode|id|body)[ \t\r\n]*=[ \t\r\n]*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"'=<>\x60]+))/iy
  const values: Record<string,string> = {}
  let pos = 5
  while (true) {
    attr.lastIndex = pos
    const m = attr.exec(src)
    if (!m) break
    const key = m[1].toLowerCase()
    if (key in values) return null
    values[key] = m[2] ?? m[3] ?? m[4]
    pos = attr.lastIndex
  }
  const end = /^[ \t\r\n]*>/.exec(src.slice(pos))
  if (!end) return null
  const rawColor = values.color === undefined ? undefined : normalizeHighlightColor(values.color)
  const noTint = values.mode === 'gloss' && (rawColor === '' || rawColor === 'none')
  const color = noTint ? 'yellow' : rawColor ?? 'yellow'
  if (!isHighlightColor(color)) return null
  let badge: Badge | undefined
  if (Object.keys(values).some(k => k !== 'color')) {
    const shape = values.shape === undefined && values.mode === 'gloss'
      ? 'dot' : BADGE_SHAPES.find(v => v === values.shape)
    const mode = BADGE_MODES.find(v => v === values.mode)
    if (!shape || !mode || (values.id !== undefined && !/^[\w-]{1,64}$/.test(values.id))) return null
    let body = values.body ?? ''
    try { body = decodeURIComponent(body) } catch { /* keep malformed input readable */ }
    badge = { shape, mode, body, id: values.id }
  }
  return { length: pos + end[0].length, color, badge, explicitColor: !noTint && values.color !== undefined }
}

// Quoted attributes can contain both ">" and "==". Never tokenize their contents.
const MARK_NESTED_OPEN_RE = /^<mark\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i
const MARK_CLOSE_TAG_RE = /^<\/mark[ \t]*>/i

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
  let markDepth = 0
  while (i < src.length) {
    const ch = src.charCodeAt(i)
    if (ch === 10 /* \n */ || ch === 13 /* \r */) return null
    if (ch === 92 /* \ */) {
      const math = scanInlineMathAt(src, i).match
      if (math) {
        i = math.to
        continue
      }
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
      const open = MARK_NESTED_OPEN_RE.exec(tail)
      const close = MARK_CLOSE_TAG_RE.exec(tail)
      if (open || close) {
        markDepth += open ? 1 : -1
        if (markDepth < 0) return null
        i += (open ?? close)![0].length
        continue
      }
    }
    if (ch === 61 /* = */) {
      const runEnd = skipEqualsRun(src, i)
      if (runEnd - i === 2 && markDepth === 0) {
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
      const math = scanInlineMathAt(src, i).match
      if (math) {
        i = math.to
        continue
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
      const open = MARK_NESTED_OPEN_RE.exec(src.slice(i))
      if (open) {
        i += open[0].length
        continue
      }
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

  const open = parseMarkOpen(src.slice(start))
  if (!open) return null
  const { color, badge, explicitColor } = open
  const innerFrom = start + open.length
  let i = innerFrom
  let depth = 1

  while (i < src.length) {
    const ch = src.charCodeAt(i)
    if (ch === 10 /* \n */ || ch === 13 /* \r */) return null
    if (ch === 92 /* \ */) {
      const math = scanInlineMathAt(src, i).match
      if (math) {
        i = math.to
        continue
      }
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
          if (!inner.trim() && !(badge && !inner)) return null
          return {
            ...(badge ? { badge, explicitColor } : {}),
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

// Treat a highlight and a gloss covering exactly the same text as one badge.
// Preserve the original outer offsets for editing and the innermost word for display.
export function mergeGlossHighlight(src: string, outer: HighlightMatch): HighlightMatch {
  const start = outer.innerFrom
  const inner = src[start] === '<' ? scanMarkHighlightAt(src, start)
    : src[start] === '=' ? scanEqualsHighlightAt(src, start) : null
  if (!inner || inner.to !== outer.innerTo || (outer.badge && inner.badge)) return outer
  const gloss = outer.badge ? outer : inner
  if (gloss.badge?.mode !== 'gloss' || inner.innerFrom === inner.innerTo) return outer
  const tint = gloss.explicitColor ? gloss : gloss === outer ? inner : outer
  return { ...outer, badge: gloss.badge, color: tint.color, explicitColor: true,
    innerFrom: inner.innerFrom, innerTo: inner.innerTo }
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
      const math = scanInlineMathAt(docText, i).match
      if (math) {
        i = math.to
        continue
      }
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
            results.push(mergeGlossHighlight(docText, match))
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
          results.push(mergeGlossHighlight(docText, match))
          i = match.to
          continue
        }
      }
      // An unsupported or incomplete mark can still have a valid opening tag.
      // Its attributes must not become standalone highlights.
      const open = MARK_NESTED_OPEN_RE.exec(docText.slice(i))
      if (open) {
        i += open[0].length
        continue
      }
    }
    i += 1
  }

  return results
}
