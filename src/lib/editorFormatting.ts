import { parser } from '@lezer/markdown'
import { markPrefix, uniqueBadgeId, type Badge } from './highlight'
import type { EditorState } from '@codemirror/state'
import type { FormatAction } from '../components/EditorToolbar'
import { computeEmphasisFlanking } from './emphasisFlanking'
import { type HighlightColor, type HighlightMatch, findHighlightRanges } from './highlight'
import { isEscaped, scanInlineMathAt } from './math'

export interface FormatTransactionSpec {
  changes: { from: number; to: number; insert: string }
  selection: { anchor: number; head: number }
}

type EmphasisMarker = '*' | '_'

interface DelimiterToken {
  start: number
  end: number
  origLen: number
  rem: number
  canOpen: boolean
  canClose: boolean
}

interface DelimiterMatch {
  openStart: number
  openEnd: number
  closeStart: number
  closeEnd: number
}

interface EmphasisWrapper {
  marker: EmphasisMarker
  outerFrom: number
  outerTo: number
  coreFrom: number
  coreTo: number
  totalLeft: number
  totalRight: number
  sym: number
}

interface InlineSpan {
  from: number
  to: number
  innerFrom: number
  innerTo: number
}

const ASCII_WORD_RE = /[a-zA-Z0-9]/
const ATX_HEADING_RE = /^(#{1,6} )/
const TASK_PREFIX_RE = /^- \[[ xX]\] /

function isAsciiWord(ch: string): boolean {
  return ch !== '' && ASCII_WORD_RE.test(ch)
}

function countLeftRun(text: string, offset: number, ch: string): number {
  let count = 0
  while (offset - count - 1 >= 0 && text[offset - count - 1] === ch) {
    count += 1
  }
  if (count > 0 && isEscaped(text, offset - count)) {
    count -= 1
  }
  return count
}

function countRightRun(text: string, offset: number, ch: string): number {
  if (offset < text.length && text[offset] === ch && isEscaped(text, offset)) {
    return 0
  }
  let count = 0
  while (offset + count < text.length && text[offset + count] === ch) {
    count += 1
  }
  return count
}

function findMatchingBacktickClose(line: string, openPos: number): number | null {
  let tickCount = 0
  let p = openPos
  while (p < line.length && line[p] === '`') {
    tickCount += 1
    p += 1
  }
  while (p < line.length) {
    if (line[p] === '`') {
      let run = 0
      while (p + run < line.length && line[p + run] === '`') {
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

function computeDelimiterFlanking(
  line: string,
  start: number,
  len: number,
  marker: EmphasisMarker,
): { canOpen: boolean; canClose: boolean } {
  return computeEmphasisFlanking(line, start, start + len, marker)
}

function analyzeEmphasisMatches(line: string, marker: EmphasisMarker): DelimiterMatch[] {
  const matches: DelimiterMatch[] = []
  const openers: DelimiterToken[] = []

  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      const closeEnd = findMatchingBacktickClose(line, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < line.length && line[i] === '`') {
        i += 1
      }
      continue
    }
    if (ch === '$') {
      const scan = scanInlineMathAt(line, i)
      if (scan.match) {
        i = scan.match.to
        continue
      }
      // Do not jump to scan.skipTo here so currency like `$5 and *foo* $10` keeps `*foo*` intact.
      i += 1
      continue
    }
    if (ch === marker) {
      let end = i
      while (end < line.length && line[end] === marker) {
        end += 1
      }
      const origLen = end - i
      const { canOpen, canClose } = computeDelimiterFlanking(line, i, origLen, marker)
      const token: DelimiterToken = {
        start: i,
        end,
        origLen,
        rem: origLen,
        canOpen,
        canClose,
      }

      if (token.canClose && openers.length > 0) {
        for (let s = openers.length - 1; s >= 0 && token.rem > 0; s -= 1) {
          const opener = openers[s]
          if (opener.rem <= 0) continue
          if (
            (opener.canClose || token.canOpen) &&
            (opener.origLen + token.origLen) % 3 === 0 &&
            (opener.origLen % 3 !== 0 || token.origLen % 3 !== 0)
          ) {
            continue
          }
          const use = Math.min(opener.rem, token.rem)
          const openEnd = opener.start + opener.rem
          const openStart = openEnd - use
          const closeStart = token.end - token.rem
          const closeEnd = closeStart + use
          matches.push({ openStart, openEnd, closeStart, closeEnd })
          opener.rem -= use
          token.rem -= use
          token.start = closeEnd
          openers.length = opener.rem === 0 ? s : s + 1
        }
      }

      if (token.rem > 0 && token.canOpen) {
        openers.push(token)
      }
      i = end
      continue
    }
    i += 1
  }

  return matches
}

/**
 * Verifies that the symmetric `sym` markers immediately around `[coreFrom, coreTo)`
 * are paired directly with each other in the line's delimiter match graph
 * (preventing multi-span selections like `*foo* and *bar*` from being corrupted).
 */
function isWrappedByExactSym(
  matches: DelimiterMatch[],
  coreFrom: number,
  coreTo: number,
  sym: number,
): boolean {
  if (sym <= 0 || coreFrom >= coreTo) return false
  const leftStart = coreFrom - sym
  for (let offset = 0; offset < sym; offset += 1) {
    const leftPos = leftStart + offset
    const expectedRightPos = coreTo + sym - 1 - offset
    const matched = matches.some((m) => {
      if (leftPos < m.openStart || leftPos >= m.openEnd) return false
      const pairedRightPos = m.closeEnd - 1 - (leftPos - m.openStart)
      return pairedRightPos === expectedRightPos
    })
    if (!matched) return false
  }
  return true
}

function hasUnescapedMarker(text: string, marker: EmphasisMarker): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === marker && !isEscaped(text, i)) {
      return true
    }
  }
  return false
}

