import type { Badge, HighlightColor } from '../lib/highlight'
import { HIGHLIGHT_PALETTE } from '../lib/highlight'

import { paths } from '../lib/badges'

export function BadgeIcon({ shape, color }: Pick<Badge, 'shape'> & { color?: HighlightColor }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      color={HIGHLIGHT_PALETTE.find((p) => p.id === color)?.swatch ?? 'currentColor'}
    >
      <path
        d={paths[shape]}
        fill={shape === 'question' ? 'none' : 'currentColor'}
        stroke="currentColor"
        strokeWidth={shape === 'question' ? 3 : 1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
