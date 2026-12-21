import type { HeadingItem } from '../types/note'

export interface OutlineRow {
  heading: HeadingItem
  originalIndex: number
  foldKey: string
  canFold: boolean
  descendantCount: number
  isCollapsed: boolean
}

interface OutlineMeta {
  foldKeys: string[]
  descendantCounts: number[]
}

function buildOutlineMeta(headings: HeadingItem[]): OutlineMeta {
  const occurrences = new Map<string, number>()
  const foldKeys: string[] = new Array(headings.length)
  const descendantCounts: number[] = new Array(headings.length).fill(0)
  const stack: number[] = []

  for (let i = 0; i < headings.length; i += 1) {
    const heading = headings[i]
    const baseKey = `${heading.level}:${heading.text}`
    const occurrence = occurrences.get(baseKey) ?? 0
    occurrences.set(baseKey, occurrence + 1)
    foldKeys[i] = `${baseKey}#${occurrence}`

    while (stack.length > 0 && heading.level <= headings[stack[stack.length - 1]].level) {
      const parentIndex = stack.pop()!
      descendantCounts[parentIndex] = i - parentIndex - 1
    }
    stack.push(i)
  }

  while (stack.length > 0) {
    const parentIndex = stack.pop()!
    descendantCounts[parentIndex] = headings.length - parentIndex - 1
  }

  return { foldKeys, descendantCounts }
}

export function getFoldableOutlineKeys(headings: HeadingItem[]): string[] {
  const { foldKeys, descendantCounts } = buildOutlineMeta(headings)
  const foldable: string[] = []
  for (let i = 0; i < headings.length; i += 1) {
    if (headings[i].level <= 2 && descendantCounts[i] > 0) {
      foldable.push(foldKeys[i])
    }
  }
  return foldable
}

export function getVisibleOutlineRows(
  headings: HeadingItem[],
  collapsedKeys: ReadonlySet<string>,
): OutlineRow[] {
  const { foldKeys, descendantCounts } = buildOutlineMeta(headings)
  const visible: OutlineRow[] = []
  let hiddenUntilLevel: number | null = null

  for (let i = 0; i < headings.length; i += 1) {
    const heading = headings[i]
    if (hiddenUntilLevel !== null) {
      if (heading.level <= hiddenUntilLevel) {
        hiddenUntilLevel = null
      } else {
        continue
      }
    }

    const foldKey = foldKeys[i]
    const descendantCount = descendantCounts[i]
    const canFold = heading.level <= 2 && descendantCount > 0
    const isCollapsed = canFold && collapsedKeys.has(foldKey)

    visible.push({
      heading,
      originalIndex: i,
      foldKey,
      canFold,
      descendantCount,
      isCollapsed,
    })

    if (isCollapsed) {
      hiddenUntilLevel = heading.level
    }
  }

  return visible
}
