import { StoragePanel } from './StoragePanel'
import { useRef, useState, useEffect } from 'react'
import { Archive, Download, FolderOpen, FileUp, Undo2, CheckCircle2 } from 'lucide-react'
import { commitPlan, folderPlan, undoPlan, type Plan, type Batch } from '../lib/folderImport'
import { vaultZip, previewZip } from '../lib/vaultZip'
import { isDictionaryNote } from '../lib/dictionary'
import type { LibraryMeta } from '../lib/libraryMeta'
import type { Note } from '../types/note'
import { VaultDialog } from './SnapshotModal'

export function BackupModal({
  online, sync,
  serialize,
  notes,
  owner,
  meta,
  client,
  close,
  changed,
}: {
  online?: boolean
  sync?: () => Promise<boolean>
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  notes: Note[]
  owner: string | null
  meta: LibraryMeta
  client: Parameters<typeof vaultZip>[2]
  close: () => void
  changed: (add: Note[], remove: string[], settings?: LibraryMeta) => void
}) {
  const [folder, tab] = useState(false),
    [prefix, root] = useState(''),
    [plan, preview] = useState<Plan>(),
    [batch, record] = useState<Batch>(),
    [merge, check] = useState(false),
    [message, say] = useState(''),
    [busy, wait] = useState(false)
  const controller = useRef<AbortController | null>(null),
    original = useRef(meta)
  const zip = useRef<HTMLInputElement>(null),
    dir = useRef<HTMLInputElement>(null),
    multi = useRef<HTMLInputElement>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function run(job: (signal: AbortSignal) => Promise<void>) {
    const task = new AbortController()
    controller.current = task
    wait(true)
    say('')
    try {
      await job(task.signal)
    } catch (e) {
      say(
        task.signal.aborted
          ? '已取消操作'
          : e instanceof Error
            ? e.message
            : '操作失败，请检查文件与可用空间',
      )
    } finally {
      wait(false)
    }
  }
  function reset() {
    preview(undefined)
    record(undefined)
    say('')
    check(false)
  }
  function select(input: HTMLInputElement) {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!files.length) return
    reset()
    void run(async (signal) => {
      if (!folder && files[0].size > 300 * 1024 * 1024)
        throw Error('压缩包过大，解压上限为 250 MiB')
      const data = folder
        ? await folderPlan(
            new Map(
              files.map((f) => [f.webkitRelativePath?.split('/').slice(1).join('/') || f.name, f]),
            ),
            owner,
            prefix,
            signal,
          )
        : await previewZip(new Uint8Array(await files[0].arrayBuffer()), owner)
      signal.throwIfAborted()
      preview(data)
    })
  }
  async function download(signal: AbortSignal) {
    const { manifest, bytes } = await vaultZip(notes, meta, client, navigator.onLine)
    signal.throwIfAborted()
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([bytes.slice()], { type: 'application/zip' }))
    link.download = 'FolioTip-' + manifest.exportedAt.slice(0, 10) + '.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    say(
      '已备份 ' +
        notes.length +
        ' 篇 · ' +
        new Set(manifest.assets.map((a) => a.assetPath)).size +
        ' 张图片' +
        (manifest.missingImages.length
          ? ' · 缺少图片 ' + manifest.missingImages.join('、')
          : ' · 图片完整'),
    )
  }
  const config = plan?.meta
  const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])]
  const merged =
    merge && config
      ? {
          ...meta,
          folderColors: { ...config.folderColors, ...meta.folderColors },
          archivedNoteIds: union(meta.archivedNoteIds, config.archivedNoteIds),
          archivedFolders: union(meta.archivedFolders, config.archivedFolders),
          pinnedFolders: union(meta.pinnedFolders, config.pinnedFolders),
          dictionaryFolders: union(meta.dictionaryFolders, config.dictionaryFolders),
        }
      : undefined
  const list = plan?.notes ?? [],
    active = list.filter((n) => !n.isDeleted),
    dict = active.filter((n) =>
      isDictionaryNote(n, {
        ...meta,
        dictionaryFolders: union(meta.dictionaryFolders, config?.dictionaryFolders),
      }),
    ).length
  return (
    <VaultDialog title="备份与导入" close={() => (busy ? controller.current?.abort() : close())}>
      <h2>
        <Archive />
        备份与导入
      </h2>
      <div className="vbar tabs segmented">
        {['整库 .zip 备份与还原', 'Typora / Obsidian 文件夹导入'].map((t, i) => (
          <button
            key={t}
            disabled={busy}
            aria-pressed={folder === !!i}
            onClick={() => {
              if (folder !== !!i) {
                reset()
                tab(!!i)
              }
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <input hidden type="file" accept=".zip" ref={zip} onChange={(e) => select(e.currentTarget)} />
      <input
        hidden
        type="file"
        multiple
        {...{ webkitdirectory: '' }}
        ref={dir}
        onChange={(e) => select(e.currentTarget)}
      />
      <input hidden type="file" multiple ref={multi} onChange={(e) => select(e.currentTarget)} />
      {!plan ? (
        <div className="vcard">
          {folder ? (
            <>
              <h3>从本地文件夹迁移</h3>
              <p>保留子目录和 Markdown 原文。图片无法定位时将保留原引用。</p>
              <input
                type="text"
                placeholder="根目录前缀（可选）"
                value={prefix}
                onChange={(e) => root(e.target.value)}
              />
              <div className="vbar">
                <button className="btn btn-secondary" disabled={busy} onClick={() => multi.current?.click()}>
                  选择多个文件
                </button>
                {'webkitdirectory' in HTMLInputElement.prototype && (
                  <button disabled={busy} className="btn btn-primary primary" onClick={() => dir.current?.click()}>
                    <FolderOpen size={16} />
                    选择文件夹
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <h3>整库备份</h3>
              <p>包含回收站、词典、私密原文和可用图片。请妥善保管未加密的备份。</p>
              <button className="btn btn-secondary" disabled={busy} onClick={() => run(download)}>
                <Download size={16} />
                导出整库 .zip
              </button>
              <hr />
              <h3>从备份还原</h3>
              <p>支持 FolioTip 备份与普通 Markdown 压缩包，确认前可以预览。</p>
              <button disabled={busy} className="btn btn-primary primary" onClick={() => zip.current?.click()}>
                <FileUp size={16} />
                选择 .zip 文件
              </button>
              <hr />
              <StoragePanel client={client} owner={owner} online={online} sync={sync} />
            </>
          )}
        </div>
      ) : (
        <>
          <div className="vcard">
            <h3>{batch ? '导入报告' : folder ? '文件夹导入预览' : '整库还原预览'}</h3>
            <div className="metrics">
              {Object.entries({
                普通笔记: active.length - dict,
                词典词条: dict,
                回收站: list.length - active.length,
                目录: new Set(list.map((n) => n.folder).filter(Boolean)).size,
                [batch ? '已还原图片' : '去重图片']: plan.images.length,
              }).map(([k, v]) => (
                <div key={k}>
                  <b>{v}</b>
                  {k}
                </div>
              ))}
            </div>
            <p className="vbar">
              <CheckCircle2 size={16} />
              {batch
                ? '已导入 ' + list.length + ' 篇，原笔记未修改'
                : config
                  ? 'ZIP 与 SHA-256 校验通过'
                  : '已识别 ' + list.length + ' 篇 Markdown'}{' '}
              · {plan.warnings.length} 条提醒
            </p>
            {plan.warnings.length > 0 && (
              <ul>
                {plan.warnings.map((v, i) => (
                  <li key={i}>{v}</li>
                ))}
              </ul>
            )}
            {config && !batch && (
              <label>
                <input type="checkbox" checked={merge} onChange={(e) => check(e.target.checked)} />{' '}
                合并恢复目录分色与词典配置（含置顶和归档）
              </label>
            )}
          </div>
          <footer>
            {batch ? (
              <button className="btn btn-secondary" data-tone="danger"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await serialize(() => undoPlan(batch))
                    changed([], batch.noteIds, merge ? original.current : undefined)
                    reset()
                    say('已撤销本次导入')
                  })
                }
              >
                <Undo2 size={16} />
                撤销本次导入
              </button>
            ) : (
              <>
                <button className="btn btn-secondary" disabled={busy} onClick={reset}>
                  重新选择
                </button>
                <button
                  className="btn btn-primary primary"
                  disabled={!list.length || busy}
                  onClick={() =>
                    run(async (signal) => {
                      original.current = meta
                      const result = await serialize(() => commitPlan(plan, signal))
                      record(result)
                      changed(list, [], merged)
                    })
                  }
                >
                  确认导入为新笔记
                </button>
              </>
            )}
          </footer>
        </>
      )}
      {busy && (
        <p>
          正在处理… <button className="btn btn-secondary" onClick={() => controller.current?.abort()}>取消</button>
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </VaultDialog>
  )
}
