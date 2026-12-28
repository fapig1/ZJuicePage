export const BUBBLE_WIDTH = 258
export const BUBBLE_HALF_WIDTH = BUBBLE_WIDTH / 2
export const BUBBLE_HEIGHT = 36
export const BUBBLE_GAP_DESKTOP = 10
export const BUBBLE_GAP_TOUCH_BELOW = 28
export const BUBBLE_GAP_TOUCH_ABOVE = 56
export const BUBBLE_VIEWPORT_MARGIN = 8
export const SUBMENU_GAP = 6

export interface ViewportBounds {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface RectLike {
  left: number
  right: number
  top: number
  bottom: number
}

export interface SelectionBubblePos {
  top: number
  left: number
  placement: 'above' | 'below'
}

export function getViewportBounds(): ViewportBounds {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null
  const width =
    (vv && vv.width > 0 ? vv.width : 0) ||
    (typeof window !== 'undefined' ? window.innerWidth : 0) ||
    1024
  const height =
    (vv && vv.height > 0 ? vv.height : 0) ||
    (typeof window !== 'undefined' ? window.innerHeight : 0) ||
    768
  const left = vv?.offsetLeft ?? 0
  const top = vv?.offsetTop ?? 0
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  }
}

export function isTouchOrPenInput(lastPointerType?: string | null): boolean {
  if (lastPointerType === 'touch' || lastPointerType === 'pen') return true
  if (lastPointerType === 'mouse') return false
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(any-pointer: coarse)').matches
  ) {
    return true
  }
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) {
    return true
  }
  return false
}

export function calculateSelectionBubblePos(params: {
  startCoords: RectLike
  endCoords: RectLike
  editorRect: Pick<RectLike, 'left' | 'right'>
  viewport: ViewportBounds
  touch: boolean
}): SelectionBubblePos {
  const { startCoords, endCoords, editorRect, viewport, touch } = params
  const isMultiLine = Math.abs(endCoords.top - startCoords.top) > 4
  const editorWidth = Math.max(0, editorRect.right - editorRect.left)
  const rawCenterX = isMultiLine
    ? editorRect.left + editorWidth / 2
    : (Math.min(startCoords.left, endCoords.left) +
        Math.max(startCoords.right, endCoords.right)) /
      2

  const effectiveHalf = Math.min(
    BUBBLE_HALF_WIDTH,
    Math.max(0, viewport.width / 2 - BUBBLE_VIEWPORT_MARGIN),
  )
  const minLeft = viewport.left + effectiveHalf + BUBBLE_VIEWPORT_MARGIN
  const maxLeft = Math.max(
    minLeft,
    viewport.right - effectiveHalf - BUBBLE_VIEWPORT_MARGIN,
  )
  const left = Math.min(Math.max(minLeft, rawCenterX), maxLeft)

  const minTop = viewport.top + BUBBLE_VIEWPORT_MARGIN
  const maxTop = Math.max(
    minTop,
    viewport.bottom - BUBBLE_HEIGHT - BUBBLE_VIEWPORT_MARGIN,
  )

  const topEdge = Math.max(minTop, Math.min(startCoords.top, endCoords.top))
  const bottomEdge = Math.max(topEdge, startCoords.bottom, endCoords.bottom)

  const belowGap = touch ? BUBBLE_GAP_TOUCH_BELOW : BUBBLE_GAP_DESKTOP
  const aboveGap = touch ? BUBBLE_GAP_TOUCH_ABOVE : BUBBLE_GAP_DESKTOP

  // Prefer placing below the selected word so it never collides with
  // OS native Copy/Paste callout bars displayed above the selection.
  const belowTop = bottomEdge + belowGap
  if (belowTop + BUBBLE_HEIGHT <= viewport.bottom - BUBBLE_VIEWPORT_MARGIN) {
    return { top: Math.max(minTop, belowTop), left, placement: 'below' }
  }

  // Fallback to placing above when the viewport bottom cannot fit the bubble.
  const aboveTop = topEdge - aboveGap - BUBBLE_HEIGHT
  if (aboveTop >= minTop) {
    return { top: Math.min(maxTop, aboveTop), left, placement: 'above' }
  }

  // Extreme constrained viewport (e.g., short landscape screen + soft keyboard).
  const spaceBelow = viewport.bottom - BUBBLE_VIEWPORT_MARGIN - bottomEdge
  const spaceAbove = topEdge - minTop
  if (spaceAbove > spaceBelow) {
    return {
      top: Math.max(minTop, Math.min(maxTop, aboveTop)),
      left,
      placement: 'above',
    }
  }
  return {
    top: Math.max(minTop, Math.min(maxTop, belowTop)),
    left,
    placement: 'below',
  }
}

