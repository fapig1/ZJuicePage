import { expect, it } from 'vitest'
import {
  colors,
  darkThemes,
  effectivePaper,
  normalizeTheme,
  themeIds,
  tokens,
} from '../styles/themes'
import { buildExportCss } from '../styles/exportCss'
import { HIGHLIGHT_PALETTE, parseMarkOpen } from '../lib/highlight'

function channels(hex: string) {
  return hex
    .slice(1)
    .match(/../g)!
    .map((v) => parseInt(v, 16))
}
function luminance(rgb: number[]) {
  return rgb.reduce((sum, n, i) => {
    const v = n / 255
    return (
      sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    )
  }, 0)
}
function contrast(a: number[], b: number[]) {
  const x = luminance(a),
    y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
it('migrates preferences and old mark colors', () => {
  expect(
    ['clean', 'seasalt', 'dark', 'nord', null, undefined, '', 'constructor', '__proto__'].map(normalizeTheme),
  ).toEqual(['light', 'light', 'kanagawa', 'kanagawa', 'light', 'light', 'light', 'light', 'light'])
  expect(themeIds.map(normalizeTheme)).toEqual(themeIds)
  expect(themeIds).toEqual(['light', 'sage', 'kraft', 'choco', 'cyber', 'kanagawa'])
  expect(darkThemes).toEqual(['choco', 'cyber', 'kanagawa'])
  for (const p of HIGHLIGHT_PALETTE)
    expect(parseMarkOpen('<mark data-color="' + p.legacyHex + '">')?.color).toBe(p.id)
})
it.each(themeIds)('%s has readable tokens and matches offline exports', (id) => {
  expect(effectivePaper(id, 'auto')).toBe(id === 'cyber' ? 'grid' : 'none')
  expect(effectivePaper(id, 'dots')).toBe('dots')
  for (const style of ['theme', 'morandi'] as const) {
    const t = tokens(id, style)
    const css = buildExportCss(id, 'sans', false, style)
    for (const [k, v] of Object.entries(t)) expect(css).toContain(k + ': ' + v + ';')
    const c = (k: string) => channels(t['--' + k])
    const app = c('bg-app'),
      surface = c('bg-surface')
    const aa = (key: string, bg = app) =>
      expect.soft(contrast(c(key), bg), id + ' ' + key).toBeGreaterThanOrEqual(4.5)
    expect(contrast(app, surface)).toBeGreaterThan(1.04)
    for (const k of ['text-primary', 'text-secondary', 'text-muted', 'accent']) aa(k)
    aa('text-muted', surface)
    const active = t['--bg-active'].slice(5, -1).split(',').map(Number)
    aa(
      'accent',
      c('bg-sidebar').map((x, i) => x * (1 - active[3]) + active[i] * active[3]),
    )
    aa('accent-fg', c('accent'))
    for (const k of ['keyword', 'string', 'comment', 'number', 'meta'])
      aa('code-' + k, c('code-bg'))
    for (const k of colors) aa('hl-' + k + '-ink', surface)
  }
})
