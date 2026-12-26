import type { JSONContent } from '@tiptap/core'
import { expect, it } from 'vitest'
import { sanitizeHTML, sanitizeText } from '../lib/tiptap/pasteSanitize'
import { tiptapToMarkdown } from '../lib/tiptap/markdownCodec'

const br = { type: 'hardBreak' }
const text = (text: string, mark?: string) => ({
  type: 'text',
  text,
  marks: mark ? [{ type: mark }] : [],
})
const write = (content: JSONContent[], heading = false) =>
  tiptapToMarkdown({
    type: 'doc',
    content: [
      heading ? { type: 'heading', attrs: { level: 3 }, content } : { type: 'paragraph', content },
    ],
  })

it.each(['bold', 'italic', 'strike'])('moves %s edge whitespace outside delimiters', (mark) => {
  const delim = mark === 'bold' ? '**' : mark === 'italic' ? '*' : '~~'
  for (const ws of [
    ' ',
    '\t',
    '\xa0',
    '\u3000',
    '\u2003',
    '\v',
    '\f',
    '\ufeff',
    '\u2028',
    '\u2029',
  ]) {
    expect(write([text(ws + 'Peterson’s Solution' + ws, mark)])).toBe(
      (ws === '\t' ? '&#9;' : ws) + delim + 'Peterson’s Solution' + delim + ws,
    )
    expect(write([text('a'), text(ws, mark), text('b')])).toBe('a' + ws + 'b')
  }
})
it.each(['foo #', 'foo ###', '#'])('escapes ending hashes in %s', (value) => {
  expect(write([text(' ' + value + '\xa0')], true)).toBe('### ' + value.replace('#', '\\#'))
})
it('preserves breaks and normalizes blank paragraphs and line endings', () => {
  expect(write([text('a'), br, text('b')], true)).toBe('### a<br>b')
  expect(write([text('a\u2028b\u2029c')], true)).toBe('### a b c')
  expect(write([text('a'), br, br, text('b')])).toBe('a<br><br>b')
  expect(write([br])).toBe('<br>')
  expect(write([br, text('a'), br])).toBe('<br>a<br>')
  expect(write([text('a'), br, text('b')])).toBe('a  \nb')
  expect(write([text(' \t')])).toBe('<!--foliotip-empty:v1-->')
  expect(write([text('a\rb')])).toBe('a\nb')
})
it('preserves rich HTML and code whitespace', () => {
  const rich =
    '<h2>Title</h2><ul><li><strong>a</strong><ol><li>b</li></ol></li></ul><table><tbody><tr><td>$x$</td></tr></tbody></table><mark data-mode="gloss"><a href="/">link</a></mark><pre><code>  &nbsp;\u2003\ufeff\n</code></pre>'
  expect(sanitizeHTML(rich + '<p>&nbsp;</p>')).toBe(rich + '<p> </p>')
  const md =
    '## Title\n- **one**\n  - $x$\n\n~~~js\n  \xa0\ufeff\n~~~\n\x60\xa0\x60\n|a|b|\n|---|---|'
  expect(sanitizeText(md.replaceAll('\n', '\r\n'))).toBe(md)
})
it.each([
  'xmlns:w="word"',
  'xmlns:p="ppt"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'class="wps-text"',
  'class="MsoNormal"',
  'ProgId="PowerPoint.Slide"',
  'ProgId="Word.Document"',
  'style="mso-spacerun:yes"',
])('cleans %s', (attr) => {
  expect(
    sanitizeHTML(
      '<div ' +
        attr +
        '><p><span style="font-style:italic;color:red">a\u3000b</span><o:p></o:p></p><p><br></p><p>&nbsp;</p></div>',
    ),
  ).toContain('<p><em>a b</em></p><p></p><p></p>')
})
