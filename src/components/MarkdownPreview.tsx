import { badgeButton, collectBadges, flashBadge } from '../lib/badges'
import { BadgeLayer, type BadgeNavigation } from './BadgeLayer'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { replaceMarkdownImageRef, resolveImageUrlMap } from '../lib/images'
import {
  extractMarkdownImageRefs,
  renderMarkdown,
  toggleCheckboxAtIndex,
} from '../lib/markdown'
import { TagBar } from './TagBar'

interface MarkdownPreviewProps extends BadgeNavigation {
  noteId?: string
  title: string
  content: string
  tags: string[]
  allTags?: string[]
  readOnly?: boolean
  supabase: SupabaseClient | null
  userId?: string | null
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
  userId = null,
  isOnline,
  scrollRatio,
  onContentChange,
  onAddTag,
  onRemoveTag,
  answers, registerBadgeJump, registerJumpToHeading,
}: MarkdownPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const articleRef = useRef<HTMLElement>(null)
  const deferredContent = useDeferredValue(content)
  const [debouncedContent, setDebouncedContent] = useState(deferredContent)
  const debouncedContentRef = useRef(debouncedContent)
  debouncedContentRef.current = debouncedContent
  const [resolvedImages, setResolvedImages] = useState<{
    urlMap: Map<string, string>
    objectUrls: string[]
  }>(() => ({ urlMap: new Map(), objectUrls: [] }))

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedContent(deferredContent)
    }, 100)
    return () => window.clearTimeout(timer)
  }, [deferredContent])

  const imageRefsKey = useMemo(() => {
    const { localIds, sbPaths } = extractMarkdownImageRefs(debouncedContent)
    return `${localIds.join('\u0000')}\u0001${sbPaths.join('\u0000')}`
  }, [debouncedContent])

  useEffect(() => {
    let active = true

    void resolveImageUrlMap(debouncedContentRef.current, supabase, isOnline).then(
      (result) => {
        if (!active) {
          for (const url of result.objectUrls) URL.revokeObjectURL(url)
          return
        }
        setResolvedImages(result)
      },
    )

    return () => {
      active = false
    }
  }, [imageRefsKey, supabase, userId, isOnline])

  useEffect(() => {
    const urls = resolvedImages.objectUrls
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url)
      }
    }
  }, [resolvedImages])

  const resolvedContent = useMemo(() => {
    if (resolvedImages.urlMap.size === 0) {
      return debouncedContent
    }
    let next = debouncedContent
    for (const [refUrl, objUrl] of resolvedImages.urlMap.entries()) {
      next = replaceMarkdownImageRef(next, refUrl, objUrl)
    }
    return next
  }, [debouncedContent, resolvedImages])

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

  const matches = useMemo(() => collectBadges(debouncedContent), [debouncedContent])
  const articleHtml = useMemo(() => ({ __html: renderedHtml || '<p>暂无正文内容…</p>' }), [renderedHtml])
  useEffect(() => {
    const article = articleRef.current
    if (!article) return
    const buttons: HTMLElement[] = []
    const remaining = [...matches]
    for (const mark of article.querySelectorAll<HTMLElement>('mark.ink-badge-target')) {
      const index = remaining.findIndex(m => m.badge.id === mark.dataset.id &&
        m.badge.shape === mark.dataset.shape && m.badge.mode === mark.dataset.mode)
      if (index < 0) continue
      const [m] = remaining.splice(index, 1)
      if (m.badge.mode === 'gloss' && m.innerTo > m.innerFrom) {
        mark.dataset.badgeFrom = String(m.from)
        mark.dataset.badgeMode = 'gloss'
        mark.dataset.badgeId = m.badge.id ?? String(m.from)
        mark.setAttribute('role', 'button')
        mark.tabIndex = 0
        buttons.push(mark)
        continue
      }
      const button = badgeButton(m.badge, m.explicitColor ? m.color : undefined, m.from)
      mark.after(button)
      buttons.push(button)
    }
    registerBadgeJump?.(m => {
      const button = buttons.find(b => b.dataset.badgeFrom === String(m.from))
      button?.scrollIntoView({ block: 'center' })
      flashBadge(button)
    })
    return () => buttons.forEach(b => { if (b.tagName === 'BUTTON') b.remove() })
  }, [matches, articleHtml, registerBadgeJump])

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
          dangerouslySetInnerHTML={articleHtml}
        />
        <BadgeLayer host={articleRef} matches={matches} noteId={noteId} answers={answers} />
      </div>
    </div>
  )
}
