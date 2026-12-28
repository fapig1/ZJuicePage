import { badgeEditor } from './badgeEditorHelper'
import { it, expect, vi, beforeAll, afterAll } from 'vitest'
import { EditorState } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { BadgeEditorModal } from '../components/BadgeEditorModal'
import { BadgePopover } from '../components/BadgePopover'
import { computeBadgeChange, computeHighlightChange, getActiveHighlightColor } from '../lib/editorFormatting'
import { findHighlightRanges, markPrefix, uniqueBadgeId, type Badge } from '../lib/highlight'
import { livePreviewField } from '../lib/cmLivePreview'

beforeAll(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true) })
afterAll(() => { vi.unstubAllGlobals() })

const badge: Badge = { shape: 'star', mode: 'gloss', body: '词解\n"<>%&', id: 'abc' }
const wrap = (text = '') => markPrefix(undefined, badge) + text + '</mark>'
const state = (doc: string, anchor = 0, head = anchor) =>
  EditorState.create({ doc, selection: { anchor, head }, extensions: [history(), livePreviewField] })
const anchor = { type: 'anchor', badge } as const
const attach = { type: 'attach', badge } as const
const remove = { type: 'delete', from: 0 } as const

it('round trips CJK, multiline body, escaped attributes and adjacent anchors', () => {
  const doc = '，' + wrap() + wrap() + wrap('词') + '。'
  const list = findHighlightRanges(doc)
  expect(list.map(m => doc.slice(m.innerFrom, m.innerTo))).toEqual(['', '', '词'])
  expect(list[0].to).toBe(list[1].from)
  expect(list[2].badge).toEqual(badge)
  expect(doc).not.toContain('\n')
  expect(findHighlightRanges(wrap().replace(/data-body="[^"]*"/, 'data-body="%zz"'))[0].badge?.body).toBe('%zz')
})

it.each(['', 'data-mode="note"', 'data-mode="x" data-shape="dot"',
  'data-mode="note" data-shape="x"', 'data-mode="note" data-shape="dot" onclick="x"',
  'data-color="blue" data-color="red"'])('rejects invalid empty mark %s', attrs => {
  expect(findHighlightRanges('<mark ' + attrs + '></mark>')).toEqual([])
})

it('reserves unique short IDs on paste and anchor creation', () => {
  const used = new Set<string>()
  expect(uniqueBadgeId(used, 'abc')).toBe('abc')
  expect(uniqueBadgeId(used, 'abc')).toHaveLength(8)
  expect(used.size).toBe(2)
  const s = state(wrap() + wrap(), wrap().length)
  const next = s.update(computeBadgeChange(s, anchor)!).state
  const list = findHighlightRanges(next.doc.toString())
  expect(list).toHaveLength(3)
  expect(list[1].badge?.id).not.toBe('abc')
})

it.each(['==词==', '<mark data-color="red">词</mark>', wrap('词'), wrap()])('moves anchors outside %s', doc => {
  expect(computeBadgeChange(state(doc, 2), anchor)?.changes.from).toBe(doc.length)
})

it.each(['==词==', '<mark data-color="red">词</mark>'])('upgrades inner or full range %s', doc => {
  const m = findHighlightRanges(doc)[0]
  for (const s of [state(doc, m.innerTo, m.innerFrom), state(doc, 0, doc.length)]) {
    expect(computeBadgeChange(s, attach)?.changes.insert).toBe(markPrefix(m.color, badge) + '词</mark>')
  }
})

it('rejects partial, cross-anchor, multiline and code operations', () => {
  const doc = '前' + wrap('词条') + '后'
  for (const s of [state(doc, 0, 5), state(doc, doc.indexOf('词'), doc.indexOf('条')),
    state('前' + wrap() + '后', 0, wrap().length + 2), state('a\nb', 0, 3),
    state('\x60code\x60', 1, 3), state('~~~\nabc\n~~~', 4, 7)]) {
    expect(computeBadgeChange(s, attach)).toBeNull()
  }
  expect(computeBadgeChange(state('~~~\nabc\n~~~', 5), anchor)).toBeNull()
  expect(computeHighlightChange(state(doc, 0, doc.length), 'blue')).toBeNull()
})

it('changes color independently, removes badge only, and supports undo', () => {
  const s = state(wrap('词'), 1)
  expect(getActiveHighlightColor(s)).toBeNull()
  const red = s.update(computeHighlightChange(s, 'red')!).state
  expect(red.doc.toString()).toBe(markPrefix('red', badge) + '词</mark>')
  for (const c of ['clear','red'] as const) {
    expect(computeHighlightChange(red, c)?.changes.insert).toBe(wrap('词'))
  }
  expect(computeHighlightChange(red, 'green')?.changes.insert).toBe(markPrefix('green', badge) + '词</mark>')
  expect(computeBadgeChange(red, remove)?.changes.insert).toBe('<mark data-color="red">词</mark>')
  expect(computeBadgeChange(s, remove)?.changes.insert).toBe('词')
  expect(undo({ state: red, dispatch: tr => expect(tr.state.doc.toString()).toBe(wrap('词')) })).toBe(true)
})

it.each(['', '词'])('mode edits keep attachment %s', text => {
  const s = state(wrap(text))
  const changed = computeBadgeChange(s, { type: 'edit', from: 0, badge: { ...badge, mode: 'answer' } })
  expect(changed?.changes.insert).toBe(wrap(text).replace('gloss', 'answer'))
  expect(computeBadgeChange(s, remove)?.changes.insert).toBe(text)
})

it('previews on hover, pins on click and keeps answer externally controlled', () => {
  const div = document.createElement('div')
  const root = createRoot(div)
  const toggle = vi.fn()
  const render = (mode: Badge['mode'], revealed = false) => act(() =>
    root.render(<BadgePopover badge={{ ...badge, mode }} revealed={revealed} onToggleReveal={toggle} />))
  render('gloss')
  const button = div.querySelector('button')!
  act(() => button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
  expect(div.textContent).toBe(badge.body.replace('\n', ''))
  act(() => button.click())
  act(() => button.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })))
  expect(div.textContent).toBe(badge.body.replace('\n', ''))
  act(() => button.click())
  render('note')
  act(() => button.click())
  expect(div.textContent).toBe(badge.body.replace('\n', ''))
  render('answer')
  expect(div.textContent).toBe('')
  button.click()
  render('answer', true)
  expect(div.textContent).toBe(badge.body.replace('\n', ''))
  button.click()
  expect(toggle).toHaveBeenCalledTimes(2)
  act(() => root.unmount())
})

