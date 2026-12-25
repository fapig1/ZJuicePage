import { useEffect, useMemo, useRef } from 'react'

type Span = { from: number; to: number }
type Snapshot = Span & { doc: object }

// Browser selectionchange can precede click. Both engines expose immutable documents,
// so a saved range is valid only while that exact document is still installed.
export function useToolbarSelection(
  read: () => Snapshot | undefined,
  select: (from: number, to: number) => void,
  hide: () => void,
) {
  const callbacks = useRef({ read, select, hide })
  callbacks.current = { read, select, hide }
  const guard = useMemo(() => {
    let saved: Snapshot | undefined
    let held = false
    function reset() {
      held = false
      saved = undefined
    }
    return {
      reset,
      held: () => held,
      remember(doc: object, { from, to }: Span, changed: boolean) {
        if (changed) reset()
        if (!held && from !== to) saved = { doc, from, to }
      },
      freeze() {
        const current = callbacks.current.read()
        if (!held && current && current.from !== current.to) saved = current
        held = true
      },
      restore() {
        const current = callbacks.current.read()
        if (saved && current?.doc === saved.doc && current.from === current.to)
          callbacks.current.select(saved.from, saved.to)
        held = false
      },
    }
  }, [])
  useEffect(() => {
    function outside(event: Event) {
      const target = event.target
      if (!(target instanceof Element) || target.closest('.ink-tools')) return
      if (target.closest('.cm-content,.tiptap')) {
        if (event.type !== 'focusin') guard.reset()
      } else if (guard.held()) {
        guard.reset()
        callbacks.current.hide()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('touchstart', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('touchstart', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [guard])
  return guard
}
