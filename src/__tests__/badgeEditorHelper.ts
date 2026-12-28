import type { Editor } from '@tiptap/core'

export function badgeEditor(host: Element) {
  return (host.querySelector('.badge-editor .tiptap') as HTMLElement & { editor: Editor }).editor
}