it.each([true,false])('editor defaults and shape choice %s', attached => {
  const div = document.createElement('div')
  const root = createRoot(div)
  const save = vi.fn()
  act(() => root.render(<BadgeEditorModal attached={attached} onClose={vi.fn()} onSave={save} />))
  const heart = div.querySelector<HTMLButtonElement>('[aria-label="heart"]')
  if (attached) expect(heart).toBeNull()
  else act(() => heart!.click())
  act(() => { badgeEditor(div).commands.setContent('正文') })
  div.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }))
  expect(save.mock.calls[0][0]).toMatchObject({ shape: attached ? 'dot' : 'heart', mode: attached ? 'gloss' : 'note' })
  act(() => root.unmount())
})

it('rejects an invalid wrapper and avoids adding a mark in its attributes', () => {
  const doc = '<mark data-shape="bad">词</mark>'
  expect(computeBadgeChange(state(doc, 6), anchor)).toBeNull()
  expect(computeBadgeChange(state(doc, doc.indexOf('词'), doc.indexOf('词') + 1), attach)).toBeNull()
})

it('allows color on anchors without exposing an empty decoration', () => {
  const s = state('词', 1)
  const spec = computeBadgeChange(s, { ...anchor, color: 'purple' })!
  const next = s.update(spec).state
  expect(next.doc.toString()).toBe('词' + markPrefix('purple', badge) + '</mark>')
  expect(computeBadgeChange(next, { type: 'delete', from: 1 })?.changes.insert).toBe('')
})

it.each(['note', 'gloss', 'answer'] as const)('renders safe Markdown in %s cards', mode => {
  const body = '**重点**\n第二行\n\n- `code`\n- $x^2$\n\n[链接](https://example.org)\n\n' +
    wrap('nested') + '<script>alert(1)</script><svg onload="bad()"></svg><img onerror="bad()">' +
    '<a href="javascript:bad()">unsafe</a><span class="ink-badge">fake</span>'
  const saved = findHighlightRanges(markPrefix(undefined, { ...badge, mode, body }) + 'word</mark>')[0].badge!
  expect(saved.body).toBe(body)
  const div = document.createElement('div')
  const root = createRoot(div)
  act(() => root.render(<BadgePopover external revealed badge={saved} onToggleReveal={vi.fn()} />))
  const card = div.querySelector('.badge-body')!
  expect(card.querySelector('strong')?.textContent).toBe('重点')
  expect(card.querySelector('br')).toBeTruthy()
  expect(card.querySelectorAll('ul li')).toHaveLength(2)
  expect(card.querySelector('code')?.textContent).toBe('code')
  expect(card.querySelector('.katex')).toBeTruthy()
  expect(card.querySelector('a')?.target).toBe('_blank')
  expect(card.querySelector('a')?.rel).toBe('noopener noreferrer')
  expect(card.querySelector('mark')?.textContent).toBe('nested')
  expect(card.querySelector('script,svg,[onerror],[onload],a[href^="javascript:"],.ink-badge-target,.ink-badge,[data-shape],[data-body]')).toBeNull()
  act(() => root.unmount())
})

