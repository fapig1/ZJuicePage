import type { SupabaseClient } from '@supabase/supabase-js'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { resolvePreviewImages } from '../lib/images'
import { renderMarkdown, toggleCheckboxAtIndex } from '../lib/markdown'
import { TagBar } from './TagBar'

interface MarkdownPreviewProps {
  noteId?: string
  title: string
  content: string
  tags: string[]
  allTags?: string[]
  readOnly?: boolean
  supabase: SupabaseClient | null
  isOnline: boolean
  scrollRatio?: number
  onContentChange?: (nextContent: string) => void
  onAddTag?: (tag: string) => void
  onRemoveTag?: (tag: string) => void
  registerJumpToHeading?: (handler: (headingIndex: number) => void) => void
}

export function MarkdownPreview({
  noteId,
  title,
  content,
  tags,
  allTags,
  readOnly = false,
  supabase,
  isOnline,
  scrollRatio,
  onContentChange,
  onAddTag,
  onRemoveTag,
  registerJumpToHeading,
}: MarkdownPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const articleRef = useRef<HTMLElement>(null)
  const deferredContent = useDeferredValue(content)
  const [debouncedContent, setDebouncedContent] = useState(deferredContent)
  const [resolvedContent, setResolvedContent] = useState(deferredContent)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedContent(deferredContent)
    }, 100)
    return () => window.clearTimeout(timer)
  }, [deferredContent])

  useEffect(() => {
    let active = true
    let createdUrls: string[] = []

    void resolvePreviewImages(debouncedContent, supabase, isOnline).then(
      ({ resolvedMarkdown, objectUrls }) => {
        if (!active) {
          for (const url of objectUrls) URL.revokeObjectURL(url)
          return
        }
        createdUrls = objectUrls
        setResolvedContent(resolvedMarkdown)
      },
    )

    return () => {
      active = false
      for (const url of createdUrls) {
        URL.revokeObjectURL(url)
      }
    }
  }, [debouncedContent, supabase, isOnline])

  // Scroll sync target
  useEffect(() => {
    if (scrollRatio === undefined || !containerRef.current) return
    const el = containerRef.current
    const maxScroll = el.scrollHeight - el.clientHeight
    if (maxScroll > 0) {
      el.scrollTop = Math.round(maxScroll * scrollRatio)
    }
  }, [scrollRatio])

  const renderedHtml = useMemo(() => {
    return renderMarkdown(resolvedContent, {
      interactiveCheckboxes: !readOnly && Boolean(onContentChange),
    })
  }, [resolvedContent, readOnly, onContentChange])

  // Attach hover copy buttons onto <pre> code blocks cleanly
  useEffect(() => {
    const article = articleRef.current
    if (!article) return

    const pres = Array.from(article.querySelectorAll('pre'))
    for (const pre of pres) {
      if (pre.parentElement?.classList.contains('ink-pre-wrapper')) continue
      const wrapper = document.createElement('div')
      wrapper.className = 'ink-pre-wrapper'
      pre.parentNode?.insertBefore(wrapper, pre)
      wrapper.appendChild(pre)

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'ink-copy-code-btn'
      btn.textContent = '复制'
      btn.addEventListener('click', () => {
        const codeText = pre.querySelector('code')?.textContent ?? pre.textContent ?? ''
        void navigator.clipboard.writeText(codeText).then(() => {
          btn.textContent = '已复制'
          window.setTimeout(() => {
            btn.textContent = '复制'
          }, 1500)
        })
      })
      wrapper.appendChild(btn)
    }
  }, [renderedHtml])

  // Outline jump-to-heading support
  useEffect(() => {
    if (!registerJumpToHeading) return
    registerJumpToHeading((headingIndex: number) => {
      const article = articleRef.current
      if (!article) return
      const headings = article.querySelectorAll('h1, h2, h3')
      const target = headings[headingIndex] as HTMLElement | undefined
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    })
  }, [registerJumpToHeading])

  const handleArticleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (readOnly || !onContentChange) return
    const target = e.target as HTMLElement
    if (target.tagName !== 'INPUT') return
    const inputEl = target as HTMLInputElement
    if (inputEl.type !== 'checkbox') return
    const idxAttr = inputEl.getAttribute('data-checkbox-index')
    if (idxAttr === null) return

    const idx = Number(idxAttr)
    if (Number.isNaN(idx)) return
    const next = toggleCheckboxAtIndex(content, idx)
    if (next !== content) {
      onContentChange(next)
    }
  }

  return (
    <div
      ref={containerRef}
      className="h-full overflow-y-auto px-4 sm:px-10 py-4 sm:py-6 bg-[var(--bg-app)]"
    >
      <div className="max-w-[var(--editor-content-max-width,760px)] mx-auto pb-16">
        <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight mb-2 font-writing">
          {title.trim() || '无标题笔记'}
        </h1>

        <TagBar
          key={noteId}
          tags={tags}
          allTags={allTags}
          readOnly={readOnly}
          onAddTag={onAddTag}
          onRemoveTag={onRemoveTag}
        />

        <article
          ref={articleRef}
          onClick={handleArticleClick}
          className="markdown-prose"
          dangerouslySetInnerHTML={{
            __html:
              renderedHtml ||
              '<p style="color:var(--text-muted)">暂无正文内容…</p>',
          }}
        />
      </div>
    </div>
  )
}