function isRangeMatched(matches: DelimiterMatch[], from: number, to: number): boolean {
  return matches.some(
    (m) =>
      (m.openStart < to && m.openEnd > from) ||
      (m.closeStart < to && m.closeEnd > from),
  )
}

/**
 * Fallback for clean single wrappers that fail strict CommonMark flanking
 * (e.g., `这是**[（重点）]**文字` or `**[hello ]**`). Only allows unwrapping when
 * `core` has no unescaped `marker`, none of the surrounding `sym` markers are
 * already consumed by another match, and underscores do not border ASCII words.
 */
function isCleanFallbackWrapper(
  lineText: string,
  matches: DelimiterMatch[],
  coreFrom: number,
  coreTo: number,
  sym: number,
  marker: EmphasisMarker,
  outerFrom: number,
  outerTo: number,
): boolean {
  if (sym <= 0 || coreFrom >= coreTo) return false
  if (hasUnescapedMarker(lineText.slice(coreFrom, coreTo), marker)) return false
  if (
    isRangeMatched(matches, coreFrom - sym, coreFrom) ||
    isRangeMatched(matches, coreTo, coreTo + sym)
  ) {
    return false
  }
  if (marker === '_') {
    const beforeChar = outerFrom > 0 ? lineText[outerFrom - 1] : ''
    const afterChar = outerTo < lineText.length ? lineText[outerTo] : ''
    if (isAsciiWord(beforeChar) || isAsciiWord(afterChar)) {
      return false
    }
  }
  return true
}

function isSelectionWrapperValid(
  lineText: string,
  matches: DelimiterMatch[],
  coreFrom: number,
  coreTo: number,
  sym: number,
  marker: EmphasisMarker,
  outerFrom: number,
  outerTo: number,
): boolean {
  return (
    isWrappedByExactSym(matches, coreFrom, coreTo, sym) ||
    isCleanFallbackWrapper(lineText, matches, coreFrom, coreTo, sym, marker, outerFrom, outerTo)
  )
}

function nextEmphasisCount(sym: number, action: 'bold' | 'italic'): number {
  if (action === 'italic') {
    return sym % 2 === 1 ? sym - 1 : sym + 1
  }
  return sym >= 2 ? sym - 2 : sym + 2
}

function detectSelectionWrapper(
  lineText: string,
  startInLine: number,
  endInLine: number,
  marker: EmphasisMarker,
): EmphasisWrapper | null {
  const outerLeft = countLeftRun(lineText, startInLine, marker)
  const outerRight = countRightRun(lineText, endInLine, marker)
  const selected = lineText.slice(startInLine, endInLine)

  let innerLeading = 0
  while (innerLeading < selected.length && selected[innerLeading] === marker) {
    innerLeading += 1
  }
  let innerTrailing = 0
  while (
    innerTrailing < selected.length - innerLeading &&
    selected[selected.length - 1 - innerTrailing] === marker
  ) {
    innerTrailing += 1
  }

  const k = Math.min(innerLeading, innerTrailing)
  const hasInnerCandidate = k > 0 && selected.length > 2 * k
  const hasOuterCandidate = outerLeft > 0 && outerRight > 0

  if (!hasInnerCandidate && !hasOuterCandidate) return null

  const matches = analyzeEmphasisMatches(lineText, marker)
  const outerFrom = startInLine - outerLeft
  const outerTo = endInLine + outerRight

  if (hasInnerCandidate) {
    const totalLeft = outerLeft + k
    const totalRight = outerRight + k
    const sym = Math.min(totalLeft, totalRight)
    const coreFrom = startInLine + k
    const coreTo = endInLine - k
    if (
      isSelectionWrapperValid(
        lineText,
        matches,
        coreFrom,
        coreTo,
        sym,
        marker,
        outerFrom,
        outerTo,
      )
    ) {
      return {
        marker,
        outerFrom,
        outerTo,
        coreFrom,
        coreTo,
        totalLeft,
        totalRight,
        sym,
      }
    }
  }

  if (hasOuterCandidate) {
    const sym = Math.min(outerLeft, outerRight)
    if (
      isSelectionWrapperValid(
        lineText,
        matches,
        startInLine,
        endInLine,
        sym,
        marker,
        outerFrom,
        outerTo,
      )
    ) {
      return {
        marker,
        outerFrom,
        outerTo,
        coreFrom: startInLine,
        coreTo: endInLine,
        totalLeft: outerLeft,
        totalRight: outerRight,
        sym,
      }
    }
  }

  return null
}

function findEnclosingEmphasisSpan(
  lineText: string,
  pos: number,
  marker: EmphasisMarker,
  matches: DelimiterMatch[],
): EmphasisWrapper | null {
  let best: EmphasisWrapper | null = null
  let bestLen = Number.POSITIVE_INFINITY

  for (const m of matches) {
    if (!(m.openStart < pos && pos < m.closeEnd)) continue
    const spanLen = m.closeEnd - m.openStart
    if (spanLen < bestLen) {
      const leftLen = m.openEnd - m.openStart
      const rightLen = m.closeEnd - m.closeStart
      bestLen = spanLen
      best = {
        marker,
        outerFrom: m.openStart,
        outerTo: m.closeEnd,
        coreFrom: m.openEnd,
        coreTo: m.closeStart,
        totalLeft: leftLen,
        totalRight: rightLen,
        sym: Math.min(leftLen, rightLen),
      }
    }
  }

  // Expand to include directly adjacent concentric outer markers sharing the same core
  // (e.g., if legacy/nested markers matched in separate chunks).
  if (best) {
    const fullLeft = countLeftRun(lineText, best.coreFrom, marker)
    const fullRight = countRightRun(lineText, best.coreTo, marker)
    const fullSym = Math.min(fullLeft, fullRight)
    if (
      fullSym > best.sym &&
      isWrappedByExactSym(matches, best.coreFrom, best.coreTo, fullSym)
    ) {
      best = {
        marker,
        outerFrom: best.coreFrom - fullLeft,
        outerTo: best.coreTo + fullRight,
        coreFrom: best.coreFrom,
        coreTo: best.coreTo,
        totalLeft: fullLeft,
        totalRight: fullRight,
        sym: fullSym,
      }
    }
  }

  return best
}

