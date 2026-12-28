import type { Editor } from '@tiptap/core'
import { useEffect, useState } from 'react'
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  CornerDownLeft,
  Trash2,
  Copy,
  Check,
  ExternalLink,
  Pencil,
  Unlink,
} from 'lucide-react'
import { insertParagraph } from '../lib/tiptap/extensions'
import { callouts, type Callout } from '../lib/callouts'
import { getViewportBounds } from '../lib/overlayPosition'
import type { Field } from './TiptapTools'

const blocks = ['codeBlock', 'table', 'blockMath', 'figureImage', 'blockquote']
export function jumpEnd(e: Editor) {
  if (!e.isEditable) return
  const doc = e.state.doc
  if (blocks.includes(doc.lastChild?.type.name ?? '')) return insertParagraph(e, doc.content.size)
  e.commands.focus('end', { scrollIntoView: false })
}
export function alignColumn(e: Editor, align: string) {
  const {
    selection: { $from },
    tr,
  } = e.state
  for (let i = $from.depth; i > 0; i--) {
    if ($from.node(i).type.name !== 'table') continue
    const col = $from.index(i + 1)
    $from.node(i).forEach((row, offset) =>
      row.forEach((cell, x, j) => {
        if (j === col)
          tr.setNodeMarkup($from.start(i) + offset + 1 + x, undefined, { ...cell.attrs, align })
      }),
    )
    e.view.dispatch(tr)
    e.view.focus()
    return
  }
}
function place(rect: DOMRect, width: number) {
  const v = getViewportBounds()
  return {
    left: Math.max(v.left + 8, Math.min(rect.left, v.right - width - 8)),
    top: Math.max(v.top + 4, Math.min(rect.top - 40, v.bottom - 42)),
  }
}
type Target = { from: number; end: number; el: HTMLElement; rect: DOMRect; kind: string }
export function BlockTools({ e }: { e: Editor }) {
  const [table, setTable] = useState<Target>(),
    [hover, setHover] = useState<Target>(),
    [edge, setEdge] = useState<boolean>(),
    [copied, copy] = useState(false)
  useEffect(() => {
    const root = e.view.dom
    function target(from: number) {
      const node = e.state.doc.nodeAt(from),
        el = e.view.nodeDOM(from) as HTMLElement
      if (!node || !el || !blocks.includes(node.type.name)) return
      return {
        from,
        end: from + node.nodeSize,
        el,
        rect: (el.querySelector('table') ?? el).getBoundingClientRect(),
        kind: node.type.name,
      }
    }
    function measure() {
      if (e.isDestroyed) return
      const { $from } = e.state.selection
      for (let i = $from.depth; i > 0; i--)
        if ($from.node(i).type.name === 'table') {
          setTable(target($from.before(i)))
          return
        }
      setTable(undefined)
    }
    function move(ev: MouseEvent) {
      const t = ev.target as HTMLElement
      if (t.closest('.block-tools,.insert-line')) return
      const el = t.closest('.tiptap > *')
      if (!el || !root.contains(el)) {
        setHover(undefined)
        return
      }
      if (
        !el.matches('pre,table,.tableWrapper,figure,.ink-math-block,blockquote') &&
        !el.querySelector('table,.ink-math-block')
      ) {
        setHover(undefined)
        return
      }
      const index = Array.prototype.indexOf.call(root.children, el)
      let pos: number
      try {
        pos = e.view.posAtDOM(root, index)
      } catch {
        return
      }
      const h = target(pos)
      setHover(h)
      if (h)
        setEdge(
          ev.clientY < h.rect.top + 12 ? false : ev.clientY > h.rect.bottom - 12 ? true : undefined,
        )
    }
    function change() {
      setHover(undefined)
      measure()
    }
    function scroll(ev: Event) {
      if (!(ev.target as Element)?.closest?.('.block-tools')) change()
    }
    function cycle(ev: MouseEvent) {
      const el = (ev.target as HTMLElement).closest(
        'blockquote[data-callout]',
      ) as HTMLElement | null
      if (!el || ev.clientY > el.getBoundingClientRect().top + 38) return
      const types = Object.keys(callouts) as Callout[]
      let pos: number
      try {
        pos = e.view.posAtDOM(el, 0) - 1
      } catch {
        return
      }
      const node = e.state.doc.nodeAt(pos)
      if (node?.type.name === 'blockquote')
        e.view.dispatch(
          e.state.tr.setNodeMarkup(pos, undefined, {
            callout: types[(types.indexOf(el.dataset.callout as Callout) + 1) % types.length],
          }),
        )
    }
    root.addEventListener('click', cycle)
    document.addEventListener('mousemove', move)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', change)
    e.on('selectionUpdate', measure).on('update', change).on('focus', measure)
    return () => {
      root.removeEventListener('click', cycle)
      document.removeEventListener('mousemove', move)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', change)
      e.off('selectionUpdate', measure).off('update', change).off('focus', measure)
    }
  }, [e])
  const hold = (ev: React.PointerEvent) => {
    if ((ev.target as HTMLElement).closest('button')) ev.preventDefault()
  }
  const code =
    hover?.kind === 'codeBlock' && hover.from < e.state.doc.content.size
      ? e.state.doc.nodeAt(hover.from)
      : null
  return (
    <>
      {table && (
        <div
          className="block-tools table-tools"
          style={place(table.rect, 380)}
          onPointerDown={hold}
        >
          {(
            [
              ['上方插行', '↑+', 'addRowBefore'],
              ['下方插行', '↓+', 'addRowAfter'],
              ['删除行', '行−', 'deleteRow'],
              ['左侧插列', '←+', 'addColumnBefore'],
              ['右侧插列', '→+', 'addColumnAfter'],
              ['删除列', '列−', 'deleteColumn'],
            ] as const
          ).map(([name, label, cmd]) => (
            <button className="btn btn-tool" data-tone={cmd === "deleteRow" || cmd === "deleteColumn" ? "danger" : undefined} title={name} key={cmd} onClick={() => e.chain().focus()[cmd]().run()}>
              {label}
            </button>
          ))}
          {(
            [
              ['left', '左对齐', AlignLeft],
              ['center', '居中', AlignCenter],
              ['right', '右对齐', AlignRight],
            ] as const
          ).map(([align, name, Icon]) => (
            <button className="btn btn-tool" title={name} key={name} onClick={() => alignColumn(e, align)}>
              <Icon />
            </button>
          ))}
          <button className="btn btn-tool" title="下方插段" onClick={() => insertParagraph(e, table.end)}>
            <CornerDownLeft />
          </button>
          <button className="btn btn-tool" data-tone="danger" title="删除表格" onClick={() => e.chain().focus().deleteTable().run()}>
            <Trash2 />
          </button>
        </div>
      )}
      {hover && edge !== undefined && (
        <button
          tabIndex={-1}
          className="btn btn-tool insert-line"
          title="插入正文段落"
          style={{
            left: hover.rect.left,
            width: hover.rect.width,
            top: (edge ? hover.rect.bottom : hover.rect.top) - 7,
          }}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => insertParagraph(e, edge ? hover.end : hover.from)}
        >
          ＋
        </button>
      )}
      {hover && code && (
        <div
          className="block-tools code-tools"
          style={{ top: hover.rect.top + 6, right: innerWidth - hover.rect.right + 8 }}
          onPointerDown={hold}
        >
          <select
            aria-label="代码语言"
            value={code.attrs.language ?? ''}
            onChange={(ev) =>
              e.view.dispatch(
                e.state.tr.setNodeMarkup(hover.from, undefined, {
                  language: ev.target.value || null,
                }),
              )
            }
          >
            {Array.from(
              new Set([
                '',
                code.attrs.language,
                'c',
                'cpp',
                'python',
                'javascript',
                'typescript',
                'java',
                'sql',
                'bash',
                'json',
              ]),
            )
              .filter((x) => x != null)
              .map((x) => (
                <option key={x} value={x}>
                  {x || '纯文本'}
                </option>
              ))}
          </select>
          <button className="btn btn-tool"
            tabIndex={-1}
            title="复制代码"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code.textContent)
              } catch {
                return
              }
              copy(true)
              setTimeout(() => copy(false), 1400)
            }}
          >
            {copied ? <Check /> : <Copy />}
          </button>
          <button className="btn btn-tool" title="下方插段" onClick={() => insertParagraph(e, hover.end)}>
            <CornerDownLeft />
          </button>
        </div>
      )}
    </>
  )
}
export function LinkTools({
  e,
  field,
  change,
}: {
  e: Editor
  field: Field
  change: (field?: Field) => void
}) {
  const [copied, set] = useState(false)
  useEffect(() => {
    function close() {
      change()
    }
    function outside(ev: Event) {
      if (!(ev.target as HTMLElement).closest?.('.link-tools')) close()
    }
    e.on('selectionUpdate', close).on('update', close)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('scroll', close, true)
    return () => {
      e.off('selectionUpdate', close).off('update', close)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('scroll', close, true)
    }
  }, [e, change])
  const r = field.anchor!.getBoundingClientRect(),
    v = getViewportBounds()
  return (
    <div
      className="block-tools link-tools"
      style={{
        ...place(r, 307),
        top: r.bottom + 46 < v.bottom ? r.bottom + 6 : Math.max(v.top, r.top - 42),
      }}
      onMouseDown={(ev) => ev.preventDefault()}
    >
      <span>{field.value.replace(/^https?:\/\//, '')}</span>
      <button className="btn btn-tool"
        title="新标签打开"
        onClick={() => window.open(field.value, '_blank', 'noopener,noreferrer')}
      >
        <ExternalLink />
      </button>
      <button className="btn btn-tool" title="编辑文本与地址" onClick={() => change({ ...field, anchor: undefined })}>
        <Pencil />
      </button>
      <button className="btn btn-tool"
        title="复制链接"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(field.value)
            set(true)
          } catch {
            return
          }
        }}
      >
        {copied ? <Check /> : <Copy />}
      </button>
      <button className="btn btn-tool"
        title="取消链接"
        onClick={() => {
          if (field.selection?.$from.doc === e.state.doc)
            e.chain().setTextSelection(field.selection).unsetLink().run()
          change()
        }}
      >
        <Unlink />
      </button>
    </div>
  )
}
