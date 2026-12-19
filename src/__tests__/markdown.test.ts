import { describe, expect, it } from 'vitest'
import { clampNumber } from '../components/ResizeHandle'
import {
  countWords,
  extractExcerpt,
  extractMarkdownImageRefs,
  extractOutlineHeadings,
  extractTags,
  normalizeTag,
  normalizeTags,
  renderMarkdown,
  toggleCheckboxAtIndex,
} from '../lib/markdown'
import { escapeHtml } from '../lib/utils'

describe('markdown rendering and XSS safety', () => {
  it('renders GFM tables, strikethrough, fenced code, and task lists', () => {
    const md = [
      '# 标题',
      '',
      '~~已删除~~ 与 **加粗**',
      '',
      '- [ ] 待办一',
      '- [x] 已完成',
      '',
      '| 列A | 列B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '```ts',
      'const x = 1',
      '```',
    ].join('\n')

    const html = renderMarkdown(md, { interactiveCheckboxes: true })
    expect(html).toContain('<h1>标题</h1>')
    expect(html).toContain('<del>已删除</del>')
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('data-checkbox-index="0"')
    expect(html).toContain('data-checkbox-index="1"')
    expect(html).toContain('<div class="ink-table-scroll"><table>')
    expect(html).toContain('<pre><code')
  })

  it('preserves ordered list start numbers separated by other blocks', () => {
    const md = [
      '1. 进程管理',
      '',
      '说明段落',
      '',
      '2. 主存管理',
      '',
      '说明段落',
      '',
      '3. 文件管理',
    ].join('\n')

    const html = renderMarkdown(md)
    expect(html).toContain('<ol start="2">')
    expect(html).toContain('<ol start="3">')
  })

  it('blocks XSS scripts, onerror, malicious <input>, SVG data URIs, and javascript: links', () => {
    const malicious = [
      '<script>alert(1)</script>',
      '<img src="x" onerror="alert(2)" />',
      '<input type="text" autofocus onfocus="alert(3)" />',
      '![bad](data:image/svg+xml;base64,PHN2Zy8+)',
      '[click](javascript:alert(4))',
      '![ok](data:image/png;base64,iVBORw0KGgo=)',
      '![blobok](blob:https://example.com/1234)',
      '[ext](https://example.com)',
    ].join('\n\n')

    const html = renderMarkdown(malicious, { interactiveCheckboxes: false })
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('type="text"')
    expect(html).not.toContain('image/svg+xml')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('data:image/png;base64,iVBORw0KGgo=')
    expect(html).toContain('blob:https://example.com/1234')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('keeps repeated renderMarkdown calls idempotent without duplicating hook behavior', () => {
    const a = renderMarkdown('[link](https://example.com)\n\n- [ ] task', {
      interactiveCheckboxes: true,
    })
    const b = renderMarkdown('[link](https://example.com)\n\n- [ ] task', {
      interactiveCheckboxes: true,
    })
    expect(a).toBe(b)
  })

  it('escapes HTML characters in exported note titles', () => {
    const escaped = escapeHtml('<script>alert("xss")</script> & \'test\'')
    expect(escaped).toBe('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;')
  })

  it('extracts Bear-style #tags while ignoring headings, inline code, and fenced blocks', () => {
    const md = [
      '# 一级标题',
      '',
      '这里有 #工作 和 #灵感/随记 需要整理，忽略 `#代码标签` 与 https://a.com/#anchor',
      '',
      '```md',
      '#代码块假标签',
      '```',
    ].join('\n')

    expect(extractTags(md)).toEqual(['工作', '灵感/随记'])
  })

  it('toggles checkboxes accurately inside blockquotes and ignores ``` and ~~~ fences', () => {
    const md = [
      '```md',
      '- [ ] fenced backtick checkbox',
      '```',
      '',
      '~~~md',
      '- [ ] fenced tilde checkbox',
      '~~~',
      '',
      '> - [ ] quoted task',
      '1. [x] ordered task',
    ].join('\n')

    const toggledFirst = toggleCheckboxAtIndex(md, 0)
    expect(toggledFirst).toContain('> - [x] quoted task')
    expect(toggledFirst).toContain('- [ ] fenced backtick checkbox')
    expect(toggledFirst).toContain('- [ ] fenced tilde checkbox')

    const toggledSecond = toggleCheckboxAtIndex(toggledFirst, 1)
    expect(toggledSecond).toContain('1. [ ] ordered task')
  })

  it('counts mixed CJK and English words and strips excerpts cleanly', () => {
    const stats = countWords('你好世界 hello world 123')
    expect(stats.words).toBe(7)
    expect(stats.readingMinutes).toBe(1)

    const excerpt = extractExcerpt('# 标题\n\n> 引用 **重点** [链接](https://x.com)')
    expect(excerpt).toBe('标题 引用 重点 链接')
  })

  it('extracts markdown image refs only outside fenced code blocks', () => {
    const md = [
      '![a](local-img://id-1)',
      '![b](sb-img://u1/pic.webp)',
      '```md',
      '![c](local-img://ignored)',
      '```',
    ].join('\n')

    expect(extractMarkdownImageRefs(md)).toEqual({
      localIds: ['id-1'],
      sbPaths: ['u1/pic.webp'],
    })
  })

  it('extracts H1-H3 outline headings while ignoring H4+ and fenced code blocks', () => {
    const md = [
      '# 第一章',
      '正文',
      '## 小节 A',
      '```bash',
      '# 这是注释不是标题',
      '```',
      '~~~md',
      '## 波浪围栏里的假标题',
      '~~~',
      '### 细节 1',
      '#### 忽略的四级标题',
    ].join('\n')

    expect(extractOutlineHeadings(md)).toEqual([
      { id: 'h-1', level: 1, text: '第一章', line: 1 },
      { id: 'h-3', level: 2, text: '小节 A', line: 3 },
      { id: 'h-10', level: 3, text: '细节 1', line: 10 },
    ])
  })

  it('clamps resize handle values cleanly within bounds', () => {
    expect(clampNumber(150, 220, 420)).toBe(220)
    expect(clampNumber(500, 220, 420)).toBe(420)
    expect(clampNumber(300, 220, 420)).toBe(300)
    expect(clampNumber(Number.NaN, 25, 75)).toBe(25)
  })

  it('normalizes and deduplicates manual tags cleanly', () => {
    expect(normalizeTag('  ##工作/周报  ')).toBe('工作/周报')
    expect(normalizeTag('   ###   ')).toBe('')
    expect(normalizeTag('a'.repeat(40))).toHaveLength(30)
    expect(normalizeTags([' #工作 ', '工作', '灵感', 123, '', '##灵感'])).toEqual([
      '工作',
      '灵感',
    ])
    expect(normalizeTags(null)).toEqual([])
  })
})