function touchesMatchedSpan(matches: DelimiterMatch[], pos: number): boolean {
  return matches.some((m) => m.openStart === pos || m.closeEnd === pos)
}

function applyEmphasisToggle(
  state: EditorState,
  action: 'bold' | 'italic',
): FormatTransactionSpec {
  const sel = state.selection.main
  const isReversed = sel.anchor > sel.head
  const addMarker = action === 'bold' ? '**' : '*'
  const placeholder = action === 'bold' ? '加粗文本' : '斜体文本'

  const lineStart = state.doc.lineAt(sel.from)
  const lineEnd = state.doc.lineAt(sel.to)
  const isSingleLine = lineStart.number === lineEnd.number

  if (!isSingleLine) {
    const selected = state.doc.sliceString(sel.from, sel.to)
    const newCoreFrom = sel.from + addMarker.length
    const newCoreTo = newCoreFrom + selected.length
    return {
      changes: { from: sel.from, to: sel.to, insert: `${addMarker}${selected}${addMarker}` },
      selection: isReversed
        ? { anchor: newCoreTo, head: newCoreFrom }
        : { anchor: newCoreFrom, head: newCoreTo },
    }
  }

  const line = lineStart
  const lineText = line.text
  const startInLine = sel.from - line.from
  const endInLine = sel.to - line.from

  if (sel.empty) {
    const starMatches = analyzeEmphasisMatches(lineText, '*')
    const underscoreMatches = analyzeEmphasisMatches(lineText, '_')

    const starSpan = findEnclosingEmphasisSpan(lineText, startInLine, '*', starMatches)
    const underscoreSpan = findEnclosingEmphasisSpan(
      lineText,
      startInLine,
      '_',
      underscoreMatches,
    )

    let enclosing: EmphasisWrapper | null = null
    if (starSpan && underscoreSpan) {
      enclosing =
        starSpan.outerTo - starSpan.outerFrom <=
        underscoreSpan.outerTo - underscoreSpan.outerFrom
          ? starSpan
          : underscoreSpan
    } else {
      enclosing = starSpan ?? underscoreSpan
    }

    // Case 2b: Cursor inside an existing emphasis span
    if (enclosing) {
      const nextSym = nextEmphasisCount(enclosing.sym, action)
      const delta = nextSym - enclosing.sym
      const nextLeft = enclosing.marker.repeat(enclosing.totalLeft + delta)
      const nextRight = enclosing.marker.repeat(enclosing.totalRight + delta)
      const core = lineText.slice(enclosing.coreFrom, enclosing.coreTo)
      const cursorInCore = Math.min(Math.max(0, startInLine - enclosing.coreFrom), core.length)
      const nextCursor = line.from + enclosing.outerFrom + nextLeft.length + cursorInCore

      return {
        changes: {
          from: line.from + enclosing.outerFrom,
          to: line.from + enclosing.outerTo,
          insert: `${nextLeft}${core}${nextRight}`,
        },
        selection: { anchor: nextCursor, head: nextCursor },
      }
    }

    // Case 2a: Cursor directly between empty symmetric markers (e.g. `**|**`, `*|*`, `***|***`)
    const markerChecks: Array<{ marker: EmphasisMarker; matches: DelimiterMatch[] }> = [
      { marker: '*', matches: starMatches },
      { marker: '_', matches: underscoreMatches },
    ]
    for (const { marker, matches } of markerChecks) {
      const outerLeft = countLeftRun(lineText, startInLine, marker)
      const outerRight = countRightRun(lineText, startInLine, marker)
      if (outerLeft <= 0 || outerRight <= 0) continue
      if (touchesMatchedSpan(matches, startInLine)) continue
      if (marker === '_') {
        const beforeChar = startInLine - outerLeft > 0 ? lineText[startInLine - outerLeft - 1] : ''
        const afterChar =
          startInLine + outerRight < lineText.length ? lineText[startInLine + outerRight] : ''
        if (isAsciiWord(beforeChar) || isAsciiWord(afterChar)) continue
      }

      const sym = Math.min(outerLeft, outerRight)
      const nextSym = nextEmphasisCount(sym, action)
      const delta = nextSym - sym
      const nextLeft = marker.repeat(outerLeft + delta)
      const nextRight = marker.repeat(outerRight + delta)
      const nextCursor = sel.from - outerLeft + nextLeft.length

      return {
        changes: {
          from: sel.from - outerLeft,
          to: sel.from + outerRight,
          insert: `${nextLeft}${nextRight}`,
        },
        selection: { anchor: nextCursor, head: nextCursor },
      }
    }

    // Case 2c: Collapsed cursor on plain text -> insert wrapped placeholder and select inner text
    return {
      changes: {
        from: sel.from,
        to: sel.to,
        insert: `${addMarker}${placeholder}${addMarker}`,
      },
      selection: {
        anchor: sel.from + addMarker.length,
        head: sel.from + addMarker.length + placeholder.length,
      },
    }
  }

  // Case 1: Non-empty single-line selection
  const wrapper =
    detectSelectionWrapper(lineText, startInLine, endInLine, '*') ??
    detectSelectionWrapper(lineText, startInLine, endInLine, '_')

  if (wrapper) {
    const nextSym = nextEmphasisCount(wrapper.sym, action)
    const delta = nextSym - wrapper.sym
    const nextLeft = wrapper.marker.repeat(wrapper.totalLeft + delta)
    const nextRight = wrapper.marker.repeat(wrapper.totalRight + delta)
    const core = lineText.slice(wrapper.coreFrom, wrapper.coreTo)
    const newCoreFrom = line.from + wrapper.outerFrom + nextLeft.length
    const newCoreTo = newCoreFrom + core.length

    return {
      changes: {
        from: line.from + wrapper.outerFrom,
        to: line.from + wrapper.outerTo,
        insert: `${nextLeft}${core}${nextRight}`,
      },
      selection: isReversed
        ? { anchor: newCoreTo, head: newCoreFrom }
        : { anchor: newCoreFrom, head: newCoreTo },
    }
  }

  const selected = lineText.slice(startInLine, endInLine)
  const newCoreFrom = sel.from + addMarker.length
  const newCoreTo = newCoreFrom + selected.length
  return {
    changes: {
      from: sel.from,
      to: sel.to,
      insert: `${addMarker}${selected}${addMarker}`,
    },
    selection: isReversed
      ? { anchor: newCoreTo, head: newCoreFrom }
      : { anchor: newCoreFrom, head: newCoreTo },
  }
}

