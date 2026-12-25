export const callouts = {
  NOTE: 'ⓘ  备注',
  TIP: '✧  提示',
  IMPORTANT: '◆  重要',
  WARNING: '△  注意',
  CAUTION: '⚠  警告',
}
export type Callout = keyof typeof callouts
export const calloutPrefix = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i
export function importTitle(name: string, content: string) {
  return (
    /^#\s+(.+?)\s*$/.exec(content.split(/\r?\n/, 1)[0])?.[1] ||
    name.replace(/\.(?:md|markdown)$/i, '')
  )
}
