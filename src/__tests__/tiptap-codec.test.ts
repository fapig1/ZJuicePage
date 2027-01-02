import { importTitle } from '../lib/callouts'
import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { markPrefix, HIGHLIGHT_PALETTE } from '../lib/highlight'
import { staticBadges, collectBadges } from '../lib/badges'
import {
  extractExcerpt,
  extractMarkdownImageRefs,
  renderMarkdown,
  stripFigureLayout,
} from '../lib/markdown'
import { replaceMarkdownImageRef } from '../lib/images'
import { safeLink, folioExtensions, applyHighlight } from '../lib/tiptap/extensions'
import {
  markdownToTiptap as parse,
  tiptapToMarkdown as write,
  diagnoseMarkdown,
  fallbackReason,
  parsePastedMarkdown,
} from '../lib/tiptap/markdownCodec'

const gloss =
  markPrefix(undefined, { mode: 'gloss', id: 'g', shape: 'dot', body: '"%\n**词** $x$ 😃' }) +
  '词</mark>'
const answer =
  markPrefix(undefined, { mode: 'answer', id: 'a', shape: 'question', body: 'SECRET' }) + '</mark>'
const note = markPrefix('red', { mode: 'note', id: 'n', shape: 'heart', body: 'hello' }) + '</mark>'
const samples = [
  '',
  '中文，**粗***斜*。😀',
  '# 标题\r\n\r\n段落\r\n换行  \r\n结尾\r\n',
  '###### 六级',
  '~~删除~~',
  '==普通==',
  ...HIGHLIGHT_PALETTE.map((c) => markPrefix(c.id) + '颜色</mark>'),
  gloss,
  '==' + gloss + '==，继续',
  gloss.replace('词</mark>', '==词==</mark>'),
  gloss + gloss.replace('"g"', '"g2"'),
  '问' + answer + '。',
  note,
  '代码\x60==not==\x60，$x_2$。',
  '$$x^2$$',
  '$$\n\\frac{a}{b}\n$$',
  '\x60\x60\x60c\nint main() {}\n\x60\x60\x60',
  '\x60\x60\x60python\nprint("==")\n\x60\x60\x60',
  '\\==转义==',
  '7. 七\n8. 八',
  '- 外层\n  - 内层',
  '- [ ] 未完\n- [x] 完成',
  '- [x] 外层\n  - [ ] 内层',
  '> 引用\n> > 嵌套',
  '---',
  '| a | b | c |\n| :--- | ---: | :---: |\n| a\\|b | c | d |',
  '![图](local-img://abc)',
  '![图](sb-img://u/a.webp "旧标题")',
  '![图](https://a.com/x.png)',
  '[链接](https://example.com "标题")',
  '前**后**，==词==。',
]
describe('Folio Markdown protocol', () => {
  it.each(samples)('round trips %s', (md) => {
    const doc = parse(md)
    expect(fallbackReason(doc)).toBeUndefined()
    expect(write(doc)).toBe(md)
    const regenerated = write({ type: 'doc', content: doc.content })
    expect(parse(regenerated).content).toEqual(doc.content)
    expect(write(parse(regenerated))).toBe(regenerated)
    const changed = parse(md + '\n\n末尾')
    changed.content!.at(-1)!.content![0].text = '修改'
    expect(write(changed)).toBe(md + '\n\n修改')
  })
  it('keeps the original source through a real editor and masks answers', () => {
    const md = '## 头\r\n\r\n问' + answer + note
    const editor = new Editor({ extensions: folioExtensions(), content: parse(md) })
    expect(write(editor.getJSON())).toBe(md)
    expect(editor.getHTML()).not.toContain('SECRET')
    editor.commands.insertContentAt(2, '变')
    const saved = write(editor.getJSON())
    expect(saved).toBe(md.replace('头', '头变'))
    for (const options of [{}, { keepGloss: true }, { printGloss: true }]) {
      const safe = staticBadges(saved, options)
      expect(safe).toContain('〔答案已折叠〕')
      expect(renderMarkdown(safe)).not.toContain('SECRET')
    }
    editor.destroy()
  })
  it('separates adjacent gloss colors and rejects partial clearing', () => {
    const editor = new Editor({
      extensions: folioExtensions(),
      content: parse('==' + gloss.replace('词</', '词语</') + '==' + gloss.replace('"g"', '"g2"')),
    })
    editor.commands.setTextSelection({ from: 1, to: 2 })
    expect(applyHighlight(editor)).toBe(false)
    editor.commands.setTextSelection({ from: 1, to: 3 })
    expect(applyHighlight(editor)).toBe(true)
    const md = write(editor.getJSON())
    expect(collectBadges(md).map((b) => b.explicitColor)).toEqual([false, false])
    editor.destroy()
  })
  it('deduplicates pasted ids without double decoding', () => {
    const pasted = collectBadges(write(parsePastedMarkdown(gloss, gloss)))[0]
    expect(pasted.badge.id).not.toBe('g')
    expect(pasted.badge.body).toBe('"%\n**词** $x$ 😃')
  })
  it.each(['简单图注', '图"注"\n第二行'])('preserves image layout %s', (caption) => {
    const doc = parse('![图](local-img://abc)')
    Object.assign(doc.content![0].attrs!, {
      caption,
      width: 'medium',
      align: 'right',
      naturalWidth: 800,
      naturalHeight: 600,
    })
    const md = write(doc)
    expect(extractMarkdownImageRefs(md).localIds).toEqual(['abc'])
    expect(
      parse(replaceMarkdownImageRef(md, 'local-img://abc', 'sb-img://u/a')).content![0].attrs,
    ).toMatchObject({
      caption,
      src: 'sb-img://u/a',
      width: 'medium',
      align: 'right',
      naturalWidth: 800,
    })
  })
  it.each([
    '<script>alert(1)</script>',
    '<mark data-color="bad">x</mark>',
    answer.replace('</mark>', '旧词</mark>'),
    '[x](javascript:alert(1))',
    'a ![img](//evil) b',
  ])('falls back safely %s', (md) => {
    const doc = parse(md)
    expect(fallbackReason(doc)).toBeTruthy()
    expect(write(doc)).toBe(md)
    doc.content![0].content = [{ type: 'text', text: 'edit' }]
    expect(() => write(doc)).toThrow()
  })
})