function findInlineCodeSpans(line: string): Array<InlineSpan & { tickCount: number }> {
  const spans: Array<InlineSpan & { tickCount: number }> = []
  let i = 0
  while (i < line.length) {
    if (line[i] === '\\') {
      i += 2
      continue
    }
    if (line[i] === '`') {
      let tickCount = 0
      while (i + tickCount < line.length && line[i + tickCount] === '`') {
        tickCount += 1
      }
      const closeEnd = findMatchingBacktickClose(line, i)
      if (closeEnd !== null) {
        spans.push({
          from: i,
          to: closeEnd,
          innerFrom: i + tickCount,
          innerTo: closeEnd - tickCount,
          tickCount,
        })
        i = closeEnd
        continue
      }
      i += tickCount
      continue
    }
    i += 1
  }
  return spans
}

function applyInlineCodeToggle(state: EditorState): FormatTransactionSpec | null {
  const sel = state.selection.main
  const isReversed = sel.anchor > sel.head
  const lineStart = state.doc.lineAt(sel.from)
  const lineEnd = state.doc.lineAt(sel.to)
  const isSingleLine = lineStart.number === lineEnd.number

  if (!isSingleLine) {
    const selected = state.doc.sliceString(sel.from, sel.to)
    return {
      changes: { from: sel.from, to: sel.to, insert: `\`${selected}\`` },
      selection: isReversed
        ? { anchor: sel.from + 1 + selected.length, head: sel.from + 1 }
        : { anchor: sel.from + 1, head: sel.from + 1 + selected.length },
    }
  }

  const line = lineStart
  const lineText = line.text
  const startInLine = sel.from - line.from
  const endInLine = sel.to - line.from
  const spans = findInlineCodeSpans(lineText)

  if (sel.empty) {
    const enclosing = spans.find((s) => s.from < startInLine && startInLine < s.to)
    if (enclosing) {
      if (enclosing.tickCount !== 1) return null
      const core = lineText.slice(enclosing.innerFrom, enclosing.innerTo)
      const cursorInCore = Math.min(
        Math.max(0, startInLine - enclosing.innerFrom),
        core.length,
      )
      const nextCursor = line.from + enclosing.from + cursorInCore
      return {
        changes: {
          from: line.from + enclosing.from,
          to: line.from + enclosing.to,
          insert: core,
        },
        selection: { anchor: nextCursor, head: nextCursor },
      }
    }

    const outerLeft = countLeftRun(lineText, startInLine, '`')
    const outerRight = countRightRun(lineText, startInLine, '`')
    const touchesSpan = spans.some((s) => s.from === startInLine || s.to === startInLine)
    if (outerLeft === 1 && outerRight === 1 && !touchesSpan) {
      return {
        changes: { from: sel.from - 1, to: sel.from + 1, insert: '' },
        selection: { anchor: sel.from - 1, head: sel.from - 1 },
      }
    }
    if (outerLeft >= 2 && outerRight >= 2 && !touchesSpan) {
      return null
    }

    const placeholder = 'code'
    return {
      changes: { from: sel.from, to: sel.to, insert: `\`${placeholder}\`` },
      selection: { anchor: sel.from + 1, head: sel.from + 1 + placeholder.length },
    }
  }

  const outerLeft = countLeftRun(lineText, startInLine, '`')
  const outerRight = countRightRun(lineText, endInLine, '`')
  const selected = lineText.slice(startInLine, endInLine)

  if (outerLeft === 1 && outerRight === 1 && !selected.includes('`')) {
    const newFrom = sel.from - 1
    const newTo = newFrom + selected.length
    return {
      changes: { from: sel.from - 1, to: sel.to + 1, insert: selected },
      selection: isReversed ? { anchor: newTo, head: newFrom } : { anchor: newFrom, head: newTo },
    }
  }
  if (outerLeft >= 2 && outerRight >= 2 && spans.some((s) => s.innerFrom === startInLine && s.innerTo === endInLine)) {
    return null
  }

  if (outerLeft === 0 && outerRight === 0) {
    const exactSpan = spans.find((s) => s.from === startInLine && s.to === endInLine)
    if (exactSpan) {
      if (exactSpan.tickCount !== 1) return null
      const core = lineText.slice(exactSpan.innerFrom, exactSpan.innerTo)
      if (core.length > 0) {
        return {
          changes: { from: sel.from, to: sel.to, insert: core },
          selection: isReversed
            ? { anchor: sel.from + core.length, head: sel.from }
            : { anchor: sel.from, head: sel.from + core.length },
        }
      }
    }
  }

  const newFrom = sel.from + 1
  const newTo = newFrom + selected.length
  return {
    changes: { from: sel.from, to: sel.to, insert: `\`${selected}\`` },
    selection: isReversed ? { anchor: newTo, head: newFrom } : { anchor: newFrom, head: newTo },
  }
}

