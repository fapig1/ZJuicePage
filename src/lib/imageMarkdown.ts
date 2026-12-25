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

export const figureLayout =
  /^<!--foliotip-figure:v1 width=(narrow|mid|medium|full) align=(left|center|right)(?: size=([1-9]\d*)x([1-9]\d*))?(?: caption=(next|title))?-->$/

// Preserve ordinary soft wraps, but keep a caption in one Markdown paragraph.
export function normalizeCaption(value: string) {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\n(?:[ \t]*\n)+/g, ' ')
    .replace(/\n(?=[ \t]*(?:[=#>*_~+-]|\d+[.)]|\x60|<|\|| {4}))/g, ' ')
}
