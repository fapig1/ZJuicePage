const green = '#3ecf8e',
  red = '#ef4444'
const titles = [
  '图解 · 在哪里创建项目？',
  '图解 · 复制项目地址并运行 SQL',
  '图解 · 在哪里找到公开密钥？',
]
function Box({
  x,
  y,
  w,
  label,
  n,
  action = false,
}: {
  x: number
  y: number
  w: number
  label: string
  n: number
  action?: boolean
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={w} height="34" rx="6" fill={action ? green : '#303035'} />
      <rect
        x="-4"
        y="-4"
        width={w + 8}
        height="42"
        rx="8"
        fill="none"
        stroke={red}
        strokeWidth="3"
      />
      <text
        x={w / 2}
        y="22"
        textAnchor="middle"
        fontWeight="600"
        fill={action ? '#10291d' : 'white'}
      >
        {label}
      </text>
      <circle cx="0" cy="-3" r="12" fill={red} />
      <text x="0" y="2" textAnchor="middle" fontWeight="700">
        {n}
      </text>
    </g>
  )
}
export function SupabaseVisualGuides({
  step,
  defaultOpen = step === 2,
}: {
  step: 0 | 1 | 2
  defaultOpen?: boolean
}) {
  const title = titles[step]
  return (
    <details key={`${step}-${defaultOpen}`} open={defaultOpen} className="visual-guide">
      <summary>{title}</summary>
      <svg
        role="img"
        aria-label={title}
        viewBox="0 0 540 326"
        width="100%"
        fontFamily="system-ui,sans-serif"
        fontSize="16"
        fill="#fafafa"
      >
        <rect width="540" height="326" rx="13" fill="#18181b" />
        <rect x="10" y="10" width="520" height="46" rx="8" fill="#222225" />
        {step !== 1 && (
          <>
            <path fill={green} d="M35 18L19 36H31V48L47 29H35Z" />
            <text x="56" y="39" fontWeight="650">
              supabase
            </text>
            <text x="154" y="39" fill="#b9bac3">
              /　FolioTip
            </text>
          </>
        )}
        {step === 0 ? (
          <>
            <Box x={375} y={16} w={142} label="+ New project" action n={1} />
            <text x="27" y="91" fontSize="21" fontWeight="600">
              Create a new project
            </text>
            {['Name', 'Database Password', 'Region'].map((name, i) => (
              <g key={name} transform={`translate(27 ${111 + i * 49})`}>
                <text y="22">{name}</text>
                <rect x="174" width="310" height="34" rx="6" fill="#222225" stroke="#48484f" />
                <text x="187" y="22" fill="#d4d4d8">
                  {['FolioTip', '••••••　自己记好，叶笺不需要', 'Singapore / Tokyo'][i]}
                </text>
              </g>
            ))}
            <Box x={321} y={270} w={190} label="Create new project" action n={2} />
          </>
        ) : step === 1 ? (
          <>
            <Box x={23} y={16} w={494} label="https://supabase.com/dashboard/project/xxxx" n={1} />
            <text x="24" y="86" fill={green}>
              ① 直接复制整条地址粘贴到上方，叶笺自动识别
            </text>
            <text x="23" y="135" fill="#babac3">
              Table Editor
            </text>
            <Box x={22} y={161} w={115} label="SQL Editor" n={2} />
            <rect x="158" y="109" width="362" height="153" rx="7" fill="#222225" />
            <text x="177" y="140">
              Untitled query
            </text>
            <text x="177" y="177" fill={green}>
              1　-- 在这里粘贴 schema.sql
            </text>
            <text x="177" y="201" fill="#bca7fb">
              2　create table if not exists …
            </text>
            <Box x={418} y={218} w={87} label="Run ▶" action n={3} />
            <text x="158" y="299" fill={green}>
              Success. No rows returned
            </text>
          </>
        ) : (
          <>
            <text x="425" y="39" fill={green}>
              ↗ Connect
            </text>
            <Box x={21} y={76} w={161} label="⚙ Project Settings" n={1} />
            <text x="199" y="99">
              →
            </text>
            <Box x={232} y={76} w={112} label="API Keys" n={2} />
            <text x="16" y="148" fontWeight="600">
              Publishable and secret API keys
            </text>
            <text x="307" y="148" fill="#c1c1ca">
              Legacy anon, service_role
            </text>
            <path d="M16 158H285" stroke={green} strokeWidth="3" />
            <rect
              x="15"
              y="174"
              width="510"
              height="68"
              rx="8"
              stroke={green}
              strokeWidth="2.5"
              fill="#122b23"
            />
            <text x="30" y="199" fontWeight="600">
              Publishable key
            </text>
            <text x="30" y="225" fill="#d7e8df" fontFamily="monospace">
              sb_publishable_...
            </text>
            <rect x="237" y="190" width="70" height="35" rx="6" fill={green} />
            <text x="252" y="213" fill="#10291d" fontWeight="700">
              Copy
            </text>
            <text x="340" y="215" fill="#65edaf" fontSize="19" fontWeight="700">
              ③ ✓ 复制这一行
            </text>
            <rect x="15" y="253" width="510" height="60" rx="8" fill="#351f23" stroke={red} />
            <text x="30" y="277">
              Secret keys
            </text>
            <text x="30" y="300" fill="#c9b6b7" fontFamily="monospace">
              sb_secret_...
            </text>
            <text x="340" y="290" fill="#ff8989" fontSize="18" fontWeight="700">
              ✕ 千万不要复制
            </text>
          </>
        )}
      </svg>
      {step === 2 && (
        <p>
          旧项目在 Legacy anon, service_role 标签页复制 anon public（不要选 service_role）；页面顶部
          Connect 按钮内同样可查。
        </p>
      )}
    </details>
  )
}