function findInlineMathSpans(line: string): Array<InlineSpan & { delimLen: 1 | 2 }> {
  const spans: Array<InlineSpan & { delimLen: 1 | 2 }> = []
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      const closeEnd = findMatchingBacktickClose(line, i)
      if (closeEnd !== null) {
        i = closeEnd
        continue
      }
      while (i < line.length && line[i] === '`') {
        i += 1
      }
      continue
    }
    if (ch === '$') {
      const scan = scanInlineMathAt(line, i)
      if (scan.match) {
        spans.push({
          from: scan.match.from,
          to: scan.match.to,
          innerFrom: scan.match.from + scan.match.delimLen,
          innerTo: scan.match.to - scan.match.delimLen,
          delimLen: scan.match.delimLen,
        })
        i = scan.match.to
        continue
      }
      if (scan.skipTo !== undefined) {
        i = scan.skipTo
        continue
      }
      if (i + 1 < line.length && line[i + 1] === '$') {
        while (i < line.length && line[i] === '$') {
          i += 1
        }
        continue
      }
    }
    i += 1
  }
  return spans
}

function applyInlineMathToggle(state: EditorState): FormatTransactionSpec | null {
  const sel = state.selection.main
  const isReversed = sel.anchor > sel.head
  const lineStart = state.doc.lineAt(sel.from)
  const lineEnd = state.doc.lineAt(sel.to)
  const isSingleLine = lineStart.number === lineEnd.number

  if (!isSingleLine) {
    const selected = state.doc.sliceString(sel.from, sel.to)
    return {
      changes: { from: sel.from, to: sel.to, insert: `$${selected}$` },
      selection: isReversed
        ? { anchor: sel.from + 1 + selected.length, head: sel.from + 1 }
        : { anchor: sel.from + 1, head: sel.from + 1 + selected.length },
    }
  }

  const line = lineStart
  const lineText = line.text
  const startInLine = sel.from - line.from
  const endInLine = sel.to - line.from
  const spans = findInlineMathSpans(lineText)

  if (sel.empty) {
    const enclosing = spans.find((s) => s.from < startInLine && startInLine < s.to)
    if (enclosing) {
      if (enclosing.delimLen !== 1) return null
      const core = lineText.slice(enclosing.innerFrom, enclosing.innerTo)
      const cursorInCore = Math.min(
        Math.max(0, startInLine - enclosing.innerFrom),
        core.length,
      )
      const nextCursor = line.from + enclosing.from + cursorInCore
      return {
        changes: {
          from: line.from + enclosing.from,
          to: line.from + enclosing.to,
          insert: core,
        },
        selection: { anchor: nextCursor, head: nextCursor },
      }
    }

    const outerLeft = countLeftRun(lineText, startInLine, '$')
    const outerRight = countRightRun(lineText, startInLine, '$')
    const touchesSpan = spans.some((s) => s.from === startInLine || s.to === startInLine)
    if (outerLeft === 1 && outerRight === 1 && !touchesSpan) {
      return {
        changes: { from: sel.from - 1, to: sel.from + 1, insert: '' },
        selection: { anchor: sel.from - 1, head: sel.from - 1 },
      }
    }
    if (outerLeft >= 2 && outerRight >= 2 && !touchesSpan) {
      return null
    }

    const placeholder = 'a + b'
    return {
      changes: { from: sel.from, to: sel.to, insert: `$${placeholder}$` },
      selection: { anchor: sel.from + 1, head: sel.from + 1 + placeholder.length },
    }
  }

  const outerLeft = countLeftRun(lineText, startInLine, '$')
  const outerRight = countRightRun(lineText, endInLine, '$')
  const selected = lineText.slice(startInLine, endInLine)

  const exactOuterSpan = spans.find(
    (s) => s.innerFrom === startInLine && s.innerTo === endInLine,
  )
  if (exactOuterSpan) {
    if (exactOuterSpan.delimLen !== 1) return null
    const newFrom = sel.from - 1
    const newTo = newFrom + selected.length
    return {
      changes: { from: sel.from - 1, to: sel.to + 1, insert: selected },
      selection: isReversed ? { anchor: newTo, head: newFrom } : { anchor: newFrom, head: newTo },
    }
  }

  if (outerLeft === 0 && outerRight === 0) {
    const exactInnerSpan = spans.find((s) => s.from === startInLine && s.to === endInLine)
    if (exactInnerSpan) {
      if (exactInnerSpan.delimLen !== 1) return null
      const core = lineText.slice(exactInnerSpan.innerFrom, exactInnerSpan.innerTo)
      return {
        changes: { from: sel.from, to: sel.to, insert: core },
        selection: isReversed
          ? { anchor: sel.from + core.length, head: sel.from }
          : { anchor: sel.from, head: sel.from + core.length },
      }
    }
  }

  const newFrom = sel.from + 1
  const newTo = newFrom + selected.length
  return {
    changes: { from: sel.from, to: sel.to, insert: `$${selected}$` },
    selection: isReversed ? { anchor: newTo, head: newFrom } : { anchor: newFrom, head: newTo },
  }
}

