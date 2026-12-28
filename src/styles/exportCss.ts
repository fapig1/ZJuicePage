import imageRowCss from './imageRow.css?raw'
import katexCssRaw from 'katex/dist/katex.min.css?raw'
import type { FontMode, ThemeMode } from '../types/note'

const KATEX_EXPORT_CSS = katexCssRaw.replace(/@font-face\s*\{[^}]*\}/g, '')

const THEME_TOKENS: Record<
  ThemeMode,
  {
    bgApp: string
    textPrimary: string
    textSecondary: string
    textMuted: string
    accent: string
    borderSubtle: string
    borderStrong: string
    codeBg: string
    codeKeyword: string
    codeString: string
    codeComment: string
    codeNumber: string
    codeMeta: string
    bgHover: string
    hlYellowBg: string
    hlYellowLine: string
    hlRedBg: string
    hlRedLine: string
    hlBlueBg: string
    hlBlueLine: string
    hlGreenBg: string
    hlGreenLine: string
    hlPurpleBg: string
    hlPurpleLine: string
    hlOrangeBg: string
    hlOrangeLine: string
  }
> = {
  light: {
    bgApp: '#faf9f5',
    textPrimary: '#23221f',
    textSecondary: '#5a5650',
    textMuted: '#8f8a82',
    accent: '#c4503b',
    borderSubtle: 'rgba(35, 34, 31, 0.12)',
    borderStrong: 'rgba(35, 34, 31, 0.22)',
    codeBg: '#f1eee7',
    codeKeyword: '#a8442f',
    codeString: '#3f7d55',
    codeComment: '#8f8a82',
    codeNumber: '#9a6a1f',
    codeMeta: '#7a5ea8',
    bgHover: 'rgba(35, 34, 31, 0.04)',
    hlYellowBg: 'rgba(245, 210, 78, 0.42)',
    hlYellowLine: 'rgba(217, 169, 22, 0.62)',
    hlRedBg: 'rgba(242, 139, 130, 0.36)',
    hlRedLine: 'rgba(214, 88, 76, 0.56)',
    hlBlueBg: 'rgba(124, 183, 248, 0.36)',
    hlBlueLine: 'rgba(66, 135, 219, 0.56)',
    hlGreenBg: 'rgba(123, 216, 159, 0.38)',
    hlGreenLine: 'rgba(54, 164, 98, 0.56)',
    hlPurpleBg: 'rgba(185, 150, 246, 0.36)',
    hlPurpleLine: 'rgba(132, 92, 209, 0.56)',
    hlOrangeBg: 'rgba(247, 178, 103, 0.4)',
    hlOrangeLine: 'rgba(217, 126, 38, 0.58)',
  },
  clean: {
    bgApp: '#ffffff',
    textPrimary: '#1f2328',
    textSecondary: '#57606a',
    textMuted: '#8c959f',
    accent: '#2563eb',
    borderSubtle: 'rgba(15, 23, 42, 0.1)',
    borderStrong: 'rgba(15, 23, 42, 0.2)',
    codeBg: '#f3f5f8',
    codeKeyword: '#cf222e',
    codeString: '#0a3069',
    codeComment: '#6e7781',
    codeNumber: '#0550ae',
    codeMeta: '#8250df',
    bgHover: 'rgba(15, 23, 42, 0.04)',
    hlYellowBg: 'rgba(250, 216, 76, 0.42)',
    hlYellowLine: 'rgba(212, 166, 15, 0.58)',
    hlRedBg: 'rgba(244, 137, 128, 0.34)',
    hlRedLine: 'rgba(214, 84, 73, 0.54)',
    hlBlueBg: 'rgba(116, 178, 250, 0.34)',
    hlBlueLine: 'rgba(54, 126, 224, 0.54)',
    hlGreenBg: 'rgba(110, 212, 150, 0.35)',
    hlGreenLine: 'rgba(45, 158, 92, 0.54)',
    hlPurpleBg: 'rgba(182, 146, 246, 0.33)',
    hlPurpleLine: 'rgba(126, 86, 206, 0.54)',
    hlOrangeBg: 'rgba(248, 176, 98, 0.37)',
    hlOrangeLine: 'rgba(215, 120, 32, 0.56)',
  },
  nord: {
    bgApp: '#2e3440',
    textPrimary: '#e5e9f0',
    textSecondary: '#b4becf',
    textMuted: '#7f8b9f',
    accent: '#88c0d0',
    borderSubtle: 'rgba(216, 222, 233, 0.12)',
    borderStrong: 'rgba(216, 222, 233, 0.24)',
    codeBg: '#252a34',
    codeKeyword: '#81a1c1',
    codeString: '#a3be8c',
    codeComment: '#7f8b9f',
    codeNumber: '#d08770',
    codeMeta: '#b48ead',
    bgHover: 'rgba(216, 222, 233, 0.06)',
    hlYellowBg: 'rgba(235, 203, 139, 0.28)',
    hlYellowLine: 'rgba(235, 203, 139, 0.58)',
    hlRedBg: 'rgba(191, 97, 106, 0.32)',
    hlRedLine: 'rgba(208, 114, 122, 0.62)',
    hlBlueBg: 'rgba(129, 161, 193, 0.32)',
    hlBlueLine: 'rgba(136, 192, 208, 0.62)',
    hlGreenBg: 'rgba(163, 190, 140, 0.28)',
    hlGreenLine: 'rgba(163, 190, 140, 0.58)',
    hlPurpleBg: 'rgba(180, 142, 173, 0.3)',
    hlPurpleLine: 'rgba(188, 152, 182, 0.6)',
    hlOrangeBg: 'rgba(208, 135, 112, 0.3)',
    hlOrangeLine: 'rgba(216, 146, 122, 0.6)',
  },
  dark: {
    bgApp: '#181715',
    textPrimary: '#cecdc3',
    textSecondary: '#9f9d96',
    textMuted: '#75736c',
    accent: '#da702c',
    borderSubtle: 'rgba(206, 205, 195, 0.12)',
    borderStrong: 'rgba(206, 205, 195, 0.22)',
    codeBg: '#1f1e1b',
    codeKeyword: '#e58344',
    codeString: '#9cc27a',
    codeComment: '#75736c',
    codeNumber: '#e0b05a',
    codeMeta: '#b18cde',
    bgHover: 'rgba(206, 205, 195, 0.055)',
    hlYellowBg: 'rgba(218, 182, 58, 0.28)',
    hlYellowLine: 'rgba(224, 190, 74, 0.56)',
    hlRedBg: 'rgba(214, 96, 86, 0.3)',
    hlRedLine: 'rgba(224, 112, 102, 0.58)',
    hlBlueBg: 'rgba(88, 156, 224, 0.28)',
    hlBlueLine: 'rgba(108, 170, 232, 0.58)',
    hlGreenBg: 'rgba(102, 184, 124, 0.27)',
    hlGreenLine: 'rgba(118, 196, 138, 0.56)',
    hlPurpleBg: 'rgba(158, 120, 224, 0.29)',
    hlPurpleLine: 'rgba(174, 138, 234, 0.58)',
    hlOrangeBg: 'rgba(222, 142, 64, 0.29)',
    hlOrangeLine: 'rgba(232, 156, 82, 0.58)',
  },
}