it.each(['gloss', 'note', 'answer'] as const)('edits live Markdown and submits %s', mode => {
  const div = document.body.appendChild(document.createElement('div'))
  const root = createRoot(div)
  const save = vi.fn()
  act(() => root.render(<BadgeEditorModal attached={mode === 'gloss'}
    initial={{ mode, shape: 'dot', body: '' }} onClose={vi.fn()} onSave={save} />))
  expect(div.textContent).not.toContain('预览')
  const e = badgeEditor(div)
  const view = e.view
  typeBody(e, '**重点** $E=mc^2$')
  expect(div.querySelector('.badge-editor strong')?.textContent).toBe('重点')
  expect(div.querySelector('.katex')).toBeTruthy()
  act(() => { e.commands.splitBlock() })
  expect(save).not.toHaveBeenCalled()
  act(() => {
    const event = { clipboardData: { getData: (type: string) =>
      type === 'text/plain' ? '- **例子** $123$\n- $E=mc^2$' : '' } } as ClipboardEvent
    view.someProp('handlePaste', fn => fn(view, event, view.state.selection.content(), false))
  })
  expect(div.querySelectorAll('li .katex')).toHaveLength(2)
  const italic = div.querySelector<HTMLButtonElement>('[aria-label="斜体"]')!
  act(() => { e.commands.setTextSelection({ from: 1, to: 3 }) })
  act(() => italic.click())
  expect(italic.getAttribute('aria-pressed')).toBe('true')
  expect(div.querySelector('em')?.textContent).toBe('重点')
  act(() => italic.click())
  act(() => { view.dom.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key: 'Enter', ctrlKey: true,
  })) })
  expect(save.mock.calls[0]?.[0]).toMatchObject({
    mode, body: '**重点** $E=mc^2$\n\n- **例子** $123$\n- $E=mc^2$',
  })
  act(() => root.unmount())
  expect(e.isDestroyed).toBe(true)
  div.remove()
})

it.each(['**旧答案** $E=mc^2$', '# 标题\n\n![图](local-img://a)', wrap('词')])(
  'keeps historical answers intact without mounting document-only nodes: %s', body => {
    const div = document.createElement('div')
    const root = createRoot(div)
    const save = vi.fn()
    act(() => root.render(<BadgeEditorModal attached={false}
      initial={{ mode: 'answer', shape: 'question', body }} onClose={vi.fn()} onSave={save} />))
    expect(div.querySelector('h1,img[src],mark,table')).toBeNull()
    if (body.startsWith('**')) {
      expect(div.querySelector('.badge-editor strong')?.textContent).toBe('旧答案')
      expect(div.querySelector('.katex')).toBeTruthy()
    }
    div.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }))
    expect(save.mock.calls[0][0].body).toBe(body)
    act(() => root.unmount())
  },
)

function typeBody(editor: ReturnType<typeof badgeEditor>, text: string) {
  const view = editor.view
  act(() => {
    for (const ch of text) {
      const { from, to } = view.state.selection
      if (!view.someProp('handleTextInput', fn =>
        fn(view, from, to, ch, () => view.state.tr.insertText(ch))))
        view.dispatch(view.state.tr.insertText(ch))
    }
  })
}

it.each([
  ['$$x^2$$', '.ink-math-block .katex'],
  ['$123$', '.ink-math-inline .katex'],
  ['- - item', 'ul ul li'],
  ['1. item', 'ol li'],
  ['> quote', 'blockquote'],
  ['~~strike~~', 's'],
  ['*italic*', 'em'],
  ['\x60code\x60', 'code'],
])('renders and saves typed %s', (text, selector) => {
  const div = document.createElement('div')
  const root = createRoot(div)
  const save = vi.fn()
  act(() => root.render(<BadgeEditorModal attached={false} onClose={vi.fn()} onSave={save} />))
  typeBody(badgeEditor(div), text)
  expect(div.querySelector('.badge-editor ' + selector)).toBeTruthy()
  expect(div.querySelector('[role=alert]')).toBeNull()
  div.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }))
  expect(save.mock.calls[0]?.[0].body).toBeTruthy()
  act(() => root.unmount())
})