function applyLinePrefixToggle(
  state: EditorState,
  action: 'h1' | 'h2' | 'quote' | 'task',
): FormatTransactionSpec {
  const sel = state.selection.main
  const line = state.doc.lineAt(sel.from)

  let removeLen = 0
  let insert = ''

  if (action === 'h1' || action === 'h2') {
    const targetPrefix = action === 'h1' ? '# ' : '## '
    const headingMatch = ATX_HEADING_RE.exec(line.text)
    if (headingMatch) {
      const existingPrefix = headingMatch[1]
      removeLen = existingPrefix.length
      insert = existingPrefix === targetPrefix ? '' : targetPrefix
    } else {
      insert = targetPrefix
    }
  } else if (action === 'quote') {
    if (line.text.startsWith('> ')) {
      removeLen = 2
      insert = ''
    } else {
      insert = '> '
    }
  } else {
    const taskMatch = TASK_PREFIX_RE.exec(line.text)
    if (taskMatch) {
      removeLen = taskMatch[0].length
      insert = ''
    } else {
      insert = '- [ ] '
    }
  }

  const delta = insert.length - removeLen
  const nextAnchor = Math.max(line.from, sel.anchor + delta)
  const nextHead = Math.max(line.from, sel.head + delta)

  return {
    changes: { from: line.from, to: line.from + removeLen, insert },
    selection: { anchor: nextAnchor, head: nextHead },
  }
}

