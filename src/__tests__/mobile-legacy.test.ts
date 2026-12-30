import { themeCss } from '../styles/themes'
import { describe, expect, it, vi } from 'vitest'
import { trackViewport } from '../lib/overlayPosition'
import css from '../styles/index.css?raw'
import prose from '../styles/polish.css?raw'

describe('older mobile viewport and styles', () => {
  it('uses explicit theme channels and line-height based markers', () => {
    expect((css + prose).includes('color-' + 'mix(')).toBe(false)
    expect(themeCss.match(/--accent-rgb:/g)).toHaveLength(6)
    expect(prose).toContain('var(--editor-line-height, 1.85) * 0.5em')
    expect(prose).toContain('rgba(var(--tone-rgb), 0.08)')
  })
  it('uses the tracked viewport height with a legacy fallback', () => {
    expect(css).not.toContain('100dvh')
    expect(css).toMatch(/height: 100vh;\s*height: var\(--app-height, 100vh\);/)
  })
  it('tracks keyboard resize and scroll and releases listeners', () => {
    const vv = Object.assign(new EventTarget(), { height: 706, offsetTop: 0 })
    vi.stubGlobal('visualViewport', vv)
    const root = document.createElement('div')
    try {
      const stop = trackViewport(root)
      expect(root.hasAttribute('data-short-view')).toBe(false)
      vv.height = 352
      vv.dispatchEvent(new Event('resize'))
      vv.offsetTop = 24
      vv.dispatchEvent(new Event('scroll'))
      expect(root.hasAttribute('data-short-view')).toBe(true)
      expect(root.style.getPropertyValue('--view-top')).toBe('24px')
      stop()
      vv.height = 706
      vv.dispatchEvent(new Event('resize'))
      expect(root.style.getPropertyValue('--app-height')).toBe('352px')
    } finally { vi.unstubAllGlobals() }
  })
  it('gives wide tables a scroll container and keeps the mobile tools within both gutters', () => {
    expect(css).toMatch(/\.tableWrapper,[^{]+\{\s*overflow-x: auto/)
    expect(css).toContain('min-width: 68px')
    expect(css).toContain('.block-tools.table-tools { width: calc(100vw - 16px)')
  })
})
