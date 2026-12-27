import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi, afterEach } from 'vitest'
import { GluedReader } from '../components/GluedReader'
import { markPrefix } from '../lib/highlight'
import { renderMarkdown } from '../lib/markdown'
import { volumeNotes } from '../lib/gluedVolume'
import { loadLibrary } from '../lib/libraryMeta'
import type { Note } from '../types/note'
const notes = Array.from(
  { length: 12 },
  (_, i) =>
    ({
      folder: 'course',
      id: String(i),
      title: '第 ' + (i + 1) + ' 章',
      content:
        '## section' +
        i +
        '\n\nbody' +
        i +
        markPrefix(undefined, { id: 'q', mode: 'answer', shape: 'dot', body: 'hidden-answer' }) +
        '</mark>',
    }) as Note,
)
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('sorts recursively and excludes deleted and archived chapters', () => {
  const m = loadLibrary()
  m.archivedNoteIds = ['1']
  expect(
    volumeNotes(
      [...notes.slice(2).reverse(), notes[1], { ...notes[0], isDeleted: true }],
      m,
      'course',
    ).map((n) => n.id),
  ).toEqual(notes.slice(2).map((n) => n.id))
})
it('defers private image loading until dimensions can be reserved', () => {
  const html = renderMarkdown('![abc](local-img://example)', { deferPrivateImages: true })
  expect(html).toContain('data-private-image')
  expect(html).not.toContain('src=')
})
it('mounts three chapters, locks measured shells, jumps far and edits without disclosing answers', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  const edit = vi.fn()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, this.matches('article h2') ? 360 : 0, 700, 741.5)
  })
  try {
    await act(async () =>
      root.render(
        <GluedReader
          notes={notes}
          start={{ kind: 'glued', folder: 'course', chapterId: '1' }}
          edit={edit}
          exit={vi.fn()}
          home={vi.fn()}
          save={vi.fn()}
          client={null}
          online={false}
        />,
      ),
    )
    expect(el.querySelectorAll('article')).toHaveLength(3)
    expect(el.querySelectorAll('.glued-chapter')).toHaveLength(12)
    expect(el.innerHTML).not.toContain('hidden-answer')
    expect(el.textContent).not.toContain('body10')
    act(() => el.querySelectorAll<HTMLButtonElement>('header>button')[2].click())
    const target = [...el.querySelectorAll<HTMLElement>('.outline-row button')].find(
      (b) => b.textContent === 'section10',
    )
    act(() => target!.click())
    expect(el.querySelectorAll('article')).toHaveLength(3)
    expect(el.querySelector<HTMLElement>('.glued-chapter')!.style.height).toBe('741.5px')
    expect(el.querySelector('.glued-scroll')!.scrollTop).toBe(312)
    expect(el.textContent).toContain('body10')
    expect(el.innerHTML).not.toContain('hidden-answer')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e' }))
    })
    expect(edit).toHaveBeenCalledWith('10')
  } finally {
    act(() => root.unmount())
    el.remove()
  }
})
