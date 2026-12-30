function clean(text: string) {
  return text.replace(/[\ufeff\f]/g, '').replace(/[\v\u2028\u2029\u00a0\u2003]/g, ' ')
}

export function sanitizeText(text: string, code = false) {
  const normalized = text.replace(/\r\n?/g, '\n')
  if (code) return normalized
  let fence = ''
  return normalized
    .split('\n')
    .map((line) => {
      if (fence) {
        if (line.trim().startsWith(fence) && !line.trim().replaceAll(fence[0], '')) fence = ''
        return line
      }
      const start = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)
      if (start) fence = start[1]
      if (start || /^(?:    |\t)/.test(line)) return line
      return line
        .split(/((?:\x60+)[^\x60]*\x60+)/)
        .map((part, i) => (i % 2 ? part : clean(part)))
        .join('')
    })
    .join('\n')
}

const office =
  /<(?:[^>]*\b(?:xmlns:[owp]\s*=|progid\s*=\s*["']?(?:PowerPoint\.Slide|Word\.Document)|(?:class|style)\s*=\s*["'][^"']*(?:\bMso(?:-|[A-Z])|\bwps-))|!--\[if\s+(?:gte\s+)?mso)/i

const mathSource = 'annotation[encoding="application/x-tex" i], [data-tex], [data-math]'

export function hasMathSource(html: string) {
  return /application\/x-tex|data-(?:tex|math)\s*=/i.test(html)
}

export function sanitizeHTML(html: string) {
  const cleanHTML = cleanOfficeHTML(html)
  if (!hasMathSource(cleanHTML)) return cleanHTML
  const template = document.createElement('template')
  template.innerHTML = cleanHTML
  for (const source of template.content.querySelectorAll<HTMLElement>(mathSource)) {
    if (!template.content.contains(source) || source.closest('pre,code')) continue
    const value = source.getAttribute('data-tex') || source.getAttribute('data-math')
    const marker = /^(true|false|inline|block|display)$/i.test(value?.trim() ?? '')
    const tex = marker
      ? source.querySelector('annotation[encoding="application/x-tex" i]')?.textContent
      : value || (source.matches('annotation') ? source.textContent : null)
    if (!tex?.trim()) continue
    const root =
      source.closest('.katex-display, mjx-container[display="true"]') ??
      source.closest('.katex, mjx-container') ??
      source.closest('math') ??
      source
    const block =
      /^(block|display)$/i.test(value?.trim() ?? '') ||
      root.matches('.katex-display, [display="true"], [display="block"], div') ||
      tex.includes('\n')
    const atom = document.createElement(block ? 'div' : 'span')
    atom.setAttribute('data-folio-tex', tex)
    const parent = root.parentElement
    if (block && parent?.matches('p') && parent.childNodes.length === 1) parent.replaceWith(atom)
    else root.replaceWith(atom)
  }
  return template.innerHTML
}

function cleanOfficeHTML(html: string) {
  html = html.replace(/\r\n?/g, '\n')
  const strip = office.test(html)
  if (!strip && !/[\ufeff\f\v\u2028\u2029\u00a0\u2003]|&(?:nbsp|emsp|#)/i.test(html)) return html
  // Template parsing keeps table fragments (including a standalone tr) intact.
  const doc = document.implementation.createHTMLDocument()
  const template = doc.createElement('template')
  template.innerHTML = html
  const walker = doc.createTreeWalker(
    template.content,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT,
  )
  const comments: Node[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('pre,code,style,script')) continue
    if (n.nodeType === Node.COMMENT_NODE) {
      if (strip && /^\s*\[if/i.test(n.nodeValue!)) comments.push(n)
      continue
    }
    const value = clean(n.nodeValue!)
    n.nodeValue = strip ? value.replaceAll('\u3000', ' ') : value
  }
  if (strip) {
    comments.forEach((n) => n.parentNode?.removeChild(n))
    for (const el of Array.from(template.content.querySelectorAll<HTMLElement>('*')).reverse()) {
      if (el.closest('pre,code')) continue
      if (el.matches('style,meta,link,script,title')) {
        el.remove()
        continue
      }
      const { fontWeight, fontStyle } = el.style
      if (el.matches('p,li,td,th,div') && el.querySelector('p,ul,ol,table,div')) {
        el.removeAttribute('style')
        continue
      }
      for (const tag of [
        fontWeight === 'bold' || Number(fontWeight) >= 700 ? 'strong' : '',
        fontStyle === 'italic' ? 'em' : '',
      ]) {
        if (!tag || !el.childNodes.length || el.matches(tag)) continue
        const wrap = doc.createElement(tag)
        wrap.append(...Array.from(el.childNodes))
        el.append(wrap)
      }
      el.removeAttribute('style')
      if (
        (el.matches('span') &&
          !Array.from(el.attributes).some((a) => a.name.startsWith('data-'))) ||
        el.localName === 'o:p'
      )
        el.replaceWith(...Array.from(el.childNodes))
      else if (el.matches('p') && /^\s*(?:<br>\s*)?$/.test(el.innerHTML)) el.replaceChildren()
    }
  }
  return template.innerHTML
}
