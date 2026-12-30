import { insertImageRow } from '../lib/tiptap/imageRowView'
import {trimHeading} from '../lib/tiptap/blockKeys'
import { changeIndent } from '../lib/tiptap/changeIndent'
import { useToolbarSelection } from './useToolbarSelection'
import {
  BUBBLE_HALF_WIDTH,
  calculateSelectionBubblePos,
  getViewportBounds,
  isTouchOrPenInput,
  type SelectionBubblePos,
} from '../lib/overlayPosition'
import type { Editor } from '@tiptap/core'
import { useState, useEffect, useRef, type RefObject } from 'react'
import type { BadgeMatch } from '../lib/badges'
import { isHighlightColor, uniqueBadgeId, type Badge, type HighlightColor } from '../lib/highlight'
import { filterBlocks } from '../lib/blockCommands'
import { applyHighlight, safeLink, insertMath } from '../lib/tiptap/extensions'
import { EditorToolbar, type FormatAction } from './EditorToolbar'
import { BadgeEditorModal } from './BadgeEditorModal'
import { BadgeLayer } from './BadgeLayer'
import { indexDocument } from '../lib/tiptap/documentIndex'

import { LinkTools } from './BlockTools'
export type Field = {
  anchor?: Element
  label?: string
  selection?: Editor['state']['selection']
  kind: 'link' | 'math' | 'mathblock'
  value: string
  pos?: number
}
type Props = {
  editor: Editor
  archived: boolean
  readOnly: boolean
  host: RefObject<HTMLDivElement | null>
  id: string
  badges: BadgeMatch[]
  image: (file: File) => void
  field?: Field
  setField: (next?: Field) => void
}
type Menu = { left: number; top: number; from: number; query?: string }
const colorKey = 'inkflow_last_highlight_color'
function domPosition(editor: Editor, node: Node, offset: number) {
  try {
    return editor.view.posAtDOM(node, offset)
  } catch {
    return -1 // The view may have replaced the selected DOM during composition.
  }
}

