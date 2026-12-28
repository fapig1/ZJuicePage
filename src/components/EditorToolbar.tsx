import {
  Link2,
  IndentIncrease,
  IndentDecrease,
  Strikethrough,
  Pilcrow,
  Heading1,
  Heading2,
  Heading3,
  Bold,
  Code,
  Eraser,
  Highlighter,
  ImagePlus,
  Italic,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Sigma,
  Undo2,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { HIGHLIGHT_PALETTE, type HighlightColor } from '../lib/highlight'
import { calculateSubmenuPlacement, getViewportBounds } from '../lib/overlayPosition'
import './editorMenus.css'

export type FormatAction =
  | 'h1'
  | 'h2'
  | 'bold'
  | 'italic'
  | 'quote'
  | 'code'
  | 'codeblock'
  | 'math'
  | 'mathblock'
  | 'task'
  | 'link'
  | 'h3'
  | 'paragraph'
  | 'strike'
  | 'clear'
  | 'bullet'
  | 'ordered'
  | 'table'
  | 'rule'

interface Props {
  listAction?: (direction: 'indent' | 'outdent') => (() => void) | undefined
  inlineActive?: { code: boolean; math: boolean }
  tablet?: boolean
  reading?: boolean
  hasGloss?: boolean
  selectionGuard?: { freeze(): void; restore(): void }
  activeHighlightColor: HighlightColor | null
  lastHighlightColor: HighlightColor
  onFormat: (action: FormatAction) => void
  onBadge?: () => void
  onHighlight: (color: HighlightColor | 'clear') => void
  onPickImage: (file: File) => void
  onInsert?: () => void
  onUndo?: () => void
  dismiss?: () => void
  mobile?: boolean
  focusEditor?: () => void
  onInteractStart?: () => void
  onInteractEnd?: () => void
  onMenuOpenChange?: (open: boolean) => void
  top?: number
  left?: number
  placement?: 'above' | 'below'
}

const more = [
  ['code', '行内代码'],
  ['math', '行内公式'],
  ['link', '超链接'],
  ['strike', '删除线'],
  ['paragraph', '转为段落'],
  ['h1', '一级标题'],
  ['h2', '二级标题'],
  ['h3', '三级标题'],
] as const

export function EditorToolbar({
  activeHighlightColor,
  lastHighlightColor,
  onFormat,
  listAction,
  onHighlight,
  onBadge,
  onPickImage,
  onInsert,
  onUndo,
  dismiss,
  focusEditor,
  inlineActive,
  tablet,
  reading,
  hasGloss,
  selectionGuard,
  onInteractStart,
  onInteractEnd,
  onMenuOpenChange,
  mobile,
  top = 0,
  left = 0,
  placement = 'below',
}: Props) {
  const [menu, setMenu] = useState<'colors' | 'more'>()
  const onMenuOpenChangeRef = useRef(onMenuOpenChange)
  onMenuOpenChangeRef.current = onMenuOpenChange
  const updateMenu = useCallback((next: 'colors' | 'more' | undefined) => {
    setMenu(next)
    onMenuOpenChangeRef.current?.(Boolean(next))
  }, [])
  useEffect(() => () => onMenuOpenChangeRef.current?.(false), [])
  const root = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [bottom, setBottom] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!mobile || !vv) return
    const update = () => setBottom(Math.max(0, innerHeight - vv.height - vv.offsetTop))
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [mobile])
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) {
        updateMenu(undefined)
        if (!mobile) dismiss?.()
      }
    }
    function key(e: KeyboardEvent) {
      if (e.isComposing || (e.target instanceof Element && e.target.closest('dialog[open]'))) return
      const panel = root.current
      if (e.altKey && e.key === 'F10') {
        e.preventDefault()
        panel?.querySelector('button')?.focus({ preventScroll: true })
        return
      }
      if (
        panel?.contains(document.activeElement) &&
        ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)
      ) {
        e.preventDefault()
        const buttons = Array.from(
          panel.querySelectorAll<HTMLButtonElement>(
            menu ? '.ink-sub button:enabled' : '[role=toolbar] button',
          ),
        )
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const delta = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1
        buttons[(current + delta + buttons.length) % buttons.length]?.focus({ preventScroll: true })
        return
      }
      if (e.key !== 'Escape' || (mobile && !menu)) return
      e.preventDefault()
      e.stopPropagation()
      if (panel?.contains(document.activeElement)) focusEditor?.()
      if (menu) updateMenu(undefined)
      else dismiss?.()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key, true)
    }
  }, [menu, mobile, dismiss, focusEditor, updateMenu])
  const tint = HIGHLIGHT_PALETTE.find((p) => p.id === (activeHighlightColor ?? lastHighlightColor))
  const viewport = getViewportBounds()
  // 30px rows, 12px padding, 4px paragraph margin and 9px around list controls.
  const moreHeight = more.length * 30 + 16 + (listAction ? 69 : 0) + (mobile ? 30 : 0)
  const subPlacement = calculateSubmenuPlacement({
    bubbleTop: top,
    bubblePlacement: placement,
    menuHeight: menu === 'colors' ? 48 : moreHeight,
    viewport,
  })
  return (
    <div
      ref={root}
      className={'ink-tools' + (reading ? ' ink-study' : tablet ? ' ink-tablet' : '')}
      style={
        mobile
          ? { left: 0, right: 0, bottom: tablet && !reading ? Math.max(bottom, 28) : bottom }
          : { left, top }
      }
      onPointerDownCapture={() => {
        selectionGuard?.freeze()
        onInteractStart?.()
      }}
      onTouchStartCapture={() => {
        selectionGuard?.freeze()
        onInteractStart?.()
      }}
      onFocusCapture={() => selectionGuard?.freeze()}
      onClickCapture={() => selectionGuard?.restore()}
      onPointerUpCapture={() => onInteractEnd?.()}
      onPointerCancelCapture={() => onInteractEnd?.()}
      onTouchEndCapture={() => onInteractEnd?.()}
      onTouchCancelCapture={() => onInteractEnd?.()}
      onPointerDown={(e) => {
        if ((e.target as Element | null)?.closest?.('button')) {
          e.preventDefault()
        }
      }}
      onMouseDown={(e) => e.preventDefault()}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null
        if (next && !e.currentTarget.contains(next)) {
          updateMenu(undefined)
          dismiss?.()
        }
      }}
    >
      <div
        role="toolbar"
        aria-label={reading ? '精读批注' : mobile ? '移动编辑' : '选区格式'}
        className={mobile ? 'ink-dock' : 'ink-bubble'}
      >
        {(reading || tablet) && (
          <>
            {HIGHLIGHT_PALETTE.map((p) => (
              <button className="btn btn-tool"
                key={p.id}
                aria-label={'高亮 ' + p.label}
                aria-pressed={activeHighlightColor === p.id}
                onClick={() => onHighlight(p.id)}
              >
                <span className="ink-dot" style={{ background: p.swatch }} />
              </button>
            ))}
            <button className="btn btn-tool" aria-label="清除高亮" onClick={() => onHighlight('clear')}>
              <Eraser />
            </button>
            <span className="ink-divider" />
          </>
        )}
        <button className="btn btn-tool" aria-label="加粗" title="加粗" onClick={() => onFormat('bold')}>
          <Bold />
        </button>
        {!reading && (
          <button className="btn btn-tool" aria-label="斜体" title="斜体" onClick={() => onFormat('italic')}>
            <Italic />
          </button>
        )}
        {!reading && !tablet && (
          <button className="btn btn-tool"
            aria-label="高亮颜色"
            title="荧光笔"
            aria-expanded={menu === 'colors'}
            onClick={() => updateMenu(menu === 'colors' ? undefined : 'colors')}
          >
            <Highlighter />
            <small>▾</small>
            <i style={{ background: tint?.swatch }} />
          </button>
        )}{' '}
        <button className="btn btn-tool"
          data-gloss-active={hasGloss || undefined}
          aria-label="词解/标记"
          title="词解/标记"
          onClick={onBadge}
        >
          <MessageSquarePlus />
        </button>
        {!reading && (
          <>
            {mobile && (
              <>
                {!tablet && (
                  <button className="btn btn-tool" aria-label="插图" onClick={() => file.current?.click()}>
                    <ImagePlus />
                  </button>
                )}
                <button className="btn btn-tool"
                  aria-label="插入块"
                  onClick={() => {
                    updateMenu(undefined)
                    onInsert?.()
                  }}
                >
                  <Plus />
                </button>
              </>
            )}
            <button className="btn btn-tool"
              aria-label="清除格式"
              title="清除格式"
              onClick={() => {
                updateMenu(undefined)
                onFormat('clear')
              }}
            >
              <Eraser />
            </button>
            <button className="btn btn-tool"
              aria-label="更多格式"
              title="更多格式"
              aria-expanded={menu === 'more'}
              onClick={() => updateMenu(menu === 'more' ? undefined : 'more')}
            >
              <MoreHorizontal />
            </button>
          </>
        )}
      </div>
      <input
        hidden
        type="file"
        accept="image/*"
        ref={file}
        onChange={(e) => {
          const image = e.target.files?.[0]
          if (image) onPickImage(image)
          e.target.value = ''
        }}
      />
      {!reading && menu && (
        <div
          className={'ink-sub ink-' + menu}
          style={
            mobile
              ? {
                  bottom: 'calc(100% + 6px)',
                  left: 8,
                  maxHeight: Math.max(0, viewport.height - (tablet ? 58 + Math.max(0, 28 - bottom) : 54)),
                }
              : subPlacement.openAbove
                ? { bottom: 42, maxHeight: subPlacement.maxHeight }
                : { top: 42, maxHeight: subPlacement.maxHeight }
          }
          role="dialog"
          aria-label={menu === 'colors' ? '选择高亮颜色' : '更多格式'}
          onClick={() => updateMenu(undefined)}
        >
          {menu === 'colors' ? (
            <>
              {HIGHLIGHT_PALETTE.map((p) => (
                <button className="btn btn-tool"
                  key={p.id}
                  aria-label={'高亮 ' + p.label}
                  title={p.label + ' · ' + p.hint}
                  aria-pressed={p.id === activeHighlightColor}
                  onClick={() => onHighlight(p.id)}
                >
                  <span style={{ background: p.swatch }} />
                </button>
              ))}
              <button className="btn btn-tool" aria-label="清除高亮" title="清除高亮" onClick={() => onHighlight('clear')}>
                <Eraser />
              </button>
            </>
          ) : (
            <>
              {mobile && (
                <button className="btn btn-tool" onClick={onUndo}>
                  <Undo2 />
                  撤销
                </button>
              )}
              {listAction && (
                <div role="group" aria-label="列表缩进" className="ink-list-indent">
                  {(
                    [
                      ['indent', '增加缩进（子级）', 'Tab', IndentIncrease],
                      ['outdent', '减少缩进（上级）', 'Shift+Tab', IndentDecrease],
                    ] as const
                  ).map(([direction, label, key, Icon]) => {
                    const run = listAction(direction)
                    return (
                      <button className="btn btn-tool"
                        key={direction}
                        data-action={direction}
                        disabled={!run}
                        onClick={run}
                        aria-label={label}
                        title={label + ' · ' + key}
                      >
                        <Icon />
                        {label}
                        {!mobile && <kbd>{key}</kbd>}
                      </button>
                    )
                  })}
                </div>
              )}
              {more.map(([action, label]) => (
                <button className="btn btn-tool"
                  data-action={action}
                  key={action}
                  aria-pressed={action === 'code' || action === 'math' ? inlineActive?.[action] : undefined}
                  onClick={() => onFormat(action)}
                >
                  {(() => {
                    const Icon = {
                      link: Link2,
                      strike: Strikethrough,
                      paragraph: Pilcrow,
                      h1: Heading1,
                      h2: Heading2,
                      h3: Heading3,
                      code: Code,
                      math: Sigma,
                    }[action]
                    return <Icon size={15} />
                  })()}
                  {label}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
