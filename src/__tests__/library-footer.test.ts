import { expect, it } from 'vitest'
import css from '../styles/library.css?raw'
import onboarding from '../components/onboarding.css?raw'

it('文库页脚帮助和云同步共享强调色、尺寸、悬停与键盘焦点样式', () => {
  const style = document.createElement('style')
  style.textContent = onboarding + css
  const root = document.createElement('div')
  root.innerHTML = '<div class="library"><footer class="guide-actions"><button>?</button><button>云同步</button></footer></div><button class="lib-help">?</button>'
  document.head.append(style)
  document.body.append(root)
  try {
    for (const button of root.querySelectorAll('footer button')) {
      const computed = getComputedStyle(button)
      expect(computed.height).toBe('36px')
      expect(computed.borderRadius).toBe('999px')
      expect(computed.background).toBe('var(--accent-soft)')
      expect(computed.color).toBe('var(--accent)')
      expect(computed.transition).toContain('transform 140ms')
    }
    expect(getComputedStyle(root.querySelector('.lib-help')!).background).not.toBe('var(--accent-soft)')
    expect(css).toMatch(/\.library footer\.guide-actions button:enabled:hover\s*\{[^}]*box-shadow:[^}]*translateY\(-1px\)/)
    expect(css).toMatch(/\.library footer\.guide-actions button:focus-visible\s*\{[^}]*outline: 2px solid var\(--accent\)/)
  } finally {
    root.remove()
    style.remove()
  }
})
