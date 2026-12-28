import { expect, it } from 'vitest'
import source from '../components/Library.tsx?raw'
import css from '../styles/library.css?raw'
import buttons from '../styles/buttons.css?raw'

it('文库页脚帮助和云同步共享胶囊尺寸、悬停与键盘焦点样式', () => {
  const footer = source.split('<footer className="guide-actions')[1].split('</footer>')[0]
  expect(footer.match(/btn btn-pill/g)).toHaveLength(2)
  expect(css).toMatch(/footer\.guide-actions \.btn-pill\s*\{[^}]*height: 36px/)
  expect(buttons).toMatch(/\.btn\.btn-pill\s*\{[^}]*border-radius: 999px;[^}]*background: var\(--accent-soft\)/)
  expect(buttons).toMatch(/:focus-visible\s*\{[^}]*outline: 2px solid/)
})
