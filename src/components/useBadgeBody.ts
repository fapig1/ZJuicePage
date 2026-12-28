import { Editor, type JSONContent } from '@tiptap/core'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { Badge } from '../lib/highlight'
import { badgeExtensions, insertMath } from '../lib/tiptap/extensions'
import { fallbackReason, markdownToTiptap, tiptapToMarkdown } from '../lib/tiptap/markdownCodec'
import { sanitizeHTML, sanitizeText } from '../lib/tiptap/pasteSanitize'

// Keep unsupported historical syntax visible as literal text. An untouched
// draft is saved verbatim, even when the small schema cannot represent it.
function badgeContent(editor: Editor, text: string): JSONContent {
  const doc = markdownToTiptap(text.trim() ? text : '')
  if (!fallbackReason(doc)) {
    try {
      editor.schema.nodeFromJSON(doc).check()
      return doc
    } catch {
      // Images, tables, nested badges and other document-only structures.
    }
  }
  return { type: 'doc', content: text.split(/\r?\n/).map(line => ({
    type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [],
  })) }
}

function serializeBody(editor: Editor) {
  const { doc } = editor.state
  if (!doc.textBetween(0, doc.content.size, '', node =>
    node.type.name === 'hardBreak' ? '' : '\ufffc').trim()) return ''
  return tiptapToMarkdown(editor.getJSON())
}

export const formats: [string, string, string, (editor: Editor) => void][] = [
  ['bold', '加粗', 'B', e => e.commands.toggleBold()],
  ['italic', '斜体', 'I', e => e.commands.toggleItalic()],
  ['strike', '删除线', 'S', e => e.commands.toggleStrike()],
  ['code', '行内代码', '</>', e => e.commands.toggleCode()],
  ['inlineMath', '行内公式', 'Σ', e => {
    const { from, to, empty } = e.state.selection
    if (e.isActive('codeBlock')) return
    if (e.isActive('inlineMath')) {
      const tex = e.getAttributes('inlineMath').tex
      e.commands.insertContent({ type: 'text', text: '$' + tex + '$' })
    } else if (empty) {
      if (insertMath(e, 'x')) e.commands.setNodeSelection(from)
    } else if (e.state.selection.$from.sameParent(e.state.selection.$to)) {
      insertMath(e, e.state.doc.textBetween(from, to))
    }
  }],
  ['bulletList', '无序列表', '•', e => e.commands.toggleBulletList()],
  ['orderedList', '有序列表', '1.', e => e.commands.toggleOrderedList()],
  ['blockquote', '引用', '❝', e => e.commands.toggleBlockquote()],
]

export function useBadgeBody(initial: string, setDraft: Dispatch<SetStateAction<Badge>>) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<Editor | null>(null)
  const [active, setActive] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const e: Editor = new Editor({
      element: host.current!,
      extensions: badgeExtensions(),
      editorProps: {
        attributes: {
          class: 'markdown-prose badge-body',
          role: 'textbox', 'aria-label': '正文', 'aria-multiline': 'true',
        },
        // Let the native dialog handle Escape before ProseMirror consumes it.
        handleDOMEvents: { keydown: (_, event) => event.key === 'Escape' },
        transformPastedHTML: sanitizeHTML,
        transformPastedText: (text, _, view) =>
          sanitizeText(text, !!view.state.selection.$from.parent.type.spec.code),
        handlePaste(_, event) {
          const data = event.clipboardData
          if (!data || data.getData('text/html') || e.isActive('codeBlock') || e.isActive('code'))
            return false
          const plain = sanitizeText(data.getData('text/plain'))
          if (!plain.trim()) return false
          const nodes = badgeContent(e, plain).content!
          return e.commands.insertContent(nodes.length === 1 && nodes[0].type === 'paragraph'
            ? nodes[0].content ?? [] : nodes)
        },
      },
      onTransaction({ editor }) {
        setActive(formats.filter(([name]) => editor.isActive(name)).map(([name]) => name))
      },
      onUpdate({ editor }) {
        try {
          const body = serializeBody(editor)
          setDraft(prev => ({ ...prev, body }))
          setFailed(false)
        } catch {
          setFailed(true)
        }
      },
    })
    editor.current = e
    e.commands.setContent(badgeContent(e, initial), { emitUpdate: false })
    e.view.focus()
    return () => {
      editor.current = null
      e.destroy()
    }
  }, [])
  return { host, editor, active, failed }
}