it.each(['这是**（重点）**文字', '这是**C++**语言', '这是**重点：**说明'])(
  'uses the static CJK scanner for %s',
  (md) => {
    const doc = parse(md)
    expect(doc.content![0].content![1].marks![0].type).toBe('bold')
    expect(write({ type: 'doc', content: doc.content })).toBe(md)
  },
)
it('does not strip figure examples from fences', () => {
  const md = '![图](local-img://a "标题")\n<!--foliotip-figure:v1 width=mid align=center-->'
  const sample = '~~~md\n' + md + '\n~~~'
  expect(stripFigureLayout(md + '\n' + sample)).toBe(md.split('\n')[0] + '\n' + sample)
})
it('keeps an existing title separate from a new caption', () => {
  const doc = parse('![图](sb-img://u/a "标题")')
  doc.content![0].attrs!.caption = '第二个说明'
  expect(parse(write(doc)).content).toEqual(doc.content)
})
it('rejects nonrectangular or merged table operations', () => {
  const editor = new Editor({
    extensions: folioExtensions(),
    content: parse('| A | B |\n|---|---|\n|1|2|'),
  })
  expect(editor.commands.mergeCells()).toBe(false)
  expect(editor.commands.mergeOrSplit()).toBe(false)
  const before = editor.getJSON()
  editor.view.dispatch(editor.state.tr.setNodeMarkup(2, undefined, { colspan: 2 }))
  expect(editor.getJSON()).toEqual(before)
  editor.destroy()
})

