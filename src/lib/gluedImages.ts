import { ImageViewportManager, OffscreenImages } from './imageViewportManager'
import { resolveNoteImageBlob } from './images'
import { getLocalImage } from './db'
import { dimensionsOf } from './imageDimensions'
import type { SupabaseClient } from '@supabase/supabase-js'

export function volumeImages(mobile: boolean) {
  const pool = new ImageViewportManager(0)
  const cache = new OffscreenImages(mobile ? 9 : 48, (mobile ? 48 : 160) * 1024 * 1024)
  return (article: HTMLElement, client: SupabaseClient | null, online: boolean) => {
    const cleanups: (() => void)[] = []
    for (const img of article.querySelectorAll<HTMLImageElement>('img[data-private-image]')) {
      let key: string
      try {
        key = decodeURIComponent(img.dataset.privateImage!)
      } catch {
        continue
      }
      if (!/^(local|sb)-img:\/\//.test(key)) continue
      const ref = {
        kind: key.startsWith('local-') ? ('local' as const) : ('sb' as const),
        value: key.slice(key.indexOf('//') + 2),
      }
      let lease: ReturnType<typeof pool.acquire> | undefined,
        alive = true,
        near = false,
        loading = false,
        bytes = 0
      function release() {
        lease?.release()
        lease = undefined
        img.removeAttribute('src')
      }
      function size({
        width,
        height,
        naturalWidth = width,
        naturalHeight = height,
      }: ReturnType<typeof dimensionsOf>) {
        if (naturalWidth && naturalHeight) {
          img.style.aspectRatio = naturalWidth + '/' + naturalHeight
          img.style.width = 'min(100%, ' + naturalWidth + 'px)'
          bytes = naturalWidth * naturalHeight * 4
        }
      }
      async function load() {
        if (lease || loading) return
        loading = true
        const data = await resolveNoteImageBlob(ref, client, online).catch(() => null)
        loading = false
        if (!alive || !near || !data) return
        size(dimensionsOf(data))
        lease = pool.acquire(key, data.blob)
        img.src = lease.url
      }
      const observer =
        typeof IntersectionObserver === 'undefined'
          ? null
          : new IntersectionObserver(
              ([e]) => {
                near = e.isIntersecting
                if (near) {
                  cache.forget(release)
                  void load()
                } else if (lease) cache.retain(release, bytes)
              },
              { root: article.closest('.glued-scroll'), rootMargin: '100px 0px' },
            )
      async function init() {
        if (ref.kind === 'local') {
          const record = await getLocalImage(ref.value).catch(() => null)
          if (record && alive) size(dimensionsOf(record))
        }
        if (!alive) return
        if (observer) observer.observe(img)
        else {
          near = true
          void load()
        }
      }
      void init()
      cleanups.push(() => {
        alive = false
        observer?.disconnect()
        cache.forget(release)
        release()
      })
    }
    return () => cleanups.forEach((fn) => fn())
  }
}