export function computeFormatChange(
  state: EditorState,
  action: FormatAction,
): FormatTransactionSpec | null {
  if (state.readOnly) return null

  if (action === 'bold' || action === 'italic') {
    return applyEmphasisToggle(state, action)
  }
  if (action === 'code') {
    return applyInlineCodeToggle(state)
  }
  if (action === 'math') {
    return applyInlineMathToggle(state)
  }
  if (action === 'h1' || action === 'h2' || action === 'quote' || action === 'task') {
    return applyLinePrefixToggle(state, action)
  }

  const sel = state.selection.main
  const selected = state.doc.sliceString(sel.from, sel.to)

  if (action === 'h3' || action === 'paragraph' || action === 'bullet' || action === 'ordered') {
    const line = state.doc.lineAt(sel.from)
    const prefix = /^(?:#{1,6} |[-*+] (?:\[[ xX]\] )?|\d+[.)] |> )/.exec(line.text)?.[0] ?? ''
    const insert = { h3: '### ', paragraph: '', bullet: '- ', ordered: '1. ' }[action]
    const map = (pos: number) => Math.max(line.from + insert.length, pos + insert.length - prefix.length)
    return { changes: {from:line.from,to:line.from+prefix.length,insert},
      selection:{anchor:map(sel.anchor),head:map(sel.head)} }
  }
  if (action === 'rule' || action === 'table') {
    const insert = action === 'rule' ? '\n---\n' : '\n| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |\n'
    const anchor = sel.from + insert.length
    return { changes:{from:sel.from,to:sel.to,insert},selection:{anchor,head:anchor} }
  }
  if (action === 'strike' || action === 'clear') {
    if (sel.empty) return null
    const doc = state.doc.toString()
    let {from,to} = sel
    if (action === 'clear' && getActiveHighlightColor(state)) return computeHighlightChange(state,'clear')
    const wrappers = action === 'strike' ? ['~~'] : ['***','**','~~','*','__','_','`','$']
    for (const token of wrappers) {
      if (from >= token.length && doc.slice(from-token.length,from) === token && doc.startsWith(token,to)) {
        from -= token.length
        to += token.length
        return {changes:{from,to,insert:selected},selection:{anchor:from,head:from+selected.length}}
      }
    }
    const insert = action === 'strike' ? '~~'+selected+'~~' :
      selected.replace(/<[^>]*>|(\*\*\*|\*\*|~~|__|\*|_|`|\$)(.+?)\1/g, (all,marker,body) => marker ? body : all)
    const pad = action === 'strike' ? 2 : 0
    return {changes:{from,to,insert},selection:{anchor:from+pad,head:from+insert.length-pad}}
  }

  if (action === 'codeblock') {
    const inner = selected || '// 在此输入代码'
    const block = `\n\`\`\`ts\n${inner}\n\`\`\`\n`
    return {
      changes: { from: sel.from, to: sel.to, insert: block },
      selection: { anchor: sel.from + 7, head: sel.from + 7 + inner.length },
    }
  }
  if (action === 'mathblock') {
    const inner = selected || 'E = mc^2'
    const block = `\n$$\n${inner}\n$$\n`
    return {
      changes: { from: sel.from, to: sel.to, insert: block },
      selection: { anchor: sel.from + 4, head: sel.from + 4 + inner.length },
    }
  }

  const label = selected || '链接描述'
  const snippet = `[${label}](https://)`
  const urlStart = sel.from + label.length + 3
  return {
    changes: { from: sel.from, to: sel.to, insert: snippet },
    selection: { anchor: urlStart, head: urlStart + 8 },
  }
}

function buildHighlightWrapper(
  color: HighlightColor,
  innerText: string,
  adjacentLeft = '',
  adjacentRight = '',
): { prefix: string; suffix: string } {
  if (
    color === 'yellow' &&
    !innerText.startsWith('=') &&
    !innerText.endsWith('=') &&
    adjacentLeft !== '=' &&
    adjacentRight !== '=' &&
    !innerText.includes('\n')
  ) {
    return { prefix: '==', suffix: '==' }
  }
  return { prefix: `<mark data-color="${color}">`, suffix: '</mark>' }
}

function findTargetHighlightMatch(
  lineText: string,
  startInLine: number,
  endInLine: number,
  isEmpty: boolean,
): HighlightMatch | null {
  const matches = findHighlightRanges(lineText)
  if (isEmpty) {
    return matches.find((m) => m.from < startInLine && startInLine < m.to) ?? null
  }
  return matches.find((m) => m.from <= startInLine && endInLine <= m.to) ?? null
}

/**
 * Returns the highlight color enclosing/covering the current main selection on a single line,
 * or `null` if no single balanced highlight span encloses it.
 */
export function getActiveHighlightColor(state: EditorState): HighlightColor | null {
  const sel = state.selection.main
  const lineStart = state.doc.lineAt(sel.from)
  const lineEnd = state.doc.lineAt(sel.to)
  if (lineStart.number !== lineEnd.number) return null

  const match = findTargetHighlightMatch(
    lineStart.text,
    sel.from - lineStart.from,
    sel.to - lineStart.from,
    sel.empty,
  )
  return match?.badge && !match.explicitColor ? null : match?.color ?? null
}

/**
 * Reversible highlight toggle and in-place color-switch state machine.
 * Uses `==...==` for yellow (unless inner edges start/end with `=`) and
 * `<mark data-color="...">...</mark>` for all other colors without nesting.
 */
export function computeHighlightChange(
  state: EditorState,
  color: HighlightColor | 'clear',
): FormatTransactionSpec | null {
  if (state.readOnly) return null

  const sel = state.selection.main
  const isReversed = sel.anchor > sel.head
  const lineStart = state.doc.lineAt(sel.from)
  const lineEnd = state.doc.lineAt(sel.to)
  const isSingleLine = lineStart.number === lineEnd.number

  if (!isSingleLine) {
    if (color === 'clear' || /data-(shape|mode)\s*=/i.test(state.doc.sliceString(lineStart.from, lineEnd.to))) return null
    const selected = state.doc.sliceString(sel.from, sel.to)
    const { prefix, suffix } = buildHighlightWrapper(color, selected)
    const newCoreFrom = sel.from + prefix.length
    const newCoreTo = newCoreFrom + selected.length
    return {
      changes: { from: sel.from, to: sel.to, insert: `${prefix}${selected}${suffix}` },
      selection: isReversed
        ? { anchor: newCoreTo, head: newCoreFrom }
        : { anchor: newCoreFrom, head: newCoreTo },
    }
  }

  const line = lineStart
  const lineText = line.text
  const startInLine = sel.from - line.from
  const endInLine = sel.to - line.from
  const existing = findTargetHighlightMatch(lineText, startInLine, endInLine, sel.empty)

  if (existing?.badge) {
    const next = color === 'clear' || (existing.explicitColor && existing.color === color)
      ? undefined : color
    if (!next && !existing.explicitColor) return null
    return replaceBadge(state, line.from, existing, existing.badge, next)
  }
  if (!existing && findHighlightRanges(lineText).some(m =>
    m.badge && startInLine < m.to && endInLine > m.from)) return null

  if (existing) {
    const core = lineText.slice(existing.innerFrom, existing.innerTo)
    const unwrap = color === 'clear' || color === existing.color

    if (unwrap) {
      if (sel.empty) {
        const cursorInCore = Math.min(Math.max(0, startInLine - existing.innerFrom), core.length)
        const nextCursor = line.from + existing.from + cursorInCore
        return {
          changes: {
            from: line.from + existing.from,
            to: line.from + existing.to,
            insert: core,
          },
          selection: { anchor: nextCursor, head: nextCursor },
        }
      }

      const newCoreFrom = line.from + existing.from
      const newCoreTo = newCoreFrom + core.length
      return {
        changes: {
          from: line.from + existing.from,
          to: line.from + existing.to,
          insert: core,
        },
        selection: isReversed
          ? { anchor: newCoreTo, head: newCoreFrom }
          : { anchor: newCoreFrom, head: newCoreTo },
      }
    }

    const adjacentLeft = existing.from > 0 ? lineText[existing.from - 1] : ''
    const adjacentRight = existing.to < lineText.length ? lineText[existing.to] : ''
    const { prefix, suffix } = buildHighlightWrapper(color, core, adjacentLeft, adjacentRight)
    if (sel.empty) {
      const cursorInCore = Math.min(Math.max(0, startInLine - existing.innerFrom), core.length)
      const nextCursor = line.from + existing.from + prefix.length + cursorInCore
      return {
        changes: {
          from: line.from + existing.from,
          to: line.from + existing.to,
          insert: `${prefix}${core}${suffix}`,
        },
        selection: { anchor: nextCursor, head: nextCursor },
      }
    }

    const newCoreFrom = line.from + existing.from + prefix.length
    const newCoreTo = newCoreFrom + core.length
    return {
      changes: {
        from: line.from + existing.from,
        to: line.from + existing.to,
        insert: `${prefix}${core}${suffix}`,
      },
      selection: isReversed
        ? { anchor: newCoreTo, head: newCoreFrom }
        : { anchor: newCoreFrom, head: newCoreTo },
    }
  }

  if (color === 'clear') return null

  const adjacentLeft = startInLine > 0 ? lineText[startInLine - 1] : ''
  const adjacentRight = endInLine < lineText.length ? lineText[endInLine] : ''

  if (sel.empty) {
    const placeholder = '高亮文本'
    const { prefix, suffix } = buildHighlightWrapper(color, placeholder, adjacentLeft, adjacentRight)
    return {
      changes: {
        from: sel.from,
        to: sel.to,
        insert: `${prefix}${placeholder}${suffix}`,
      },
      selection: {
        anchor: sel.from + prefix.length,
        head: sel.from + prefix.length + placeholder.length,
      },
    }
  }

  const selected = lineText.slice(startInLine, endInLine)
  const { prefix, suffix } = buildHighlightWrapper(color, selected, adjacentLeft, adjacentRight)
  const newCoreFrom = sel.from + prefix.length
  const newCoreTo = newCoreFrom + selected.length
  return {
    changes: {
      from: sel.from,
      to: sel.to,
      insert: `${prefix}${selected}${suffix}`,
    },
    selection: isReversed
      ? { anchor: newCoreTo, head: newCoreFrom }
      : { anchor: newCoreFrom, head: newCoreTo },
  }
}

function replaceBadge(
  state: EditorState, base: number, m: HighlightMatch, badge?: Badge, color?: HighlightColor,
): FormatTransactionSpec {
  const core = state.doc.sliceString(base + m.innerFrom, base + m.innerTo)
  const prefix = badge || (core && color) ? markPrefix(color, badge) : ''
  const insert = prefix ? prefix + core + '</mark>' : core
  const from = base + m.from
  const start = from + prefix.length
  const end = start + core.length
  const sel = state.selection.main
  const cursor = core ? Math.min(end, Math.max(start, start + sel.head - base - m.innerFrom))
    : from + insert.length
  return {
    changes: { from, to: base + m.to, insert },
    selection: sel.empty || !core ? { anchor: cursor, head: cursor }
      : sel.anchor > sel.head ? { anchor: end, head: start } : { anchor: start, head: end },
  }
}

type BadgeAction = { type: 'anchor' | 'attach'; badge: Badge; color?: HighlightColor | null }
  | { type: 'edit'; from: number; badge: Badge; color?: HighlightColor | null }
  | { type: 'delete'; from: number }

// Explicit source offsets disambiguate adjacent anchors. Null means no safe transaction.
export function computeBadgeChange(state: EditorState, action: BadgeAction): FormatTransactionSpec | null {
  if (action.type !== 'delete' && action.badge.mode !== 'gloss' && !action.badge.body.trim()) return null
  if (state.readOnly) return null
  const sel = state.selection.main
  const from = 'from' in action ? action.from : sel.from
  const to = 'from' in action ? from : sel.to
  if (!Number.isInteger(from) || from < 0 || to > state.doc.length || state.doc.lineAt(from).number !== state.doc.lineAt(to).number) return null
  const doc = state.doc.toString()
  let blocked = false
  parser.parse(doc).iterate({
    enter(node) {
      if (['FencedCode','CodeBlock','InlineCode','URL','Image','LinkTitle'].includes(node.name)
        && (from < node.to && to > node.from ||
          (from === node.to && ['FencedCode','CodeBlock'].includes(node.name)))) blocked = true
    },
  })
  if (blocked) return null
  const matches = findHighlightRanges(doc)
  // Unrecognized or incomplete HTML must not turn into a nested mark.
  const line = state.doc.lineAt(from)
  const before = doc.slice(line.from, from).toLowerCase()
  const inside = matches.some(m => m.from < from && from < m.to)
  if (!inside && before.lastIndexOf('<mark') > before.lastIndexOf('</mark')) return null
  const used = new Set(matches.flatMap(m => m.badge?.id ? [m.badge.id] : []))
  if (action.type === 'anchor') {
    if (!sel.empty) return null
    const pos = matches.find(m => m.from < from && from < m.to)?.to ?? from
    if (isEscaped(doc, pos)) return null
    const id = uniqueBadgeId(used, action.badge.id)
    const insert = markPrefix(action.color ?? undefined, { ...action.badge, id }) + '</mark>'
    return { changes: { from: pos, to: pos, insert },
      selection: { anchor: pos + insert.length, head: pos + insert.length } }
  }
  if (action.type === 'attach' && (sel.empty || !doc.slice(from, to).trim())) return null
  const overlaps = matches.filter(m => action.type === 'attach'
    ? from < m.to && to > m.from : m.from === from)
  const m = overlaps[0]
  if (action.type !== 'attach' && !m?.badge) return null
  if (overlaps.length > 1 || (m && action.type === 'attach' &&
      (m.innerFrom === m.innerTo || !((from === m.innerFrom && to === m.innerTo)
        || (from === m.from && to === m.to))))) return null
  const color = m && (!m.badge || m.explicitColor) ? m.color : undefined
  if (action.type === 'delete') return replaceBadge(state, 0, m, undefined, color)
  const id = m?.badge?.id ?? uniqueBadgeId(used, action.badge.id)
  const target = m ?? { from, to, innerFrom: from, innerTo: to, syntax: 'mark', color: 'yellow' }
  if (isEscaped(doc, target.from) || /<\/?mark\b/i.test(doc.slice(target.innerFrom, target.innerTo))) return null
  const tint = action.color === undefined ? color : action.color ?? undefined
  const spec = replaceBadge(state, 0, target, { ...action.badge, id }, tint)
  const parsed = findHighlightRanges(spec.changes.insert)
  return parsed.length === 1 && parsed[0].to === spec.changes.insert.length ? spec : null
}