it('round trips a hard break in a single GFM cell', () => {
  const doc = parse('| A | B |\n| --- | --- |\n| first | second |')
  doc.content![0].content![1].content![0].content![0].content!.push(
    { type: 'hardBreak' },
    { type: 'text', text: 'next' },
  )
  const md = write(doc)
  expect(md).toContain('first<br>next')
  expect(write(parse(md))).toBe(md)
})
it('preserves raw table math pipes through fallback', () => {
  const raw = '| A | B |\n| --- | --- |\n| $|x|$ | keep |'
  const doc = parse(raw)
  expect(fallbackReason(doc)).toBeTruthy()
  expect(write(doc)).toBe(raw)
})
it.each(['| [[微积分|导数]] | 已完成 |', 'a | b | keep', 'a\\\\|b|keep'])(
  'preserves a table row with extra content instead of silently truncating %s',
  (row) => {
    const raw = '| A | B |\r\n| --- | --- |\r\n| ok | ok |\r\n' + row
    const doc = parse(raw)
    expect(fallbackReason(doc)).toBe('Extra table cells')
    expect(write(doc)).toBe(raw)
    expect(diagnoseMarkdown(raw)).toContainEqual(
      expect.objectContaining({ line: 4, reason: '表格行的内容超出表头列数' }),
    )
  },
)
it.each(['| [[微积分\\|导数]] | 已完成 |', 'a | b', '| a |', '| a | b | |'])(
  'keeps editable table rows without extra content: %s',
  (row) => {
    const doc = parse('| A | B |\n| --- | --- |\n' + row)
    expect(fallbackReason(doc)).toBeUndefined()
    expect(doc.content![0].type).toBe('table')
    expect(parse(write({ type: 'doc', content: doc.content })).content).toEqual(doc.content)
  },
)
it('deduplicates a pasted gloss without shape', () => {
  const text = gloss.replace(' data-shape="dot"', '')
  expect(collectBadges(write(parsePastedMarkdown(text, text)))[0].badge.id).not.toBe('g')
})
it.each(['a\n\nb', 'a\n# heading', 'a"b\n\n# heading'])(
  'normalizes disruptive caption %s',
  (caption) => {
    const doc = parse('![图](local-img://abc)')
    doc.content![0].attrs!.caption = caption
    const md = write(doc)
    expect(write(parse(md))).toBe(md)
    expect(parse(md).content![0].attrs!.caption).toBe(caption.replace(/\n+/g, ' '))
  },
)
it('retains quotes and backslashes in an old title after changing layout', () => {
  const doc = parse('![图](local-img://abc "a\\"b\\\\c")')
  doc.content![0].attrs!.width = 'medium'
  expect(parse(write(doc)).content).toEqual(doc.content)
})
it('cleans CRLF layout and table syntax from excerpts and prints visible captions safely', () => {
  const image = '![图](https://example.org/p.png "图注 <img src=x onerror=alert(1)>")'
  const md = image + '\r\n<!--foliotip-figure:v1 width=mid align=center caption=title-->'
  expect(stripFigureLayout(md)).toBe(image)
  const el = document.createElement('div')
  el.innerHTML = renderMarkdown(md)
  expect(el.querySelector('em')?.textContent).toContain('图注 <img')
  expect(el.querySelector('[onerror]')).toBeNull()
  const excerpt = extractExcerpt(
    md + '\n<!--foliotip-empty:v1-->\n| A | B |\n| --- | :---: |\n| c | d |\n| --- |',
  )
  expect(excerpt).not.toMatch(/foliotip|\||---/)
  expect(excerpt).toContain('A B c d')
})
it.each(['//host/path', 'https://example.org/a"b'])('rejects unsafe link %s', (href) =>
  expect(safeLink(href)).toBe(false),
)

