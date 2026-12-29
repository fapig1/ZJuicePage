import { useEffect, useState } from 'react'
import {
  cleanupLocalOrphanImages, clearCloudImageCache, inspectLocalStorageHealth, requestStoragePersistence,
} from '../lib/storageHealth'

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1024 ** 2 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1024 ** 2).toFixed(1) + ' MB'
}

export function StoragePanel() {
  const [health, setHealth] = useState<Awaited<ReturnType<typeof inspectLocalStorageHealth>>>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    inspectLocalStorageHealth().then(
      result => active && setHealth(result),
      () => active && setMessage('暂时无法读取本地存储'),
    )
    return () => { active = false }
  }, [])

  async function run(action: 'protect' | 'cache' | 'local') {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'protect') {
        const result = await requestStoragePersistence()
        if (result !== 'granted') setMessage('浏览器暂未开启保护')
      } else {
        const cache = action === 'cache'
        const result = await (cache ? clearCloudImageCache() : cleanupLocalOrphanImages())
        setMessage(cache ? '已释放 ' + size(result.clearedBytes) + ' 缓存，笔记与云端原图不受影响'
          : '已清理 ' + result.clearedCount + ' 张废弃图，释放 ' + size(result.clearedBytes))
      }
      setHealth(await inspectLocalStorageHealth())
    } catch {
      setMessage('操作未完成，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  if (!health) return <div role="status">{message || '正在统计本地存储…'}</div>
  const btn = 'btn btn-secondary btn-compact'
  return (
    <section className="storage-panel">
      <div>
        <h3>本地存储</h3>
        <strong>{size(health.totalTrackedBytes)}</strong>
        {health.persisted === 'granted' && <small>已受保护</small>}
        {health.persisted === 'default' &&
          <button className={btn} disabled={busy} onClick={() => run('protect')}>开启保护</button>}
      </div>
      <div className="storage-summary">
        <span>文字与时光机 {size(health.notesBytes + health.snapshotsBytes)}</span>
        <span>本地图 {size(health.localImagesBytes)}</span>
        <span>云图缓存 {size(health.imageCacheBytes)}</span>
      </div>
      <div>
        <button className={btn} disabled={busy || !health.imageCacheCount} onClick={() => run('cache')}>
          清云图缓存
        </button>
        <button className={btn} disabled={busy || !health.orphanCount} onClick={() => run('local')}>
          {health.orphanCount ? '清理废弃图 (' + health.orphanCount + ')' : '无废弃本地图'}
        </button>
      </div>
      {message && <div role="status">{message}</div>}
    </section>
  )
}
