// Keep private URL extraction, sharing and replacements on the same syntax.
// Captures are the scheme and key. Titles are optional and single-line.
export function privateImagePattern() {
  return /!\[(?:\\.|[^\]\\\r\n])*\]\((local-img|sb-img):\/\/([^)\s]+)(?:[ \t]+"(?:\\.|[^"\\\r\n])*")?\)/g
}

// Captures are alt and title, without delimiters.
export function imageAtUrl(url: string) {
  const literal = url.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
  return new RegExp(
    String.raw`!\[((?:\\.|[^\]\\\r\n])*)\]\(` +
      literal +
      String.raw`(?:[ \t]+"((?:\\.|[^"\\\r\n])*)")?\)`,
    'g',
  )
}

export function replaceMarkdownImageRef(
  content: string,
  fromUrl: string,
  toUrl: string,
): string {
  return content.replace(imageAtUrl(fromUrl), (match, alt: string) => {
    const start = alt.length + 4
    return match.slice(0, start) + toUrl + match.slice(start + fromUrl.length)
  })
}

export const figureLayout =
  /^<!--foliotip-figure:v1 width=(narrow|mid|medium|full) align=(left|center|right)(?: size=([1-9]\d*)x([1-9]\d*))?(?: caption=(next|title))?-->$/

// Preserve ordinary soft wraps, but keep a caption in one Markdown paragraph.
export function normalizeCaption(value: string) {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\n(?:[ \t]*\n)+/g, ' ')
    .replace(/\n(?=[ \t]*(?:[=#>*_~+-]|\d+[.)]|\x60|<|\|| {4}))/g, ' ')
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

export function transformOutsideFences(
  content: string,
  transformLine: (line: string) => string,
): string {
  const lines = (content || '').split('\n')
  let fence: FenceState | null = null

  const out = lines.map((rawLine) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const cr = rawLine.endsWith('\r') ? '\r' : ''
    const strippedForFence = line.replace(/^(?:\s*>\s?)+/, '')

    if (fence) {
      if (isFenceClose(strippedForFence, fence)) {
        fence = null
      }
      return rawLine
    }

    const openFence = parseFenceOpen(strippedForFence)
    if (openFence) {
      fence = openFence
      return rawLine
    }

    return `${transformLine(line)}${cr}`
  })

  return out.join('\n')
}
