import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { markPrefix, HIGHLIGHT_PALETTE } from '../lib/highlight'
import { staticBadges, collectBadges } from '../lib/badges'
import { extractMarkdownImageRefs, renderMarkdown, stripFigureLayout } from '../lib/markdown'
import { replaceMarkdownImageRef } from '../lib/images'
import { folioExtensions, applyHighlight } from '../lib/tiptap/extensions'
import {
  markdownToTiptap as parse,
  tiptapToMarkdown as write,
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
    'a ![img](local-img://a) b',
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
