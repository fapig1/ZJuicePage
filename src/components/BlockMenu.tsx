import type { EditorView, ViewUpdate } from '@codemirror/view'
import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { filterBlocks, slashAt } from '../lib/blockCommands'
import type { FormatAction } from './EditorToolbar'

export interface MenuBridge {
  update?: (update: ViewUpdate) => void
  insert?: () => void
  close?: () => void
}

interface Props {
  bridge: MutableRefObject<MenuBridge>
  editor: MutableRefObject<EditorView | null>
  mobile: boolean
  format: (action: FormatAction) => void
  badge: (mode: 'note' | 'answer') => void
  image: (file: File) => void
}

type Trigger = { from: number; to: number; query: string }
type Anchor = { left: number; top: number; bottom: number }

export function BlockMenu({ bridge, editor, mobile, format, badge, image }: Props) {
  const [menu, setMenu] = useState<{ anchor: Anchor; trigger?: Trigger }>()
  const [plus, setPlus] = useState<Anchor>()
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const choices = filterBlocks(menu?.trigger?.query ?? '').filter(item => item[0] !== 'imageRow')
  const close = () => setMenu(undefined)
  function open(trigger?: Trigger) {
    const view = editor.current
    if (!view || view.state.readOnly) return
    const anchor = view.coordsAtPos(trigger?.from ?? view.state.selection.main.head)
    if (anchor) {
      setMenu({ anchor, trigger })
      setIndex(0)
    }
  }
  function choose(id: (typeof choices)[number][0]) {
    const view = editor.current
    if (!view || view.state.readOnly) return
    const trigger = menu?.trigger
    if (trigger && view.state.sliceDoc(trigger.from, trigger.to) !== '/' + trigger.query) {
      close()
      return
    }
    const snapshot = view.state
    const clean = () => {
      if (editor.current !== view || view.state.readOnly || !view.state.doc.eq(snapshot.doc))
        return false
      if (trigger)
        view.dispatch({
          changes: { from: trigger.from, to: trigger.to },
          selection: { anchor: trigger.from },
        })
      return true
    }
    close()
    view.focus()
    if (id === 'image') {
      const picker = document.createElement('input')
      picker.type = 'file'
      picker.accept = 'image/*'
      picker.onchange = () => {
        const file = picker.files?.[0]
        if (file && clean()) image(file)
      }
      picker.click()
      return
    }
    if (!clean()) return
    if (id === 'note' || id === 'answer') {
      if (!view.state.selection.main.empty)
        view.dispatch({ selection: { anchor: view.state.selection.main.head } })
      badge(id)
    } else if (id === 'callout' || id === 'warning' || id === 'caution') {
      const type = id === 'callout' ? 'TIP' : id.toUpperCase()
      view.dispatch(view.state.replaceSelection('> [!' + type + ']\n> '))
    } else format(id)
  }

  useEffect(() => {
    const view = editor.current
    if (!view) return
    let frame = 0
    let composing = false
    function measure(checkSlash: boolean) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!view?.hasFocus || composing) return
        const pos = view.coordsAtPos(view.state.selection.main.head)
        if (pos && !mobile)
          setPlus({
            left: view.contentDOM.getBoundingClientRect().left - 32,
            top: pos.top,
            bottom: pos.bottom,
          })
        if (checkSlash) {
          const trigger = slashAt(view.state)
          if (trigger) open(trigger)
          else close()
        }
      })
    }
    bridge.current = {
      close: () => {
        cancelAnimationFrame(frame)
        close()
        setPlus(undefined)
      },
      insert: () => open(),
      update: (u) => {
        if (composing) return
        if (!u.view.hasFocus) {
          close()
          return
        }
        if (!u.docChanged && u.selectionSet) close()
        measure(u.docChanged)
      },
    }
    const start = () => {
      composing = true
      cancelAnimationFrame(frame)
    }
    const end = () => {
      composing = false
      measure(true)
    }
    const reset = () => bridge.current.close?.()
    window.addEventListener('resize', reset)
    const hover = (e: MouseEvent) => {
      if (mobile || !(e.target instanceof Element)) return
      const line = e.target.closest('.cm-line')
      if (!line) return
      const rect = line.getBoundingClientRect()
      setPlus({ left: rect.left - 32, top: rect.top, bottom: rect.bottom })
    }
    view.contentDOM.addEventListener('compositionstart', start)
    view.contentDOM.addEventListener('compositionend', end)
    view.contentDOM.addEventListener('mousemove', hover)
    return () => {
      bridge.current = {}
      window.removeEventListener('resize', reset)
      cancelAnimationFrame(frame)
      view.contentDOM.removeEventListener('compositionstart', start)
      view.contentDOM.removeEventListener('compositionend', end)
      view.contentDOM.removeEventListener('mousemove', hover)
    }
  }, [mobile, editor, bridge])

  useEffect(() => {
    if (!menu) return
    list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' })
    function key(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        !['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') close()
      else if (e.key === 'Enter') {
        if (choices[index]) choose(choices[index][0])
      } else if (choices.length)
        setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length)
    }
    const outside = (e: PointerEvent) => {
      if (!list.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', outside)
    }
  })
  const a = menu?.anchor
  const vv = window.visualViewport
  const floor = (vv?.height ?? innerHeight) + (vv?.offsetTop ?? 0) - (mobile ? 48 : 8)
  const ceiling = (vv?.offsetTop ?? 0) + 8
  const up = a && floor - a.bottom < 294 && a.top - ceiling > floor - a.bottom
  return (
    <>
      {!mobile && plus && (
        <button
          className="btn btn-tool ink-line-plus"
          title="插入块"
          aria-label="插入块"
          style={{ left: plus.left, top: plus.top }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const view = editor.current
            if (!view) return
            const pos = view.posAtCoords({ x: plus.left + 34, y: plus.top + 5 })
            if (pos != null)
              view.dispatch({ selection: { anchor: view.state.doc.lineAt(pos).from } })
            view.focus()
            open()
          }}
        >
          +
        </button>
      )}
      {a && (
        <div
          role="listbox"
          aria-label="插入块"
          className="ink-blocks"
          ref={list}
          style={{
            left: Math.max(8, Math.min(innerWidth - 258, a.left)),
            maxHeight: Math.min(288, up ? a.top - ceiling - 6 : floor - a.bottom - 6),
            ...(up ? { bottom: innerHeight - a.top + 6 } : { top: a.bottom + 6 }),
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {choices.map(([id, name, keys], i) => (
            <button className="btn btn-tool" key={id} role="option" aria-selected={i === index} onClick={() => choose(id)}>
              <span className="block-sign" aria-hidden>
                {
                  {
                    h1: 'H1',
                    h2: 'H2',
                    h3: 'H3',
                    quote: '❞',
                    callout: '✧',
                    warning: '△',
                    caution: '!',
                    task: '☑',
                    bullet: '•',
                    ordered: '1.',
                    codeblock: '</>',
                    mathblock: 'Σ',
                    image: '▧',
                    table: '⊞',
                    rule: '—',
                    note: '♡',
                    answer: '?',
                  }[id]
                }
              </span>
              {name}
              <small>/{id.startsWith('h') ? id : keys.split(' ')[1]}</small>
            </button>
          ))}
          {!choices.length && <p className="p-2">没有匹配的命令</p>}
        </div>
      )}
    </>
  )
}
