import type { SupabaseClient } from '@supabase/supabase-js'
import { scanCloudRedundancy, cleanupCloudRedundancy, type CloudScan } from '../lib/cloudCleanup'
import { useEffect, useState } from 'react'
import {
  cleanupLocalOrphanImages, clearCloudImageCache, inspectLocalStorageHealth, requestStoragePersistence,
} from '../lib/storageHealth'

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1024 ** 2 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1024 ** 2).toFixed(1) + ' MB'
}

type CloudProps = {
  client?: SupabaseClient | null
  owner?: string | null
  online?: boolean
  sync?: () => Promise<boolean>
}

function CloudCleanup({ client, owner, online, sync }: CloudProps) {
  const [scan, setScan] = useState<CloudScan>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  if (!client || !owner || !sync) return null

  async function run() {
    if (!client || !owner || !sync || !online || busy) return
    setBusy(true)
    setScan(undefined)
    setStatus(scan ? '正在清理…' : '正在同步…')
    let synced = false
    try {
      synced = await sync()
      if (!synced) throw Error()
      if (scan) {
        const r = await cleanupCloudRedundancy(client, owner, scan)
        setStatus(`已清理 ${r.removedNoteImages + r.removedSharedImages} 张云端冗余图（释放 ${size(r.removedBytes)}）、${r.removedInactiveShares} 条失效分享` +
          (r.failedCount ? `，${r.failedCount} 项失败` : ''))
      } else {
        setStatus('正在扫描…')
        const result = await scanCloudRedundancy(client, owner)
        const count = result.noteImages.length + result.sharedImages.length
        if (count || result.inactive.length) {
          setScan(result)
          setStatus(`发现 ${count} 张超 24 小时冗余云图（${size(result.bytes)}）、${result.inactive.length} 条失效分享`)
        } else setStatus('云端很干净，无超 24 小时冗余图或失效分享')
      }
    } catch {
      setStatus(synced ? '云端操作未完成，请重新扫描' : '请先完成云同步后再扫描')
    } finally { setBusy(false) }
  }
  return <div>
    <h3>云端清理</h3>
    {!online && <span>需联网</span>}
    {status && <span role="status">{status}</span>}
    <button className={scan ? 'btn btn-primary btn-compact' : 'btn btn-secondary btn-compact'}
      disabled={busy || !online} onClick={run}>{scan ? '确认清理' : '扫描云端冗余'}</button>
    {scan && <button className="btn btn-secondary btn-compact" onClick={() => {
      setScan(undefined)
      setStatus('')
    }}>取消</button>}
  </div>
}

export function StoragePanel(props: CloudProps) {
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
      <CloudCleanup {...props} />
    </section>
  )
}
