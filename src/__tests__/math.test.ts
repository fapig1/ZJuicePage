import { describe, expect, it, vi } from 'vitest'

// Vitest defaults to css: false which stubs CSS ?raw imports to empty strings.
// Supply representative KaTeX CSS rules so exportCss.ts stripping logic is exercised under Vitest.
vi.mock('katex/dist/katex.min.css?raw', () => ({
  default:
    '@font-face{font-family:KaTeX_Main;src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2")}' +
    '.katex-mathml{border:0;-webkit-clip-path:inset(50%);clip-path:inset(50%);height:1px;overflow:hidden;padding:0;position:absolute;width:1px}',
}))
import {
  extractExcerpt,
  extractOutlineHeadings,
  extractTags,
  renderMarkdown,
  toggleCheckboxAtIndex,
} from '../lib/markdown'
import { findMathRanges, renderKatexHtml } from '../lib/math'
import { buildExportCss } from '../styles/exportCss'

describe('LaTeX math rendering and security', () => {
  it('renders inline math including spaces, fractions, roots (svg+style), subscripts, and stars without <em>', () => {
    const cases = [
      '$ a $',
      '$a$',
      '$x^2 + y^2 = z^2$',
      '$\\frac{1}{2}$',
      '$\\sqrt{x}$',
      '$a_1 + b_2$',
      '$x * y * z$',
      '$\\$5$',
      '$\\text{\\$10}$',
    ]

    for (const md of cases) {
      const html = renderMarkdown(md)
      expect(html, `case ${md}`).toContain('<span class="ink-math-inline">')
      expect(html, `case ${md}`).toContain('class="katex"')
      expect(html, `case ${md}`).not.toContain('data-ink-math-slot')
    }

    const sqrtHtml = renderMarkdown('$\\sqrt{x}$')
    expect(sqrtHtml).toContain('<svg')
    expect(sqrtHtml).toContain('style="')

    const subHtml = renderMarkdown('$a_1 + b_2$')
    expect(subHtml).not.toContain('<em')

    const mulHtml = renderMarkdown('$x * y * z$')
    expect(mulHtml).not.toContain('<em')

    const multiHtml = renderMarkdown('公式 $ a $ 与 $ b $ 以及 $x_1$')
    expect(multiHtml.match(/class="ink-math-inline"/g)).toHaveLength(3)
    expect(multiHtml).not.toContain('<em')

    const dollarInTex = renderMarkdown('$\\$5$')
    expect(dollarInTex).toContain('$5')
  })

  it('renders single-line, multi-line, matrix, blockquote, mid-line, and container math', () => {
    const singleLine = renderMarkdown('$$ E = mc^2 $$')
    expect(singleLine).toContain('<div class="ink-math-block">')
    expect(singleLine).toContain('katex-display')

    const multiLine = renderMarkdown('$$\na^2 + b^2 = c^2\n$$')
    expect(multiLine).toContain('<div class="ink-math-block">')
    expect(multiLine).toContain('katex-display')

    const matrix = renderMarkdown('$$\n\\begin{pmatrix}\n1 & 2 \\\\\n3 & 4\n\\end{pmatrix}\n$$')
    expect(matrix).toContain('<div class="ink-math-block">')
    expect(matrix).toContain('katex-display')
    expect(matrix).not.toContain('katex-error')

    const bqMulti = renderMarkdown('> $$\n> E = mc^2\n> $$')
    expect(bqMulti).toContain('<blockquote>')
    expect(bqMulti).toContain('<div class="ink-math-block">')

    const bqSingle = renderMarkdown('> $$ E = mc^2 $$')
    expect(bqSingle).toContain('<blockquote>')
    expect(bqSingle).toContain('<div class="ink-math-block">')

    const midLine = renderMarkdown('前 $$x^2$$ 后')
    expect(midLine).toContain('<span class="ink-math-inline">')
    expect(midLine).toContain('katex-display')

    const twoDoubleInline = renderMarkdown('$$a$$ and $$b$$')
    expect(twoDoubleInline.match(/class="ink-math-inline"/g)).toHaveLength(2)

    const interruptPara = renderMarkdown('Intro\n$$\nx^2\n$$\nOutro')
    expect(interruptPara).toContain('<p>Intro</p>')
    expect(interruptPara).toContain('<div class="ink-math-block">')
    expect(interruptPara).toContain('<p>Outro</p>')

    const containerMd = [
      '# 推导 $E = mc^2$',
      '',
      '- 列表项 $\\alpha + \\beta$',
      '- [ ] 任务项求解 $a$',
      '',
      '| 名称 | 公式 |',
      '| --- | --- |',
      '| 勾股 | $a^2 + b^2 = c^2$ |',
    ].join('\n')

    const containerHtml = renderMarkdown(containerMd, { interactiveCheckboxes: true })
    expect(containerHtml).toContain('<h1>推导 <span class="ink-math-inline">')
    expect(containerHtml).toContain('data-checkbox-index="0"')
    expect(containerHtml).toContain('<div class="ink-table-scroll"><table>')
    expect(containerHtml.match(/class="ink-math-inline"/g)).toHaveLength(4)
  })

  it('rejects currency, empty delimiters, escapes, inline code, and fenced code blocks', () => {
    const nonMath = [
      '$5 and $10',
      '$3.50 - $4.00',
      '$5',
      '$ $',
      '$$',
      '$$$',
      '$$\n$$',
      '\\$a\\$',
      '`$ a $`',
      '```\n$ a $\n$$\nx^2\n$$\n```',
      '~~~\n$$\nx^2\n$$\n~~~',
    ]

    for (const md of nonMath) {
      const html = renderMarkdown(md)
      expect(html, `case ${JSON.stringify(md)}`).not.toContain('ink-math-inline')
      expect(html, `case ${JSON.stringify(md)}`).not.toContain('ink-math-block')
      expect(html, `case ${JSON.stringify(md)}`).not.toContain('class="katex"')
    }

    const mixed = renderMarkdown('$5 and $10, formula $ a $')
    expect(mixed).toContain('$5 and $10, formula ')
    expect(mixed.match(/class="ink-math-inline"/g)).toHaveLength(1)

    const currencyBeforeMath1 = renderMarkdown('It costs $5. Formula: $a$.')
    expect(currencyBeforeMath1).toContain('It costs $5. Formula: ')
    expect(currencyBeforeMath1.match(/class="ink-math-inline"/g)).toHaveLength(1)

    const currencyBeforeMath2 = renderMarkdown('Price $5; see $\\frac{1}{2}$')
    expect(currencyBeforeMath2).toContain('Price $5; see ')
    expect(currencyBeforeMath2.match(/class="ink-math-inline"/g)).toHaveLength(1)

    const spacedThenIs = renderMarkdown('$ a $ is')
    expect(spacedThenIs.match(/class="ink-math-inline"/g)).toHaveLength(1)
    expect(spacedThenIs).toContain(' is')

    const spacedWithCjk = renderMarkdown('$ a $和$ b $')
    expect(spacedWithCjk.match(/class="ink-math-inline"/g)).toHaveLength(2)

    const tightThenSuffix = renderMarkdown('$a$s')
    expect(tightThenSuffix.match(/class="ink-math-inline"/g)).toHaveLength(1)
    expect(tightThenSuffix).toContain('</span>s')

    const startsWithDigit = renderMarkdown('$1 + 2$')
    expect(startsWithDigit.match(/class="ink-math-inline"/g)).toHaveLength(1)
  })

  it('handles code fences after a paragraph without prematurely splitting at $$ inside the fence', () => {
    const md = ['Intro', '```md', '$$', 'x^2', '$$', '```'].join('\n')
    const html = renderMarkdown(md)
    expect(html).not.toContain('ink-math-block')
    expect(html).toContain('<pre><code')
  })

  it('handles invalid LaTeX gracefully without throwing', () => {
    expect(() => renderMarkdown('$\\invalidcmd{$')).not.toThrow()
    const html = renderMarkdown('$\\invalidcmd{$')
    expect(html).toContain('ink-math-inline')
    expect(html).toContain('katex')

    const direct = renderKatexHtml('\\invalidcmd{', false)
    expect(direct).toContain('katex')
  })

  it('keeps DOMPurify strict for raw HTML and blocks math XSS attempts and forged slots', () => {
    const maliciousRaw = [
      '<script>alert(1)</script>',
      '<svg onload="alert(2)"><circle /></svg>',
      '<p style="color:red" onclick="alert(3)">hi</p>',
      '<img src="x" onerror="alert(4)" />',
      '[bad](javascript:alert(5))',
      '![bad](data:image/svg+xml;base64,PHN2Zy8+)',
      '<span data-ink-math-slot="fake"></span>',
      '<div data-ink-math-slot="forged">kept</div>',
    ].join('\n\n')

    const rawHtml = renderMarkdown(maliciousRaw)
    expect(rawHtml).not.toContain('<script')
    expect(rawHtml).not.toContain('<svg')
    expect(rawHtml).not.toContain('style=')
    expect(rawHtml).not.toContain('onerror')
    expect(rawHtml).not.toContain('onclick')
    expect(rawHtml).not.toContain('javascript:')
    expect(rawHtml).not.toContain('image/svg+xml')
    expect(rawHtml).not.toContain('data-ink-math-slot')
    expect(rawHtml).toContain('kept')

    const maliciousMath = [
      '$<script>alert(1)</script>$',
      '$\\href{javascript:alert(1)}{x}$',
      '$\\htmlData{onerror=alert(1)}{x}$',
      '$\\htmlStyle{color:red}{x}$',
      '$\\includegraphics{https://evil.test/x.png}$',
    ].join('\n\n')

    const mathHtml = renderMarkdown(maliciousMath)
    const doc = new DOMParser().parseFromString(mathHtml, 'text/html')
    expect(doc.querySelectorAll('script')).toHaveLength(0)
    expect(doc.querySelectorAll('[onerror], [onload], [onclick], [onmouseover]')).toHaveLength(0)
    for (const el of doc.querySelectorAll('a[href]')) {
      expect((el.getAttribute('href') || '').toLowerCase()).not.toContain('javascript:')
    }
    expect(mathHtml).not.toContain('data-ink-math-slot')
    expect(doc.querySelectorAll('img')).toHaveLength(0)
  })

  it('produces deterministic identical HTML across repeated renderMarkdown calls with math', () => {
    const md = '公式 $ a $ 与\n\n$$\n\\frac{1}{2} + \\sqrt{x}\n$$'
    const first = renderMarkdown(md)
    const second = renderMarkdown(md)
    expect(first).toBe(second)
    expect(first).not.toContain('data-ink-math-slot')
  })

  it('strips blockquote prefixes and respects CRLF and excluded ranges in findMathRanges', () => {
    const doc = '> $$\r\n> a > b\r\n> $$\r\n`$ x $` $ y $'
    const codeStart = doc.indexOf('`$ x $`')
    const matches = findMathRanges(doc, [{ from: codeStart, to: codeStart + 7 }])
    expect(matches).toHaveLength(2)
    expect(matches[0].isBlock).toBe(true)
    expect(matches[0].tex.trim()).toBe('a > b')
    expect(matches[1].isBlock).toBe(false)
    expect(matches[1].tex.trim()).toBe('y')
  })

  it('updates markdown utilities: extractTags, toggleCheckboxAtIndex, extractOutlineHeadings, extractExcerpt', () => {
    const mdTags = '正文 #真实标签 与 $\\#假标签$ 以及 $x_{#1}$ 与\n$$\n#块内假标签\n$$\n'
    expect(extractTags(mdTags)).toEqual(['真实标签'])

    const mdCheck = [
      '$$',
      '- [ ] block math fake checkbox',
      '$$',
      '> $$',
      '> - [ ] quoted block math fake checkbox',
      '> $$',
      '- [ ] 求解 $a$',
      '- [x] 完成 $b$',
    ].join('\n')
    const toggled = toggleCheckboxAtIndex(mdCheck, 0)
    expect(toggled).toContain('- [ ] block math fake checkbox')
    expect(toggled).toContain('> - [ ] quoted block math fake checkbox')
    expect(toggled).toContain('- [x] 求解 $a$')
    expect(toggled).toContain('- [x] 完成 $b$')

    const mdOutline = [
      '# 推导 $E=mc^2$',
      '$$',
      '# 块内假标题',
      '$$',
      '## 结论 $\\alpha$',
      '$$',
      '# 未闭合公式块后的真标题',
    ].join('\n')
    expect(extractOutlineHeadings(mdOutline)).toEqual([
      { id: 'h-1', level: 1, text: '推导 $E=mc^2$', line: 1 },
      { id: 'h-5', level: 2, text: '结论 $\\alpha$', line: 5 },
      { id: 'h-7', level: 1, text: '未闭合公式块后的真标题', line: 7 },
    ])

    const excerpt = extractExcerpt('公式 $ a $ 价格 $5 块\n$$\nE = mc^2\n$$')
    expect(excerpt).toBe('公式 a 价格 $5 块 E = mc^2')
    expect(extractExcerpt('$5 and $10, formula $ a $')).toBe('$5 and $10, formula a')
  })

  it('includes KaTeX mathml hiding in buildExportCss without @font-face relative urls', () => {
    const htmlCss = buildExportCss('light', 'sans', false)
    expect(htmlCss).toContain('.katex-mathml')
    expect(htmlCss).toContain('clip-path:inset(50%)')
    expect(htmlCss).not.toContain('@font-face')
    expect(htmlCss).not.toMatch(/url\([^)]*fonts\//i)
    expect(htmlCss).toContain('.markdown-prose .ink-math-block')

    const printCss = buildExportCss('kanagawa', 'serif', true)
    expect(printCss).toContain('.markdown-prose .ink-math-block')
    expect(printCss).toContain('break-inside: avoid')
    expect(printCss).not.toContain('@font-face')
  })
})

it('counts opening and closing backslashes independently', () => {
  const input = String.raw`\[a \\] b\\\]
\\[escaped\]
\\\[literal\\\]
\(x\)
$\left\[ x \right\]$
~~~~
\[skip\]
~~~~
[link](foo\(bar\))
<pre>\[skip\]</pre>`
  expect(findMathRanges(input, [], true).map((m) => m.tex)).toEqual([
    String.raw`a \\] b\\`,
    'x',
    String.raw`\left\[ x \right\]`,
  ])
})

it('distinguishes nested lists and prose from indented code and link destinations', () => {
  expect(
    findMathRanges(String.raw`    \(skip\)
    $skip$
    - \(N=1024\)
    1. $E=mc^2$
数组 a[0](注意 \(x > 0\))
[a](url\(x\)) [b](<path \(x\)> "title")
    \(continuation\)`).map((m) => m.tex),
  ).toEqual(['N=1024', 'E=mc^2', 'x > 0', 'continuation'])
})

it('skips raw HTML containers without suppressing highlights', () => {
  const input = '<div>\\(x\\)</div>\n\n<mark>\\(y\\)</mark>'
  expect(findMathRanges(input).map((m) => m.tex)).toEqual(['y'])
  expect(renderMarkdown(input).match(/ink-math-inline/g)).toHaveLength(1)
})