export function calculateSubmenuPlacement(params: {
  bubbleTop: number
  bubblePlacement: 'above' | 'below'
  menuHeight: number
  viewport: ViewportBounds
}): { openAbove: boolean; maxHeight: number } {
  const { bubbleTop, bubblePlacement, menuHeight, viewport } = params
  const availableBelow =
    viewport.bottom -
    (bubbleTop + BUBBLE_HEIGHT + SUBMENU_GAP + BUBBLE_VIEWPORT_MARGIN)
  const availableAbove =
    bubbleTop - viewport.top - SUBMENU_GAP - BUBBLE_VIEWPORT_MARGIN
  // Prefer the bubble's side when the entire menu fits. If neither side
  // fits, maximize the scrollable area.
  const openAbove =
    bubblePlacement === 'below'
      ? availableBelow < menuHeight && availableAbove > availableBelow
      : availableAbove >= menuHeight || availableAbove >= availableBelow

  return {
    openAbove,
    maxHeight: Math.max(0, openAbove ? availableAbove : availableBelow),
  }
}

export function calculateBadgePopoverPos(params: {
  rect: RectLike
  mode: 'gloss' | 'note' | 'answer'
  outlineLeft?: number
  cardHeight?: number
  viewport: ViewportBounds
  touch: boolean
}): {
  left: number
  above: boolean
  top?: number
  bottom?: number
  paddingTop?: number
  paddingBottom?: number
} {
  const { rect, mode, viewport, touch } = params
  const width = mode === 'gloss' ? 276 : 288
  const estHeight = mode === 'gloss' ? 160 : 308
  const gapBelow = touch && mode === 'gloss' ? 12 : 7
  const gapAbove = touch && mode === 'gloss' ? 12 : 5

  const availableBelow = viewport.bottom - rect.bottom - gapBelow
  const availableAbove = rect.top - viewport.top - gapAbove
  const height = params.outlineLeft == null ? estHeight : params.cardHeight ?? estHeight
  const above = availableBelow < height && availableAbove > availableBelow

  const rightBound = params.outlineLeft == null
    ? viewport.right - 12
    : Math.min(viewport.right, params.outlineLeft - 12)
  const left = Math.max(
    viewport.left + 8,
    Math.min(rect.left, rightBound - width),
  )

  if (above) {
    return {
      left,
      above: true,
      bottom: Math.max(8, window.innerHeight - rect.top),
      paddingBottom: gapAbove,
    }
  }
  return {
    left,
    above: false,
    top: rect.bottom,
    paddingTop: gapBelow,
  }
}

export function trackViewport(root: HTMLElement) {
  const vv = window.visualViewport
  const update = () => {
    const { height, top } = getViewportBounds()
    root.style.setProperty('--app-height', height + 'px')
    root.style.setProperty('--view-top', top + 'px')
    root.toggleAttribute('data-short-view', height <= 460)
  }
  update()
  window.addEventListener('resize', update)
  vv?.addEventListener('resize', update)
  vv?.addEventListener('scroll', update)
  return () => {
    window.removeEventListener('resize', update)
    vv?.removeEventListener('resize', update)
    vv?.removeEventListener('scroll', update)
  }
}