it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])('round trips %s callouts', (type) => {
  expect(write(parse('> [!' + type + ']'))).toBe('> [!' + type + ']')
  const md = '> [!' + type + ']\n> **复习** $x$\n>\n> 第二段'
  const doc = parse(md)
  expect(fallbackReason(doc)).toBeFalsy()
  expect(doc.content![0].attrs?.callout).toBe(type)
  doc.content![0].attrs!.callout = 'WARNING'
  const out = write(doc)
  expect(out).toContain('> [!WARNING]')
  expect(parse(out).content).toEqual(doc.content)
  expect(renderMarkdown(md)).toContain('callout-' + type)
})
it('derives import titles and cleans hard breaks', () => {
  expect(importTitle('a.md', '# 标题\n正文')).toBe('标题')
  expect(importTitle('abc.markdown', '正文')).toBe('abc')
  expect(extractExcerpt('| aaa<br>bbb |')).toBe('aaa bbb')
  expect(fallbackReason(parse('| A | B |\n| --- | --- |\n| $a\\\\|b$ | keep |'))).toBeTruthy()
  for (const line of ['===', '---']) {
    const doc = parse('![图](local-img://abc)')
    doc.content![0].attrs!.caption = 'a\n' + line
    expect(parse(write(doc)).content![0].attrs!.caption).toBe('a ' + line)
  }
})

it.each([
  'a ![img](local-img://a "a\\"b") b',
  '- hello ![图](sb-img://u/b)',
  '> hello ![图](https://example.org/x)',
  '| a | b |\n| --- | --- |\n| a ![图](./x) | b |',
  '**\x60code\x60**',
  '*\x60code\x60*',
  '~~\x60code\x60~~',
  '[\x60abc\x60](https://x)',
  '==\x60hello\x60==',
  '>',
  '- [ ] a\n- plain\n- [x] done',
])('round trips edited green syntax %s', (md) => {
  const doc = parse(md)
  expect(fallbackReason(doc)).toBeUndefined()
  expect(write(doc)).toBe(md)
  expect(parse(write({ ...doc, attrs: undefined })).content).toEqual(doc.content)
})
it('repairs duplicate ids without exposing answers', () => {
  const doc = parse(answer + 'text' + answer)
  expect(fallbackReason(doc)).toBeUndefined()
  const restored = write(doc)
  const matches = collectBadges(restored)
  expect(new Set(matches.map((m) => m.badge.id)).size).toBe(2)
  expect(matches.map((m) => m.badge.body)).toEqual(['SECRET', 'SECRET'])
  expect(staticBadges(restored)).not.toContain('SECRET')
})

it('reports each unsafe line but skips literal examples, safe breaks and the final paragraph', () => {
  const raw = [
    'intro',
    '',
    '<details>x</details>',
    '',
    '<!-- note -->',
    '',
    '\x60\x60\x60',
    '<div>',
    '\x60\x60\x60',
    '',
    '| A | B |',
    '| --- | --- |',
    '| $|x|$ | keep |',
    '',
    'a<br>b',
    '',
    'end',
  ].join('\r\n')
  expect(diagnoseMarkdown(raw).map((i) => i.line)).toEqual([3, 5, 13])
})

