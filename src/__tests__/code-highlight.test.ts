import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThemeMode } from '../types/note'
import { MarkdownPreview } from '../components/MarkdownPreview'
import { createLivePreviewExtension, livePreviewField } from '../lib/cmLivePreview'
import {
  normalizeCodeLanguage,
  renderHighlightedCode,
  tokenizeCode,
  type CodeToken,
  type CodeTokenKind,
} from '../lib/codeHighlight'
import { renderMarkdown } from '../lib/markdown'
import { buildExportCss } from '../styles/exportCss'

function reconstruct(code: string, tokens: CodeToken[]): string {
  let out = ''
  let last = 0
  for (const token of tokens) {
    expect(token.from).toBeGreaterThanOrEqual(last)
    expect(token.to).toBeGreaterThan(token.from)
    expect(token.to).toBeLessThanOrEqual(code.length)
    out += code.slice(last, token.from)
    out += code.slice(token.from, token.to)
    last = token.to
  }
  out += code.slice(last)
  return out
}

function textsOfKind(code: string, tokens: CodeToken[], kind: CodeTokenKind): string[] {
  return tokens.filter((t) => t.kind === kind).map((t) => code.slice(t.from, t.to))
}

describe('code language normalization', () => {
  it('normalizes C, Python, aliases, and rejects unknown/empty languages', () => {
    expect(normalizeCodeLanguage('c')).toBe('c')
    expect(normalizeCodeLanguage('C')).toBe('c')
    expect(normalizeCodeLanguage('h')).toBe('c')
    expect(normalizeCodeLanguage('H')).toBe('c')
    expect(normalizeCodeLanguage('c title=example')).toBe('c')

    expect(normalizeCodeLanguage('python')).toBe('python')
    expect(normalizeCodeLanguage('Python')).toBe('python')
    expect(normalizeCodeLanguage('py')).toBe('python')
    expect(normalizeCodeLanguage('python3')).toBe('python')
    expect(normalizeCodeLanguage('py3')).toBe('python')
    expect(normalizeCodeLanguage('  PYTHON3  extra')).toBe('python')

    expect(normalizeCodeLanguage('rust')).toBeNull()
    expect(normalizeCodeLanguage('cpp')).toBeNull()
    expect(normalizeCodeLanguage('')).toBeNull()
    expect(normalizeCodeLanguage('   ')).toBeNull()
    expect(normalizeCodeLanguage(undefined)).toBeNull()
    expect(normalizeCodeLanguage(null)).toBeNull()
  })
})

