import { SupabaseVisualGuides } from './SupabaseVisualGuides'
import {
  encodeCloudInvite,
  decodeCloudInvite,
  normalizeUserSupabaseUrlInput,
} from '../lib/supabaseEnv'
import { useEffect, useRef, useState } from 'react'
import {
  SCHEMA_SQL,
  getSupabaseClient,
  saveSupabaseConfig,
  clearSupabaseConfig,
  validateSupabaseUrl,
  validateSupabasePublicKey,
} from '../lib/supabase'
import { auditSql, checks, isPausedErrorText, probe, type Health } from '../lib/supabaseHealth'
import type { SupabaseConfig } from '../types/note'
import './onboarding.css'

export function repairLink(i: number, result: Pick<Health, 'hint' | 'state'>): [string, string] {
  if (result.hint.includes('Restore')) return ['', '项目概览']
  if (i === 0) return ['settings/api-keys', 'API Keys']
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
      <button className="btn btn-secondary"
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
  step = 4,
  inline,
  onSetup,
  onStepChange,
  onPausedDetected,
}: {
  config: SupabaseConfig | null
  locked: boolean
  pending: number
  user?: string | null
  changed: () => Promise<void>
  step?: number
  inline?: boolean
  onSetup?: () => void
  onStepChange?: (step: number) => void
  onPausedDetected?: () => void
}) {
  const [invite, setInvite] = useState('')
  const decoded = decodeCloudInvite(invite)

  const [fromInvite, setFromInvite] = useState(false)
  useEffect(() => {
    if (step !== 3) setFromInvite(false)
  }, [step])
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [results, setResults] = useState<Record<number, Health>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef({ seq: 0, ctl: new AbortController() })
  const draft = step !== 4 || !config
  const target = draft ? normalizeUserSupabaseUrlInput(url) : config.url
  const token = draft ? key : config.anonKey
  const parsed = validateSupabaseUrl(target)
  const issue = parsed.error || validateSupabasePublicKey(token, parsed.ref)
  const dashboard = 'https://supabase.com/dashboard'
  function navigateStep(next: number, viaInvite = false) {
    setFromInvite(viaInvite)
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
      className={path === 'new/_' ? 'primary' : undefined}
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
      if (!issue && (!draft || step === 3)) void run()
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

      setUrl('')
      setKey('')
      await changed()
      if (!clear) onStepChange?.(4)
    } catch {
      setError('连接配置未能更新，请检查浏览器存储权限')
    }
  }
  return (
    <div className={step > 0 && step < 4 ? 'setup-columns' : ''}>
      <div className={'cloud-guide ' + (step > 0 && step < 4 ? 'setup-card' : '')}>
        {locked && draft && <p>部署环境已锁定项目，可查看图解和自检，无法覆盖配置。</p>}
        {draft ? (
          <>
            {step === 0 ? (
              <>
                <div className="setup-choices">
                  <article className="setup-card invite-panel">
                    <b>同学与朋友共用 · 推荐</b>
                    <h2>我有朋友给的配置邀请码</h2>
                    <textarea
                      rows={2}
                      className="invite-input"
                      placeholder="粘贴 foliotip-cloud:v1:... 邀请码"
                      value={invite}
                      onChange={(e) => setInvite(e.target.value)}
                      autoComplete="off"
                    />
                    {invite && <p role="status">{decoded.error || '将连接到 ' + decoded.url}</p>}
                    <p>
                      仅使用可信朋友的邀请码。项目管理员可管理云端数据，请核对域名并使用独立密码。
                    </p>
                    <button
                      className="btn btn-primary primary"
                      disabled={!!decoded.error}
                      onClick={() => {
                        if (document.activeElement instanceof HTMLElement) {
                          document.activeElement.blur()
                        }
                        reset()
                        setUrl(decoded.url)
                        setKey(decoded.anonKey)
                        setInvite('')
                        navigateStep(3, true)
                      }}
                    >
                      填入并检测连通 →
                    </button>
                  </article>
                  <article className="setup-card">
                    <b>个人专用 · 约 3–5 分钟</b>
                    <h2>从零创建自己的免费 Supabase</h2>
                    <p>
                      自己管理数据库和图片存储。使用免费套餐即可，每一步都有真实后台截图和中文红框标注。
                    </p>
                    <p>准备好 GitHub 账号，跟着图解创建项目、建表并检查连接。</p>
                    <button className="btn btn-primary primary" onClick={() => navigateStep(1)}>
                      开始图文引导 →
                    </button>
                  </article>
                </div>
                <footer className="setup-links">
                  <button onClick={() => navigateStep(2)}>我已有项目，直接去跑 SQL</button>
                  <button onClick={() => navigateStep(3)}>我已建好表，直接填 URL 和 Key</button>
                </footer>
              </>
            ) : step === 1 ? (
              <>
                <h2>登录并创建免费项目</h2>
                <p>① 用 GitHub 登录 Supabase，选择标有 FREE 的组织。</p>
                <p>② 填写项目名，生成并妥善保管数据库密码。不要把密码填入叶笺。</p>
                <p>③ 选择离自己近的亚洲地区，点击 Create new project，等待约 1 分钟。</p>
                <footer>{link('new/_', '打开 Supabase 新建项目')}</footer>
                <button className="btn btn-primary primary" onClick={() => navigateStep(2)}>
                  下一步 · 初始化数据表 →
                </button>
              </>
            ) : (
              <>
                <h2>{step === 2 ? '获取地址并建立数据表' : '核对项目与公开密钥'}</h2>
                {step === 2 && (
                  <p>
                    ① {link('integrations/data_api/overview', '打开 Data API')}，复制 API URL
                    或浏览器中的项目地址。
                  </p>
                )}
                {fromInvite ? (
                  <p role="status">朋友分享的项目 · {parsed.url}</p>
                ) : (
                  <>
                    <label>
                      Project URL · 可粘贴 Dashboard 项目地址
                      <input
                        value={url}
                        placeholder="https://xxxxxxxx.supabase.co"
                        onChange={(e) => {
                          reset()
                          setKey('')
                          setUrl(normalizeUserSupabaseUrlInput(e.target.value))
                        }}
                      />
                    </label>
                    {url && parsed.error && <p role="alert">{parsed.error}</p>}
                    {parsed.url && !parsed.ref && <p>自定义域名请从 Dashboard 选择对应项目。</p>}
                    {parsed.url && <p role="status">已识别 · {parsed.url}</p>}
                    {step === 2 ? (
                      <>
                        <h3>② 建立数据表与图片桶</h3>
                        <p>
                          核对项目后，将脚本粘贴到 SQL
                          Editor。脚本将重建同名策略并调整桶公开属性，非专用项目请先备份。
                        </p>
                        <footer>
                          <CopyPublicText
                            sql={SCHEMA_SQL}
                            label="一键复制初始化 SQL（supabase/schema.sql）"
                          />
                          {parsed.url && link('sql/new', '打开 SQL Editor')}
                        </footer>
                        <p>③ 点击右上角绿色 Run，底部出现 Success. No rows returned 即成功。</p>
                        <button
                          className="btn btn-primary primary"
                          disabled={!parsed.url}
                          onClick={() => navigateStep(3)}
                        >
                          已执行或已初始化，下一步
                        </button>
                      </>
                    ) : (
                      <>
                        <p>{link('settings/api-keys', '打开 API Keys 页面')} 获取公开密钥。</p>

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
                  </>
                )}
                <button className="btn btn-secondary" onClick={() => navigateStep(fromInvite ? 0 : step - 1)}>上一步</button>
              </>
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
            {locked && <p>由部署环境注入，如需更换请在 Vercel/构建环境中修改并重新部署。</p>}
            {!inline && (
              <footer>
                {onSetup && <button className="btn btn-secondary" onClick={onSetup}>打开完整图文向导 / 更换云端项目</button>}
                {!locked && <button className="btn btn-secondary" data-tone="danger" onClick={() => void commit(true)}>重置为本地模式</button>}
              </footer>
            )}
          </>
        )}
        {pending > 0 && config && <p>有 {pending} 条待同步，更换前请先同步或导出 ZIP 备份。</p>}
        {(!draft || step === 3) && (
          <>
            <footer>
              <button className="btn btn-secondary" disabled={busy || !!issue} onClick={() => void run()}>
                {busy ? '正在检测…' : '运行只读自检'}
              </button>
              {draft && (
                <button
                  className="btn btn-primary primary"
                  disabled={locked || busy || !!issue || results[0]?.state !== '通过'}
                  onClick={() => void commit()}
                >
                  确认保存并进入登录 →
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
                    <button className="btn btn-secondary"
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
      {step > 0 && step < 4 && (
        <SupabaseVisualGuides key={step} step={step} fromInvite={fromInvite} />
      )}
    </div>
  )
}