describe('adjacent container normalization and round-trip safety', () => {
  it.each([
    ['bulletList', '- alpha\n\n<!--foliotip-empty:v1-->\n\n- beta', '- alpha\n- beta'],
    ['orderedList', '3. alpha\n\n<!--foliotip-empty:v1-->\n\n7. beta', '3. alpha\n4. beta'],
    ['taskList', '- [ ] alpha\n\n<!--foliotip-empty:v1-->\n\n- [x] beta', '- [ ] alpha\n- [x] beta'],
    ['bulletList + taskList', '- alpha\n\n<!--foliotip-empty:v1-->\n\n- [x] beta', '- alpha\n- [x] beta'],
    ['taskList + bulletList', '- [ ] alpha\n\n<!--foliotip-empty:v1-->\n\n- beta', '- [ ] alpha\n- beta'],
  ])('normalizes directly adjacent %s after removing empty paragraph', (_label, md, expected) => {
    const doc = parse(md)
    doc.content!.splice(1, 1)
    const out = write(doc)
    expect(out).toBe(expected)
    expect(parse(out).content).toEqual(parse(expected).content)
  })

  it('normalizes nested adjacent lists and preserves empty paragraphs between lists', () => {
    const nested = parse('- outer\n  - a\n\n  <!--foliotip-empty:v1-->\n\n  - b')
    nested.content![0].content![0].content!.splice(2, 1)
    const nestedOut = write(nested)
    expect(nestedOut).toContain('  - a\n  - b')
    expect(parse(nestedOut).content![0].content![0].content).toHaveLength(2)

    const separated = '- a\n\n<!--foliotip-empty:v1-->\n\n- b'
    expect(write(parse(separated))).toBe(separated)
    expect(parse(separated).content?.map((n) => n.type)).toEqual([
      'bulletList',
      'paragraph',
      'bulletList',
    ])
  })

  it('preserves unedited mixed-marker bullet lists verbatim from source snapshot', () => {
    const md = '- a\n\n* b'
    const doc = parse(md)
    expect(doc.content?.map((n) => n.type)).toEqual(['bulletList', 'bulletList'])
    expect(write(doc)).toBe(md)
  })

  it('keeps bulletList+orderedList, blockquote+blockquote, blockquote+callout, and callout+callout separate', () => {
    const cases: [string, string, string[]][] = [
      [
        '- a\n\n<!--foliotip-empty:v1-->\n\n1. b',
        '- a\n\n1. b',
        ['bulletList', 'orderedList'],
      ],
      [
        '> first\n\n<!--foliotip-empty:v1-->\n\n> second',
        '> first\n\n> second',
        ['blockquote', 'blockquote'],
      ],
      [
        '> plain\n\n<!--foliotip-empty:v1-->\n\n> [!NOTE]\n> note',
        '> plain\n\n> [!NOTE]\n> note',
        ['blockquote', 'blockquote'],
      ],
      [
        '> [!NOTE]\n> one\n\n<!--foliotip-empty:v1-->\n\n> [!TIP]\n> two',
        '> [!NOTE]\n> one\n\n> [!TIP]\n> two',
        ['blockquote', 'blockquote'],
      ],
      [
        '> [!NOTE]\n> one\n\n<!--foliotip-empty:v1-->\n\n> [!NOTE]\n> two',
        '> [!NOTE]\n> one\n\n> [!NOTE]\n> two',
        ['blockquote', 'blockquote'],
      ],
    ]
    for (const [md, expected, types] of cases) {
      const doc = parse(md)
      doc.content!.splice(1, 1)
      const out = write(doc)
      expect(out).toBe(expected)
      const reparsed = parse(out)
      expect(reparsed.content?.map((n) => n.type)).toEqual(types)
      if (md.includes('[!NOTE]') && md.includes('[!TIP]')) {
        expect(reparsed.content?.map((n) => n.attrs?.callout)).toEqual(['NOTE', 'TIP'])
      } else if (md.includes('> plain')) {
        expect(reparsed.content?.map((n) => n.attrs?.callout)).toEqual([null, 'NOTE'])
      } else if (md.includes('[!NOTE]')) {
        expect(reparsed.content?.map((n) => n.attrs?.callout)).toEqual(['NOTE', 'NOTE'])
      }
    }
  })

  it('merges three consecutive lists in one pass without weakening fallback protection', () => {
    const doc = parse('- a\n\n<!--foliotip-empty:v1-->\n\n- [ ] b\n\n<!--foliotip-empty:v1-->\n\n- c')
    doc.content = [doc.content![0], doc.content![2], doc.content![4]]
    expect(write(doc)).toBe('- a\n- [ ] b\n- c')

    const unsafeDoc = parse('<script>alert(1)</script>')
    unsafeDoc.content = [
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] }] },
    ]
    expect(() => write(unsafeDoc)).toThrow()
  })
})

