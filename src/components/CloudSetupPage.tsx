import { useEffect, useRef, useState } from 'react'
import { CloudAccountPanel, type CloudSyncModalProps } from './CloudSyncModal'
import { CloudWizard } from './CloudWizard'
import { getSupabaseConfig, hasEnvSupabaseConfig } from '../lib/supabase'
import './cloud-setup.css'

const steps = ['选择方式', '创建项目', '建表与取地址', '填密钥并自检', '登录叶笺账号']

export function CloudSetupPage(props: Omit<CloudSyncModalProps, 'isOpen' | 'onSetup'>) {
  const [step, go] = useState(0)
  const page = useRef<HTMLElement>(null)
  const config = getSupabaseConfig()
  useEffect(() => {
    if (page.current) page.current.scrollTop = 0
    page.current?.focus()
  }, [step])
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing || document.querySelector('dialog[open]')) return
      e.preventDefault()
      props.onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [props.onClose])
  return (
    <main ref={page} tabIndex={-1} className="cloud-setup app-height">
      <div className="setup-sheet">
        <header>
          <button className="btn btn-tool" onClick={props.onClose}>← 返回笔记</button>
          <span>叶笺　/　云同步</span>
        </header>
        <h1>{step === 0 ? '选择云同步方式' : steps[step]}</h1>
        <nav aria-label="云同步配置步骤">
          {steps.map((label, i) => (
            <button className="btn btn-tool"
              key={label}
              disabled={i === 4 && !config}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => go(i)}
            >
              <span>
                {i}
                <span className="step-dot"> · </span>
              </span>
              {label}
            </button>
          ))}
        </nav>
        {step === 4 ? (
          <div className="setup-columns">
            <article className="setup-card">
              <CloudAccountPanel {...props} isOpen inline />
              {props.syncSummary.userId && !props.accountConflict && (
                <button className="btn btn-primary setup-finish" onClick={props.onClose}>
                  完成配置，开始写作 →
                </button>
              )}
            </article>
            <aside className="setup-card">
              <h2>两套账号，分别用在哪里？</h2>
              <h3>叶笺 · 邮箱和密码</h3>
              <p>用来读写自己的笔记。共用项目的每个人都要单独注册，笔记按账号隔离。</p>
              <h3>Supabase · GitHub 账号</h3>
              <p>仅项目管理员需要，用于管理数据库。收到邀请码的朋友可以直接注册叶笺。</p>
              <h3>没收到验证邮件？</h3>
              <p>
                先检查垃圾箱和邮箱拼写。项目管理员也可在 Authentication 中关闭 Confirm
                email，这会允许未经邮箱验证的注册。
              </p>
            </aside>
          </div>
        ) : (
          <CloudWizard
            config={config}
            locked={hasEnvSupabaseConfig()}
            pending={props.syncSummary.pendingCount}
            changed={props.onConfigChanged}
            step={step}
            onStepChange={go}
          />
        )}
      </div>
    </main>
  )
}
