import { SupabaseVisualGuides } from './SupabaseVisualGuides'
import { encodeCloudInvite, decodeCloudInvite } from '../lib/supabaseEnv'
import { useEffect, useRef, useState } from 'react'
import {
  SCHEMA_SQL,
  getSupabaseClient,
  saveSupabaseConfig,
  clearSupabaseConfig,
  validateSupabaseUrl,
  validateSupabasePublicKey,
} from '../lib/supabase'
import {
  auditSql,
  checks,
  isPausedErrorText,
  probe,
  type Health,
} from '../lib/supabaseHealth'
import type { SupabaseConfig } from '../types/note'
import './onboarding.css'

export function repairLink(i: number, result: Pick<Health, 'hint' | 'state'>): [string, string] {
  if (result.hint.includes('Restore')) return ['', '项目概览']
  if (i === 0) return ['settings/api', 'API Keys']
  if (i === 2) return ['auth/users', 'Users']
  if ((i === 5 || i === 6) && result.state !== '缺失')
    return ['storage/buckets', 'Storage → Buckets']
  return ['sql/new', 'SQL Editor']
}

function CopyPublicText({
  sql,
  label,
  invite = false,
}: {
  sql: string
  label: string
  invite?: boolean
}) {
  const [status, set] = useState('')
  return (
    <>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(sql)
            set(invite ? '已复制邀请码' : '已复制')
          } catch {
            set('手动复制')
          }
        }}
      >
        {status || label}
      </button>
      {status === '手动复制' && (
        <textarea
          readOnly
          aria-label={invite ? '手动复制邀请码' : '手动复制 SQL'}
          value={sql}
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  )
}
export function CloudWizard({
  config,
  locked,
  pending,
  user,
  changed,
  editing,
  setEditing,
  onStepChange,
  onPausedDetected,
}: {
  config: SupabaseConfig | null
  locked: boolean
  pending: number
  user?: string | null
  changed: () => Promise<void>
  editing: boolean
  setEditing: (v: boolean) => void
  onStepChange?: (step: number) => void
  onPausedDetected?: () => void
}) {
  const [invite, setInvite] = useState('')
  const decoded = decodeCloudInvite(invite)
  const [step, go] = useState(0)
  const [fromInvite, setFromInvite] = useState(false)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [results, setResults] = useState<Record<number, Health>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef({ seq: 0, ctl: new AbortController() })
  const draft = (editing && !locked) || !config
  const target = draft ? url : config.url
  const token = draft ? key : config.anonKey
  const parsed = validateSupabaseUrl(target)
  const issue = parsed.error || validateSupabasePublicKey(token, parsed.ref)
  const dashboard = 'https://supabase.com/dashboard'
  function navigateStep(next: number, viaInvite = false) {
    setFromInvite(viaInvite)
    go(next)
    onStepChange?.(next)
  }
  const link = (path: string, label: string) => (
    <a
      target="_blank"
      rel="noopener noreferrer"
      href={
        path === 'new/_'
          ? dashboard + '/' + path
          : parsed.ref
            ? dashboard + '/project/' + parsed.ref + (path ? '/' + path : '')
            : dashboard
      }
    >
      {label} ↗
    </a>
  )
  function cancel() {
    request.current.ctl.abort()
    request.current = { seq: request.current.seq + 1, ctl: new AbortController() }
  }
  function reset() {
    cancel()
    setResults({})
    setBusy(false)
    setError('')
  }
  async function run(index?: number) {
    cancel()
    const { seq, ctl } = request.current
    setBusy(true)
    const client = draft ? null : getSupabaseClient()
    const test = async (i: number) => {
      const value = await probe(i, { url: parsed.url, anonKey: token }, client, ctl.signal)
      if (request.current.seq === seq) {
        setResults((prev) => ({ ...prev, [i]: value }))
        if (value.state !== '通过' && isPausedErrorText(value.hint)) onPausedDetected?.()
      }
      return value.state === '通过'
    }
    try {
      if (index !== undefined) {
        await test(index)
        return
      }
      setResults({})
      if (!(await test(0)) || ctl.signal.aborted) return
      await Promise.all([
        test(1),
        (async () => {
          if (!draft && (await test(2)) && !ctl.signal.aborted)
            await Promise.all([3, 4, 5, 6].map(test))
        })(),
      ])
    } catch {
      if (!ctl.signal.aborted) setError('检测中断，请重试')
    } finally {
      if (request.current.seq === seq) setBusy(false)
    }
  }
  useEffect(() => {
    reset()
    const timer = setTimeout(() => {
      if (!issue && (!draft || step === 2)) void run()
    }, 450)
    return () => {
      clearTimeout(timer)
      cancel()
    }
  }, [target, token, user, draft, step, issue])
  async function commit(clear = false) {
    if (
      config &&
      !confirm(
        (pending
          ? '有未同步改动，请先同步或导出 ZIP 备份。'
          : '如有待删除记录或未保存的改动，请先同步或导出 ZIP 备份。') +
          (clear ? '确认切回本地模式？' : '确认更换云端项目？'),
      )
    )
      return
    try {
      reset()
      if (clear) clearSupabaseConfig()
      else saveSupabaseConfig({ url: target, anonKey: token })
      setInvite('')
      setFromInvite(false)
      setEditing(false)
      go(0)
      setUrl('')
      setKey('')
      await changed()
    } catch {
      setError('连接配置未能更新，请检查浏览器存储权限')
    }
  }
  return (
    <div className="cloud-guide">
      {draft ? (
        <>
          <nav>
            {['创建项目', '初始化', '连接自检'].map((label, i) => (
              <button
                key={label}
                aria-current={step === i ? 'step' : undefined}
                disabled={i === 2 && !!parsed.error}
                onClick={() => navigateStep(i, i === 2 && fromInvite)}
              >
                {i + 1} · {label}
              </button>
            ))}
          </nav>
          {step === 0 ? (
            <>
              <details className="invite-panel">
                <summary>我有朋友给的配置邀请码 → 粘贴直连（无需打开 Supabase）</summary>
                <textarea
                  rows={2}
                  className="invite-input"
                  placeholder="粘贴 foliotip-cloud:v1:... 邀请码"
                  value={invite}
                  onChange={(e) => setInvite(e.target.value)}
                  autoComplete="off"
                />
                {invite && <p role="status">{decoded.error || '将连接到 ' + decoded.url}</p>}
                <p>仅使用可信朋友的邀请码。项目管理员可管理云端数据，请核对域名并使用独立密码。</p>
                <button
                  className="primary"
                  disabled={!!decoded.error}
                  onClick={() => {
                    if (document.activeElement instanceof HTMLElement) {
                      document.activeElement.blur()
                    }
                    reset()
                    setUrl(decoded.url)
                    setKey(decoded.anonKey)
                    setInvite('')
                    navigateStep(2, true)
                  }}
                >
                  填入并检测连通
                </button>
              </details>
              <h3>用自己的 Supabase，随时接续写作</h3>
              <p>用 GitHub 登录，选择免费组织和就近区域。妥善保存数据库密码，等待项目就绪。</p>
              <p>数据库密码只留在自己手中。叶笺仅需项目地址和公开密钥。</p>
              {link('new/_', '新建 Supabase 项目')}
              <SupabaseVisualGuides step={0} />
              <footer>
                <button className="primary" onClick={() => navigateStep(1)}>
                  我已有项目，去跑 SQL
                </button>
                <button onClick={() => navigateStep(2)}>已建好表，直接填 Key</button>
              </footer>
            </>
          ) : (
            <>
              {step === 2 && fromInvite && (
                <p className="invite-banner" role="status">
                  已载入朋友分享的配置，自检通过后点「确认保存连接」即可登录或注册
                </p>
              )}
              <label>
                Project URL · 可粘贴 Dashboard 项目地址
                <input
                  value={url}
                  placeholder="https://xxxxxxxx.supabase.co"
                  onChange={(e) => {
                    const value = e.target.value.trim()
                    const ref =
                      /^https:\/\/supabase\.com\/dashboard\/project\/([a-z0-9]+)(?:\/|$)/.exec(
                        value,
                      )?.[1]
                    reset()
                    setKey('')
                    setUrl(ref ? 'https://' + ref + '.supabase.co' : value)
                  }}
                />
              </label>
              {url && parsed.error && <p role="alert">{parsed.error}</p>}
              {parsed.url && !parsed.ref && <p>自定义域名请从 Dashboard 选择对应项目。</p>}
              {step === 1 ? (
                <>
                  <SupabaseVisualGuides step={1} />
                  <h3>建立数据表与图片桶</h3>
                  <p>
                    核对项目后，将 supabase/schema.sql 粘贴到 SQL Editor 并点击
                    Run。脚本将重建同名策略并调整桶公开属性，非专用项目请先备份。
                  </p>
                  <footer>
                    <CopyPublicText sql={SCHEMA_SQL} label="一键复制初始化 SQL" />
                    {parsed.url && link('sql/new', '打开 SQL Editor')}
                  </footer>
                  <button
                    className="primary"
                    disabled={!parsed.url}
                    onClick={() => navigateStep(2)}
                  >
                    已执行或已初始化，下一步
                  </button>
                </>
              ) : (
                <>
                  {!fromInvite && (
                    <p>
                      从 Connect 或 Project Settings → {link('settings/api', 'API Keys')}{' '}
                      获取公开密钥。
                    </p>
                  )}
                  <SupabaseVisualGuides step={2} defaultOpen={!fromInvite} />
                  <label>
                    Publishable Key / anon JWT
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="sb_publishable_…"
                      value={key}
                      onChange={(e) => {
                        reset()
                        setKey(e.target.value.trim())
                      }}
                    />
                  </label>
                  {key && issue && <p role="alert">{issue}</p>}
                </>
              )}
              <button onClick={() => navigateStep(step - 1)}>上一步</button>
            </>
          )}
          {config && (
            <button
              onClick={() => {
                reset()
                setInvite('')
                setFromInvite(false)
                setEditing(false)
                go(0)
                setKey('')
                setUrl('')
              }}
            >
              取消更换
            </button>
          )}
        </>
      ) : (
        <>
          <h3>
            {user ? '已登录' : '已配置 · 待登录'} · {target}
          </h3>
          <CopyPublicText invite sql={encodeCloudInvite(config)} label="复制共享配置邀请码" />
          <p>
            仅含公开项目地址和 Publishable
            Key，不含你的账号、密码或笔记；发给同学粘贴后即可各自注册登录，数据按账号严格隔离。
          </p>
          {locked ? (
            <p>由部署环境注入，如需更换请在 Vercel/构建环境中修改并重新部署。</p>
          ) : (
            <footer>
              <button
                onClick={() => {
                  reset()
                  setEditing(true)
                }}
              >
                更换云端项目
              </button>
              <button onClick={() => void commit(true)}>重置为本地模式</button>
            </footer>
          )}
        </>
      )}
      {pending > 0 && config && <p>有 {pending} 条待同步，更换前请先同步或导出 ZIP 备份。</p>}
      {(!draft || step === 2) && (
        <>
          <footer>
            <button disabled={busy || !!issue} onClick={() => void run()}>
              {busy ? '正在检测…' : '运行只读自检'}
            </button>
            {draft && (
              <button
                className="primary"
                disabled={busy || !!issue || results[0]?.state !== '通过'}
                onClick={() => void commit()}
              >
                确认保存连接
              </button>
            )}
          </footer>
          {checks.map((label, i) => {
            const r = results[i]
            return (
              <section key={label}>
                {(i === 0 || i === 2) && <h3>{i ? '② 登录后云能力校验' : '① 匿名连通检查'}</h3>}
                <div className="probe">
                  <span>{label}</span>
                  <small>{r?.time}</small>
                  <b>
                    {r?.state || ((i >= 2 && !user) || (i >= 2 && draft) ? '待登录' : '无法确认')}
                  </b>
                  <button
                    disabled={busy || !!issue || (i >= 2 && (draft || !user))}
                    onClick={() => void run(i)}
                  >
                    重试
                  </button>
                </div>
                {r?.hint && (
                  <p>
                    {r.code} · {i === 4 ? '云分享不可用 · ' : ''}
                    {r.hint} {i === 1 ? '核对 anon 授权。' : ''}
                    {link(...repairLink(i, r))}
                  </p>
                )}
              </section>
            )
          })}
          <p>列表可能被策略过滤，空列表不能证明桶可写。自检不会上传文件或写入笔记。</p>
          <details>
            <summary>SQL 人工核对清单</summary>
            <CopyPublicText sql={auditSql} label="复制只读核对 SQL" />
            <pre>{auditSql}</pre>
          </details>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
