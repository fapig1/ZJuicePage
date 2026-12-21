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
    bgHover: string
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
    bgHover: 'rgba(35, 34, 31, 0.04)',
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
    bgHover: 'rgba(15, 23, 42, 0.04)',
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
    bgHover: 'rgba(216, 222, 233, 0.06)',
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
    bgHover: 'rgba(206, 205, 195, 0.055)',
  },
}

export function buildExportCss(theme: ThemeMode, font: FontMode, forPrint = false): string {
  const palette = forPrint ? THEME_TOKENS.light : THEME_TOKENS[theme]
  const fontFamily =
    font === 'serif'
      ? '"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif'
      : '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Inter, system-ui, -apple-system, sans-serif'

  return `
    :root {
      --bg-app: ${forPrint ? '#ffffff' : palette.bgApp};
      --text-primary: ${forPrint ? '#18181b' : palette.textPrimary};
      --text-secondary: ${palette.textSecondary};
      --text-muted: ${palette.textMuted};
      --accent: ${palette.accent};
      --border-subtle: ${palette.borderSubtle};
      --border-strong: ${palette.borderStrong};
      --code-bg: ${palette.codeBg};
      --bg-hover: ${palette.bgHover};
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