export function TiptapTools({
  editor: e,
  host,
  id,
  badges,
  readOnly,
  archived,
  image,
  field,
  setField,
}: Props) {
  const [bubble, setBubble] = useState<SelectionBubblePos>()
  const [phone, setMobile] = useState(innerWidth < 640)
  const [touch, setTouch] = useState(
    () => isTouchOrPenInput() || !!window.matchMedia?.('(pointer: coarse)').matches,
  )
  const tablet = touch && !phone
  const mobile = phone || touch
  const [hasText, setSelected] = useState(false)
  const [gloss, setGloss] = useState<number>()
  const showBadge = useRef<((pos: number) => void) | null>(null)
  useEffect(() => {
    const detect = (ev: PointerEvent) => {
      if (ev.pointerType === 'touch' || ev.pointerType === 'pen') setTouch(true)
    }
    const resize = () => setMobile(innerWidth < 640)
    document.addEventListener('pointerdown', detect, true)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', detect, true)
      window.removeEventListener('resize', resize)
    }
  }, [])
  const [focused, setFocused] = useState(false)
  const [menu, setMenu] = useState<Menu>()
  const [plus, setPlus] = useState<Menu>()
  const [selected, select] = useState(0)
  const [modal, setModal] = useState<{
    selection?: Editor['state']['selection']
    match?: BadgeMatch
    mode?: 'note' | 'answer'
  }>()
  const [warning, warn] = useState('')
  const [last, setLast] = useState<HighlightColor>(() => {
    try {
      const c = localStorage.getItem(colorKey) ?? ''
      return isHighlightColor(c) ? c : 'yellow'
    } catch {
      return 'yellow'
    }
  })
  const list = useRef<HTMLDivElement>(null)
  const choices = filterBlocks(menu?.query ?? '')
  const pointer = useRef<string | null>(null)
  const guard = useToolbarSelection(
    () => {
      const {
        doc,
        selection: { from, to },
      } = e.state
      return { doc, from, to }
    },
    (from, to) => {
      e.commands.setTextSelection({ from, to })
      if (e.isEditable) e.view.focus()
    },
    () => setFocused(false),
  )
  useEffect(() => guard.reset(), [e, guard, readOnly])
  useEffect(() => {
    function sync() {
      const { selection, doc } = e.state
      if (!guard.held())
        setSelected(!selection.empty && !!doc.textBetween(selection.from, selection.to).trim())
      setGloss(
        selection.empty && selection.$from.marks().some((m) => m.type.name === 'glossBadge')
          ? selection.from
          : undefined,
      )
      if (readOnly) guard.remember(doc, selection, false)
    }
    // A non-editable ProseMirror view does not own the browser selection.
    function tapped(event: MouseEvent) {
      if (readOnly || !touch || !e.state.selection.empty) return
      const word = (event.target as Element).closest('.ink-gloss')
      if (word) {
        const pos = domPosition(e, word, 0)
        setGloss(pos < 0 ? undefined : pos)
      } else setGloss(undefined)
    }
    function native() {
      if (!readOnly || guard.held() || e.isDestroyed) return
      const sel = window.getSelection()
      const root = e.view.dom
      if (
        !sel?.rangeCount ||
        sel.isCollapsed ||
        !root.contains(sel.anchorNode) ||
        !root.contains(sel.focusNode)
      ) {
        setSelected(false)
        return
      }
      const range = sel.getRangeAt(0)
      const from = domPosition(e, range.startContainer, range.startOffset)
      const to = domPosition(e, range.endContainer, range.endOffset)
      if (from >= 0 && to > from) {
        e.commands.setTextSelection({ from, to })
        sync()
      }
    }
    sync()
    e.on('selectionUpdate', sync).on('update', sync)
    const root = e.view.dom
    root.addEventListener('click', tapped)
    document.addEventListener('selectionchange', native)
    return () => {
      e.off('selectionUpdate', sync).off('update', sync)
      root.removeEventListener('click', tapped)
      document.removeEventListener('selectionchange', native)
    }
  }, [e, guard, readOnly, touch])
  function annotate(action: 'bold' | 'clear' | HighlightColor) {
    const {
      selection: { from, to, empty },
      schema,
      doc,
      tr,
    } = e.state
    if (empty || archived) return
    const mark = action === 'bold' ? schema.marks.bold : schema.marks.mildlinerHighlight
    if (
      action !== 'bold' &&
      [from, to].some((pos) =>
        doc
          .resolve(pos)
          .marks()
          .some((m) => m.type.name === 'glossBadge'),
      )
    ) {
      warn('请选中完整词解')
      return
    }
    if (action === 'clear' || (action === 'bold' && doc.rangeHasMark(from, to, mark)))
      tr.removeMark(from, to, mark)
    else
      tr.addMark(
        from,
        to,
        mark.create(action === 'bold' ? {} : { color: action, explicitColor: true }),
      )
    e.view.dispatch(tr.setMeta('folioReadOnlyAnnotation', true))
  }
  function open(query?: string) {
    if (!e.isEditable) return
    const from = e.state.selection.head - (query === undefined ? 0 : query.length + 1)
    const pos = e.view.coordsAtPos(from)
    setMenu({ left: pos.left, top: pos.bottom + 6, from, query })
    select(0)
  }
  function highlight(color: HighlightColor | 'clear') {
    if (!applyHighlight(e, color === 'clear' ? undefined : color)) warn('请先选中完整词解或文字')
    else if (color !== 'clear') {
      setLast(color)
      try {
        localStorage.setItem(colorKey, color)
      } catch {
        /* optional preference */
      }
    }
    setBubble(undefined)
  }
  function format(action: FormatAction) {
    if (!e.isEditable) return
    setBubble(undefined)
    const chain = e.chain().focus(undefined, { scrollIntoView: false })
    const { from, to } = e.state.selection
    switch (action) {
      case 'bold':
        chain.toggleBold().run()
        break
      case 'italic':
        chain.toggleItalic().run()
        break
      case 'code':
        chain.toggleCode().run()
        break
      case 'strike':
        chain.toggleStrike().run()
        break
      case 'paragraph':
        chain.setParagraph().run()
        break
      case 'h1':
      case 'h2':
      case 'h3':
        chain
          .toggleHeading({ level: action === 'h1' ? 1 : action === 'h2' ? 2 : 3 })
          .command(trimHeading)
          .run()
        break
      case 'quote':
        chain.toggleBlockquote().run()
        break
      case 'codeblock':
        chain.toggleCodeBlock().run()
        break
      case 'task':
        chain.toggleTaskList().run()
        break
      case 'bullet':
        chain.toggleBulletList().run()
        break
      case 'ordered':
        chain.toggleOrderedList().run()
        break
      case 'rule':
        chain.setHorizontalRule().run()
        break
      case 'table':
        chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        break
      case 'clear':
        chain
          .unsetBold()
          .unsetItalic()
          .unsetCode()
          .unsetStrike()
          .unsetLink()
          .unsetMark('mildlinerHighlight')
          .run()
        break
      case 'math':
      case 'mathblock':
        setField({
          selection: e.state.selection,
          kind: action,
          value: e.state.doc.textBetween(from, to),
        })
        break
      case 'link':
        setField({
          selection: e.state.selection,
          kind: 'link',
          value: e.getAttributes('link').href ?? '',
        })
        break
    }
  }
  function choose(action: (typeof choices)[number][0]) {
    if (!menu || !e.isEditable) return
    setMenu(undefined)
    const clean = () => {
      if (e.isDestroyed || !e.isEditable) return false
      if (menu.query !== undefined) {
        const to = menu.from + menu.query.length + 1
        if (
          to > e.state.doc.content.size ||
          e.state.doc.textBetween(menu.from, to) !== '/' + menu.query
        )
          return false
        e.commands.deleteRange({ from: menu.from, to })
      }
      return true
    }
    if (action === 'imageRow') {
      if (clean()) insertImageRow(e)
      return
    }
    if (action === 'image') {
      const picker = document.createElement('input')
      picker.type = 'file'
      picker.accept = 'image/*'
      picker.onchange = () => {
        const f = picker.files?.[0]
        if (f && clean()) image(f)
      }
      picker.click()
      return
    }
    if (!clean()) return
    if (action === 'note' || action === 'answer') setModal({ mode: action })
    else if (action === 'callout' || action === 'warning' || action === 'caution')
      e.chain()
        .focus()
        .wrapIn('blockquote', { callout: action === 'callout' ? 'TIP' : action.toUpperCase() })
        .run()
    else format(action)
  }
  useEffect(() => {
    if (!warning) return
    const timer = setTimeout(() => warn(''), 2400)
    return () => clearTimeout(timer)
  }, [warning])
  useEffect(() => {
    if (readOnly) {
      setMenu(undefined)
      setModal(undefined)
      setField()
      setBubble(undefined)
      setPlus(undefined)
      return
    }
    const root = e.view.dom
    let frame = 0
    function measure() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (e.isDestroyed || !e.isFocused || e.view.composing || !e.isEditable) return
        const { from, to, empty, $head } = e.state.selection
        if (!mobile && !empty && e.state.doc.textBetween(from, to)) {
          const a = e.view.coordsAtPos(from),
            b = e.view.coordsAtPos(to)
          setBubble(
            calculateSelectionBubblePos({
              startCoords: a,
              endCoords: b,
              editorRect: root.getBoundingClientRect(),
              viewport: getViewportBounds(),
              touch: isTouchOrPenInput(pointer.current),
            }),
          )
        } else if (!guard.held()) setBubble(undefined)
        if (empty && !e.isActive('codeBlock') && !e.isActive('code') && !e.isActive('link')) {
          const trigger = /(?:^|\s)\/([\p{L}\d]*)$/u.exec(
            $head.parent.textBetween(0, $head.parentOffset, '', ' '),
          )
          if (trigger) {
            open(trigger[1])
            return
          }
        }
        setMenu(undefined)
      })
    }
    const focus = () => {
      setFocused(true)
      measure()
    }
    const record = ({ transaction }: { transaction: typeof e.state.tr }) => {
      if (transaction.docChanged || transaction.selectionSet)
        guard.remember(e.state.doc, e.state.selection, transaction.docChanged)
    }
    const track = (ev: PointerEvent) => {
      pointer.current = ev.pointerType
    }
    const blur = ({ event }: { event: FocusEvent }) => {
      if (
        guard.held() ||
        (event.relatedTarget instanceof Element && event.relatedTarget.closest('.ink-tools'))
      )
        return
      setFocused(false)
      setBubble(undefined)
    }
    const close = () => {
      setBubble(undefined)
      setPlus(undefined)
      setMenu(undefined)
    }
    const size = () => {
      setMobile(innerWidth < 640)
      close()
    }
    const hover = (event: MouseEvent) => {
      if (mobile || !(event.target instanceof Element)) return
      const block = event.target.closest<HTMLElement>('.tiptap > *')
      if (!block) return
      const r = block.getBoundingClientRect()
      const from = domPosition(e, block, 0)
      if (from >= 0) setPlus({ left: r.left - 34, top: r.top + 3, from })
    }
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || !(event.ctrlKey || event.metaKey) || !event.shiftKey) return
      const k = event.key.toLowerCase()
      if (!['k', 'm', 'h'].includes(k)) return
      event.preventDefault()
      event.stopPropagation()
      if (k === 'k') format('link')
      if (k === 'm') setModal({ selection: e.state.selection })
      if (k === 'h') highlight(last)
    }
    document.addEventListener('pointerdown', track, true)
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
    e.on('transaction', record)
      .on('selectionUpdate', measure)
      .on('update', measure)
      .on('focus', focus)
      .on('blur', blur)
    root.addEventListener('compositionend', measure)
    root.addEventListener('mousemove', hover)
    root.addEventListener('keydown', key, true)
    root.parentElement?.parentElement?.parentElement?.addEventListener('scroll', close)
    window.addEventListener('resize', size)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', track, true)
      window.visualViewport?.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('scroll', measure)
      e.off('transaction', record)
        .off('selectionUpdate', measure)
        .off('update', measure)
        .off('focus', focus)
        .off('blur', blur)
      root.removeEventListener('compositionend', measure)
      root.removeEventListener('mousemove', hover)
      root.removeEventListener('keydown', key, true)
      root.parentElement?.parentElement?.parentElement?.removeEventListener('scroll', close)
      window.removeEventListener('resize', size)
    }
  }, [e, readOnly, mobile, last])
  useEffect(() => {
    if (!menu) return
    list.current?.children[selected]?.scrollIntoView?.({ block: 'nearest' })
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || !['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key))
        return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') setMenu(undefined)
      else if (event.key === 'Enter') {
        if (choices[selected]) choose(choices[selected][0])
      } else if (choices.length)
        select((selected + choices.length + (event.key === 'ArrowDown' ? 1 : -1)) % choices.length)
    }
    const outside = (ev: PointerEvent) => {
      if (!list.current?.contains(ev.target as Node)) setMenu(undefined)
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', outside)
    }
  })
  // Native modal dialogs keep the editor inert until React removes the dialog.
  const hadModal = useRef(false)
  useEffect(() => {
    if (hadModal.current && !modal && e.isEditable) e.view.focus()
    hadModal.current = !!modal
  }, [modal, e])
  function badgeChange(old?: BadgeMatch, value?: Badge, color?: HighlightColor) {
    if (
      archived ||
      (readOnly && ((old && old.badge.mode !== 'gloss') || (value && value.mode !== 'gloss')))
    )
      return
    const { doc, selection, schema } = e.state
    const tr = e.state.tr
    const current = indexDocument(e, id).badges
    const m =
      old && current.find((m) => (old.badge.id ? m.badge.id === old.badge.id : m.from === old.from))
    if (old && !m) {
      warn('标记已变化，请重新选择')
      return
    }
    if (modal?.selection && modal.selection.$from.doc !== doc) return
    const from = m?.from ?? modal?.selection?.from ?? selection.from,
      to = m?.to ?? modal?.selection?.to ?? selection.to
    if (m?.badge.mode === 'gloss') tr.removeMark(from, to, schema.marks.glossBadge)
    else if (m) tr.delete(from, to)
    if (value) {
      const used = new Set(current.flatMap((b) => (b.badge.id && b !== m ? [b.badge.id] : [])))
      const attrs = { ...value, id: uniqueBadgeId(used, value.id) }
      if (value.mode === 'gloss') {
        if (
          from === to ||
          (m && m.badge.mode !== 'gloss') ||
          !doc.resolve(from).sameParent(doc.resolve(to)) ||
          !doc.textBetween(from, to).trim() ||
          tr.doc.rangeHasMark(from, to, schema.marks.glossBadge) ||
          tr.doc.rangeHasMark(from, to, schema.marks.code)
        ) {
          warn('请选择同一段内不跨标记的文字')
          return
        }
        tr.removeMark(from, to, schema.marks.mildlinerHighlight)
        tr.addMark(from, to, schema.marks.glossBadge.create(attrs))
        if (color)
          tr.addMark(
            from,
            to,
            schema.marks.mildlinerHighlight.create({ color, explicitColor: true }),
          )
      } else tr.insert(from, schema.nodes.anchorBadge.create({ ...attrs, color: color ?? null }))
    }
    if (readOnly) tr.setMeta('folioReadOnlyAnnotation', true)
    e.view.dispatch(tr.setMeta('folioBadgeChange', true))
    setModal(undefined)
  }
  const vv = window.visualViewport
  const bottom = (vv?.height ?? innerHeight) + (vv?.offsetTop ?? 0) - (mobile ? 48 : 8)
  return (
    <>
      <BadgeLayer
        touch={touch}
        reading={readOnly}
        showBadge={showBadge}
        positionOf={(el) => domPosition(e, el, 0)}
        host={host}
        matches={badges}
        noteId={id}
        onEdit={archived ? undefined : (match) => setModal({ match })}
        onDelete={archived ? undefined : (m) => badgeChange(m)}
      />
      {warning && (
        <div className="folio-alert" role="status">
          {warning}
        </div>
      )}
      <>
        {modal && (
          <BadgeEditorModal
            noteId={id}
            word={e.state.doc.textBetween(
              modal.match?.innerFrom ?? modal.selection?.from ?? e.state.selection.from,
              modal.match?.innerTo ?? modal.selection?.to ?? e.state.selection.to,
            )}
            glossOnly={readOnly}
            attached={
              modal.match
                ? modal.match.badge.mode === 'gloss'
                : !(modal.selection ?? e.state.selection).empty
            }
            initial={modal.match?.badge}
            defaultMode={modal.mode}
            color={
              modal.match
                ? modal.match.explicitColor
                  ? modal.match.color
                  : undefined
                : e.getAttributes('mildlinerHighlight').color
            }
            onClose={() => {
              setModal(undefined)
            }}
            onSave={(b, c) => badgeChange(modal.match, b, c)}
            onDelete={modal.match ? () => badgeChange(modal.match) : undefined}
          />
        )}
        {!readOnly && field?.anchor && <LinkTools e={e} field={field} change={setField} />}
        {!readOnly && field && !field.anchor && (
          <form
            className={field.kind === 'mathblock' ? 'folio-field folio-block-field' : 'folio-field'}
            role="dialog"
            onKeyDown={(ev) => {
              if (ev.key === 'Escape') {
                setField()
                e.view.focus()
              }
            }}
            onSubmit={(ev) => {
              ev.preventDefault()
              if (field.selection) {
                if (field.selection.$from.doc !== e.state.doc) return
                e.view.dispatch(e.state.tr.setSelection(field.selection))
              }
              if (field.kind === 'link') {
                if (!field.value) e.chain().extendMarkRange('link').unsetLink().run()
                else if (safeLink(field.value)) {
                  const { from, to } = e.state.selection
                  if (field.label && field.label !== e.state.doc.textBetween(from, to)) {
                    const tr = e.state.tr.insertText(field.label, from, to)
                    tr.addMark(
                      from,
                      from + field.label.length,
                      e.schema.marks.link.create({ href: field.value }),
                    )
                    e.view.dispatch(tr)
                  } else e.chain().extendMarkRange('link').setLink({ href: field.value }).run()
                } else {
                  warn('链接地址无效')
                  return
                }
              } else if (field.pos !== undefined) {
                const node = e.state.doc.nodeAt(field.pos)
                if (node && ['inlineMath', 'blockMath'].includes(node.type.name))
                  e.view.dispatch(
                    field.value.trim()
                      ? e.state.tr.setNodeMarkup(field.pos, undefined, { tex: field.value })
                      : e.state.tr.delete(field.pos, field.pos + node.nodeSize),
                  )
              } else insertMath(e, field.value, field.kind === 'mathblock')
              setField()
              e.view.focus()
            }}
          >
            {field.label !== undefined && (
              <input
                aria-label="链接文本"
                value={field.label}
                onChange={(ev) => setField({ ...field, label: ev.target.value })}
              />
            )}
            <label>
              {field.kind === 'link' ? '链接地址' : 'TeX 公式'}
              {field.kind === 'mathblock' ? (
                <textarea
                  autoFocus
                  rows={7}
                  value={field.value}
                  onChange={(ev) => setField({ ...field, value: ev.target.value })}
                  onKeyDown={(ev) => {
                    if (
                      ev.key === 'Enter' &&
                      (ev.ctrlKey || ev.metaKey) &&
                      !ev.nativeEvent.isComposing
                    ) {
                      ev.preventDefault()
                      ev.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
              ) : (
                <input
                  autoFocus
                  value={field.value}
                  onChange={(ev) => setField({ ...field, value: ev.target.value })}
                />
              )}
            </label>
            {field.kind === 'mathblock' && <small>Ctrl/⌘+Enter 保存</small>}
            {field.kind === 'link' && safeLink(field.value) && (
              <a href={field.value} target="_blank" rel="noopener noreferrer">
                打开
              </a>
            )}
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => {
                setField()
                e.view.focus()
              }}
            >
              取消
            </button>
            <button className="btn btn-primary">确定</button>
          </form>
        )}
        {!modal && !field && (readOnly ? hasText && !archived : mobile ? focused : bubble) && (
          <EditorToolbar
            mobile={mobile || readOnly}
            tablet={tablet}
            reading={readOnly}
            hasGloss={touch && gloss !== undefined}
            top={bubble?.top}
            selectionGuard={guard}
            listAction={(direction) => {
              const backwards = direction === 'outdent'
              if (!changeIndent(e, backwards)) return
              return () => {
                setBubble(undefined)
                changeIndent(e, backwards, true)
                e.view.focus()
              }
            }}
            placement={bubble?.placement}
            left={(bubble?.left ?? BUBBLE_HALF_WIDTH) - BUBBLE_HALF_WIDTH}
            lastHighlightColor={last}
            inlineActive={{ code: e.isActive('code'), math: e.isActive('inlineMath') }}
            activeHighlightColor={e.getAttributes('mildlinerHighlight').color ?? null}
            onFormat={readOnly ? () => annotate('bold') : format}
            onHighlight={readOnly ? annotate : highlight}
            onBadge={() => {
              if (touch && !readOnly && gloss !== undefined) showBadge.current?.(gloss)
              else setModal({ selection: e.state.selection })
            }}
            onPickImage={image}
            onUndo={() => e.commands.undo()}
            onInsert={() => open()}
            focusEditor={() => e.view.focus()}
            dismiss={() => setBubble(undefined)}
          />
        )}
        {plus && !mobile && !menu && (
          <button
            title="插入块"
            aria-label="插入块"
            className="btn btn-tool ink-line-plus"
            style={{ left: plus.left, top: plus.top }}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => {
              e.commands.setTextSelection(plus.from)
              e.view.focus()
              requestAnimationFrame(() => {
                if (!e.isDestroyed) open()
              })
            }}
          >
            +
          </button>
        )}
        {menu && (
          <div
            role="listbox"
            aria-label="插入块"
            ref={list}
            className="ink-blocks"
            onMouseDown={(ev) => ev.preventDefault()}
            style={{
              left: Math.max(8, Math.min(innerWidth - 258, menu.left)),
              top: Math.max(8, Math.min(bottom - 288, menu.top)),
              maxHeight: Math.min(288, bottom - 12),
            }}
          >
            {choices.map(([action, name, keys], i) => (
              <button
                className="btn btn-tool"
                key={action}
                role="option"
                aria-selected={selected === i}
                onClick={() => choose(action)}
              >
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
                      imageRow: '◫',
                      image: '▧',
                      table: '⊞',
                      rule: '—',
                      note: '♡',
                      answer: '?',
                    }[action]
                  }
                </span>
                {name}
                <small>/{action.startsWith('h') ? action : keys.split(' ')[1]}</small>
              </button>
            ))}
            {!choices.length && <p className="p-2">没有匹配的命令</p>}
          </div>
        )}
      </>
    </>
  )
}