describe('code tokenizer', () => {
  it('tokenizes C keywords, strings, comments, numbers, and preprocessor directives losslessly', () => {
    const code = [
      '#include <stdio.h>',
      '#define MAX 10 \\',
      '  + 1',
      '/* multi',
      '   line int */',
      'int main(void) {',
      '  // return in comment',
      '  const char *s = "hello \\"int\\"";',
      "  char c = '\\n';",
      '  double d = 3.14e-2f;',
      '  int hex = 0xFFu;',
      '  return 0;',
      '}',
      '/* unclosed comment',
    ].join('\n')

    const tokens = tokenizeCode(code, 'c')
    expect(reconstruct(code, tokens)).toBe(code)
    expect(textsOfKind(code, tokens, 'meta')).toEqual([
      '#include <stdio.h>',
      '#define MAX 10 \\\n  + 1',
    ])
    expect(textsOfKind(code, tokens, 'comment')).toEqual([
      '/* multi\n   line int */',
      '// return in comment',
      '/* unclosed comment',
    ])
    expect(textsOfKind(code, tokens, 'string')).toEqual([
      '"hello \\"int\\""',
      "'\\n'",
    ])
    expect(textsOfKind(code, tokens, 'number')).toEqual([
      '3.14e-2f',
      '0xFFu',
      '0',
    ])
    expect(textsOfKind(code, tokens, 'keyword')).toEqual([
      'int',
      'void',
      'const',
      'char',
      'char',
      'double',
      'int',
      'return',
    ])
  })

  it('tokenizes Python keywords, strings (prefixes/triple quotes), comments, and numbers losslessly', () => {
    const code = [
      'import os  # comment with def',
      'async def main(x: int = 0x1F) -> None:',
      '    s = r"raw\\"quote"',
      '    b = b"bytes"',
      '    f = rf"fraw {x}"',
      '    t = """multi',
      'line def"""',
      "    u = 'single \\'quote\\''",
      '    n = 1_000.5e+2j + 0b1010 + 0o755 + 42',
      '    if x is not None and True:',
      '        return await foo(s, b, f, t, u, n)',
    ].join('\n')

    const tokens = tokenizeCode(code, 'python')
    expect(reconstruct(code, tokens)).toBe(code)
    expect(textsOfKind(code, tokens, 'comment')).toEqual(['# comment with def'])
    expect(textsOfKind(code, tokens, 'string')).toEqual([
      'r"raw\\"quote"',
      'b"bytes"',
      'rf"fraw {x}"',
      '"""multi\nline def"""',
      "'single \\'quote\\''",
    ])
    expect(textsOfKind(code, tokens, 'number')).toEqual([
      '0x1F',
      '1_000.5e+2j',
      '0b1010',
      '0o755',
      '42',
    ])
    const keywords = textsOfKind(code, tokens, 'keyword')
    expect(keywords).toEqual(
      expect.arrayContaining([
        'import',
        'async',
        'def',
        'None',
        'if',
        'is',
        'not',
        'and',
        'True',
        'return',
        'await',
      ]),
    )
    // `def` inside the comment must not be tokenized as a keyword
    expect(keywords.filter((k) => k === 'def')).toHaveLength(1)

    const unclosed = 'x = """abc\ndef'
    const unclosedTokens = tokenizeCode(unclosed, 'py3')
    expect(reconstruct(unclosed, unclosedTokens)).toBe(unclosed)
    expect(textsOfKind(unclosed, unclosedTokens, 'string')).toEqual(['"""abc\ndef'])
  })

  it('returns no tokens for unknown languages or empty code', () => {
    expect(tokenizeCode('int x = 1;', 'rust')).toEqual([])
    expect(tokenizeCode('int x = 1;', null)).toEqual([])
    expect(tokenizeCode('', 'c')).toEqual([])
  })
})

describe('renderHighlightedCode', () => {
  it('escapes all text including plain segments and special characters', () => {
    const code = 'int x = 1; // <script>alert("x")</script> & \'q\''
    const html = renderHighlightedCode(code, 'c')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&amp;')
    expect(html).toContain('<span class="ink-code-keyword">int</span>')
    expect(html).toContain('<span class="ink-code-comment">')

    const doc = new DOMParser().parseFromString(`<pre><code>${html}</code></pre>`, 'text/html')
    expect(doc.querySelector('code')?.textContent).toBe(code)

    expect(renderHighlightedCode('a < b && c', 'c')).toBe('a &lt; b &amp;&amp; c')
    expect(renderHighlightedCode('<x>', 'rust')).toBe('&lt;x&gt;')
  })
})

