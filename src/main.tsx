import './styles/imageRow.css'
import { columns, rowWeights } from './lib/imageRow'
import { trackViewport } from './lib/overlayPosition'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import App from './App'
import './styles/index.css'

document.addEventListener('load', event => {
  if (!(event.target instanceof HTMLImageElement)) return
  const grid = event.target.closest<HTMLElement>('.folio-row[data-row-mode="auto"]')
  if (!grid) return
  const ratios = Array.from(grid.querySelectorAll('img'), image => image.naturalWidth/image.naturalHeight)
  if (ratios.length === grid.childElementCount && ratios.every(Number.isFinite))
    grid.style.gridTemplateColumns = columns(rowWeights('auto', ratios))
}, true)

trackViewport(document.documentElement)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