it('round trips an empty live gloss through a real document edit', () => {
  const text = markPrefix('blue', { mode:'gloss', shape:'dot', id:'live', body:'' }) + 'CPU</mark>'
  const doc = parse('看 ' + text)
  expect(fallbackReason(doc)).toBeFalsy()
  expect(write(doc)).toBe('看 ' + text)
  doc.content![0].content![0].text = '新 '
  expect(write(doc)).toBe('新 ' + text)
})
it.each(['note','answer'] as const)('refuses empty %s annotations', mode => {
  expect(fallbackReason(parse(markPrefix(undefined,{ mode, shape:'dot', body:'' }) + '</mark>'))).toBeTruthy()
})
it('refuses live glosses without an anchor', () => {
  expect(fallbackReason(parse('<mark data-mode="gloss" data-body=""></mark>'))).toBeTruthy()
})

it('splits adjacent display pairs only on paste and persists them as dollar blocks', () => {
  const source = String.raw`\[ 1024\times4KB=4096KB \]\[ =\boxed{4MB} \]
\[ 索引项数量=\frac{磁盘块大小}{每个地址的大小} \] \[ 一级索引最大文件大小=索引项数量\times磁盘块大小 \]`
  const doc = parsePastedMarkdown(source, '')
  expect(doc.content?.map((n) => n.type)).toEqual(Array(4).fill('blockMath'))
  expect(write(doc)).toContain('$$\n\n$$')
  expect(renderMarkdown(source)).not.toContain('ink-math')
  const html = renderMarkdown(write(doc))
  expect(html.match(/ink-math-block/g)).toHaveLength(4)
  expect(html).not.toContain('katex-error')
})
it.each([
  '$$a$$$$b$$',
  '\\(x\\)2',
  'a\\( x \\)b',
  '\\[\n\\begin{cases}a&b\\\\c&d\\end{cases}\n\\]',
  '\\(a\\)\\(b\\)',
  '中\\[a\\]文\\(b\\)',
  '> \\[\n> x\n> \\]',
  '\\[\n\\begin{aligned}\na&=b\\\\[6pt]\nc&=d\n\\end{aligned}\n\\]',
])('round trips %s without snapshots', (source) => {
  const doc = parse(source)
  expect(JSON.stringify(doc.content)).toContain('Math')
  expect(parse(write({ type: 'doc', content: doc.content })).content).toEqual(doc.content)
  expect(renderMarkdown(source)).toContain('katex')
})
it.each([
  '\\\\[a\\]',
  '\\\\\\[a\\\\\\]',
  '\\(a\nb\\)',
  '\\[\\]',
  '\\(\\)',
  '（中文）',
  '    \\[x\\]',
  '~~~~\n\\[x\\]\n~~~~',
  '``\\(x\\)``',
  '<code>\\(x\\)</code>',
  '[a](url\\(x\\))',
])('protects %s', (source) => {
  expect(renderMarkdown(source)).not.toContain('ink-math')
  expect(JSON.stringify(parse(source).content)).not.toContain('Math')
})

it.each([
  '共有 \\(1024\\) 个块',
  '每块 \\(4\\) KB',
  '费用 \\(12.50\\)',
  '\\(1024\\)',
  '\\(a\\)\\(b\\)',
  '\\(x\\)2',
  '$$a$$$$b$$',
  '\\\\$x$',
  '\\\\$$x$$2',
])('preserves inline math in context %s', (source) => {
  const doc = parse(source)
  expect(JSON.stringify(doc.content)).toContain('inlineMath')
  const md = write({ type: 'doc', content: doc.content })
  expect(parse(md).content).toEqual(doc.content)
  const html = renderMarkdown(md)
  expect(html).toContain('ink-math-inline')
  expect(html).not.toContain('katex-error')
  if (!source.startsWith('\\\\')) expect(html).not.toContain('katex-display')
})

it('falls back to TeX parentheses for an internal dollar instead of truncating', () => {
  const doc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { tex: 'a$b' } }] }],
  }
  expect(write(doc)).toBe('\\(a$b\\)')
})