describe('renderMarkdown code highlighting', () => {
  it('highlights ```c blocks with language-c and preserves code text', () => {
    const source = 'int main(void) {\n  // hi\n  char *s = "x";\n  return 0;\n}'
    const html = renderMarkdown(`\`\`\`c\n${source}\n\`\`\``)
    expect(html).toContain('<pre><code class="language-c">')
    expect(html).toContain('class="ink-code-keyword"')
    expect(html).toContain('class="ink-code-comment"')
    expect(html).toContain('class="ink-code-string"')
    expect(html).toContain('class="ink-code-number"')

    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelector('pre code')?.textContent).toBe(`${source}\n`)
  })

  it('highlights ```python and ```py3 blocks with language-python and preserves code text', () => {
    const source = 'import os  # note\ndef f():\n    return "hi" + str(42)'
    for (const lang of ['python', 'py3']) {
      const html = renderMarkdown(`\`\`\`${lang}\n${source}\n\`\`\``)
      expect(html).toContain('<pre><code class="language-python">')
      expect(html).toContain('class="ink-code-keyword"')
      expect(html).toContain('class="ink-code-comment"')
      expect(html).toContain('class="ink-code-string"')
      expect(html).toContain('class="ink-code-number"')

      const doc = new DOMParser().parseFromString(html, 'text/html')
      expect(doc.querySelector('pre code')?.textContent).toBe(`${source}\n`)
    }
  })

  it('escapes HTML special characters and prevents XSS inside highlighted code', () => {
    const source = [
      'char *s = "<script>alert(1)</script>";',
      'if (a < b && c > d) { /* & "quoted" */ }',
    ].join('\n')
    const html = renderMarkdown(`\`\`\`c\n${source}\n\`\`\``)
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&amp;&amp;')

    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelectorAll('script')).toHaveLength(0)
    expect(doc.querySelector('pre code')?.textContent).toBe(`${source}\n`)
    expect(doc.querySelector('pre code .ink-code-string')).not.toBeNull()
    expect(doc.querySelector('pre code .ink-code-comment')).not.toBeNull()
  })

  it('falls back to the default renderer for no language and unknown languages', () => {
    const plain = renderMarkdown('```\nint x = 1;\n```')
    expect(plain).toContain('<pre><code>')
    expect(plain).not.toContain('class="language-')
    expect(plain).not.toContain('ink-code-')

    const rust = renderMarkdown('```rust\nfn main() {}\n```')
    expect(rust).toContain('<pre><code class="language-rust">')
    expect(rust).not.toContain('ink-code-')
    const doc = new DOMParser().parseFromString(rust, 'text/html')
    expect(doc.querySelector('pre code')?.textContent).toBe('fn main() {}\n')

    const headerAlias = renderMarkdown('```h\nint x = 1;\n```')
    expect(headerAlias).toContain('<pre><code class="language-c">')
    expect(headerAlias).toContain('ink-code-keyword')
  })
})

describe('export CSS code highlighting tokens', () => {
  it('includes code highlight variables and rules for all six themes', () => {
    const themes: ThemeMode[] = ['light', 'sage', 'kraft', 'choco', 'cyber', 'kanagawa']
    const kinds: CodeTokenKind[] = ['keyword', 'string', 'comment', 'number', 'meta']
    for (const theme of themes) {
      const css = buildExportCss(theme, 'sans', false)
      for (const kind of kinds) {
        expect(css).toContain(`--code-${kind}:`)
        expect(css).toContain(`.markdown-prose pre code .ink-code-${kind}`)
      }
    }

    const printCss = buildExportCss('kanagawa', 'serif', true)
    for (const kind of kinds) {
      expect(printCss).toContain(`--code-${kind}:`)
      expect(printCss).toContain(`.ink-code-${kind}`)
    }
  })
})

