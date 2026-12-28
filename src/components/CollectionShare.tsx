import { useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Note, OwnedShareRecord } from '../types/note'
import { prepareCollection, collectionId } from '../lib/collection'
import type { LibraryMeta } from '../lib/libraryMeta'
import {
  buildShareUrl,
  getActiveShareForNote,
  publishOrUpdateCloudShare,
  revokeCloudShare,
} from '../lib/share'
import { getSupabaseConfig } from '../lib/supabase'
import { encodeCloudInvite } from '../lib/supabaseEnv'

export function CollectionShare({
  folder,
  notes,
  meta,
  client,
  userId,
  close,
  cloud,
}: {
  folder: string
  notes: Note[]
  meta: LibraryMeta
  client: SupabaseClient | null
  userId: string | null
  close: () => void
  cloud: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [record, setRecord] = useState<OwnedShareRecord | null>(null)
  const [busy, setBusy] = useState(true)
  const [message, status] = useState('')
  const [id, setId] = useState('')
  const draft = useMemo(() => prepareCollection(folder, notes, meta), [folder, notes, meta])
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    if (!client || !userId) return
    let live = true
    async function load() {
      const key = await collectionId(folder)
      const active = await getActiveShareForNote(client!, userId!, key)
      if (live) {
        setId(key)
        setRecord(active)
      }
    }
    load()
      .catch(() => {
        if (live) status('无法读取分享状态，请重新打开后重试')
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [client, userId, folder])
  async function run(revoke = false) {
    if (!client || !userId || busy) return
    setBusy(true)
    try {
      if (revoke && record) {
        await revokeCloudShare(client, userId, record)
        setRecord(null)
        status('已撤销合卷链接')
      } else {
        const result = await publishOrUpdateCloudShare({
          supabase: client,
          userId,
          note: { ...draft.source, id, title: folder, tags: [] },
          isOnline: navigator.onLine,
          authorLabel: '',
          existingShare: record,
          collection: { ...draft, progress: status },
        })
        setRecord(result.record)
        status(record ? '合卷已更新' : '链接已生成')
      }
    } catch (e) {
      status(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  const config = getSupabaseConfig()
  const link =
    record && config
      ? buildShareUrl(
          { mode: 'cloud', token: record.shareToken },
          location.origin + location.pathname,
        ) +
        '#' +
        encodeCloudInvite(config)
      : ''
  return (
    <dialog
      className="collection-dialog"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy || !userId) close()
      }}
      aria-label="分享合卷"
    >
      <div className="flex justify-between items-center">
        <h2 className="font-semibold text-lg">分享合卷</h2>
        <button className="btn btn-micro" disabled={busy && !!userId} onClick={close} aria-label="关闭">
          ✕
        </button>
      </div>
      <p className="font-medium break-all">{folder}</p>
      {!client || !userId ? (
        <>
          <p>合卷分享需要连接并登录云同步（仅云端）</p>
          <button
            className="btn btn-primary"
            onClick={() => {
              close()
              cloud()
            }}
          >
            打开云同步向导
          </button>
        </>
      ) : (
        <>
          <p>
            {draft.book.chapters.length} 章 · 公开上传 {draft.count} 张图片 ·{' '}
            {draft.book.entries.length} 个关联词条
          </p>
          <p className="text-xs leading-6 text-[var(--text-secondary)]">
            仅公开本目录及子目录的章节和关联词条。折叠答案不等于保密，持链接者可查看并复制整卷。链接含云项目公开连接信息，公开图片地址包含账号标识。
          </p>
          {link && (
            <div className="flex gap-2">
              <input
                className="min-w-0 flex-1 rounded-lg border p-2"
                readOnly
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <button
                className="btn btn-secondary"
                onClick={() =>
                  Promise.resolve()
                    .then(() => navigator.clipboard.writeText(link))
                    .then(
                      () => status('链接已复制'),
                      () => status('请选中链接手动复制'),
                    )
                }
              >
                复制链接
              </button>
            </div>
          )}
          <div className="flex flex-wrap justify-between items-center gap-3">
            <button
              className="btn btn-primary"
              disabled={!id || busy || !draft.source}
              onClick={() => void run()}
            >
              {record ? '更新' : '生成'}云端合卷链接
            </button>
            {record && (
              <button
                className="btn btn-secondary" data-tone="danger"
                disabled={busy}
                onClick={() => void run(true)}
              >
                撤销合卷链接
              </button>
            )}
          </div>
          {message && <p role="status">{message}</p>}
        </>
      )}
    </dialog>
  )
}