it.each([
  '[普通]',
  '前[普通]后',
  '[1]',
  'a[0]',
  '文本\\\n[第二行]',
  '\\[1\\]',
  '\\[普通\\](url)',
  '\\[普通\\]',
  '\\[a\\]\\[b\\]',
  '\\[  \nx\n\\]',
])('preserves escaped brackets %s without snapshots', (source) => {
  const doc = parse(source)
  expect(fallbackReason(doc)).toBeUndefined()
  expect(JSON.stringify(doc.content)).not.toContain('Math')
  const md = write({ type: 'doc', content: doc.content })
  expect(parse(md).content).toEqual(doc.content)
  expect(renderMarkdown(md)).not.toContain('ink-math')
})
it.each(['\\( |x| \\)', '$ |x| $'])('refuses lossy table math %s', (formula) => {
  const md = '| A | B |\n| --- | --- |\n| ' + formula + ' | ok |'
  expect(fallbackReason(parse(md))).toBe('Unescaped math pipe in table')
  expect(diagnoseMarkdown(md)).toContainEqual(
    expect.objectContaining({ line: 3, reason: '表格公式中的竖线未转义' }),
  )
})
it.each(['\\( \\|x\\| \\)', '\\( P(A \\mid B) \\)'])('keeps safe table math %s', (formula) => {
  const doc = parse('| A | B |\n| --- | --- |\n| ' + formula + ' | ok |')
  expect(fallbackReason(doc)).toBeUndefined()
  expect(doc.content![0].content![1].content).toHaveLength(2)
  expect(parse(write({ type: 'doc', content: doc.content })).content).toEqual(doc.content)
})
it('keeps operations visible and excludes math images', () => {
  expect(extractExcerpt('\\(a_1 * b_2 + c_3 * d_4\\)')).toBe('a_1 * b_2 + c_3 * d_4')
  expect(extractExcerpt('$$a$$\n$$b$$')).toBe('a b')
  expect(
    extractMarkdownImageRefs('\\(![图](local-img://abc)\\) ![real](local-img://def)').localIds,
  ).toEqual(['def'])
})

it.each([
  '``\\[x\\]``',
  '````\n\\[a\\]\n````',
  '~~~\n\\[x\\]\n~~~',
  '\\\\[x\\]',
  '\\\\\\[x\\\\\\]',
])('skips protected paste %s', (source) => {
  expect(JSON.stringify(parsePastedMarkdown(source, '').content)).not.toContain('Math')
})
it.each([
  ['> [!NOTE]\n> \\[x^2\\]', 'blockMath'],
  ['> [!TIP]\n> 文字 \\[x\\] 文字', 'inlineMath'],
  ['- > [!NOTE]\n  > \\[x^2\\]', 'blockMath'],
])('preserves the distinction between pasted and saved brackets in %s', (source, type) => {
  const pasted = parsePastedMarkdown(source, '')
  expect(fallbackReason(pasted)).toBeUndefined()
  expect(JSON.stringify(pasted.content)).toContain(type)
  expect(parse(write(pasted)).content).toEqual(pasted.content)
  const saved = parse(source)
  expect(fallbackReason(saved)).toBeUndefined()
  expect(JSON.stringify(saved.content)).not.toContain('Math')
  expect(write(saved)).toBe(source)
})
it('guards pasted math pipes in callout tables just like top-level tables', () => {
  const table = '| A | B |\n| --- | --- |\n| \\[a|b\\] |'
  const callout = '> [!NOTE]\n' + table.replace(/^/gm, '> ')
  for (const source of [table, callout]) {
    expect(fallbackReason(parsePastedMarkdown(source, ''))).toBe('Unescaped math pipe in table')
  }
})
it('leaves code in pasted callouts literal', () => {
  const doc = parsePastedMarkdown('> [!NOTE]\n> ~~~\n> \\[x\\]\n> ~~~', '')
  expect(doc.content![0].content![0].type).toBe('codeBlock')
  expect(JSON.stringify(doc.content)).not.toContain('Math')
})
it('persists a bracket pair embedded in pasted text as inline math', () => {
  expect(write(parsePastedMarkdown('文字 \\[x\\] 文字', ''))).toBe('文字 $x$ 文字')
})