describe('live preview code highlighting', () => {
  let container: HTMLDivElement | null = null
  let view: EditorView | null = null
  const originalGetClientRects = Range.prototype.getClientRects
  const originalGetBoundingClientRect = Range.prototype.getBoundingClientRect
  const originalResizeObserver = globalThis.ResizeObserver

  beforeEach(() => {
    if (!Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({
          length: 0,
          item: () => null,
          [Symbol.iterator]: function* () {},
        }) as unknown as DOMRectList
    }
    if (!Range.prototype.getBoundingClientRect) {
      Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
    }
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  afterEach(() => {
    view?.destroy()
    view = null
    container?.remove()
    container = null
    Range.prototype.getClientRects = originalGetClientRects
    Range.prototype.getBoundingClientRect = originalGetBoundingClientRect
    globalThis.ResizeObserver = originalResizeObserver
  })

  function mount(doc: string, anchor = doc.length): HTMLDivElement {
    container = document.createElement('div')
    document.body.appendChild(container)
    const state = EditorState.create({
      doc,
      selection: { anchor },
      extensions: [
        markdown({ base: markdownLanguage }),
        createLivePreviewExtension(true),
      ],
    })
    view = new EditorView({ state, parent: container })
    return container
  }

  it('adds token marks inside a ```c block without altering source text', () => {
    const doc = [
      '```c',
      '#include <stdio.h>',
      'int main(void) {',
      '  // note',
      '  /* multi',
      '     line */',
      '  char *s = "hi";',
      '  return 0;',
      '}',
      '```',
      '',
      'tail',
    ].join('\n')
    const el = mount(doc)

    expect(el.querySelector('.cm-md-code-lang')?.textContent).toBe('c')
    expect(el.querySelectorAll('.ink-code-keyword').length).toBeGreaterThan(0)
    expect(el.querySelectorAll('.ink-code-string').length).toBeGreaterThan(0)
    expect(el.querySelectorAll('.ink-code-number').length).toBeGreaterThan(0)
    expect(el.querySelectorAll('.ink-code-meta').length).toBeGreaterThan(0)
    // Multi-line block comment is split into one mark per covered line
    expect(el.querySelectorAll('.ink-code-comment').length).toBeGreaterThanOrEqual(3)
    expect(el.querySelectorAll('.cm-md-codeblock').length).toBeGreaterThan(0)
    expect(view?.state.doc.toString()).toBe(doc)
  })

  it('adds token marks inside a ```py block without altering source text', () => {
    const doc = [
      '```py',
      'import os  # note',
      'def greet(name):',
      '    msg = f"hello {name}"',
      '    return True, 42',
      '```',
      '',
      'tail',
    ].join('\n')
    const el = mount(doc)

    expect(el.querySelector('.cm-md-code-lang')?.textContent).toBe('py')
    expect(el.querySelectorAll('.ink-code-keyword').length).toBeGreaterThan(0)
    expect(el.querySelectorAll('.ink-code-string').length).toBeGreaterThan(0)
    expect(el.querySelectorAll('.ink-code-comment').length).toBeGreaterThan(0)
    expect(el.querySelectorAll('.ink-code-number').length).toBeGreaterThan(0)
    expect(view?.state.doc.toString()).toBe(doc)
  })

  it('does not add token marks for no-language or unknown-language blocks', () => {
    const doc = [
      '```',
      'int x = 1;',
      '```',
      '',
      '```rust',
      'fn main() { let x = 1; }',
      '```',
      '',
      'tail',
    ].join('\n')
    const el = mount(doc)

    expect(el.querySelectorAll('[class*="ink-code-"]')).toHaveLength(0)
    expect(el.querySelectorAll('.cm-md-codeblock').length).toBeGreaterThan(0)
    expect(view?.state.doc.toString()).toBe(doc)
  })

  it('maps token marks accurately across a long code block', () => {
    const lineCount = 300
    const body = Array.from(
      { length: lineCount },
      (_, i) => `int v${i} = ${i}; // c${i}`,
    )
    const doc = ['```c', ...body, '```', '', 'tail'].join('\n')
    const state = EditorState.create({
      doc,
      extensions: [
        markdown({ base: markdownLanguage }),
        createLivePreviewExtension(true),
      ],
    })
    const counts: Record<string, number> = {}
    state.field(livePreviewField).between(0, state.doc.length, (_from, _to, value) => {
      const cls = value.spec?.class
      if (typeof cls === 'string') {
        counts[cls] = (counts[cls] || 0) + 1
      }
    })

    expect(counts['ink-code-keyword']).toBe(lineCount)
    expect(counts['ink-code-number']).toBe(lineCount)
    expect(counts['ink-code-comment']).toBe(lineCount)
    expect(state.doc.toString()).toBe(doc)
  })
})

describe('MarkdownPreview code copy button', () => {
  it('copies the original code text without highlight markup', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const source = 'int main(void) {\n  // greet\n  return 0;\n}'

    try {
      await act(async () => {
        root.render(
          createElement(MarkdownPreview, {
            noteId: 'code-copy-note',
            title: '代码复制',
            content: `\`\`\`c\n${source}\n\`\`\``,
            tags: [],
            supabase: null,
            isOnline: true,
          }),
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 180))
      })

      const code = container.querySelector('pre code')
      expect(code?.textContent).toBe(`${source}\n`)
      expect(code?.querySelector('.ink-code-keyword')).not.toBeNull()

      const button = container.querySelector(
        '.ink-copy-code-btn',
      ) as HTMLButtonElement | null
      expect(button).not.toBeNull()
      await act(async () => {
        button?.click()
        await Promise.resolve()
      })
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText).toHaveBeenCalledWith(`${source}\n`)
    } finally {
      await act(async () => {
        root.unmount()
      })
      container.remove()
      if (originalClipboard) {
        Object.defineProperty(navigator, 'clipboard', originalClipboard)
      } else {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard
      }
    }
  })
})
