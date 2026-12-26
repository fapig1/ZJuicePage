import { parser } from '@lezer/markdown'
import { findHighlightRanges, HIGHLIGHT_PALETTE, markPrefix, uniqueBadgeId,
  type Badge, type HighlightColor, type HighlightMatch } from './highlight'
import { findMathRanges } from './math'

export const paths = {
  triangle: 'M10.7 4.8Q12 2.5 13.3 4.8L21.1 18.5Q22.4 21 19.6 21H4.4Q1.6 21 2.9 18.5Z',
  star: 'M12 2 15 9 22 9 17 14 19 22 12 17 5 22 7 14 2 9 9 9Z',
  heart: 'M12 21 3 12C-2 5 7 0 12 7C17 0 26 5 21 12Z',
  dot: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14',
  diamond: 'M10.6 3.6Q12 2 13.4 3.6L20 10.6Q21.3 12 20 13.4L13.4 20.4Q12 22 10.6 20.4L4 13.4Q2.7 12 4 10.6Z',
  question: 'M6 8C6 1 18 1 18 8C18 12 12 11 12 15M12 20v.1',
}

export type BadgeMatch = HighlightMatch & { badge: Badge }

export function collectBadges(doc: string): BadgeMatch[] {
  if (!/data-(?:shape|mode)/i.test(doc)) return []
  const excluded: { from: number; to: number }[] = []
  parser.parse(doc).iterate({ enter(n) {
    if (['FencedCode','CodeBlock','InlineCode','URL','Image','LinkTitle'].includes(n.name)) {
      excluded.push({ from: n.from, to: n.to })
      return false
    }
  } })
  return findHighlightRanges(doc, excluded.concat(findMathRanges(doc, excluded)))
    .filter((m): m is BadgeMatch => !!m.badge)
}

// A legacy gloss may be wrapped in == or another mark. Write one canonical
// wrapper around the exact inner Markdown, including its matching close tag.
export function withBadgeBody(source: string, m: BadgeMatch, body: string) {
  return markPrefix(m.explicitColor ? m.color : undefined, { ...m.badge, body }) +
    source.slice(m.innerFrom, m.innerTo) + '</mark>'
}

export function dedupePastedBadges(text: string, doc: string) {
  if (!/data-(?:shape|mode)/i.test(text)) return text
  const used = new Set(collectBadges(doc).flatMap(m => m.badge.id ? [m.badge.id] : []))
  let result = ''
  let last = 0
  for (const m of collectBadges(text)) {
    const id = uniqueBadgeId(used, m.badge.id)
    if (id === m.badge.id) continue
    result += text.slice(last, m.from) + markPrefix(m.explicitColor ? m.color : undefined, { ...m.badge, id })
    result += text.slice(m.innerFrom, m.innerTo) + '</mark>'
    last = m.to
  }
  return result + text.slice(last)
}

// Strip the payload for offline export. Static readers still see an answer placeholder.
export function staticBadges(text: string, { keepGloss = false, printGloss = false } = {}) {
  let result = ''
  let last = 0
  for (const m of collectBadges(text)) {
    // Shared readers can open attached definitions. Exports still need inline text.
    if (keepGloss && m.badge.mode === 'gloss' && m.innerFrom < m.innerTo) continue
    result += text.slice(last, m.from)
    const word = text.slice(m.innerFrom, m.innerTo)
    if (printGloss && word && m.badge.mode === 'gloss') {
      const color = m.explicitColor ? ' data-color="' + m.color + '"' : ''
      result += '<mark class="ink-gloss"' + color + '>' + word + '</mark>'
    } else {
      result += word && m.explicitColor ? markPrefix(m.color) + word + '</mark>' : word
    }
    const body = m.badge.body.replace(/[&<>"'*\x60_[\]~\\$|#\r\n]/g, c => '&#' + c.charCodeAt(0) + ';')
    result += m.badge.mode === 'answer' ? '〔答案已折叠〕' : '〔' + body + '〕'
    last = m.to
  }
  return result + text.slice(last)
}

export function badgeButton(badge: Badge, color: HighlightColor | undefined, from: number) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'ink-badge'
  button.dataset.badgeId = badge.id ?? String(from)
  button.dataset.badgeMode = badge.mode
  button.dataset.badgeFrom = String(from)
  button.setAttribute('aria-label', { gloss: '词解', note: '留言', answer: '揭晓答案' }[badge.mode])
  button.style.color = HIGHLIGHT_PALETTE.find(p => p.id === color)?.swatch ?? 'var(--accent)'
  if (badge.mode === 'gloss') {
    button.className = 'ink-gloss'
    button.textContent = '词解'
    return button
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', paths[badge.shape])
  path.setAttribute('fill', badge.shape === 'question' ? 'none' : 'currentColor')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', badge.shape === 'question' ? '3' : '1')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  button.append(svg)
  return button
}

export function flashBadge(el?: HTMLElement | null) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  el?.animate?.([{}, { boxShadow: '0 0 0 7px var(--accent-soft)', backgroundColor: 'var(--accent-soft)' }, {}],
    { duration: 540, iterations: 2 })
}