export function buildExportCss(theme: ThemeMode, font: FontMode, forPrint = false): string {
  const palette = forPrint ? THEME_TOKENS.light : THEME_TOKENS[theme]
  const fontFamily =
    font === 'serif'
      ? '"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif'
      : '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Inter, system-ui, -apple-system, sans-serif'

  return `
    ${imageRowCss}
    :root {
      --bg-app: ${forPrint ? '#ffffff' : palette.bgApp};
      --text-primary: ${forPrint ? '#18181b' : palette.textPrimary};
      --text-secondary: ${palette.textSecondary};
      --text-muted: ${palette.textMuted};
      --accent: ${palette.accent};
      --border-subtle: ${palette.borderSubtle};
      --border-strong: ${palette.borderStrong};
      --code-bg: ${palette.codeBg};
      --code-keyword: ${palette.codeKeyword};
      --code-string: ${palette.codeString};
      --code-comment: ${palette.codeComment};
      --code-number: ${palette.codeNumber};
      --code-meta: ${palette.codeMeta};
      --bg-hover: ${palette.bgHover};
      --hl-yellow-bg: ${palette.hlYellowBg};
      --hl-yellow-line: ${palette.hlYellowLine};
      --hl-red-bg: ${palette.hlRedBg};
      --hl-red-line: ${palette.hlRedLine};
      --hl-blue-bg: ${palette.hlBlueBg};
      --hl-blue-line: ${palette.hlBlueLine};
      --hl-green-bg: ${palette.hlGreenBg};
      --hl-green-line: ${palette.hlGreenLine};
      --hl-purple-bg: ${palette.hlPurpleBg};
      --hl-purple-line: ${palette.hlPurpleLine};
      --hl-orange-bg: ${palette.hlOrangeBg};
      --hl-orange-line: ${palette.hlOrangeLine};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: ${forPrint ? '0' : '40px 20px 64px'};
      background: var(--bg-app);
      color: var(--text-primary);
      font-family: ${fontFamily};
      line-height: 1.8;
      -webkit-font-smoothing: antialiased;
    }
    .doc-container {
      max-width: 760px;
      margin: 0 auto;
    }
    .doc-title {
      font-size: 2.1rem;
      font-weight: 750;
      line-height: 1.25;
      margin: 0 0 0.5rem;
      letter-spacing: -0.02em;
    }
    .doc-meta {
      font-size: 0.85rem;
      color: var(--text-muted);
      margin-bottom: 2rem;
      padding-bottom: 1rem;
      border-bottom: 1px solid var(--border-subtle);
    }
    .markdown-prose { font-size: 16px; line-height: 1.8; word-wrap: break-word; }
    .markdown-prose h1, .markdown-prose h2, .markdown-prose h3, .markdown-prose h4 {
      font-weight: 700; line-height: 1.35; margin: 1.5em 0 0.6em;
    }
    .markdown-prose h1 { font-size: 1.75em; padding-bottom: 0.25em; border-bottom: 1px solid var(--border-subtle); }
    .markdown-prose h2 { font-size: 1.4em; }
    .markdown-prose h3 { font-size: 1.2em; }
    .markdown-prose p { margin: 0.9em 0; }
    .markdown-prose a { color: var(--accent); text-decoration: underline; }
    .markdown-prose del { color: var(--text-muted); }
    .markdown-prose mark {
      --hl-bg: var(--hl-yellow-bg);
      --hl-line: var(--hl-yellow-line);
      color: inherit;
      background: linear-gradient(180deg, transparent 10%, var(--hl-bg) 14%, var(--hl-bg) 94%, transparent 98%);
      border-bottom: 1.5px solid var(--hl-line);
      border-radius: 3px 4px 3px 3px;
      padding: 0.04em 0.22em;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
    }
    .markdown-prose mark.ink-gloss {
      border: 0; border-radius: 0; padding: 0;
      text-decoration: underline dashed var(--accent);
      text-underline-offset: .24em;
    }
    .markdown-prose mark.ink-gloss:not([data-color]) { background: transparent; }
    .markdown-prose mark[data-color="yellow"] { --hl-bg: var(--hl-yellow-bg); --hl-line: var(--hl-yellow-line); }
    .markdown-prose mark[data-color="red"] { --hl-bg: var(--hl-red-bg); --hl-line: var(--hl-red-line); }
    .markdown-prose mark[data-color="blue"] { --hl-bg: var(--hl-blue-bg); --hl-line: var(--hl-blue-line); }
    .markdown-prose mark[data-color="green"] { --hl-bg: var(--hl-green-bg); --hl-line: var(--hl-green-line); }
    .markdown-prose mark[data-color="purple"] { --hl-bg: var(--hl-purple-bg); --hl-line: var(--hl-purple-line); }
    .markdown-prose mark[data-color="orange"] { --hl-bg: var(--hl-orange-bg); --hl-line: var(--hl-orange-line); }
    .markdown-prose blockquote {
      margin: 1.15em 0; padding: 0.25em 0 0.25em 1.05em;
      border-left: 3px solid var(--accent); color: var(--text-secondary);
      background: var(--bg-hover); border-radius: 0 6px 6px 0;
    }
    .markdown-prose ul, .markdown-prose ol { margin: 0.85em 0; padding-left: 1.65em; }
    .markdown-prose ul { list-style-type: disc; }
    .markdown-prose ul ul { list-style-type: circle; }
    .markdown-prose ul ul ul { list-style-type: square; }
    .markdown-prose li { margin: 0.3em 0; }
    .markdown-prose li:has(> ul:only-child) { list-style-type: none; }
    .markdown-prose li:has(> input[type="checkbox"]) { list-style-type: none; }
    .markdown-prose li > input[type="checkbox"] { margin: 0 0.5em 0 -1.3em; vertical-align: -1px; }
    .markdown-prose code {
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.88em; padding: 0.16em 0.42em; border-radius: 5px;
      background: var(--code-bg); color: var(--accent);
    }
    .markdown-prose pre {
      margin: 1.2em 0; padding: 1em 1.15em; border-radius: 10px;
      background: var(--code-bg); border: 1px solid var(--border-subtle);
      overflow-x: auto; line-height: 1.6;
      white-space: pre-wrap; word-break: break-word;
    }
    .markdown-prose pre code { padding: 0; background: transparent; color: var(--text-primary); }
    .markdown-prose pre code .ink-code-keyword { color: var(--code-keyword); font-weight: 600; }
    .markdown-prose pre code .ink-code-string { color: var(--code-string); }
    .markdown-prose pre code .ink-code-comment { color: var(--code-comment); font-style: italic; }
    .markdown-prose pre code .ink-code-number { color: var(--code-number); }
    .markdown-prose pre code .ink-code-meta { color: var(--code-meta); }
    .markdown-prose hr { border: none; border-top: 1px solid var(--border-subtle); margin: 1.8em 0; }
    .markdown-prose .ink-table-scroll { max-width: 100%; overflow-x: auto; margin: 1.25em 0; }
    .markdown-prose table { width: 100%; border-collapse: collapse; margin: 1.25em 0; font-size: 0.94em; }
    .markdown-prose .ink-table-scroll > table { margin: 0; }
    .markdown-prose th, .markdown-prose td { border: 1px solid var(--border-subtle); padding: 0.55em 0.85em; text-align: left; }
    .markdown-prose th { font-weight: 600; background: var(--bg-hover); }
    .markdown-prose img { display: block; max-width: 100%; height: auto; margin: 1.3em auto; border-radius: 8px; }
    ${KATEX_EXPORT_CSS}
    .markdown-prose .ink-math-inline { display: inline; max-width: 100%; padding: 0 0.08em; }
    .markdown-prose .ink-math-inline .katex-display { display: inline; margin: 0; }
    .markdown-prose .ink-math-block { display: block; text-align: center; overflow-x: auto; overflow-y: hidden; max-width: 100%; margin: 1.15em 0; padding: 0.35em 0; }
    .markdown-prose .katex { font-size: 1.05em; color: inherit; }
    .markdown-prose .katex-display { margin: 0; }
    .markdown-prose .katex-display > .katex { display: inline-block; text-align: initial; }
    .markdown-prose .katex-error { color: var(--accent) !important; font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }
    ${
      forPrint
        ? `
    @page { size: auto; margin: 18mm 16mm; }
    .markdown-prose mark {
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .markdown-prose pre, .markdown-prose blockquote, .markdown-prose table, .markdown-prose img, .markdown-prose .ink-math-block {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .markdown-prose h1, .markdown-prose h2, .markdown-prose h3 {
      break-after: avoid;
      page-break-after: avoid;
    }`
        : ''
    }
  `
}
