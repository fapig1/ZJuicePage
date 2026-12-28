import { useRef, useState } from 'react'
const shots = [
  ['step1-new-project', '创建项目 · 项目名、数据库密码与地区'],
  ['step2-project-url', '图 2A · 在哪找项目地址'],
  ['step2-sql-editor', '图 2B · 如何粘贴并运行 SQL'],
  ['step3-api-keys', 'API Keys · 只复制 Publishable key'],
]
export function SupabaseVisualGuides({ step, fromInvite }: { step: number; fromInvite: boolean }) {
  const [sql, setSql] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [file, label] = shots[step === 1 ? 0 : step === 2 ? (sql ? 2 : 1) : 3]
  const src = import.meta.env.BASE_URL + 'guides/guide-' + file + '.png'
  const figure = (
    <figure>
      {step === 2 && (
        <div className="shot-tabs segmented">
          {[1, 2].map((i) => (
            <button key={i} aria-pressed={sql === (i === 2)} onClick={() => setSql(i === 2)}>
              {shots[i][1]}
            </button>
          ))}
        </div>
      )}
      <button
        className="shot"
        aria-label={'放大查看 ' + label}
        onClick={() => {
          const d = dialog.current
          if (d?.showModal) d.showModal()
          else d?.setAttribute('open', '')
        }}
      >
        <img src={src} alt={label} />
      </button>
      <figcaption>{label}　·　点击图片放大</figcaption>
      <dialog
        ref={dialog}
        aria-label={label}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close()
        }}
      >
        <button className="btn btn-micro"
          onClick={() => {
            const d = dialog.current
            if (d?.close) d.close()
            else d?.removeAttribute('open')
          }}
        >
          <span className="sr-only">关闭大图 </span>×
        </button>
        <img src={src} alt={label} />
      </dialog>
    </figure>
  )
  return (
    <aside className="visual-guide setup-card">
      {fromInvite ? (
        <>
          <h2>已载入朋友分享的配置</h2>
          <p>请和朋友核对项目域名。连通检查通过后，保存连接并用自己的邮箱注册。</p>
          <details>
            <summary>展开 API Keys 图解</summary>
            {figure}
          </details>
        </>
      ) : (
        figure
      )}
      {step === 3 && (
        <details>
          <summary>常见卡点解答 FAQ</summary>
          <h3>找不到 Publishable key？</h3>
          <p>点击 View legacy API keys，复制 anon public。</p>
          <h3>为什么不能用 sb_secret？</h3>
          <p>私密密钥可绕过权限保护。这里只用 sb_publishable_ 开头的公开密钥或旧版 anon。</p>
          <h3>超过 7 天未用，项目休眠了？</h3>
          <p>在项目概览点击 Restore，约 1 分钟后重新检测。</p>
        </details>
      )}
    </aside>
  )
}
