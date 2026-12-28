import type { TokenizerExtension } from 'marked'

export function percentages(weights: number[]) {
  const total = weights.reduce((a, b) => a + b, 0)
  const values = weights.map((w) => (100 * w) / total)
  const excess = values.reduce((sum, x) => sum + Math.max(0, x - 20), 0)
  const room = 100 - 20 * values.length
  const rounded = values.map((x) => Math.round(20 + (Math.max(0, x - 20) * room) / excess))
  rounded[rounded.indexOf(Math.max(...rounded))] += 100 - rounded.reduce((a, b) => a + b, 0)
  return rounded
}

export function rowWeights(mode: string, aspects: number[]) {
  const manual = mode.split(':').map(Number)
  if (manual.length === aspects.length && manual.every((x) => Number.isFinite(x) && x > 0))
    return percentages(manual)
  return aspects.every((x) => Number.isFinite(x) && x > 0) ? aspects : aspects.map(() => 1)
}

export function columns(weights: number[]) {
  return weights.map((w) => 'minmax(0,' + w + 'fr)').join(' ')
}

export function resizePair(start: number[], index: number, delta: number) {
  const next = [...start]
  const pair = start[index] + start[index + 1]
  const desired = start[index] + delta
  const equal = Math.round(pair / 2)
  next[index] = Math.max(
    20,
    Math.min(pair - 20, Math.abs(desired - equal) <= 3 ? equal : Math.round(desired)),
  )
  next[index + 1] = pair - next[index]
  return next
}

export function writeRow(mode: string, cells: string[]) {
  if (cells.length < 2) return cells.join('')
  const ratio =
    mode === 'auto'
      ? mode
      : rowWeights(
          mode,
          cells.map(() => 1),
        ).join(':')
  return ['<!-- folio:row ' + ratio + ' -->', ...cells, '<!-- /folio:row -->'].join('\n')
}

// Let Marked own block boundaries so examples in fenced code stay literal.
export const rowTokenizer: TokenizerExtension = {
  name: 'imageRow',
  level: 'block',
  tokenizer(src) {
    const match =
      /^<!-- folio:row (auto|\d+(?::\d+){1,2}) -->\n([\s\S]*?)\n<!-- \/folio:row --> *(?:\n|$)/.exec(
        src,
      )
    if (!match) return
    const cells = match[2].split(/\n(?=!\[)/).map((s) => s.trim())
    if (cells.length > 3 || !cells.every((s) => s.startsWith('!['))) return
    const mode =
      match[1] === 'auto'
        ? 'auto'
        : rowWeights(
            match[1],
            cells.map(() => 1),
          ).join(':')
    return { type: 'imageRow', raw: match[0], cells, mode }
  },
}
